// The bar at the bottom of the main screen, in three pieces of glass: the apps, the music, and the figures of the
// machine and of Claude. It slides away under a window that needs the space and comes back when the pointer is pushed against
// the edge of the screen, or it keeps its space free of windows if that is chosen.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {getAppFavorites} from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {AppMenu} from 'resource:///org/gnome/shell/ui/appMenu.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import {PressureBarrier} from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PopupMenuManager} from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Glass} from './glass.js';
import {Media, SMALL} from './media.js';
import {Sources} from './sources.js';
import {TEXT} from './widgets.js';

const SIZES = [28, 32, 36, 40, 44, 48, 52, 56, 60, 64]; // px, of the icons, when there is room for them
const HEIGHT = 160; // px of screen the bar lives in; more than it ever needs
const AROUND = 10, ROW = 14; // px that a button takes besides its icon, and the row besides its buttons
const MARGIN = 32; // px that stay free on both sides of the bar together
const GAP = 8; // px between the pieces
const MUSIC = [170, 248]; // px, of the piece with the music; with less it is only the cover, before the icons give way
const SPARE = 24; // px that have to be free before the icons grow again, so that they do not go back and forth
const LIFT = 4; // px an icon rises under the pointer
const SLIDE = 110, MOVE = 200; // px, more than its height, and ms, coming and going
const PRESSURE = 100; // px of pushing against the edge, the same as for Ubuntu's dock
const LINGER = 300; // ms it stays after the pointer has left
const REVEAL = 1000; // ms it stays when the pointer never gets to it
const SETTLE = 150; // ms between two looks at where the windows are

const {EASE_OUT_QUAD, EASE_OUT_CUBIC, EASE_IN_CUBIC} = Clutter.AnimationMode;

const windowsOf = app => app.get_windows().filter(window => !window.skip_taskbar);

class Button {
    constructor(name, onClicked, onHover) {
        this._icon = null;
        this._dot = new St.Widget({style_class: 'gb-dot', opacity: 0, x_align: Clutter.ActorAlign.CENTER});
        this._face = new St.BoxLayout({vertical: true, style_class: 'gb-face'});
        this._face.add_child(this._dot);
        this.actor = new St.Button({
            style_class: 'gb-launcher', child: this._face, accessible_name: name,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO | St.ButtonMask.THREE,
        });
        this.actor.connect('clicked', (_actor, button) => onClicked(button));
        this.actor.connect('notify::hover', () => {
            this._icon?.ease({translation_y: this.actor.hover ? -LIFT : 0, duration: 120, mode: EASE_OUT_QUAD});
            onHover(this.actor.hover);
        });
    }

    resize(size) {
        if (size === this._size)
            return;
        this._size = size;
        this._icon?.destroy();
        this._icon = this.makeIcon(size);
        this._face.insert_child_at_index(this._icon, 0);
    }

    mark(running, focused) {
        if (running === this._running && focused === this.actor.checked)
            return;
        this._running = running;
        this.actor.checked = focused;
        this._dot.ease({opacity: running ? 255 : 0, width: focused ? 16 : 5, duration: MOVE, mode: EASE_OUT_QUAD});
    }

    // Grows into the row, or shrinks out of it, so that the others move aside instead of jumping.
    grow() {
        const [, width] = this.actor.get_preferred_width(-1);
        this.actor.set({width: 0, opacity: 0});
        this.actor.ease({width, opacity: 255, duration: MOVE, mode: EASE_OUT_CUBIC, onComplete: () => this.actor.set_width(-1)});
    }

    shrink() {
        this.actor.reactive = false;
        this.actor.ease({width: 0, opacity: 0, duration: MOVE, mode: EASE_OUT_CUBIC, onComplete: () => this.actor.destroy()});
    }

    hop() {
        this._icon.ease({
            translation_y: -LIFT * 3, duration: MOVE, mode: EASE_OUT_QUAD,
            onComplete: () => this._icon.ease({translation_y: 0, duration: MOVE * 2, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE}),
        });
    }
}

