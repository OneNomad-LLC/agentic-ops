#!/bin/bash
# Prepares a Debian or Ubuntu server to run sandboxes under gVisor. install.sh runs it. Safe to run again.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
# Debian refreshes its packages by itself each day. Wait for that, rather than fail.
wait="-o DPkg::Lock::Timeout=900"

. /etc/os-release
case ${ID:-} in debian | ubuntu) ;; *) echo "This needs Debian or Ubuntu." >&2 && exit 1 ;; esac

arch=$(dpkg --print-architecture)
install -d -m 0755 /etc/apt/keyrings
apt-get $wait update -q
# g++ and make build the SQLite package.
apt-get $wait install -yq ca-certificates curl g++ git gpg iptables make unattended-upgrades
curl -fsSL "https://download.docker.com/linux/$ID/gpg" | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /etc/apt/keyrings/gvisor.gpg
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" >/etc/apt/sources.list.d/docker.list
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/gvisor.gpg] https://storage.googleapis.com/gvisor/releases release main" >/etc/apt/sources.list.d/gvisor.list

cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF

if [[ ! -f /swapfile ]] && ! systemd-detect-virt --quiet --container; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
  swapon /swapfile
fi
echo 'vm.swappiness=10' >/etc/sysctl.d/60-agentic-ops.conf
sysctl -q --system

# Sandboxes may reach the internet and nothing else: not this server, the private network or cloud metadata.
cat >/usr/local/sbin/sandbox-firewall <<'FW'
#!/bin/bash
set -euo pipefail
bridge=agentic-ops0
rule() { iptables -w -C "$@" 2>/dev/null || iptables -w -I "$@"; }
iptables -w -N DOCKER-USER 2>/dev/null || true
for range in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/4 240.0.0.0/4; do
  rule DOCKER-USER -i "$bridge" -d "$range" -j DROP
done
rule INPUT -i "$bridge" -j DROP
FW
chmod 755 /usr/local/sbin/sandbox-firewall
cat >/etc/systemd/system/sandbox-firewall.service <<'UNIT'
[Unit]
Description=Keep sandboxes off this server and the private network
Before=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/sandbox-firewall

[Install]
RequiredBy=docker.service
UNIT
systemctl daemon-reload
systemctl enable sandbox-firewall.service

apt-get $wait update -q
apt-get $wait install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin nodejs runsc

# Adds gVisor and a cap on logs to whatever Docker settings are already there.
install -d /etc/docker
node - <<'JS'
const fs = require("node:fs");
const file = "/etc/docker/daemon.json";
const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "{}";
const had = JSON.parse(before);
const after = { "log-driver": "local", "log-opts": { "max-size": "10m", "max-file": "3" }, ...had, runtimes: { ...had.runtimes, runsc: { path: "/usr/bin/runsc" } } };
fs.writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`);
JS
/usr/local/sbin/sandbox-firewall
systemctl start sandbox-firewall
# A restart stops every sandbox, so it only happens when gVisor is not known to Docker yet.
docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q runsc || systemctl restart docker

docker version --format 'docker {{.Server.Version}}'
runsc --version | head -1
node --version
