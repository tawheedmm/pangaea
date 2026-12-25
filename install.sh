#!/bin/bash
# Installs Pangaea for the current user (no root needed): pangaea-session as a user service and
# the GNOME Shell extension. Run it again to update. --no-start: install only; Pangaea starts at the
# next login.
set -euo pipefail
cd "$(dirname "$0")"
EXT=pangaea@tawheedmm.github.io
for c in python3 gnome-extensions glib-compile-schemas; do
    command -v $c >/dev/null || { echo "missing: $c" >&2; exit 1; }
done
python3 -c 'import dbus, gi; gi.require_version("Secret", "1"); from gi.repository import Secret' 2>/dev/null \
    || { echo "missing Python modules: install python3-dbus, python3-gi and gir1.2-secret-1 (Debian/Ubuntu names)" >&2; exit 1; }
python3 -c 'import ctypes; ctypes.CDLL("libei.so.1")' 2>/dev/null \
    || { echo "missing libei (libei1 on Debian/Ubuntu)" >&2; exit 1; }
install -D -m 0755 pangaea-session ~/.local/bin/pangaea-session
install -D -m 0644 pangaea-session.service ~/.config/systemd/user/pangaea-session.service
# App identity for the portal's permission dialog ("Pangaea wants to ..."): the .desktop id must
# match APP_ID in pangaea-session.
install -D -m 0644 data/io.github.tawheedmm.Pangaea.desktop ~/.local/share/applications/io.github.tawheedmm.Pangaea.desktop
install -D -m 0644 data/io.github.tawheedmm.Pangaea.svg ~/.local/share/icons/hicolor/scalable/apps/io.github.tawheedmm.Pangaea.svg
D=~/.local/share/gnome-shell/extensions/$EXT
mkdir -p "$D" && cp -r gnome-extension/$EXT/. "$D/"
glib-compile-schemas "$D/schemas"
systemctl --user daemon-reload
systemctl --user enable pangaea-session
if [ "${1:-}" = --no-start ]; then echo "Installed; starts at the next login."; exit 0; fi
systemctl --user restart pangaea-session
gnome-extensions enable $EXT 2>/dev/null \
    || echo "Log out and back in once, then run: gnome-extensions enable $EXT"
echo "Installed. Optional, if you use keyd: sudo ./install-keyd.sh"