// Opens and closes GNOME's own list of apps, with its search.
class StartButton extends Button {
    constructor(bar) {
        super('Ứng dụng', () => {
            const {overview} = Main, {showAppsButton} = overview.dash;
            if (!overview.visible)
                overview.showApps();
            else if (showAppsButton.checked)
                overview.hide();
            else
                showAppsButton.checked = true;
        }, () => bar.point(null));
    }

    makeIcon(size) {
        const file = Gio.File.new_for_uri(GLib.Uri.resolve_relative(import.meta.url, 'start.svg', GLib.UriFlags.NONE));
        const inner = Math.round(size * 0.8), rest = size - inner;
        return new St.Icon({gicon: new Gio.FileIcon({file}), icon_size: inner,
            style: `padding: ${Math.floor(rest / 2)}px ${Math.ceil(rest / 2)}px ${Math.ceil(rest / 2)}px ${Math.floor(rest / 2)}px;`});
    }
}

class AppButton extends Button {
    constructor(app, bar) {
        super(app.get_name(), button => this._onClicked(button), hover => bar.point(hover ? this : null));
        this.app = app;
        this._bar = bar;
        this.actor._delegate = this;
        const drag = DND.makeDraggable(this.actor, {timeoutThreshold: 200});
        drag.connect('drag-begin', () => {
            bar.point(null);
            this.actor.opacity = 80;
        });
        drag.connect('drag-end', () => (this.actor.opacity = 255));
    }

    getDragActor() {
        return this.makeIcon(this._size);
    }

    getDragActorSource() {
        return this._icon;
    }

    makeIcon(size) {
        return this.app.create_icon_texture(size);
    }

    // Like Ubuntu's dock, but one click on the app in use puts its only window away.
    _onClicked(button) {
        const windows = windowsOf(this.app), [window] = windows;
        this._aim(windows);
        if (button === Clutter.BUTTON_SECONDARY) {
            this._bar.openMenu(this);
        } else if (button === Clutter.BUTTON_MIDDLE) {
            this.hop();
            this.app.open_new_window(-1);
        } else if (!window) {
            this.hop();
            this.app.activate();
        } else if (!this.actor.checked || window.minimized) {
            Main.activateWindow(window);
        } else if (windows.length === 1) {
            window.minimize();
        } else {
            this._bar.openMenu(this); // it lists the windows
        }
    }

    // where GNOME makes a window shrink to when it is minimized
    _aim(windows) {
        const [x, y] = this.actor.get_transformed_position(), [width, height] = this.actor.get_size();
        const rect = new Mtk.Rectangle({x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height)});
        windows.forEach(window => window.set_icon_geometry(rect));
    }
}

