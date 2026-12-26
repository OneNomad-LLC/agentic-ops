FROM node:24-trixie-slim AS node

FROM debian:trixie-slim

ARG TARGETARCH
ARG KASM_VERSION=1.5.2

# Layers keep folder times in whole seconds only. The font index goes by those times, and without this every new
# computer finds it out of date and spends seconds making its own.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash ca-certificates curl git iptables jq less locales openssh-client procps python3 python3-pip python3-venv python3-websocket build-essential ripgrep socat unzip util-linux \
      dbus-x11 fonts-liberation fonts-noto-cjk fonts-noto-color-emoji fonts-noto-core \
      ffmpeg poppler-utils libvips-tools 7zip file python3-docx python3-openpyxl \
      chromium scrot xdotool xclip x11-utils xterm \
      xfce4-panel xfce4-session xfce4-settings xfce4-terminal xfdesktop4 xfwm4 thunar mousepad \
      adwaita-icon-theme gnome-themes-extra \
 && sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen \
 && find /usr/share/fonts -type d -exec touch -d "2026-01-01 00:00:00" {} + && fc-cache -sf \
 && rm -rf /var/lib/apt/lists/*

COPY kasm.sha256 /tmp/kasm.sha256
RUN deb="kasmvncserver_debian_trixie_${KASM_VERSION}_${TARGETARCH}.deb" \
 && cd /tmp \
 && curl -fsSLO "https://github.com/kasmtech/KasmVNC/releases/download/v${KASM_VERSION}/${deb}" \
 && grep " ${deb}$" kasm.sha256 | sha256sum -c - \
 && apt-get update && apt-get install -y --no-install-recommends "./${deb}" \
 && rm -rf /tmp/* /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && npm install -g pnpm && npm cache clean --force

COPY files/xfconf/ /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/
COPY files/chromium-policy.json /etc/chromium/policies/managed/agentic-ops.json
COPY files/browser.desktop /usr/share/applications/browser.desktop
COPY --chmod=755 files/ops-screen files/ops-exec files/ops-page files/ops-cookies files/browser /usr/local/bin/
RUN rm -f /usr/share/applications/chromium.desktop

# The desktop app passes the number of the person who runs it, so that files in a linked folder stay theirs.
ARG AGENT_UID=1000
RUN useradd --create-home --uid "$AGENT_UID" --shell /bin/bash agent \
 && mkdir -p /workspace && chown agent:agent /workspace

# Global npm installs go to the bot's home, which it can write to and which persists.
ENV LANG=en_US.UTF-8 NPM_CONFIG_PREFIX=/home/agent/.local PATH=/home/agent/.local/bin:/usr/local/bin:/usr/bin:/bin
USER agent
WORKDIR /workspace
CMD ["sleep", "infinity"]
