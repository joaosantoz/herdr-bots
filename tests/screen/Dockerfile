FROM ubuntu:26.04
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tar jq sqlite3 procps xvfb openbox xdotool x11-utils xclip mesa-vulkan-drivers libvulkan1 libx11-6 libx11-xcb1 libxcb1 libxkbcommon0 libxkbcommon-x11-0 libxcb-xkb1 libwayland-client0 libfontconfig1 libfreetype6 libasound2t64 fonts-inter fonts-noto-color-emoji fonts-dejavu-core dbus dbus-x11 at-spi2-core python3-pyatspi python3-pil tesseract-ocr tesseract-ocr-eng tesseract-ocr-por git && rm -rf /var/lib/apt/lists/*
RUN useradd -m -s /bin/bash qa
USER qa
ENV PATH=/home/qa/.local/bin:/usr/local/bin:/usr/bin:/bin HERDR_TELEMETRY=0 HERDR_APP_NO_UPDATE=1 LANG=C.UTF-8 DISPLAY=:9
RUN curl -fsSL https://releases.herdr.dev/app/install.sh | sh
WORKDIR /home/qa
CMD ["sleep", "infinity"]