export class Bar {
    constructor(settings, wallpaper) {
        this._settings = settings;
        this._sources = new Sources();
        this._buttons = new Map(); // by app
        this._holds = new Set(); // reasons to stay although a window is in the way
        this._menus = new PopupMenuManager(this);
        this._covered = true; // until it is known better
        this._ready = this._shown = this._revealed = this._leaving = this._hasMusic = false;

        this._start = new StartButton(this);
        this._row = new St.BoxLayout({style_class: 'gb-bar'});
        this._row.add_child(this._start.actor);
        this._row._delegate = this; // apps can be dropped here
        this._wallpaper = wallpaper;
        this._pieces = new St.BoxLayout({style_class: 'gb-pieces'});
        this._addPiece(this._row, 0);
        this.figures = new St.BoxLayout({name: 'panel', style_class: 'gb-figures'}); // the name the themes style such a button by
        this._system = this._addPiece(this.figures, 1);
        // reaches down to the edge of the screen, so the pointer is on it there too
        this._zone = new St.Bin({
            style_class: 'gb-zone', child: this._pieces, reactive: true, track_hover: true, visible: false, translation_y: SLIDE,
            x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END,
        });
        const moved = () => this._sources.soon('space', () => {
            this._space.height = this._zone.height;
            this._wallpaper.pieces.forEach(glass => glass.settle());
            Main.panel.menuManager.activeMenu?.actor.queue_relayout(); // it hangs on an icon that has moved
            const count = this._buttons.size + 1, size = this._fit(count);
            if (this._ready && (size !== this._start._size || this._hasMusic && this._forMusic(count, size) !== this._media.width)) // the figures have grown
                this._sources.steps('apps', this._syncApps());
            this._look();
        });
        this._zone.connectObject(
            'notify::hover', () => this._linger(LINGER),
            'notify::allocation', moved,
            'scroll-event', (_actor, event) => Main.wm.handleWorkspaceScroll(event), this);
        // The size is only known once the icons have their style, so everything hangs on the lower edge instead.
        this._space = new Clutter.Actor({x_expand: true, y_expand: true, y_align: Clutter.ActorAlign.END});
        // cut off at the edge, where another screen may begin
        this.actor = new St.Widget({name: 'glassbar', layout_manager: new Clutter.BinLayout(), clip_to_allocation: true});
        this.actor.connect('notify::allocation', moved); // on another screen
        this.actor.add_child(this._space);
        this.actor.add_child(this._zone);
        Main.layoutManager.addChrome(this.actor, {trackFullscreen: true});
        this._reserve();
        Main.ctrlAltTabManager.addGroup(this.actor, 'Thanh đáy', 'view-app-grid-symbolic', {focusCallback: () => {
            this._reveal();
            this.actor.navigate_focus(null, St.DirectionType.TAB_FORWARD, false);
        }});

        this._label = new St.Label({style_class: 'dash-label', opacity: 0, visible: false});
        Main.layoutManager.addTopChrome(this._label);

        this._listen();
        this._sources.steps('apps', this._syncApps());
    }

    destroy() {
        this._holds = null;
        this._zone.disconnectObject(this);
        this._guard(false);
        this._menu?.destroy();
        this._media?.destroy();
        Main.ctrlAltTabManager.removeGroup(this.actor);
        [this._settings, getAppFavorites(), Shell.AppSystem.get_default(), Shell.WindowTracker.get_default(), Main.layoutManager,
            Main.overview, global.workspace_manager, global.display].forEach(source => source.disconnectObject(this));
        global.display.list_all_windows().forEach(window => window.disconnectObject(this));
        this._label.destroy();
        this.actor.destroy();
        this._sources.clear();
    }

    enter() {
        this._leaving = false;
        this._update();
    }

    // Goes out of sight, then calls back, unless enter() comes first.
    leave(done) {
        const isGone = !this._zone.visible;
        this._leaving = true;
        this._done = done;
        this._menu?.close();
        this._update();
        if (isGone)
            done();
    }

    // Shows the name of an app above its button.
    point(button) {
        if (!button || this._menu?.isOpen) {
            this._label.ease({opacity: 0, duration: 100, mode: EASE_OUT_QUAD, onComplete: () => this._label.hide()});
            return;
        }
        this._label.text = button.app.get_name();
        this._label.show();
        const {x: left, width: screen} = Main.layoutManager.primaryMonitor;
        const [x] = button.actor.get_transformed_position(), {width, height} = this._label;
        const middle = Math.round(x + button.actor.width / 2 - width / 2);
        this._label.set_position(Math.clamp(middle, left, left + screen - width), this._area().y - height - 8);
        this._label.ease({opacity: 255, duration: 100, mode: EASE_OUT_QUAD});
    }

    // An app dropped among the pinned ones is pinned there, one of them only moves.
    handleDragOver({app}) {
        return app instanceof Shell.App && !app.is_window_backed() && global.settings.is_writable('favorite-apps')
            ? DND.DragMotionResult.MOVE_DROP : DND.DragMotionResult.NO_DROP;
    }

