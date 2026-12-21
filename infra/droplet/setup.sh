#!/bin/bash
# Prepares a Debian 13 Droplet to run sandboxes under gVisor. Safe to run again.
#   ssh root@<droplet> 'bash -s' < infra/droplet/setup.sh
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

arch=$(dpkg --print-architecture)
install -d -m 0755 /etc/apt/keyrings
apt-get update -q
# g++ and make build the SQLite package.
apt-get install -yq ca-certificates curl g++ gpg iptables make unattended-upgrades
curl -fsSL https://download.docker.com/linux/debian/gpg | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /etc/apt/keyrings/gvisor.gpg
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian trixie stable" >/etc/apt/sources.list.d/docker.list
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/gvisor.gpg] https://storage.googleapis.com/gvisor/releases release main" >/etc/apt/sources.list.d/gvisor.list

cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF

if [[ ! -f /swapfile ]]; then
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

install -d /etc/docker
cat >/etc/docker/daemon.json <<'JSON'
{
  "runtimes": { "runsc": { "path": "/usr/bin/runsc" } },
  "log-driver": "local",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
JSON
apt-get update -q
apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin nodejs runsc
systemctl restart sandbox-firewall docker

docker version --format 'docker {{.Server.Version}}'
runsc --version | head -1
node --version
