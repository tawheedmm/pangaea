#!/bin/bash
# Removes Pangaea for the current user. Paired machines stay paired in Bluetooth settings (remove
# them there, and forget this computer on each of them). Settings stay in ~/.config/pangaea.
set -euo pipefail
EXT=pangaea@tawheedmm.github.io
systemctl --user disable --now pangaea-session 2>/dev/null || true
gnome-extensions disable $EXT 2>/dev/null || true
rm -f ~/.local/bin/pangaea-session ~/.config/systemd/user/pangaea-session.service
rm -rf ~/.local/share/gnome-shell/extensions/$EXT
rm -f ~/.local/share/applications/io.github.tawheedmm.Pangaea.desktop \
      ~/.local/share/icons/hicolor/scalable/apps/io.github.tawheedmm.Pangaea.svg
systemctl --user daemon-reload
echo "Pangaea removed (settings kept in ~/.config/pangaea; delete that folder to remove them too)"
