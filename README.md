# Pangaea

Use this Linux computer's keyboard and trackpad on your other computers, tablets and phones, over
Bluetooth. Push the pointer into a screen edge or corner and the keyboard and trackpad control the
machine you assigned to it. Shake the pointer, press Ctrl+Alt+Esc or tap the button on screen to
come back.

The other machines need no software: to them, this computer is an ordinary Bluetooth keyboard and
trackpad (Bluetooth LE, HID over GATT).

**Status: pre-release.** Tested with macOS hosts (two at once). Windows, iPadOS, Android and Linux
hosts are untested. See [Limits](#limits).

## What you need
- **GNOME 50 or newer** on Wayland (Pangaea uses GNOME's input-sharing portal and a GNOME Shell
  extension).
- **BlueZ with the CCC fix** (`gatt-database: Restore app CCCs on reconnect`). Without it, a paired
  machine that reconnects stays silent until it is paired again. The fix has been sent to BlueZ and
  is waiting for review; `bluez/` has the patch for distributions and self-builders.
- A Bluetooth adapter with LE support (almost every adapter made since 2012).
- Python 3 with `python3-dbus`, `python3-gi` and the Secret Service bindings (`gir1.2-secret-1`),
  and `libei` (Debian and Ubuntu package names; other distributions have the same pieces).

## Install
```
git clone https://github.com/tawheedmm/pangaea
cd pangaea
./install.sh              # for your user only, no root needed; run it again to update
```
If GNOME says the extension can't be enabled yet, log out and back in once, then run
`gnome-extensions enable pangaea@tawheedmm.github.io`.

If you use [keyd](https://github.com/rvaiya/keyd), also run `sudo ./install-keyd.sh` once and log
out and back in. Pangaea switches keyd to pass keys through while another machine has the
keyboard, so keyd's remaps don't reach it.

## Set up
1. Click the keyboard icon in the top bar, then **Allow input sharing…**, and approve GNOME's
   dialog. Until you do, the icon is amber and the hotspots are off.
2. **Pair a new machine** (same menu). For 2 minutes this computer shows up under its own name (its
   host name) in other machines' Bluetooth settings. Connect to it there and confirm the code, which Pangaea shows in a
   notification.
3. Open **Hotspot settings** and choose which machine each edge or corner controls.

## Use
- **Switch:** push the pointer into a hotspot and keep pushing for half a second (the delay is
  adjustable, or off). Or press Super+Alt+an arrow key for the sides, Super+Alt+7, 9, 1 or 3 for
  the corners.
- **Come back:** shake the pointer left and right quickly, press Ctrl+Alt+Esc, double-tap the
  on-screen dot, or use the top-bar menu. If the machine you control turns off or goes out of range,
  the keyboard and trackpad come back by themselves.
- **The dot:** while another machine has the keyboard, a message says which one, then shrinks to a
  small dot at the screen edge. On a touchscreen, drag it anywhere along the edges, tap it for the
  message and its **Come back** button, or tap × to hide it until the next switch. In the top-bar
  menu, **While using another machine** keeps the full message or hides everything instead.
- **Type the clipboard on another machine:** top-bar menu, **Type clipboard on…**. It types where
  that machine's cursor is, about 20 characters a second, US layout.
- **Mac keys:** by default Alt sends Command and the Windows key sends Option, matching a Mac
  keyboard's layout. Turn this off in the settings for other hosts.
- **Unlock with a double 3-finger tap (optional):** store a machine's password in the settings
  (kept in GNOME Keyring, never in Pangaea's files or logs). While you control that machine, two
  quick 3-finger taps type the password and press Enter. Pangaea can't see the other screen, so it
  types wherever that machine's focus is: use it only at its password prompt.

More options are in `~/.config/pangaea/config.json`; edit it while Pangaea is stopped
(`systemctl --user stop pangaea-session`). With Mac keys on, `right_ctrl_as_option` and
`menu_as_option` make those keys send Option.

## Uninstall
```
./uninstall.sh
```
Then remove this computer from the other machines' Bluetooth settings, and those machines from this
computer's.

## Troubleshooting
- **Pairing fails, or a machine connects but nothing arrives:** forget the pairing on both sides
  and pair again. A pairing that one side still remembers and the other forgot breaks pairing.
- **A machine reconnects but ignores the keyboard:** your BlueZ is missing the CCC fix (see
  [What you need](#what-you-need)).
- **GNOME asks to allow input sharing again:** it does after every login and every screen lock;
  GNOME's portal can't remember the answer yet. Click **Allow input sharing…** in the menu.
- **Logs:** `~/.cache/pangaea/session.log`, or `journalctl --user -u pangaea-session`.

## Limits
- How many machines can be connected at once depends on your Bluetooth adapter (two tested).
- Scrolling is sent in wheel steps (no high-resolution scrolling yet).
- Typing the clipboard and the unlock password use the US keyboard layout.
- The pointer is hidden for about a tenth of a second when it reaches a hotspot; a click in that
  moment is lost.
- Pangaea advertises over Bluetooth all the time, so paired machines can reconnect by themselves.
  New pairings are accepted only during the 2-minute pairing window. Paired machines get the
  keyboard and trackpad only; Pangaea refuses audio and other services from them.

## How it works
`pangaea-session` (a user service) is the Bluetooth device: it registers a HID service with BlueZ
over D-Bus and advertises it. It also asks GNOME's InputCapture portal for pointer barriers on the
screen edges. When the pointer pushes into one, GNOME hands the keyboard and pointer to Pangaea
through libei, and Pangaea turns the events into HID reports for that machine. The GNOME Shell
extension draws the hotspots, the top-bar menu and the settings, and talks to the service over
D-Bus (`io.github.tawheedmm.Pangaea`).

Other projects switch by screen edge too (Deskflow, Input Leap), but over the network with an app
on every machine. Pangaea needs nothing on the other side.

Other transports can be added as plugins (`~/.local/lib/pangaea/transports/*.py`; the interface is
described in `pangaea-session` above `class LeTransport`).

## License
GPL-3.0-or-later. Copyright © 2026 Tawheed Makhdoomi.
