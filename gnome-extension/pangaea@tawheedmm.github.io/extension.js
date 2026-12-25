// Pangaea GNOME Shell extension: the visual side of Pangaea (the work happens in pangaea-session).
//  - glow at a hotspot when the pointer comes near it, with the host's name
//  - a "fly out" animation when the pointer leaves into a host and "fly in" when it comes back
//  - while another host has the input: a message with a Come back button that shrinks to a dot
//    (back.js; the touchscreen is never captured)
//  - top-bar menu: state, switch to a host, type the clipboard on a host, release, pair a new host
//  - 8 shortcuts (Super+Alt+arrows for the sides, Super+Alt+7/9/1/3 for the corners)
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {getPointerWatcher} from 'resource:///org/gnome/shell/ui/pointerWatcher.js';

import {BackControl} from './back.js';

const SPOTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const SPOT_LABEL = {N: 'top', NE: 'top-right', E: 'right', SE: 'bottom-right',
    S: 'bottom', SW: 'bottom-left', W: 'left', NW: 'top-left'};
const SPOT_ARROW = {N: '↑', NE: '↗', E: '→', SE: '↘', S: '↓', SW: '↙', W: '←', NW: '↖'};
const SPOT_DIR = {N: [0, -1], NE: [1, -1], E: [1, 0], SE: [1, 1], S: [0, 1], SW: [-1, 1], W: [-1, 0], NW: [-1, -1]};
const EDGE_PX = 2;
const DELAYS = [0, 250, 500, 750, 1000, 1500];
const GLOW = 6;
const BACK_MODES = [['dot', 'Shrink to a dot'], ['full', 'Keep the full message'], ['hide', 'Hide after a moment']];

const IFACE = `<node><interface name="io.github.tawheedmm.Pangaea.Session">
  <method name="GetState"><arg type="s" direction="out"/></method>
  <method name="ListHosts"><arg type="s" direction="out"/></method>
  <method name="Pair"><arg type="u" direction="in"/><arg type="s" direction="out"/></method>
  <method name="Release"/>
  <method name="SkipDwell"/>
  <method name="RequestAccess"/>
  <method name="TypeText"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
  <method name="StopTyping"/>
  <method name="GetConfig"><arg type="s" direction="out"/></method>
  <method name="SetConfig"><arg type="s" direction="in"/></method>
  <signal name="StateChanged"><arg type="s"/></signal>
  <signal name="HostsChanged"><arg type="s"/></signal>
</interface></node>`;
const SessionProxy = Gio.DBusProxy.makeProxyWrapper(IFACE);