    acceptDrop(source, _actor, x) {
        if (this.handleDragOver(source) === DND.DragMotionResult.NO_DROP)
            return false;
        const {app} = source, id = app.get_id(), favorites = getAppFavorites();
        const place = favorites.getFavorites().filter(other => {
            const actor = this._buttons.get(other)?.actor;
            return other !== app && actor && actor.x + actor.width / 2 < x;
        }).length;
        this._sources.soon('drop', () => { // the drag has to be over before the row changes
            if (favorites.isFavorite(id))
                favorites.moveFavoriteToPos(id, place);
            else
                favorites.addFavoriteAtPos(id, place);
        });
        return true;
    }

    // A piece of glass with something on it.
    _addPiece(child, index) {
        const actor = new St.Widget({layout_manager: new Clutter.BinLayout()});
        actor.add_child(new St.Widget({style_class: 'gb-shadow', x_expand: true, y_expand: true}));
        actor.add_child(new Glass(this._wallpaper));
        actor.add_child(child);
        this._pieces.insert_child_at_index(actor, index);
        return actor;
    }

    // Grows out of nothing between the others, and shrinks away again.
    _showMusic(hasMusic) {
        if (hasMusic === this._hasMusic)
            return;
        this._hasMusic = hasMusic;
        const actor = this._music;
        if (!actor || !this._shown) { // still being made, or nobody can see it
            actor?.set({visible: hasMusic, width: -1, opacity: 255});
        } else if (hasMusic) {
            actor.show();
            actor.width = -1;
            const [, width] = actor.get_preferred_width(-1);
            actor.set({width: 0, opacity: 0});
            actor.ease({width, opacity: 255, duration: MOVE, mode: EASE_OUT_CUBIC, onComplete: () => (actor.width = -1)});
        } else {
            actor.ease({width: 0, opacity: 0, duration: MOVE, mode: EASE_OUT_CUBIC, onComplete: () => actor.hide()});
        }
        this._sources.steps('apps', this._syncApps()); // there is more room for them now, or less
    }

    // GNOME's own menu for an app, made when it is asked for.
    openMenu(button) {
        this.point(null);
        this._menu?.destroy();
        const menu = this._menu = new AppMenu(button.actor, St.Side.BOTTOM, {favoritesSection: true, showSingleWindows: true});
        menu.setApp(button.app);
        menu.actor.add_style_class_name('gb-menu');
        menu.actor.hide();
        Main.uiGroup.add_child(menu.actor);
        this._menus.addMenu(menu);
        menu.connect('open-state-changed', (_menu, isOpen) => this._hold('menu', isOpen));
        menu.connect('menu-closed', () => this._sources.soon('menu', () => {
            menu.destroy();
            if (this._menu === menu)
                this._menu = null;
        }));
        menu.open(PopupAnimation.FULL);
    }

    _listen() {
        const apps = () => this._sources.steps('apps', this._syncApps());
        const look = () => this._look();
        this._settings.connectObject(
            'changed::bar-icon-size', apps,
            'changed::bar-autohide', () => {
                this._reserve();
                this._look();
            }, this);
        getAppFavorites().connectObject('changed', apps, this);
        Shell.AppSystem.get_default().connectObject('app-state-changed', apps, 'installed-changed', apps, this);
        Shell.WindowTracker.get_default().connectObject('notify::focus-app', apps, this);
        Main.layoutManager.connectObject('monitors-changed', () => {
            this._guard(false);
            apps();
        }, this);
        // it stays in the overview, where the space for windows is not needed
        Main.overview.connectObject('showing', () => this._update(), 'hidden', look, this);
        global.workspace_manager.connectObject('active-workspace-changed', look, this);
        global.display.connectObject('window-created', (_display, window) => this._watch(window), this);
        global.display.list_all_windows().forEach(window => this._watch(window));
    }

