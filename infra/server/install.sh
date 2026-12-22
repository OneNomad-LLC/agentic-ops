#!/bin/bash
# Installs Agentic Ops on this server, or brings an installed one up to date. Run it as root from a copy of the
# repository in a folder every user can read, such as /opt/agentic-ops:
#   infra/server/install.sh ops.example.com   on a public address, with HTTPS
#   infra/server/install.sh                   as it was set up before, or else only on this machine, for an SSH tunnel
set -euo pipefail

# The Claude Code this version was tested with. The app fetches newer ones itself, because new models come with them.
CLAUDE_VERSION=2.1.354
# How this ends if the app was installed and does not run. agentic-ops reads it.
DID_NOT_START=3

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
settings=/etc/agentic-ops.env
data=/var/lib/agentic-ops
port=8787
updates=/run/agentic-ops-update
# Debian refreshes its packages by itself each day. Wait for that, rather than fail.
wait="-o DPkg::Lock::Timeout=900"
domain=${1:-$(sed -n "s#^PUBLIC_URL=https://##p" "$settings" 2>/dev/null || true)}

fail() { echo "$*" >&2 && exit 1; }
steps=$([[ -n $domain ]] && echo 5 || echo 4)
at=0
step() {
  at=$((at + 1))
  printf '\n\033[1m%s\033[0m\n' "$*"
  # The app shows this while it is updated.
  [[ ! -d $updates ]] || { printf '%s\t%s\t%s\n' "$at" "$steps" "$*" >"$updates/step.new" && mv "$updates/step.new" "$updates/step"; }
}

[[ $EUID -eq 0 ]] || fail "Run this as root."
[[ -z $domain || $domain =~ ^[A-Za-z0-9.-]+\.[A-Za-z]+$ ]] || fail "Give only the name, such as ops.example.com."

step "Preparing the server"
"$here/prepare-host.sh"
[[ $(nproc) -ge 2 && $(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo) -ge 3500 ]] || echo "This server is small. Two processors and 4 GB of memory are the least that works well."

step "Installing the app"
# The same number as the user inside the sandboxes, so both can write to the shared folders.
id -u 1000 >/dev/null 2>&1 || useradd --uid 1000 --home-dir "$data" --no-create-home --shell /usr/sbin/nologin agentic-ops
install -d -m 0700 -o 1000 -g "$(id -g 1000)" "$data" /var/backups/agentic-ops
setpriv --reuid 1000 --clear-groups test -r "$repo/package.json" || fail "$repo cannot be read by other users. Move it to /opt/agentic-ops."
npm install --global --no-fund --no-audit --loglevel=error "pnpm@$(node -p "require('$repo/package.json').packageManager.split('@')[1]")" "@anthropic-ai/claude-code@$CLAUDE_VERSION"
cd "$repo"
CI=1 pnpm install --frozen-lockfile
pnpm --filter @agentic-ops/web build

step "Building the sandbox image"
infra/sandbox/build.sh

step "Setting up the service"
# Settings the owner added, such as sign-in with Google, stay as they are.
touch "$settings" && chmod 600 "$settings"
sed -i '/^PUBLIC_URL=/d' "$settings"
echo "PUBLIC_URL=$([[ -n $domain ]] && echo "https://$domain" || echo "http://localhost:$port")" >>"$settings"
cat >/etc/systemd/system/agentic-ops.service <<UNIT
[Unit]
Description=Agentic Ops
After=network-online.target docker.service
Wants=network-online.target docker.service

[Service]
User=1000
SupplementaryGroups=docker
WorkingDirectory=$repo/apps/server
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=$port DATA_DIR=$data UPDATE_DIR=$updates KEEP_CLAUDE_CURRENT=1 SANDBOX_RUNTIME=runsc HOME=$data DISABLE_AUTOUPDATER=1
EnvironmentFile=$settings
ExecStart=/usr/bin/node --import tsx src/index.ts
Restart=always
RestartSec=2
# The server winds its bots down itself. Whatever is left after that is ended with it.
KillMode=mixed
TimeoutStopSec=30
OOMScoreAdjust=-500
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=full

[Install]
WantedBy=multi-user.target
UNIT
# The app cannot replace itself. It leaves a request, and this installs the latest release.
cat >/etc/systemd/system/agentic-ops-update.service <<UNIT
[Unit]
Description=Update Agentic Ops
After=network-online.target

[Service]
Type=oneshot
Environment=HOME=/root
ExecStartPre=/usr/bin/rm -rf $data/update-request
ExecStart=/usr/local/bin/agentic-ops update
UNIT
cat >/etc/systemd/system/agentic-ops-update.path <<UNIT
[Unit]
Description=Watch for a request to update Agentic Ops

[Path]
PathExists=$data/update-request

[Install]
WantedBy=multi-user.target
UNIT
# Put in place whole, because an update runs from the old one.
sed "s|@REPO@|$repo|" "$here/agentic-ops" >/usr/local/bin/.agentic-ops.new
chmod 755 /usr/local/bin/.agentic-ops.new
mv /usr/local/bin/.agentic-ops.new /usr/local/bin/agentic-ops
systemctl daemon-reload
systemctl enable --quiet agentic-ops
systemctl enable --quiet --now agentic-ops-update.path
systemctl stop agentic-ops
# As it was before this version touched it, for an update that has to be taken back.
setpriv --reuid 1000 --regid "$(id -g 1000)" --clear-groups bash -c 'umask 077; cd "$0"; rm -rf before-update; mkdir before-update; [[ ! -e agentic-ops.db ]] || cp agentic-ops.db* before-update/' "$data"
systemctl start agentic-ops
if ! curl -fsS --retry 60 --retry-delay 1 --retry-all-errors -o /dev/null "http://127.0.0.1:$port/api/health" 2>/dev/null; then
  echo "It did not start. See: agentic-ops logs" >&2
  exit "$DID_NOT_START"
fi

if [[ -n $domain ]]; then
  step "Setting up HTTPS"
  DEBIAN_FRONTEND=noninteractive apt-get $wait install -yq caddy
  cat >/etc/caddy/agentic-ops.caddy <<CADDY
$domain {
	encode zstd gzip
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:$port
}
CADDY
  grep -qx 'import agentic-ops.caddy' /etc/caddy/Caddyfile || printf '\nimport agentic-ops.caddy\n' >>/etc/caddy/Caddyfile
  systemctl enable --quiet caddy
  systemctl reload-or-restart caddy
fi

printf '\n\033[1mAgentic Ops is running\033[0m\n'
agentic-ops status
agentic-ops setup-link
