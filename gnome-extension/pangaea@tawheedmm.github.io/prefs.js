// Pangaea preferences: which paired machine each of the 8 hotspots controls, pointer speed, pairing.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Secret from 'gi://Secret?version=1';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SPOTS = ['NW', 'N', 'NE', 'W', 'E', 'SW', 'S', 'SE'];   // reading order of a 3x3 grid
// Unlock passwords live in GNOME Keyring (Secret Service), one item per machine; pangaea-session
// reads the same schema. Never stored in Pangaea's config, never logged.
const UNLOCK = new Secret.Schema('io.github.tawheedmm.Pangaea.Unlock', Secret.SchemaFlags.NONE,
    {host: Secret.SchemaAttributeType.STRING});
const LABEL = {N: 'Top edge', NE: 'Top-right corner', E: 'Right edge', SE: 'Bottom-right corner',
    S: 'Bottom edge', SW: 'Bottom-left corner', W: 'Left edge', NW: 'Top-left corner'};
const ARROW = {N: '↑', NE: '↗', E: '→', SE: '↘', S: '↓', SW: '↙', W: '←', NW: '↖'};

function call(method, args = null) {
    const r = Gio.DBus.session.call_sync('io.github.tawheedmm.Pangaea', '/io/github/tawheedmm/Pangaea', 'io.github.tawheedmm.Pangaea.Session',
        method, args, null, Gio.DBusCallFlags.NO_AUTO_START, 5000, null);
    return r.deepUnpack();
}

