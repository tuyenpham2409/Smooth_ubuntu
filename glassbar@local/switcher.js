// Alt+Tab with large live previews. Keys, order and closing windows are GNOME's own; only the look is new.
// The previews are drawn from the windows themselves, so they take no memory, and nothing exists while it is closed.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {WindowSwitcherPopup} from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {SwitcherPopup} from 'resource:///org/gnome/shell/ui/switcherPopup.js';

import {Glass} from './glass.js';
import {label} from './widgets.js';

const BINDINGS = ['switch-windows', 'switch-windows-backward'];
const WIDTHS = [300, 260, 220, 180, 140, 110]; // px, of a preview; the first that lets every window fit
const SHAPE = 0.58; // height of a preview by its width
const FRAME = [28, 54]; // px that a card adds to that, across and down
const RADIUS = 24;
const APPEAR = 120; // ms

function preview(window, width, height) {
    const bin = new St.Bin({width, height});
    const actor = window.get_compositor_private(), frame = window.get_frame_rect(), buffer = window.get_buffer_rect();
    if (!actor || !frame.width || !frame.height)
        return bin;
    // without the shadow around the window, which would only make it smaller
    const scale = Math.min(1, width / frame.width, height / frame.height);
    bin.child = new Clutter.Actor({width: Math.round(frame.width * scale), height: Math.round(frame.height * scale), clip_to_allocation: true});
    bin.child.add_child(new Clutter.Clone({
        source: actor, x: (buffer.x - frame.x) * scale, y: (buffer.y - frame.y) * scale,
        width: buffer.width * scale, height: buffer.height * scale,
    }));
    return bin;
}

const Grid = GObject.registerClass({
    Signals: Object.fromEntries(['item-activated', 'item-entered', 'item-removed'].map(name => [name, {param_types: [GObject.TYPE_INT]}])),
}, class GlassbarWindowGrid extends St.Widget {
    _init(windows, wallpaper) {
        super._init({layout_manager: new Clutter.BinLayout()});
        this.add_child(new Glass(wallpaper, RADIUS));
        const rows = new St.BoxLayout({style_class: 'gb-windows', vertical: true});
        this.add_child(rows);

        const {width, height} = Main.layoutManager.primaryMonitor;
        const fit = size => {
            const columns = Math.min(windows.length, Math.max(1, Math.floor(width * 0.9 / (size + FRAME[0]))));
            return {size, columns, height: Math.ceil(windows.length / columns) * (size * SHAPE + FRAME[1])};
        };
        const {size, columns} = WIDTHS.map(fit).find(option => option.height < height * 0.85) ?? fit(WIDTHS.at(-1));
        this.columns = columns;
        this.items = windows.map(window => ({window, card: this._makeCard(window, size)}));
        for (let i = 0; i < windows.length; i += columns) {
            const row = new St.BoxLayout({style_class: 'gb-windows-row', x_align: Clutter.ActorAlign.CENTER});
            this.items.slice(i, i + columns).forEach(({card}) => row.add_child(card));
            rows.add_child(row);
        }
        windows.forEach(window => window.connectObject('unmanaged', () => this._remove(window), this));
        this.connect('destroy', () => this.items.forEach(({window}) => window.disconnectObject(this)));
    }

    highlight(index) {
        this.items.forEach(({card}, i) => (card.checked = i === index));
    }

    _makeCard(window, width) {
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        const title = label('', {text: window.get_title() ?? app?.get_name() ?? '', x_expand: true});
        const head = new St.BoxLayout({style_class: 'gb-line', width});
        head.add_child(app ? app.create_icon_texture(20) : new St.Icon({icon_name: 'application-x-executable', icon_size: 20}));
        head.add_child(title);
        const content = new St.BoxLayout({style_class: 'gb-section', vertical: true});
        content.add_child(head);
        content.add_child(preview(window, width, Math.round(width * SHAPE)));
        const card = new St.Button({
            style_class: 'gb-window', child: content, label_actor: title, button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO,
        });
        const place = () => this.items.findIndex(item => item.window === window);
        card.connect('clicked', (_card, button) => {
            if (button === Clutter.BUTTON_MIDDLE)
                window.delete(global.get_current_time());
            else
                this.emit('item-activated', place());
        });
        card.connect('motion-event', () => {
            if (!card.checked)
                this.emit('item-entered', place());
            return Clutter.EVENT_PROPAGATE;
        });
        return card;
    }

    _remove(window) {
        const index = this.items.findIndex(item => item.window === window);
        window.disconnectObject(this);
        this.items.splice(index, 1)[0].card.destroy();
        this.emit('item-removed', index);
    }
});

const Popup = GObject.registerClass(
class GlassbarSwitcherPopup extends WindowSwitcherPopup {
    _init(wallpaper) {
        SwitcherPopup.prototype._init.call(this); // not the one in between, which would build GNOME's own list
        this._settings = new Gio.Settings({schema_id: 'org.gnome.shell.window-switcher'});
        this._switcherList = new Grid(this._getWindowList(), wallpaper);
        this._items = this._switcherList.items;
    }

    _keyPressHandler(symbol, action) {
        const {columns} = this._switcherList, last = this._items.length - 1;
        if (symbol === Clutter.KEY_Down)
            this._select(Math.min(last, this._selectedIndex + columns));
        else if (symbol === Clutter.KEY_Up)
            this._select(Math.max(0, this._selectedIndex - columns));
        else
            return super._keyPressHandler(symbol, action);
        return Clutter.EVENT_STOP;
    }

    _showImmediately() {
        if (!this._initialDelayTimeoutId)
            return;
        super._showImmediately();
        this._switcherList.set({opacity: 0, scale_x: 0.96, scale_y: 0.96});
        this._switcherList.set_pivot_point(0.5, 0.5);
        this._switcherList.ease({opacity: 255, scale_x: 1, scale_y: 1, duration: APPEAR, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }
});

export class Switcher {
    constructor(wallpaper) {
        this._bind((_display, _window, binding) => {
            Main.wm._workspaceSwitcherPopup?.destroy(); // never both at once, as in GNOME
            const popup = this._popup = new Popup(wallpaper);
            popup.connect('destroy', () => (this._popup = null));
            if (!popup.show(binding.is_reversed(), binding.get_name(), binding.get_mask()))
                popup.destroy();
        });
    }

    destroy() {
        this._popup?.destroy();
        this._bind(Main.wm._startSwitcher.bind(Main.wm));
    }

    _bind(handler) {
        BINDINGS.forEach(name => Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, handler));
    }
}
