// The button with the live figures and the panel that opens from it. It sits among GNOME's icons: in the bar at the
// bottom, or in the top bar when there is none.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Card} from './drawing.js';
import {HIGH, Limit, WIDTH, drawLimits} from './limit.js';
import {HISTORY, PerformancePage, degrees, percent} from './performance.js';
import {Sensors} from './sensors.js';
import {SettingsPage} from './settings.js';
import {Sources} from './sources.js';

const CLOSED_INTERVAL = 2; // seconds
const OPEN_INTERVAL = 1;
const KEEP_PANEL = 30; // seconds a closed panel stays in memory
const FADE = 180; // ms

function setText(label, text) {
    if (label.text !== text)
        label.text = text;
}

export const PanelButton = GObject.registerClass(
class GlassbarPanelButton extends PanelMenu.Button {
    _init(settings) {
        super._init(0.5, 'Smooth');
        this._settings = settings;
        this._sensors = new Sensors();
        this._samples = [];
        this._sources = new Sources();
        this._pages = {};

        const box = new St.BoxLayout({style_class: 'gb-button'});
        const add = (styleClass, text) => {
            const label = new St.Label({style_class: styleClass, text, y_align: Clutter.ActorAlign.CENTER});
            box.add_child(label);
            return label;
        };
        add('gb-key', 'CPU');
        this._cpu = add('gb-number', '–');
        add('gb-key', 'RAM');
        this._ram = add('gb-number', '–');
        this._temp = add('gb-number gb-degrees', '–');
        this._claude = add('gb-key gb-claude', 'Claude');
        this._used = add('gb-number', '');
        this._limits = new Card(2.5, drawLimits, WIDTH);
        this._limits.y_align = Clutter.ActorAlign.CENTER;
        box.add_child(this._limits);
        this._limit = new Limit(() => this._showLimit());
        this._showLimit();
        this.add_child(box);

        // The panel is only built when it is opened.
        const open = this.menu.open.bind(this.menu);
        this.menu.open = animate => {
            this._prepare();
            open(animate);
        };
        this.menu.connect('open-state-changed', (_menu, isOpen) => isOpen ? this._onOpened() : this._onClosed());

        // The button follows the main screen by itself, but an open panel would stay behind.
        Main.layoutManager.connectObject('monitors-changed', () => this.menu.close(), this);

        // Unmapped while a window is fullscreen: nothing is read then.
        this.connect('notify::mapped', () => {
            if (this.mapped)
                this._tick();
            this._startTicking();
        });
    }

    fade(opacity, onComplete) {
        this.ease({opacity, duration: FADE, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onComplete});
    }

    // The bar has room for both limits of Claude and when they start again, the top bar only for one number.
    showDetails(isDetailed) {
        if (isDetailed !== this._isDetailed)
            this._dropPages(); // the panel has what the button has no room for
        this._isDetailed = isDetailed;
        this._showLimit();
    }

    // Only there once Claude Code has said how much is used.
    _showLimit() {
        const {rows} = this._limit, used = this._limit.get('five_hour'), drawn = JSON.stringify(rows);
        this._limits.visible = !!this._isDetailed && rows.length > 0;
        this._used.visible = !this._isDetailed && !!used;
        this._claude.visible = this._limits.visible || this._used.visible;
        setText(this._used, used ? percent(used.percent) : '');
        this._used[used?.percent >= HIGH ? 'add_style_class_name' : 'remove_style_class_name']('gb-high');
        if (drawn !== this._drawn)
            this._limits.update(rows);
        this._drawn = drawn;
    }

    _startTicking() {
        this._sources.stop('tick');
        if (!this.mapped)
            return;
        this._sources.every('tick', this.menu.isOpen ? OPEN_INTERVAL : CLOSED_INTERVAL, () => {
            this._tick();
            return true;
        });
    }

    _tick() {
        const page = this.menu.isOpen ? this._pages[this._current] : null;
        const values = this._sensors.read(this._current === 'performance' && !!page);
        const now = GLib.get_monotonic_time() / 1e6;
        setText(this._cpu, percent(values.cpu));
        setText(this._ram, percent(100 * values.ram / values.ramTotal));
        setText(this._temp, degrees(values.cpuTemp));
        this._showLimit(); // the window may have ended

        if (now - (this._samples.at(-1)?.time ?? 0) >= 0.5)
            this._samples.push({time: now, cpu: values.cpu, gpu: values.gpu});
        // keep one older sample, so the line reaches the left edge
        while (this._samples.length > 1 && now - this._samples[1].time > HISTORY)
            this._samples.shift();

        page?.tick(values, this._samples, now);
    }

    _prepare() {
        this._sources.stop('drop');
        // a page that was kept comes back in a step of its own, not in the click
        Object.values(this._pages).forEach(page => page.actor.hide());
        if (this._cog)
            return;
        const item = new PopupMenu.PopupSwitchMenuItem('Smooth', true);
        // the switch is still handling its click, so let it finish before the button goes away
        item.connect('toggled', () => this._sources.soon('off', () => this._settings.set_boolean('enabled', false)));
        this._cog = new St.Button({
            style_class: 'gb-cog', can_focus: true, accessible_name: 'Cài đặt', y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'emblem-system-symbolic', icon_size: 16}),
        });
        this._cog.connect('clicked', () => this._select(this._current === 'settings' ? 'performance' : 'settings'));
        item.insert_child_above(this._cog, item.label);
        this.menu.addMenuItem(item);
    }

    // Closes the panel first, so that it is gone before an app starts.
    _run(action) {
        this.menu.close();
        this._sources.soon('run', action);
    }

    _select(name) {
        this._pages[this._current]?.stop(); // only the page that can be seen does any work
        this._open(name);
    }

    // The click only opens the frame. The page follows in small steps while the panel fades in from nothing.
    _open(name) {
        this._current = name;
        this._cog.checked = name === 'settings';
        this._sources.steps('fill', this._fill(name));
    }

    *_fill(name) {
        for (const [other, page] of Object.entries(this._pages))
            page.actor.visible = other === name;
        if (!this._pages[name]) {
            this._pages[name] = name === 'settings'
                ? new SettingsPage(this._settings, action => this._run(action))
                : new PerformancePage(this._sensors, this._isDetailed ? null : this._limit);
            this.menu.box.add_child(this._pages[name].actor);
            yield;
        }
        this._pages[name].start();
        yield;
        this._tick();
    }

    _onOpened() {
        this._startTicking();
        this._open('performance');
    }

    _onClosed() {
        this._sources.stop('fill');
        this._pages[this._current]?.stop();
        this._current = null;
        this._startTicking();
        this._sources.every('drop', KEEP_PANEL, () => {
            this._dropPages();
            this._cog = null;
            this.menu.removeAll();
            return false;
        });
    }

    _dropPages() {
        Object.values(this._pages).forEach(page => page.destroy());
        this._pages = {};
    }

    _onDestroy() {
        this.menu.close();
        // GNOME 46 never lets go of the menu of a removed button, which would keep all of this in memory
        this.menu.disconnectObject(Main.panel);
        this._dropPages();
        this._limit.destroy();
        this._sources.clear();
        super._onDestroy();
    }
});