export default class PangaeaPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({title: 'Pangaea', icon_name: 'input-keyboard-symbolic'});
        window.add(page);

        let conf, hosts;
        try {
            conf = JSON.parse(call('GetConfig')[0]);
            hosts = JSON.parse(call('ListHosts')[0]);
            if (!Array.isArray(hosts)) hosts = [];
        } catch (e) {
            const g = new Adw.PreferencesGroup({title: 'Pangaea is not running',
                description: `Start it with: systemctl --user start pangaea-session\n${e.message}`});
            page.add(g);
            return;
        }
        const save = () => {
            try { call('SetConfig', new GLib.Variant('(s)', [JSON.stringify(conf)])); }
            catch (e) { log(`Pangaea prefs: ${e}`); }
        };

        // Input sharing: GNOME asks the user (portal dialog) before Pangaea may take the keyboard
        // and trackpad. The button opens that dialog on purpose, so it never appears unexplained.
        const accessGroup = new Adw.PreferencesGroup({title: 'Input sharing',
            description: 'Pangaea needs your permission to send this keyboard and trackpad to your other machines. GNOME asks once per login.'});
        page.add(accessGroup);
        const accessRow = new Adw.ActionRow({title: 'Allow input sharing'});
        const allowBtn = new Gtk.Button({label: 'Allow…', valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
        const okIcon = new Gtk.Image({icon_name: 'object-select-symbolic', valign: Gtk.Align.CENTER});
        accessRow.add_suffix(allowBtn);
        accessRow.add_suffix(okIcon);
        accessGroup.add(accessRow);
        const SUB = {
            'allowed': 'Allowed for this session',
            'asking': 'Answer the dialog GNOME is showing',
            'denied': 'Not allowed: hotspots are off until you allow it',
            'error': 'The request failed; try again',
            'not-requested': 'Not allowed yet: hotspots are off until you allow it',
        };
        const showAccess = access => {
            accessRow.subtitle = SUB[access] ?? access;
            allowBtn.visible = access !== 'allowed';
            okIcon.visible = access === 'allowed';
        };
        try { showAccess(JSON.parse(call('GetState')[0]).access ?? 'allowed'); } catch (_e) { showAccess('error'); }
        allowBtn.connect('clicked', () => {
            try { call('RequestAccess'); } catch (e) { log(`Pangaea prefs: RequestAccess: ${e}`); showAccess('error'); }
        });
        const sub = Gio.DBus.session.signal_subscribe('io.github.tawheedmm.Pangaea', 'io.github.tawheedmm.Pangaea.Session', 'StateChanged',
            '/io/github/tawheedmm/Pangaea', null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _n, params) => {
                try { showAccess(JSON.parse(params.deepUnpack()[0]).access); } catch (_e) { /* ignore */ }
            });
        window.connect('close-request', () => { Gio.DBus.session.signal_unsubscribe(sub); return false; });

        const spots = new Adw.PreferencesGroup({title: 'Hotspots',
            description: 'Push the pointer into a hotspot to use that machine. Ctrl+Alt+Esc, or the on-screen button, brings it back.'});
        page.add(spots);
        const choices = ['None', ...hosts.map(h => `${h.name}${h.connected ? '' : ' (not connected)'}`)];
        for (const spot of SPOTS) {
            const keys = settings.get_strv(`switch-${spot.toLowerCase()}`)[0] ?? '';
            const row = new Adw.ComboRow({title: `${ARROW[spot]}  ${LABEL[spot]}`,
                subtitle: keys ? `Shortcut: ${keys.replace(/</g, '').replace(/>/g, '+')}` : '',
                model: Gtk.StringList.new(choices)});
            const cur = hosts.findIndex(h => h.addr === conf.hotspots[spot]);
            row.selected = cur >= 0 ? cur + 1 : 0;
            row.connect('notify::selected', () => {
                conf.hotspots[spot] = row.selected > 0 ? hosts[row.selected - 1].addr : null;
                save();
            });
            spots.add(row);
        }

        const tuning = new Adw.PreferencesGroup({title: 'Feel'});
        page.add(tuning);
        const speed = new Adw.SpinRow({title: 'Pointer speed on other machines', subtitle: '1 = same distance as on this screen',
            adjustment: new Gtk.Adjustment({lower: 0.25, upper: 4, step_increment: 0.25, value: conf.pointer_speed ?? 1})});
        speed.digits = 2;
        speed.connect('notify::value', () => { conf.pointer_speed = speed.value; save(); });
        tuning.add(speed);
        const scroll = new Adw.SpinRow({title: 'Scroll distance per wheel step', subtitle: 'Smaller scrolls faster',
            adjustment: new Gtk.Adjustment({lower: 3, upper: 60, step_increment: 1, value: conf.scroll_px_per_step ?? 12})});
        scroll.connect('notify::value', () => { conf.scroll_px_per_step = scroll.value; save(); });
        tuning.add(scroll);
        const rev = new Adw.SwitchRow({title: 'Reverse scroll direction', subtitle: 'Flips scrolling on the other machines (both directions)',
            active: conf.reverse_scroll ?? false});
        rev.connect('notify::active', () => { conf.reverse_scroll = rev.active; save(); });
        tuning.add(rev);
        const corner = new Adw.SpinRow({title: 'Corner hotspot size', subtitle: 'Pixels along each edge',
            adjustment: new Gtk.Adjustment({lower: 20, upper: 300, step_increment: 10, value: conf.corner_px ?? 60})});
        corner.connect('notify::value', () => { conf.corner_px = corner.value; save(); });
        tuning.add(corner);
        const dwell = new Adw.SpinRow({title: 'Hotspot delay', subtitle: 'Milliseconds of pushing into a hotspot before it switches (0 = at once); resting there never switches',
            adjustment: new Gtk.Adjustment({lower: 0, upper: 3000, step_increment: 50, value: conf.dwell_ms ?? 500})});
        dwell.connect('notify::value', () => { conf.dwell_ms = dwell.value; save(); });
        tuning.add(dwell);
        const cue = new Adw.SpinRow({title: 'Hint delay', subtitle: 'Milliseconds the pointer must rest at a hotspot before its glow and name appear (pushing shows them at once)',
            adjustment: new Gtk.Adjustment({lower: 0, upper: 3000, step_increment: 100, value: conf.cue_ms ?? 700})});
        cue.connect('notify::value', () => { conf.cue_ms = cue.value; save(); });
        tuning.add(cue);
        const shake = new Adw.SwitchRow({title: 'Shake to come back', subtitle: 'Wiggle the pointer quickly left and right to bring the keyboard and trackpad back',
            active: conf.shake_escape ?? true});
        shake.connect('notify::active', () => { conf.shake_escape = shake.active; save(); });
        tuning.add(shake);
        const MODES = ['dot', 'full', 'hide'];
        const back = new Adw.ComboRow({title: 'While using another machine',
            model: Gtk.StringList.new(['Shrink to a dot', 'Keep the full message', 'Hide after a moment']),
            selected: Math.max(0, MODES.indexOf(settings.get_string('back-button')))});
        const backHint = () => {
            back.subtitle = MODES[back.selected] === 'hide'
                ? `The message still shows for a moment at each switch. After that there is nothing to tap over a fullscreen window: use ${
                    shake.active ? 'Ctrl+Alt+Esc or shake the pointer' : 'Ctrl+Alt+Esc (shake to come back is off)'}.`
                : 'Drag the dot or the message to move it. Ctrl+Alt+Esc always brings you back.';
        };
        back.connect('notify::selected', () => { settings.set_string('back-button', MODES[back.selected]); backHint(); });
        shake.connect('notify::active', backHint);
        backHint();
        tuning.add(back);
        const mac = new Adw.SwitchRow({title: 'Mac modifier keys', subtitle: 'Alt sends ⌘ Command, the Windows key sends ⌥ Option',
            active: conf.mac_modifiers ?? true});
        mac.connect('notify::active', () => { conf.mac_modifiers = mac.active; save(); });
        tuning.add(mac);

        const pair = new Adw.PreferencesGroup({title: 'Machines',
            description: 'Up to 7 machines can stay connected at once (a Bluetooth limit).'});
        page.add(pair);
        const pairRow = new Adw.ActionRow({title: 'Pair a new machine',
            subtitle: 'Then connect to this machine from the other one’s Bluetooth settings and confirm the code on both'});
        const btn = new Gtk.Button({label: 'Pair for 2 minutes', valign: Gtk.Align.CENTER});
        btn.connect('clicked', () => {
            try { call('Pair', new GLib.Variant('(u)', [120])); btn.label = 'Pairing open…'; }
            catch (e) { btn.label = 'Failed'; }
        });
        pairRow.add_suffix(btn);
        pair.add(pairRow);

        const unlock = new Adw.PreferencesGroup({title: 'Unlock with a double 3-finger tap',
            description: 'While you control a machine, two 3-finger taps in quick succession type its password and press Enter. ' +
                'Pangaea cannot see the other screen: use it only when the password prompt is in front. ' +
                'Passwords are kept in GNOME Keyring.'});
        page.add(unlock);
        for (const h of hosts) {
            const row = new Adw.PasswordEntryRow({title: `Password for ${h.name}`, show_apply_button: true});
            const clear = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER,
                tooltip_text: 'Remove the stored password', css_classes: ['flat']});
            const saved = () => {
                let has = false;
                try { has = Secret.password_lookup_sync(UNLOCK, {host: h.addr}, null) !== null; } catch (_e) { /* no keyring */ }
                clear.visible = has;
                row.title = has ? `Password for ${h.name} (saved)` : `Password for ${h.name}`;
            };
            row.connect('apply', () => {
                if (!row.text) return;
                try {
                    Secret.password_store_sync(UNLOCK, {host: h.addr}, Secret.COLLECTION_DEFAULT,
                        `Pangaea: unlock password for ${h.name}`, row.text, null);
                } catch (e) { log(`Pangaea prefs: storing password: ${e.message}`); }
                row.text = '';
                saved();
            });
            clear.connect('clicked', () => {
                try { Secret.password_clear_sync(UNLOCK, {host: h.addr}, null); } catch (_e) { /* ignore */ }
                saved();
            });
            row.add_suffix(clear);
            saved();
            unlock.add(row);
        }
    }
}
