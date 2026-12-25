// The come-back control: shown while another machine has the keyboard and trackpad.
//  - a short message ("pill") at every switch: which machine, how to come back, Come back, ×
//  - then a small dot at the screen edge (or the message stays, or nothing: setting "back-button")
//  - drag either to move it; it snaps to the nearest edge and stays there next time
// Only touch reaches it: the trackpad and keyboard are driving the other machine. A tap on the dot
// opens the message, so a stray tap does nothing; Come back opens under the finger, so a double tap
// comes back.
import GLib from 'gi://GLib';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TARGET = 44;            // touch target; the visible dot is smaller (stylesheet)
const INSET = 8;
const PILL_S = 3, PILL_LEARNING_S = 8, PILL_REOPENED_S = 4, HIDDEN_NOTE_S = 2;
const LEARNED = 3;            // come back this often before the message gets short
const EASE = Clutter.AnimationMode.EASE_OUT_QUAD;
const KEY_NAMES = {LEFTCTRL: 'Ctrl', RIGHTCTRL: 'Ctrl', LEFTALT: 'Alt', RIGHTALT: 'Alt', LEFTMETA: 'Super',
    RIGHTMETA: 'Super', LEFTSHIFT: 'Shift', RIGHTSHIFT: 'Shift', ESC: 'Esc'};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

