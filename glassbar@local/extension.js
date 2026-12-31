// Decides when the button, the bar and the window switcher exist: switched on, on AC power, and the login has
// finished. Whenever they should not be visible they are destroyed, not hidden.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {Bar} from './bar.js';
import {Wallpaper} from './glass.js';
import {Original} from './original.js';
import {PanelButton} from './panelButton.js';
import {Sources} from './sources.js';
import {Switcher} from './switcher.js';

const ICON = 'power-profile-performance-symbolic';
const REPLUG_DELAY = 2; // seconds on AC before it comes back, so a loose plug does not make it flicker

const Tile = GObject.registerClass(
class GlassbarTile extends SystemIndicator {
    _init(onClicked) {
        super._init();
        this._toggle = new QuickToggle({title: 'Smooth', iconName: ICON});
        this._toggle.connect('clicked', onClicked);
        this.quickSettingsItems.push(this._toggle);
    }

    update(enabled, onAc) {
        this._toggle.set({
            checked: enabled && onAc,
            reactive: onAc,
            subtitle: onAc ? enabled ? 'Đang bật' : 'Đã tắt' : 'Tắt khi dùng pin',
        });
        if (onAc)
            this._toggle.remove_style_pseudo_class('insensitive');
        else
            this._toggle.add_style_pseudo_class('insensitive');
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});

export default class GlassbarExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._sources = new Sources();
        this._settings.connectObject(
            'changed::enabled', () => this._sync(),
            'changed::bar', () => this._sync(),
            'changed::switcher', () => this._sync(), this);

        this._tile = new Tile(() => this._toggle());
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._tile);

        Main.wm.addKeybinding('toggle-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._toggle());

        this._ready = !Main.layoutManager._startingUp;
        if (!this._ready) {
            Main.layoutManager.connectObject('startup-complete', () => {
                this._ready = true;
                this._sync();
            }, this);
        }

        this._onBattery = null; // unknown until UPower answers; nothing is built before that
        this._watchPower();
        this._sync();
    }

    disable() {
        this._cancellable.cancel();
        this._power?.disconnectObject(this);
        this._settings.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.wm.removeKeybinding('toggle-shortcut');
        this._clearReplug();
        this._sources.clear();
        [this._button, this._bar, this._original, this._tile, this._switcher, this._wallpaper].forEach(part => part?.destroy());
        this._cancellable = this._power = this._settings = this._button = this._tile = null;
        this._bar = this._original = this._switcher = this._wallpaper = this._sources = null;
    }

    _toggle() {
        if (this._onBattery === false) {
            this._settings.set_boolean('enabled', !this._settings.get_boolean('enabled'));
            return;
        }
        Main.osdWindowManager.show(Main.layoutManager.primaryIndex,
            new Gio.ThemedIcon({name: ICON}), 'Smooth chỉ chạy khi cắm sạc');
    }

    _watchPower() {
        this._cancellable = new Gio.Cancellable();
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null,
            'org.freedesktop.UPower', '/org/freedesktop/UPower', 'org.freedesktop.UPower',
            this._cancellable, (_source, result) => {
                try {
                    this._power = Gio.DBusProxy.new_for_bus_finish(result);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        logError(e, 'glassbar: UPower');
                    return;
                }
                this._power.connectObject('g-properties-changed', () => this._onPowerChanged(), this);
                this._onPowerChanged();
            });
    }

    // OnBattery, not the battery state: this machine reports "not charging" while plugged in.
    _onPowerChanged() {
        const onBattery = this._power.get_cached_property('OnBattery')?.unpack();
        if (onBattery === undefined)
            return;

        this._clearReplug();
        if (this._onBattery && !onBattery) {
            this._replugId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REPLUG_DELAY, () => {
                this._replugId = 0;
                this._onBattery = false;
                this._sync();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this._onBattery = onBattery;
            this._sync();
        }
    }

    _clearReplug() {
        if (this._replugId)
            GLib.source_remove(this._replugId);
        this._replugId = 0;
    }

    _sync() {
        const enabled = this._settings.get_boolean('enabled');
        const onAc = this._onBattery === false;
        const on = enabled && onAc && this._ready;
        const hasBar = enabled && onAc && this._settings.get_boolean('bar');
        this._tile.update(enabled, onAc);

        // The dock goes first, while the login is still under way, so that it does not flash up.
        if (hasBar) {
            this._original ??= new Original();
        } else {
            if (on && this._button)
                this._placeButton(null); // it stays when the bar goes
            this._hideBar();
        }
        if (!on || !this._settings.get_boolean('switcher')) {
            this._switcher?.destroy();
            this._switcher = null;
        }
        if (on) {
            this._sources.steps('build', this._build(hasBar));
        } else {
            this._sources.stop('build');
            this._hide();
        }
        this._dropGlass();
    }

    // A generator that makes what is missing, one part per step, so that no frame has to wait.
    *_build(hasBar) {
        if (!this._button) {
            this._button = new PanelButton(this._settings);
            this._button.opacity = 0;
            yield;
        }
        if (hasBar && !this._bar) {
            try {
                this._bar = new Bar(this._settings, this._glass());
            } catch (e) { // never leave the user without the dock
                logError(e, 'glassbar: bar');
                this._original.destroy();
                this._original = null;
            }
            yield;
        }
        this._placeButton(hasBar ? this._bar : null);
        yield;
        this._button.fade(255);
        if (hasBar)
            this._bar?.enter();
        if (this._settings.get_boolean('switcher'))
            this._switcher ??= new Switcher(this._glass());
    }

    // In the bar, or at the left end of the top bar when there is none.
    _placeButton(bar) {
        const {container} = this._button, {_leftBox: left} = Main.panel;
        if (!container.get_parent())
            Main.panel.addToStatusArea('glassbar', this._button, 1, 'left'); // in any case: GNOME looks after its menu then
        const box = bar?.figures ?? left;
        if (container.get_parent() !== box) {
            this._button.menu.close();
            container.get_parent().remove_child(container);
            box.insert_child_at_index(container, bar ? 0 : 1);
        }
        this._button.showDetails(!!bar);
    }

    _hideBar() {
        const done = () => {
            if (this._holdsButton())
                this._dropButton();
            this._bar?.destroy();
            this._original?.destroy();
            this._bar = this._original = null;
            this._dropGlass();
        };
        if (this._bar)
            this._bar.leave(done);
        else
            done();
    }

    // the picture of the wallpaper that the bar and the switcher share
    _glass() {
        return this._wallpaper ??= new Wallpaper(this._settings);
    }

    _dropGlass() {
        if (this._bar || this._switcher)
            return;
        this._wallpaper?.destroy();
        this._wallpaper = null;
    }

    _holdsButton() {
        return !!this._button && !!this._bar?.figures.contains(this._button);
    }

    _dropButton() {
        this._button?.destroy();
        this._button = null;
    }

    _hide() {
        if (!this._button?.container.get_parent()) { // not even in its place yet
            this._dropButton();
            return;
        }
        this._button.menu.close();
        if (!this._holdsButton()) // otherwise it goes away with the bar
            this._button.fade(0, () => this._dropButton());
    }
}