    _watch(window) {
        const look = () => this._look();
        window.connectObject('position-changed', look, 'size-changed', look, 'notify::minimized', look, 'workspace-changed', look,
            'unmanaged', () => {
                window.disconnectObject(this);
                this._look();
            }, this);
        this._look();
    }

    // Keeps the space of the bar free of windows, unless it steps aside for them.
    _reserve() {
        Main.layoutManager.untrackChrome(this._space);
        if (!this._settings.get_boolean('bar-autohide'))
            Main.layoutManager.trackChrome(this._space, {trackFullscreen: false, affectsStruts: true});
    }

    // A generator that brings the row in line with the pinned and the running apps, a button per step.
    *_syncApps() {
        if (!this._media) { // not in the constructor, which takes long enough as it is
            this._media = new Media(hasMusic => this._showMusic(hasMusic));
            this._music = this._addPiece(this._media.actor, 1);
            this._music.visible = this._hasMusic;
            yield;
        }
        const pinned = getAppFavorites().getFavorites();
        const running = Shell.AppSystem.get_default().get_running().filter(app => !pinned.includes(app) && windowsOf(app).length);
        const known = [...this._buttons.keys()].filter(app => running.includes(app)); // they keep their places
        const apps = [...pinned, ...known, ...running.filter(app => !known.includes(app))];

        for (const [app, button] of this._buttons) {
            if (!apps.includes(app)) {
                this._buttons.delete(app);
                button.shrink();
            }
        }
        const chosen = this._settings.get_int('bar-icon-size');
        this.figures.style = `font-size: ${TEXT(chosen).toFixed(3)}em;`;
        const size = this._fit(apps.length + 1);
        this._start.resize(size);
        this._media.resize(size, this._forMusic(apps.length + 1, size));
        yield;
        const focused = Shell.WindowTracker.get_default().focus_app;
        let before = this._start.actor;
        for (const app of apps) {
            let button = this._buttons.get(app);
            if (!button) {
                button = new AppButton(app, this);
                button.resize(size);
                this._buttons.set(app, button);
                this._row.insert_child_above(button.actor, before);
                if (this._shown)
                    button.grow();
                yield;
            }
            if (button._size !== size) {
                button.resize(size);
                yield;
            }
            let next = before.get_next_sibling();
            while (next && !next.reactive) // still shrinking, where it was
                next = next.get_next_sibling();
            if (next !== button.actor)
                this._row.set_child_above_sibling(button.actor, before);
            before = button.actor;
            button.mark(windowsOf(app).length > 0, app === focused);
        }
        this._ready = true;
        this._place();
    }

    // px that are left for the apps and the music
    _room() {
        const [, system] = this._system.get_preferred_width(-1);
        return (Main.layoutManager.primaryMonitor?.width ?? 0) - MARGIN - GAP - system;
    }

    // The largest icons up to the chosen size that leave room for every app.
    _fit(count) {
        const chosen = this._settings.get_int('bar-icon-size'), now = this._start._size;
        const room = this._room() - ROW, music = size => this._hasMusic ? SMALL(size) + GAP : 0;
        return SIZES.findLast(size => size <= chosen && count * (size + AROUND) + music(size) + (size > now ? SPARE : 0) <= room) ?? SIZES[0];
    }

    // px for the piece with the music, next to so many icons of that size
    _forMusic(count, size) {
        const room = Math.floor(this._room() - count * (size + AROUND) - ROW - GAP);
        return room < MUSIC[0] ? SMALL(size) : Math.min(room, MUSIC[1]);
    }

