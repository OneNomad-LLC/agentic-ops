FROM debian:trixie-slim

ARG TARGETARCH
ARG KASM_VERSION=1.5.2

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash ca-certificates curl git jq less locales openssh-client procps python3 ripgrep socat unzip util-linux \
      dbus-x11 fonts-liberation fonts-noto-cjk fonts-noto-color-emoji fonts-noto-core \
      chromium scrot xdotool xclip x11-utils xterm \
      xfce4-panel xfce4-session xfce4-settings xfce4-terminal xfdesktop4 xfwm4 thunar mousepad \
      adwaita-icon-theme gnome-themes-extra \
 && sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen \
 && rm -rf /var/lib/apt/lists/*

COPY kasm.sha256 /tmp/kasm.sha256
RUN deb="kasmvncserver_debian_trixie_${KASM_VERSION}_${TARGETARCH}.deb" \
 && cd /tmp \
 && curl -fsSLO "https://github.com/kasmtech/KasmVNC/releases/download/v${KASM_VERSION}/${deb}" \
 && grep " ${deb}$" kasm.sha256 | sha256sum -c - \
 && apt-get update && apt-get install -y --no-install-recommends "./${deb}" \
 && rm -rf /tmp/* /var/lib/apt/lists/*

COPY files/xfconf/ /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/
COPY files/chromium-policy.json /etc/chromium/policies/managed/agentic-ops.json
COPY files/browser.desktop /usr/share/applications/browser.desktop
COPY --chmod=755 files/ops-screen files/browser /usr/local/bin/
RUN rm -f /usr/share/applications/chromium.desktop

RUN useradd --create-home --uid 1000 --shell /bin/bash agent \
 && mkdir -p /workspace && chown agent:agent /workspace

ENV LANG=en_US.UTF-8
USER agent
WORKDIR /workspace
CMD ["sleep", "infinity"]