export class BackControl {
    // onRelease: come back; onSettled: the message is gone, only the resting form (if any) is left
    constructor(settings, onRelease, onSettled) {
        this._settings = settings;
        this._onRelease = onRelease;
        this._onSettled = onSettled;
        this._pill = this._dot = null;
        this._timer = 0;
        this._settings.connectObject('changed::back-button', () => this._modeChanged(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._place(), this);
    }

    destroy() {
        this.hide();
        this._settings.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
    }

    static hasTouch() {
        return Clutter.get_default_backend().get_default_seat().list_devices()
            .some(d => d.get_device_type() === Clutter.InputDeviceType.TOUCHSCREEN_DEVICE);
    }

    get _mode() { return this._settings.get_string('back-button'); }

    show(name, escape, shake) {
        this.hide();
        this._shown = true;
        this._name = name;
        this._keys = (escape ?? []).map(k => k.replace(/^KEY_/, '')).map(k => KEY_NAMES[k] ?? k).join('+');
        this._shake = shake;
        this._touch = this.constructor.hasTouch();
        this._showPill(this._settings.get_int('times-returned') < LEARNED ? PILL_LEARNING_S : PILL_S);
    }

    // returned: the user came back (not a disconnect): they know how
    hide(returned = false) {
        this._stopTimer();
        this._shown = false;
        const n = this._settings.get_int('times-returned');
        if (returned && n < LEARNED) this._settings.set_int('times-returned', n + 1);
        for (const a of [this._pill, this._dot]) this._fadeOut(a);
        this._pill = this._dot = null;
    }

    // ---------------------------------------------------------------- the two forms
    _showPill(seconds) {
        this._fadeOut(this._dot);
        this._pill?.destroy();
        this._dot = null;
        const pill = new St.BoxLayout({style_class: 'pangaea-pill', reactive: this._touch, opacity: 0});
        const text = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER,
            style_class: 'pangaea-pill-text'});
        text.add_child(new St.Label({text: `Keyboard is on ${this._name}`, style_class: 'pangaea-pill-title'}));
        text.add_child(new St.Label({style_class: 'pangaea-pill-hint',
            text: `${this._keys}${this._shake ? ' or shake the pointer' : ''} to come back`}));
        const parts = [text];
        if (this._touch) {
            const close = new St.Button({style_class: 'pangaea-pill-button', width: TARGET,
                accessible_name: 'Hide', child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 16})});
            close.connect('clicked', () => this._dismiss());
            const back = new St.Button({style_class: 'pangaea-pill-button pangaea-pill-back', label: 'Come back'});
            back.connect('clicked', () => this._onRelease());
            parts.push(close, back);   // Come back at the dot's end: under the finger that opened it
        }
        if (this._spot()[0] < 0.5) parts.reverse();
        for (const p of parts) pill.add_child(p);
        this._pill = pill;
        this._add(pill);
        pill.ease({opacity: 255, duration: 200, mode: EASE});
        this._after(seconds, () => this._settle());
    }

    // The message has been up long enough: go to the resting form.
    _settle() {
        this._onSettled();
        if (this._mode === 'full') return;
        this._fadeOut(this._pill);
        this._pill = null;
        if (this._mode === 'dot') this._showDot();
    }

    _showDot() {
        const dot = new St.Bin({style_class: 'pangaea-dot-target', reactive: this._touch, opacity: 0,
            width: TARGET, height: TARGET, accessible_name: `Keyboard is on ${this._name}`,
            child: new St.Bin({style_class: 'pangaea-dot', x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                child: new St.Icon({icon_name: 'input-keyboard-symbolic', icon_size: 16})})});
        const tap = new Clutter.ClickGesture();
        tap.connect('recognize', () => this._showPill(PILL_REOPENED_S));
        dot.add_action(tap);
        this._dot = dot;
        this._add(dot);
        dot.ease({opacity: 255, duration: 250, mode: EASE});
        this._after(1, () => this._dim());
    }

    _dim() {
        if (!St.Settings.get().high_contrast) this._dot?.ease({opacity: 128, duration: 400, mode: EASE});
    }

    _dismiss() {
        this._pill?.destroy();
        this._pill = new St.Label({style_class: 'pangaea-pill pangaea-pill-note', reactive: false,
            text: `Hidden. ${this._keys} brings you back`});
        this._add(this._pill);
        this._onSettled();
        this._after(HIDDEN_NOTE_S, () => { this._fadeOut(this._pill); this._pill = null; });
    }

    _modeChanged() {   // changed from the menu while another machine has the input
        if (!this._shown) return;
        if (this._mode === 'hide') { this._stopTimer(); this._settle(); this._fadeOut(this._dot); this._dot = null; }
        else this._showPill(PILL_S);
    }

    // ---------------------------------------------------------------- plumbing
    _add(actor) {
        Main.layoutManager.addTopChrome(actor);
        if (actor.reactive) this._makeDraggable(actor);
        actor.connect('notify::size', () => this._place());
        this._place();
    }

    _fadeOut(actor) {
        if (!actor) return;
        actor.reactive = false;
        actor.ease({opacity: 0, duration: 200, mode: EASE, onComplete: () => actor.destroy()});
    }

    _after(seconds, fn) {
        this._stopTimer();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, seconds * 1000, () => {
            this._timer = 0;
            fn();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopTimer() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
    }

    // ---------------------------------------------------------------- position
    // Remembered as fractions (0..1) of the free screen area, one of them 0 or 1 (an edge), so it
    // survives a change of resolution or scale. Default: bottom right.
    _spot() {
        const [x, y] = this._settings.get_value('back-button-position').deepUnpack();
        return [clamp(x, 0, 1), clamp(y, 0, 1)];
    }

    _dotOrigin([fx, fy] = this._spot()) {
        const m = Main.layoutManager.primaryMonitor;
        return [m.x + INSET + fx * (m.width - 2 * INSET - TARGET), m.y + INSET + fy * (m.height - 2 * INSET - TARGET)];
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || this._dragging) return;
        const [x, y] = this._dotOrigin();
        this._dot?.set_position(Math.round(x), Math.round(y));
        const p = this._pill;
        if (!p) return;
        const px = this._spot()[0] < 0.5 ? x : x + TARGET - p.width;   // grows away from the near side
        p.set_position(
            Math.round(clamp(px, m.x + INSET, m.x + m.width - INSET - p.width)),
            Math.round(clamp(y + (TARGET - p.height) / 2, m.y + INSET, m.y + m.height - INSET - p.height)));
    }

    _makeDraggable(actor) {
        const pan = new Clutter.PanGesture();
        pan.set_begin_threshold(10);
        let from = null;
        pan.connect('recognize', () => {
            this._dragging = true;
            this._stopTimer();
            from = [actor.x, actor.y];
            actor.remove_all_transitions();
            actor.opacity = 255;
        });
        pan.connect('pan-update', () => {
            if (!from) return;
            const a = pan.get_begin_centroid_abs(), b = pan.get_centroid_abs();
            const m = Main.layoutManager.primaryMonitor;
            actor.set_position(
                Math.round(clamp(from[0] + b.x - a.x, m.x, m.x + m.width - actor.width)),
                Math.round(clamp(from[1] + b.y - a.y, m.y, m.y + m.height - actor.height)));
        });
        const drop = () => {
            if (!from) return;
            from = null;
            this._dragging = false;
            this._snap(actor);
        };
        pan.connect('end', drop);
        pan.connect('cancel', drop);
        actor.add_action(pan);
    }

    // Let go: glide to the nearest edge and remember the place.
    _snap(actor) {
        const m = Main.layoutManager.primaryMonitor;
        const free = [m.width - 2 * INSET - actor.width, m.height - 2 * INSET - actor.height];
        const at = [clamp(actor.x - m.x - INSET, 0, free[0]), clamp(actor.y - m.y - INSET, 0, free[1])];
        const f = at.map((v, i) => free[i] > 0 ? v / free[i] : 1);
        const gaps = [at[0], free[0] - at[0], at[1], free[1] - at[1]];   // left, right, top, bottom
        const edge = gaps.indexOf(Math.min(...gaps));
        f[edge < 2 ? 0 : 1] = edge % 2;
        const old = [actor.x, actor.y];
        this._settings.set_value('back-button-position', new GLib.Variant('(dd)', f));
        this._place();
        const to = [actor.x, actor.y];
        actor.set_position(...old);
        actor.ease({x: to[0], y: to[1], duration: 200, mode: EASE, onComplete: () => this._place()});
        if (actor === this._dot) this._after(1, () => this._dim());
        else if (actor === this._pill) this._after(PILL_S, () => this._settle());
    }
}