    _place() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor) // every screen is off
            return;
        this.actor.set_position(monitor.x, monitor.y + monitor.height - HEIGHT);
        this.actor.set_size(monitor.width, HEIGHT);
        this._look();
    }

    _hold(reason, on) {
        if (!this._holds) // the bar is gone already
            return;
        if (on)
            this._holds.add(reason);
        else
            this._holds.delete(reason);
        this._linger(LINGER);
    }

    // walked through with the keys
    _hasFocus() {
        const focus = global.stage.key_focus;
        return !!focus && this._zone.contains(focus);
    }

    // Lets go some time after the pointer has left, or right away if it is still there.
    _linger(ms) {
        if (this._zone.hover || this._holds.size || this._hasFocus()) {
            this._sources.stop('linger');
            this._revealed = true;
            this._update();
        } else {
            this._sources.after('linger', ms, () => {
                const source = Main.panel.menuManager.activeMenu?.sourceActor;
                if (source && this.figures.contains(source) || this._hasFocus()) { // our own panel is open
                    this._linger(ms);
                    return;
                }
                this._revealed = false;
                this._update();
            });
        }
    }

    // At once and without sliding, for keys that go to something in it.
    _reveal() {
        if (!this._ready || this._leaving || this._shown && !this._zone.get_transition('translation-y'))
            return;
        this._revealed = true;
        this._update();
        this._zone.remove_all_transitions();
        this._zone.translation_y = 0;
        this._linger(REVEAL);
    }

    // Windows send a signal for every pixel they are dragged, so the first one starts a pause.
    _look() {
        if (!this._sources.has('look')) {
            this._sources.after('look', SETTLE, () => {
                this._covered = this._settings.get_boolean('bar-autohide') && this._isCovered();
                this._update();
            });
        }
    }

    // Where the bar is, or will be when it comes back.
    _area() {
        const [, , width, height] = this._zone.get_preferred_size(), {x, y, width: screen} = this.actor;
        return new Mtk.Rectangle({
            x: Math.round(x + (screen - width) / 2), y: Math.round(y + HEIGHT - height), width: Math.round(width), height: Math.round(height),
        });
    }

    _isCovered() {
        const area = this._area();
        const workspace = global.workspace_manager.get_active_workspace();
        // the desktop icons are a window too, one that is not in the taskbar
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace).some(window =>
            !window.minimized && !window.skip_taskbar && window.showing_on_its_workspace() && window.get_frame_rect().overlap(area));
    }

    _update() {
        const show = this._ready && !this._leaving && (!this._covered || this._revealed || Main.overview.visible);
        this._guard(this._ready && !show && !this._leaving && this._covered);
        if (show !== this._shown) {
            this._shown = show;
            if (show)
                this._zone.show();
            else
                this.point(null);
            this._zone.ease({
                translation_y: show ? 0 : SLIDE, duration: MOVE, mode: show ? EASE_OUT_CUBIC : EASE_IN_CUBIC,
                onComplete: () => {
                    this._zone.visible = show;
                    if (this._leaving)
                        this._done();
                },
            });
        }
    }

    // Watches the lower edge while the bar is out of sight. One pixel above the edge, where Ubuntu's dock has a
    // barrier of its own that would take the pushes otherwise.
    _guard(on) {
        const monitor = Main.layoutManager.primaryMonitor;
        if (on === !!this._barrier || on && !monitor)
            return;
        if (!on) {
            this._pressure.destroy();
            this._barrier.destroy();
            this._pressure = this._barrier = null;
            return;
        }
        const y = monitor.y + monitor.height - 1;
        this._barrier = new Meta.Barrier({
            backend: global.backend, x1: monitor.x, x2: monitor.x + monitor.width, y1: y, y2: y,
            directions: Meta.BarrierDirection.NEGATIVE_Y,
        });
        this._pressure = new PressureBarrier(PRESSURE, 1000, Shell.ActionMode.NORMAL);
        this._pressure.addBarrier(this._barrier);
        // not at once: the barrier goes away with it, and it is still in use here
        this._pressure.connect('trigger', () => this._sources.soon('reveal', () => {
            if (Main.layoutManager.primaryMonitor?.inFullscreen)
                return;
            this._revealed = true;
            this._update();
            this._linger(REVEAL);
        }));
    }
}