export default class PangaeaExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._state = null;
        this._names = {};
        this._typeKey = null;
        this._glows = {};          // spot -> {strips: [St.Widget], label: St.Label}
        this._back = new BackControl(this._settings,
            () => this._proxy?.ReleaseAsync().catch(logError), () => this._dimStrips());
        this._proxy = null;
        this._signals = [];

        this._indicator = new PanelMenu.Button(0.0, 'Pangaea', false);
        this._icon = new St.Icon({icon_name: 'input-keyboard-symbolic', style_class: 'system-status-icon'});
        this._indicator.add_child(this._icon);
        Main.panel.addToStatusArea('pangaea', this._indicator);
        this._buildMenu();

        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION, 'io.github.tawheedmm.Pangaea',
            Gio.BusNameWatcherFlags.NONE, () => this._connect(), () => this._disconnect());

        for (const spot of SPOTS) {
            Main.wm.addKeybinding(`switch-${spot.toLowerCase()}`, this._settings,
                Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
                () => this._switchTo(spot));
        }
        this._pointerWatch = getPointerWatcher().addWatch(50, (x, y) => this._onPointer(x, y));
    }

    disable() {
        for (const spot of SPOTS)
            Main.wm.removeKeybinding(`switch-${spot.toLowerCase()}`);
        this._pointerWatch?.remove();
        this._pointerWatch = null;
        if (this._watch) Gio.bus_unwatch_name(this._watch);
        this._disconnect();
        this._resetGlows();
        this._back.destroy();
        this._back = null;
        this._settings.disconnectObject(this);
        this._indicator?.destroy();
        this._indicator = null;
        this._vdev = null;
        this._settings = null;
    }

    // ---------------------------------------------------------------- D-Bus
    _connect() {
        this._proxy = new SessionProxy(Gio.DBus.session, 'io.github.tawheedmm.Pangaea', '/io/github/tawheedmm/Pangaea',
            (proxy, error) => {
                if (error) { log(`Pangaea: ${error}`); return; }
                this._signals.push(proxy.connectSignal('StateChanged', (_p, _s, [js]) => this._setState(JSON.parse(js))));
                this._signals.push(proxy.connectSignal('HostsChanged', () => this._refreshHosts()));
                this._refresh();
            }, null, Gio.DBusProxyFlags.DO_NOT_AUTO_START);
    }

    _disconnect() {
        if (this._proxy) {
            for (const id of this._signals) {
                try { this._proxy.disconnectSignal(id); } catch (_e) { /* proxy already gone */ }
            }
        }
        this._signals = [];
        this._proxy = null;
        this._setState(null);
    }

    async _refresh() {
        if (!this._proxy) return;
        try {
            const [js] = await this._proxy.GetStateAsync();
            await this._refreshHosts();
            this._setState(JSON.parse(js));
        } catch (e) { log(`Pangaea: GetState: ${e}`); }
    }

    async _refreshHosts() {
        if (!this._proxy) return;
        try {
            const [js] = await this._proxy.ListHostsAsync();
            const hosts = JSON.parse(js);
            this._names = {};
            if (Array.isArray(hosts)) for (const h of hosts) this._names[h.addr] = h.name;
            this._hosts = Array.isArray(hosts) ? hosts : [];
        } catch (e) { log(`Pangaea: ListHosts: ${e}`); }
        this._updateMenu();
    }

    _hostName(addr) { return this._names[addr] ?? addr; }

    // ---------------------------------------------------------------- state
    _setState(st) {
        const was = this._state?.active ?? null;
        const conn = JSON.stringify(st?.connected ?? null);
        if (conn !== this._conn && !st?.active) this._resetGlows();   // redraw on/off look
        this._conn = conn;
        this._state = st;
        const now = st?.active ?? null;
        if (now && now !== was) this._onCaptured(now);
        if (!now && was) {
            this._onReleased(was);
            const r = st?.last_release;
            if (r && (r.why === 'host disconnected' || r.why === 'host not reachable')) {
                const name = this._hostName(r.host);
                Main.notify('Pangaea', r.why === 'host disconnected'
                    ? `${name} disconnected. The keyboard and trackpad are back on this computer.`
                    : `${name} is not reachable over Bluetooth. The keyboard and trackpad stayed on this computer.`);
            }
        }
        if (st?.arming && !now) this._onArming(st.arming);
        this._icon.icon_name = now ? 'input-mouse-symbolic' : 'input-keyboard-symbolic';
        this._icon.opacity = st ? 255 : 120;
        // Amber icon while GNOME does not allow input sharing: hotspots and shortcuts do nothing then.
        const blocked = !!st && (st.access ?? 'allowed') !== 'allowed' && !now;
        if (blocked) this._icon.add_style_class_name('pangaea-blocked');
        else this._icon.remove_style_class_name('pangaea-blocked');
        this._updateMenu();
    }

    // ---------------------------------------------------------------- geometry
    _segments(spot) {
        const st = this._state;
        if (!st?.bounds) return [];
        const [x0, y0, x1, y1] = st.bounds;
        const c = st.corner_px ?? 60;
        return {
            N: [[x0 + c, y0, x1 - c, y0 + GLOW]], S: [[x0 + c, y1 - GLOW, x1 - c, y1]],
            W: [[x0, y0 + c, x0 + GLOW, y1 - c]], E: [[x1 - GLOW, y0 + c, x1, y1 - c]],
            NW: [[x0, y0, x0 + c, y0 + GLOW], [x0, y0, x0 + GLOW, y0 + c]],
            NE: [[x1 - c, y0, x1, y0 + GLOW], [x1 - GLOW, y0, x1, y0 + c]],
            SW: [[x0, y1 - GLOW, x0 + c, y1], [x0, y1 - c, x0 + GLOW, y1]],
            SE: [[x1 - c, y1 - GLOW, x1, y1], [x1 - GLOW, y1 - c, x1, y1]],
        }[spot];
    }

    _distance(spot, x, y) {
        let best = Infinity;
        for (const [ax, ay, bx, by] of this._segments(spot)) {
            const dx = Math.max(ax - x, 0, x - bx), dy = Math.max(ay - y, 0, y - by);
            best = Math.min(best, Math.hypot(dx, dy));
        }
        return best;
    }

    // ---------------------------------------------------------------- glow
    _glow(spot) {
        if (this._glows[spot]) return this._glows[spot];
        const addr = this._state.hotspots[spot];
        const on = (this._state.connected ?? [addr]).includes(addr);
        const strips = this._segments(spot).map(([ax, ay, bx, by]) => {
            const w = new St.Widget({style_class: on ? 'pangaea-glow' : 'pangaea-glow pangaea-off', reactive: false,
                x: ax, y: ay, width: Math.max(bx - ax, GLOW), height: Math.max(by - ay, GLOW), opacity: 0});
            Main.layoutManager.uiGroup.add_child(w);
            return w;
        });
        const label = new St.Label({style_class: on ? 'pangaea-label' : 'pangaea-label pangaea-off', opacity: 0,
            text: on ? `${SPOT_ARROW[spot]}  ${this._hostName(addr)}` : `${this._hostName(addr)} · not connected`});
        Main.layoutManager.uiGroup.add_child(label);
        const [px, py] = this._state.spot_points[spot];
        const [dx, dy] = SPOT_DIR[spot];
        label.connect('notify::width', () => {
            label.set_position(Math.round(px - dx * 40 - label.width / 2 - dx * label.width / 2),
                Math.round(py - dy * 40 - label.height / 2 - dy * label.height / 2));
        });
        this._glows[spot] = {strips, label};
        return this._glows[spot];
    }

    _resetGlows() {
        for (const g of Object.values(this._glows)) {
            for (const s of g.strips) s.destroy();
            g.label.destroy();
        }
        this._glows = {};
    }

    // Hints stay out of the way in normal use: only when the pointer is parked right at a hotspot
    // (within EDGE_PX) for cue_ms does its glow and name fade in. Pushing into it shows the cue at
    // once (_onArming), because that is the deliberate gesture.
    _onPointer(x, y) {
        const st = this._state;
        if (!st?.bounds || st.active || st.arming) return;
        let at = null;
        for (const spot of SPOTS) {
            if (st.hotspots?.[spot] && this._distance(spot, x, y) <= EDGE_PX) { at = spot; break; }
        }
        const now = GLib.get_monotonic_time() / 1000;
        if (at !== this._parked) { this._parked = at; this._parkedSince = now; }
        const show = at && now - this._parkedSince >= (st.cue_ms ?? 700) ? at : null;
        for (const [spot, g] of Object.entries(this._glows))
            if (spot !== show) this._fadeTo(g, 0);
        if (show) this._fadeTo(this._glow(show), 255);
    }

    _fadeTo(g, opacity) {
        if (g._target === opacity) return;
        g._target = opacity;
        for (const a of [...g.strips, g.label])
            a.ease({opacity, duration: opacity ? 200 : 300, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _fade(g, opacity) {
        g._target = opacity;
        for (const a of [...g.strips, g.label]) a.remove_all_transitions();
        for (const s of g.strips) s.opacity = opacity;
        g.label.opacity = opacity;
    }

    // ---------------------------------------------------------------- capture visuals
    _flyer(spot, outward) {
        const [px, py] = this._state?.spot_points?.[spot] ?? [0, 0];
        const [dx, dy] = SPOT_DIR[spot];
        const [x, y] = outward ? global.get_pointer() : [px + dx * 60, py + dy * 60];
        const fly = new St.Label({style_class: 'pangaea-flyer', text: SPOT_ARROW[spot], x: x - 16, y: y - 16,
            opacity: outward ? 255 : 0});
        Main.layoutManager.uiGroup.add_child(fly);
        fly.ease({
            x: (outward ? x + dx * 90 : px) - 16, y: (outward ? y + dy * 90 : py) - 16,
            opacity: outward ? 0 : 255, scale_x: outward ? 0.4 : 1, scale_y: outward ? 0.4 : 1,
            duration: 320, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => fly.destroy(),
        });
    }

    _onCaptured(spot) {
        for (const [s, g] of Object.entries(this._glows)) if (s !== spot) this._fade(g, 0);
        this._flyer(spot, true);
        const g = this._glow(spot);
        for (const s of g.strips) s.ease({opacity: 255, duration: 120});
        g.label.ease({opacity: 0, duration: 200});
        this._back.show(this._hostName(this._state.host ?? this._state.hotspots[spot]), this._state.escape,
            this._state.shake ?? true);
    }

    // The lit edge explains the switch; once the message shrinks, the dot carries the status.
    _dimStrips() {
        if (this._settings.get_string('back-button') === 'full') return;
        const g = this._glows[this._state?.active];
        if (g) for (const s of g.strips) s.ease({opacity: 0, duration: 400});
    }

    _onReleased(spot) {
        const why = this._state?.last_release?.why;
        this._back?.hide(!!this._state && why !== 'host disconnected' && why !== 'host not reachable');
        const g = this._glows[spot];
        if (g) for (const s of g.strips) s.ease({opacity: 0, duration: 400});
        this._flyer(spot, false);
    }

    // Dwell before switching: the pointer is hidden while we wait, so show the hotspot at full
    // strength and fill its label left to right over the dwell time.
    _onArming(spot) {
        const g = this._glow(spot);
        this._fade(g, 255);
        g.label.remove_transition('scale-x');
        g.label.set_pivot_point(0.5, 0.5);
        g.label.scale_x = g.label.scale_y = 0.85;
        g.label.ease({scale_x: 1.0, scale_y: 1.0, duration: Math.max(this._state?.dwell_ms ?? 0, 1),
            mode: Clutter.AnimationMode.LINEAR});
    }

    // ---------------------------------------------------------------- shortcuts
    _switchTo(spot) {
        const st = this._state;
        if (!st?.hotspots?.[spot] || !st.spot_points?.[spot]) {
            Main.notify('Pangaea', `No machine assigned to the ${SPOT_LABEL[spot]} hotspot`);
            return;
        }
        if (st.active) return;
        this._proxy?.SkipDwellSync();   // a shortcut is deliberate: no dwell
        // Put the pointer next to the hotspot and push it into the barrier, the same way a hand would.
        const seat = Clutter.get_default_backend().get_default_seat();
        const [px, py] = st.spot_points[spot];
        const [dx, dy] = SPOT_DIR[spot];
        seat.warp_pointer(px, py);
        this._vdev ??= seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        let n = 0;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            this._vdev?.notify_relative_motion(GLib.get_monotonic_time(), dx * 40, dy * 40);
            return ++n < 4 && !this._state?.active && !this._state?.arming;
        });
    }

    // ---------------------------------------------------------------- menu
    _buildMenu() {
        this._status = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._indicator.menu.addMenuItem(this._status);
        // Always there, right under the status: GNOME can withdraw input sharing (a lock, a cancelled
        // dialog), and Pangaea then waits for this click instead of reopening the dialog by itself.
        this._allowItem = this._indicator.menu.addAction('Allow input sharing…',
            () => this._proxy?.RequestAccessAsync().catch(logError));
        this._spotSection = new PopupMenu.PopupMenuSection();
        this._indicator.menu.addMenuItem(this._spotSection);
        this._typeMenu = new PopupMenu.PopupSubMenuMenuItem('Type clipboard on…');
        this._indicator.menu.addMenuItem(this._typeMenu);
        this._stopTypingItem = this._indicator.menu.addAction('Stop typing',
            () => this._proxy?.StopTypingAsync().catch(logError));
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._releaseItem = this._indicator.menu.addAction('Come back to this machine (Ctrl+Alt+Esc)',
            () => this._proxy?.ReleaseAsync().catch(logError));
        this._indicator.menu.addAction('Pair a new machine (2 minutes)', async () => {
            try {
                await this._proxy.PairAsync(120);
                Main.notify('Pangaea', `Pairing open for 2 minutes: on the other machine, open Bluetooth settings and connect to "${GLib.get_host_name()}". Confirm the code on both machines.`);
            } catch (e) { Main.notify('Pangaea', `Pairing failed: ${e.message}`); }
        });
        this._delayMenu = new PopupMenu.PopupSubMenuMenuItem('');
        this._indicator.menu.addMenuItem(this._delayMenu);
        for (const ms of DELAYS) {
            const item = this._delayMenu.menu.addAction(ms ? `${ms / 1000} s` : 'None (switch at once)',
                () => this._setDelay(ms));
            item._pangaeaMs = ms;
        }
        this._backMenu = new PopupMenu.PopupSubMenuMenuItem('While using another machine');
        this._indicator.menu.addMenuItem(this._backMenu);
        const backItems = BACK_MODES.map(([mode, label]) => [mode,
            this._backMenu.menu.addAction(label, () => this._settings.set_string('back-button', mode))]);
        const mark = () => backItems.forEach(([mode, item]) => item.setOrnament(
            this._settings.get_string('back-button') === mode ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE));
        this._settings.connectObject('changed::back-button', mark, this);
        mark();
        this._indicator.menu.addAction('Hotspot settings…', () => this.openPreferences());
    }

    // The clipboard is read only here, on the click, and goes nowhere but to pangaea-session.
    _typeClipboard(addr) {
        St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, async (_clip, text) => {
            let error = null;
            try {
                if (!text) error = 'there is no text in it';
                else error = JSON.parse((await this._proxy.TypeTextAsync(addr, text))[0]).error;
            } catch (e) { error = e.message; }
            if (error) Main.notify('Pangaea', `Clipboard not typed on ${this._hostName(addr)}: ${error}.`);
        });
    }

    async _setDelay(ms) {
        try {
            const [js] = await this._proxy.GetConfigAsync();
            const conf = JSON.parse(js);
            conf.dwell_ms = ms;
            await this._proxy.SetConfigAsync(JSON.stringify(conf));
        } catch (e) { log(`Pangaea: SetConfig: ${e}`); }
    }

    _updateMenu() {
        if (!this._indicator) return;
        const st = this._state;
        this._status.label.text = !st ? 'Pangaea is not running'
            : st.active ? `Using ${this._hostName(st.host)} (${SPOT_LABEL[st.active]} hotspot)` : 'Keyboard and trackpad: this machine';
        this._releaseItem.visible = !!st?.active;
        const access = st?.access ?? 'allowed';
        this._allowItem.visible = !!st && !st.active;
        this._allowItem.label.text = access === 'allowed' ? 'Ask for input sharing again'
            : access === 'asking' ? 'Show the input sharing dialog again' : 'Allow input sharing…';
        if (st && access !== 'allowed' && !st.active)
            this._status.label.text = access === 'asking'
                ? 'Input sharing: waiting for you to allow it in GNOME\'s dialog'
                : 'Input sharing not allowed: hotspots are off';
        const ms = st?.dwell_ms ?? 0;
        this._delayMenu.label.text = `Hotspot delay: ${ms ? `${ms / 1000} s of pushing` : 'none'}`;
        for (const item of this._delayMenu.menu._getMenuItems())
            item.setOrnament(item._pangaeaMs === ms ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        this._spotSection.removeAll();
        const targets = st?.connected ?? [];
        this._typeMenu.visible = targets.length > 0 && !st.typing;
        this._stopTypingItem.visible = !!st?.typing;
        if (st?.typing) this._stopTypingItem.label.text = `Stop typing on ${this._hostName(st.typing)}`;
        const key = JSON.stringify(targets.map(a => [a, this._hostName(a)]));
        if (key !== this._typeKey) {           // rebuild only on a change: it may be open
            this._typeKey = key;
            this._typeMenu.menu.removeAll();
            for (const addr of targets)
                this._typeMenu.menu.addAction(this._hostName(addr), () => this._typeClipboard(addr));
        }
        if (!st) return;
        const connected = new Set((this._hosts ?? []).filter(h => h.connected).map(h => h.addr));
        for (const spot of SPOTS) {
            const addr = st.hotspots?.[spot];
            if (!addr) continue;
            const keys = this._settings.get_strv(`switch-${spot.toLowerCase()}`)[0] ?? '';
            const item = this._spotSection.addAction(
                `${SPOT_ARROW[spot]}  ${this._hostName(addr)}${connected.has(addr) ? '' : ' (not connected)'}    ${keys.replace(/[<>]/g, ' ').trim()}`,
                () => this._switchTo(spot));
            item.setOrnament(st.active === spot ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }
    }
}
