#!/bin/bash
# Optional, only for keyd users (run with sudo). While another machine has the keyboard, keyd must
# pass keys through unchanged, or its remaps reach that machine. pangaea-session switches keyd to
# passthrough with `keyd bind`, which needs the desktop user in group keyd. Log out and in afterwards.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
U=${SUDO_USER:-}
[ -n "$U" ] && [ "$U" != root ] || { echo "run with sudo from the desktop user's account" >&2; exit 1; }
getent group keyd >/dev/null || { echo "keyd is not installed (no group keyd): nothing to do"; exit 0; }
if id -nG "$U" | tr ' ' '\n' | grep -qx keyd; then echo "$U is already in group keyd"
else usermod -aG keyd "$U"; echo "added $U to group keyd: log out and back in once"; fi
