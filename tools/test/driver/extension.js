// Runs one test case against glassbar@local, writes the result and ends the session.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import System from 'system';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

const UUID = 'glassbar@local';
const env = GLib.getenv;
const now = () => GLib.get_monotonic_time() / 1000;
const sleep = ms => new Promise(done => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { done(); return false; }));
const read = path => { try { return new TextDecoder().decode(GLib.file_get_contents(path)[1]); } catch { return ''; } };
const lines = [];
const note = text => lines.push(`      ${text}`);
const check = (name, ok, detail = '') => lines.push(`${ok ? 'ok   ' : 'FAIL '} ${name}${detail === '' ? '' : `: ${detail}`}`);

const button = () => Main.panel.statusArea.glassbar ?? null;
const extension = () => Main.extensionManager.lookup(UUID).stateObj;
const settings = () => extension()._settings;
const isOn = () => !!button() && button().opacity === 255;
const uiChildren = () => Main.layoutManager.uiGroup.get_n_children();

// Every source the extension starts, so that leftovers show up.
const live = new Map();
let spent = []; // how long each of its callbacks held the main thread, in ms
function trackSources() {
    for (const name of ['timeout_add_seconds', 'idle_add', 'timeout_add']) {
        const original = GLib[name];
        GLib[name] = (...args) => {
            const mine = new Error().stack.includes(UUID);
            const callback = args.pop();
            let id = 0;
            id = original(...args, () => {
                const t = now(), again = callback();
                if (mine)
                    spent.push(now() - t);
                if (!again)
                    live.delete(id);
                return again;
            });
            if (mine)
                live.set(id, name);
            return id;
        };
    }
    const remove = GLib.source_remove;
    GLib.source_remove = id => { live.delete(id); return remove(id); };
}

let pointer, keyboard;
function devices() {
    const seat = Clutter.get_default_backend().get_default_seat();
    pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
}
async function click(actor) {
    const [x, y] = actor.get_transformed_position(), [w, h] = actor.get_transformed_size();
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x + w / 2, y + h / 2);
    await sleep(80);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    await sleep(30);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await sleep(600);
}
async function shortcut(symbol) {
    const key = (code, state) => keyboard.notify_keyval(GLib.get_monotonic_time(), code, state);
    key(Clutter.KEY_Super_L, 1); key(symbol, 1); key(symbol, 0); key(Clutter.KEY_Super_L, 0);
    await sleep(700);
}
const superG = () => shortcut(Clutter.KEY_g);
async function press(symbol) {
    keyboard.notify_keyval(GLib.get_monotonic_time(), symbol, 1);
    await sleep(15);
    keyboard.notify_keyval(GLib.get_monotonic_time(), symbol, 0);
    await sleep(45); // 60 ms a key is fast typing
}
async function shot(name) {
    if (!env('GB_SHOTS'))
        return;
    const stream = Gio.File.new_for_path(`${env('GB_SHOTS')}/${env('GB_CASE')}-${name}.png`).replace(null, false, 0, null);
    const screenshot = new Shell.Screenshot();
    await new Promise(done => screenshot.screenshot(false, stream, (o, r) => { o.screenshot_finish(r); stream.close(null); done(); }));
}
function setBattery(value) {
    Gio.DBus.system.call_sync('org.freedesktop.UPower', '/org/freedesktop/UPower', 'org.test.Power', 'Set',
        new GLib.Variant('(b)', [value]), null, 0, 1000, null);
}
function labels(actor) {
    const own = actor instanceof St.Label ? [actor.text] : [];
    return own.concat(...actor.get_children().map(labels));
}
// Every text the open panel has drawn.
function shown() {
    const strings = value => typeof value === 'string' ? [value]
        : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
    return Object.values(button()._pages.performance._cards).flatMap(card => strings(card.data));
}
// Longest time the main loop was held up while `action` played out.
async function stall(action, ms) {
    let last = now(), worst = 0;
    const id = GLib.timeout_add(GLib.PRIORITY_HIGH, 1, () => { const t = now(); worst = Math.max(worst, t - last); last = t; return true; });
    await sleep(100);
    worst = 0;
    const t = now();
    action();
    const direct = now() - t;
    await sleep(ms);
    GLib.source_remove(id);
    return {direct: +direct.toFixed(1), worst: +worst.toFixed(1)};
}
function cpuMs() {
    let total = 0;
    const dir = GLib.Dir.open('/proc/self/task', 0);
    for (let id = dir.read_name(); id !== null; id = dir.read_name())
        total += Number(read(`/proc/self/task/${id}/schedstat`).split(' ')[0]);
    dir.close();
    return total / 1e6;
}
function memory() {
    System.gc();
    const s = read('/proc/self/smaps_rollup');
    return (Number(/Private_Dirty:\s+(\d+)/.exec(s)[1]) + Number(/Private_Clean:\s+(\d+)/.exec(s)[1])) / 1024;
}
function gpuMemory() {
    const seen = new Set();
    let kib = 0;
    const dir = GLib.Dir.open('/proc/self/fdinfo', 0);
    for (let fd = dir.read_name(); fd !== null; fd = dir.read_name()) {
        const s = read(`/proc/self/fdinfo/${fd}`), id = /drm-client-id:\s*(\d+)/.exec(s)?.[1];
        if (!id || seen.has(id))
            continue;
        seen.add(id);
        for (const m of s.matchAll(/^drm-memory-(?:vram|gtt):\s*(\d+)/gm))
            kib += Number(m[1]);
    }
    dir.close();
    return kib / 1024;
}

const bar = () => extension()._bar;
// How far the picture in the glass is from the wallpaper it stands for, at worst, in px.
function glassOff() {
    const {x, y, width, height} = primary();
    return Math.max(...bar()._zone.child.get_children().filter(piece => piece.visible).map(piece => {
        const picture = piece.get_child_at_index(1)._picture, [left, top] = picture.get_transformed_position();
        return Math.max(Math.abs(left + picture.width / 2 - x - width / 2), Math.abs(top + picture.height / 2 - y - height / 2));
    }));
}
const barOn = () => !!bar()?._zone.visible && bar()._zone.translation_y === 0;
const launcher = id => [...bar()._buttons].find(([app]) => app.id.startsWith(id) || app.get_name() === id)?.[1];
const primary = () => Main.layoutManager.primaryMonitor;
// figures of Claude, as its own part would write them
const claude = (five = 23, seven = 16) => {
    const folder = `${GLib.get_user_state_dir()}/glassbar`, at = ms => new Date(Date.now() + ms).toISOString();
    GLib.mkdir_with_parents(folder, 0o700);
    GLib.file_set_contents(`${folder}/claude.json`, JSON.stringify({five_hour: {percent: five, resetsAt: at(9e6)}, seven_day: {percent: seven, resetsAt: at(3e8)}}));
};
const windowList = () => global.display.list_all_windows().filter(window => !window.skip_taskbar);
const named = title => windowList().find(window => window.get_title() === title);

// Starts a test program with these windows and waits until all of them are there.
async function openWindows(id, ...specs) {
    const count = windowList().length;
    const client = Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/windows.js`, id, ...specs], Gio.SubprocessFlags.STDERR_SILENCE);
    for (let i = 0; i < 60 && windowList().length < count + specs.length; i++)
        await sleep(100);
    await sleep(700);
    return client;
}
async function place(window, x, y, width, height) {
    window.move_resize_frame(false, primary().x + x, primary().y + y, width, height);
    await sleep(600);
}
async function point(x, y) {
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    await sleep(60);
}
// Pushes the pointer down against the lower edge, as a hand would.
async function pushDown(x = primary().x + primary().width / 2) {
    await point(x, primary().y + primary().height - 60);
    for (let i = 0; i < 40 && !barOn(); i++) {
        pointer.notify_relative_motion(GLib.get_monotonic_time(), 0, 12);
        await sleep(15);
    }
    await sleep(350);
}

const cases = {
    async topbar() {
        const {panel} = Main, {dateMenu, quickSettings} = panel.statusArea, {x, y, width, height} = primary();
        const work = () => Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const names = () => [panel._leftBox, panel._centerBox, panel._rightBox].map(box => box.get_children().map(({child}) => child?.accessible_name || child?.constructor.name).join(', ')).join(' | ');
        const own = () => panel.visible && panel.mapped && panel._rightBox.get_parent() === panel && panel._centerBox.contains(dateMenu) && panel._rightBox.contains(quickSettings)
            && dateMenu.mapped && quickSettings.mapped && work().y === y + panel.height && work().height === height - panel.height;
        const icons = names();
        check('the top bar is as GNOME made it, and windows end below it only', own() && !icons.includes('Smooth'), `${icons}; ${panel.height} px`);
        check('the figures are in the bar', bar().figures.contains(button()) && button().mapped && bar().figures.get_n_children() === 1);
        const opens = async (name, indicator, fits) => {
            const {box, isOpen} = indicator.menu, [left, top] = box.get_transformed_position();
            check(name, isOpen && left >= x && left + box.width <= x + width && fits(top, top + box.height), `${Math.round(left)},${Math.round(top)} ${Math.round(box.width)}×${Math.round(box.height)}`);
            await shot(name.replace(/\W+/g, '-').slice(0, 24));
            await press(Clutter.KEY_Escape);
            await sleep(400);
            check('and Escape closes it', !indicator.menu.isOpen);
        };
        const below = top => top >= y + panel.height && top < y + panel.height + 40;
        const above = (top, end) => top >= y + panel.height && end <= bar()._area().y + 6 && end > bar()._area().y - 40;
        for (const [name, indicator, fits] of [['settings open below the top bar', quickSettings, below], ['the calendar opens below the top bar', dateMenu, below], ['the panel opens above the bar', button(), above]]) {
            await click(indicator);
            await opens(name, indicator, fits);
        }
        const dark = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), was = dark.get_string('color-scheme');
        await shortcut(Clutter.KEY_s);
        await click(quickSettings._darkMode.quickSettingsItems[0]);
        check('the quick settings work', dark.get_string('color-scheme') !== was);
        dark.set_string('color-scheme', was);
        await press(Clutter.KEY_Escape);
        await sleep(400);

        Main.notify('Thông báo thử', 'Nội dung');
        await sleep(1200);
        const banner = Main.messageTray._banner, [bx, by] = banner?.get_transformed_position() ?? [-1, -1];
        check('notifications are shown', !!banner?.mapped && by >= y + panel.height && by < y + 200 && bx > x, `${Math.round(bx)},${Math.round(by)}`);
        Main.messageTray.getSources().forEach(source => source.destroy());
        await sleep(600);

        const client = await openWindows('org.test.One', 'Một:700x500');
        await place(named('Một'), 0, height - 700, width, 700);
        await point(x + 200, y + 200);
        for (const [name, key, indicator] of [['Super+S', Clutter.KEY_s, quickSettings], ['Super+V', Clutter.KEY_v, dateMenu]]) {
            await shortcut(key);
            check(`${name} works while the bar is away, and leaves it there`, !bar()._zone.visible && indicator.menu.isOpen);
            await press(Clutter.KEY_Escape);
            await sleep(400);
        }
        await pushDown();
        await click(button());
        await point(x + 200, y + 200);
        await sleep(1200);
        check('the bar stays while its panel is open', button().menu.isOpen && barOn());
        await press(Clutter.KEY_Escape);
        await sleep(1700);
        check('and goes after it', !bar()._zone.visible);
        await pushDown();
        await shortcut(Clutter.KEY_v);
        await point(x + 200, y + 600);
        await sleep(1700);
        check('the calendar of the top bar does not keep it', dateMenu.menu.isOpen && !bar()._zone.visible);
        await press(Clutter.KEY_Escape);
        client.force_exit();
        await sleep(1200);

        Main.sessionMode.pushMode('unlock-dialog');
        await sleep(600);
        check('locked: nothing of it is left', !button() && !extension()._bar && live.size === 0, [...live.values()].join());
        Main.sessionMode.popMode('unlock-dialog');
        await sleep(2000);
        check('unlocked: it is all back', barOn() && isOn() && bar().figures.contains(button()) && own() && names() === icons);

        settings().set_boolean('enabled', false); // at once: here the bar is gone within some 30 ms
        const leaving = !!button() && bar().figures.contains(button()) && button().opacity === 255;
        await sleep(700);
        check('switched off, the figures go down with the bar', leaving && !button() && !bar() && own() && names() === icons && live.size === 0, `${leaving}, ${[...live.values()].join()}`);
        settings().set_boolean('enabled', true);
        await sleep(1000);
        check('and back', barOn() && isOn() && bar().figures.contains(button()) && names() === icons);
        for (let i = 0; i < 7; i++) { // faster than it can go away
            settings().set_boolean('enabled', i % 2 === 1);
            await sleep(70);
        }
        settings().set_boolean('enabled', true);
        await sleep(1200);
        check('switched to and fro quickly it ends up whole', barOn() && isOn() && bar().figures.contains(button()) && names() === icons);
        const cover = await openWindows('org.test.Two', 'Hai:700x500');
        await place(named('Hai'), 0, height - 700, width, 700);
        await sleep(900);
        const hidden = !bar()._zone.visible;
        settings().set_boolean('enabled', false);
        await sleep(300);
        check('switched off while it is away, nothing is left', hidden && !button() && !bar() && live.size === 0);
        settings().set_boolean('enabled', true);
        await sleep(1000);
        settings().set_boolean('bar', false);
        await sleep(400);
        check('only the bar switched off while it is away, the figures move to the top bar', !bar() && isOn() && panel._leftBox.contains(button()) && button().mapped);
        settings().set_boolean('bar', true);
        cover.force_exit();
        await sleep(1500);
        check('and back into the bar', barOn() && isOn() && bar().figures.contains(button()) && names() === icons);

        // a mistake while the bar is being made, here on purpose
        settings().set_boolean('enabled', false);
        await sleep(700);
        const {addGroup} = Main.ctrlAltTabManager;
        Main.ctrlAltTabManager.addGroup = () => { throw new Error('on purpose'); };
        settings().set_boolean('enabled', true);
        await sleep(1000);
        Main.ctrlAltTabManager.addGroup = addGroup;
        check('when the bar cannot be made, the figures are in the top bar', !bar() && isOn() && panel._leftBox.contains(button()) && own());
    },
    async media() {
        const heard = [];
        const start = () => {
            const player = Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/mock-player.js`], Gio.SubprocessFlags.STDOUT_PIPE);
            const input = new Gio.DataInputStream({base_stream: player.get_stdout_pipe()});
            const listen = () => input.read_line_async(0, null, (o, r) => {
                const [line] = o.read_line_finish_utf8(r);
                if (line !== null) {
                    heard.push(line);
                    listen();
                }
            });
            listen();
            return player;
        };
        const piece = () => bar()._music, music = () => bar()._media, width = () => bar()._zone.child.width;
        const alone = width();
        check('without a player there is no piece for music', !piece().visible);
        let player = start();
        await sleep(2500);
        check('it comes with the player', piece().mapped && piece().opacity === 255 && piece().width === 248 && width() === alone + 248 + 8, `${piece().width} px`);
        check('the glass follows when the pieces move', glassOff() < 1, `${glassOff().toFixed(1)} px off`);
        check('it shows what is playing', music()._title.text === 'Bài hát thử' && music()._artist.text === 'Ca sĩ A, Ca sĩ B', `${music()._title.text} – ${music()._artist.text}`);
        check('a cover on this machine is shown', music()._cover.visible && !music()._icon.visible);
        const heights = new Set();
        for (let i = 0; i < 8; i++) {
            await sleep(150);
            heights.add(music()._wave.get_child_at_index(1).scale_y.toFixed(3));
        }
        check('the wave moves', heights.size > 5 && [...heights].every(value => value >= 0.2 && value <= 1.01), [...heights].join(' '));
        await shot('playing');

        const [px, py] = piece().get_transformed_position(), space = width();
        await point(px + 60, py + 28);
        await sleep(300);
        check('under the pointer there are keys, and nothing moves', music()._keys.mapped && !music()._wave.visible && width() === space);
        await shot('keys');
        await click(music()._play);
        check('pause works', heard.includes('PlayPause') && music()._play.child.icon_name === 'media-playback-start-symbolic');
        check('and the wave rests', !music()._sources.has('beat'));
        await click(music()._next);
        check('next works', heard.includes('Next') && music()._title.text === 'Bài kế tiếp', music()._title.text);
        check('a cover on the web is not fetched', !music()._cover.visible && music()._icon.visible);
        check('previous is locked when the player cannot do it', !music()._previous.reactive);
        await click(music()._title);
        check('a click on the title shows the player', heard.includes('Raise'));
        await point(primary().x + 100, primary().y + 100);
        await click(music()._play);
        await sleep(300);
        await point(primary().x + 100, primary().y + 100);
        const client = Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/fullscreen.js`], Gio.SubprocessFlags.STDERR_SILENCE);
        for (let i = 0; i < 50 && !primary().inFullscreen; i++)
            await sleep(200);
        await sleep(500);
        check('the wave rests behind a fullscreen window', music().playing && !music()._sources.has('beat'));
        client.force_exit();
        await sleep(1500);
        check('and goes on afterwards', music()._sources.has('beat'));

        player.force_exit();
        await sleep(1500);
        check('it goes with the player', !piece().visible && width() === alone && !music()._sources.has('beat'));
        player = start();
        await sleep(1500);
        settings().set_boolean('enabled', false);
        await sleep(700);
        check('switched off nothing listens any more', !bar() && live.size === 0);
        settings().set_boolean('enabled', true);
        await sleep(1200);
        check('switched on while music plays', piece().mapped && music().playing && music()._cover.visible && piece().width === 248);
        player.force_exit();
        await sleep(1000);
    },
    async bar() {
        const {width, height, x, y} = primary();
        const pinned = global.settings.get_strv('favorite-apps').length;
        await sleep(500);
        check('the bar is there after login', barOn());
        const [left, top] = bar()._zone.get_transformed_position(), [w, h] = bar()._zone.get_size();
        check('it is in the middle of the lower edge', Math.abs(left + w / 2 - (x + width / 2)) <= 1 && Math.abs(top + h - (y + height)) < 1, `${w}×${h} px`);
        check('it is as high as it should be right after the login', h === 91 && bar()._start._size === 56);
        check('it holds Start and every pinned app', bar()._row.get_n_children() === pinned + 1, `${pinned} pinned`);
        const glasses = bar()._zone.child.get_children().filter(piece => piece.visible).map(piece => piece.get_child_at_index(1));
        check('the glass knows its size', glasses.length === 2 && glasses.every(glass => {
            const [, tw, th] = glass._material.get_target_size();
            return tw === glass.width + 3 && th === glass.height + 3;
        }));
        await point(x + width / 2, y + 300);
        check('the glass shows the wallpaper where it is', glassOff() < 1, `${glassOff().toFixed(1)} px off`);
        await shot('empty');
        // white text on the clearest glass, over the brightest wallpaper there can be
        const paper = new Gio.Settings({schema_id: 'org.gnome.desktop.background'}), was = ['picture-uri', 'picture-uri-dark'].map(key => [key, paper.get_string(key)]);
        const white = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 160, 90), file = `${GLib.get_user_cache_dir()}/white.png`;
        white.fill(0xffffffff);
        white.savev(file, 'png', [], []);
        was.forEach(([key]) => paper.set_string(key, `file://${file}`));
        await sleep(1500);
        const [gx, gy] = bar()._start.actor.get_transformed_position();
        const [, colour] = await new Promise(done => new Shell.Screenshot().pick_color(gx + 1, gy + bar()._start.actor.height / 2, (o, r) => done(o.pick_color_finish(r))));
        const light = [colour.red, colour.green, colour.blue].map(value => value / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        const contrast = 1.05 / (0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2] + 0.05);
        check('white text can be read over a white wallpaper', contrast >= 4.5 && contrast < 15, `${contrast.toFixed(1)}:1, glass ${colour.red},${colour.green},${colour.blue}`);
        await shot('white');
        was.forEach(([key, value]) => paper.set_string(key, value));
        await sleep(1000);
        const area = () => Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex).height;
        const below = Main.panel.height; // the top bar
        check('windows get all of the screen below the top bar', area() === height - below);
        const first = await openWindows('org.test.First', 'Đầu:700x500');
        named('Đầu').maximize(3);
        await sleep(900);
        const all = named('Đầu').get_frame_rect();
        check('a maximized window fills it, and the bar goes down', all.y === y + below && all.height === height - below && all.width === width && !bar()._zone.visible);
        await shot('filled');
        const places = [];
        const laters = bar()._zone.connect('notify::translation-y', zone => places.push(Math.round(zone.translation_y)));
        await pushDown();
        bar()._zone.disconnect(laters);
        check('it slides up from below the edge', barOn() && places.length > 1 && places[0] > h && places.at(-1) === 0, places.slice(0, 12).join(' '));
        await shot('up');
        await point(x + 50, y + 400);
        await sleep(1000);
        check('and down again', !bar()._zone.visible);
        first.force_exit();
        await sleep(1200);
        check('without a window it is there', barOn());
        settings().set_boolean('bar-autohide', false);
        await sleep(600);
        check('it keeps its own space', area() === height - below - h, `${height - area()} px`);
        const big = await openWindows('org.test.Big', 'To:700x500');
        named('To').maximize(3);
        await sleep(700);
        const top0 = named('To').get_frame_rect();
        check('a maximized window reaches from the top bar to the bar', barOn() && top0.y === y + below && top0.y + top0.height === y + height - h);
        await shot('maximized');
        big.force_exit();
        await sleep(1200);
        settings().set_boolean('bar-autohide', true);
        await sleep(500);
        const free = area();
        check('when it steps aside windows get all of the screen', free === height - below);

        const client = await openWindows('org.test.One', 'Một:700x500');
        const window = named('Một');
        await place(window, 300, 100, 700, 500);
        const one = launcher('Một') ?? [...bar()._buttons.values()].at(-1);
        check('a running app gets a button at the end', bar()._row.get_n_children() === pinned + 2 && one.actor.checked && one._running);
        check('the bar stays when no window is in the way', barOn());
        const button1 = one.actor;
        const [bx, by] = button1.get_transformed_position();
        await point(bx + button1.width / 2, by + 30);
        await sleep(300);
        check('its name is shown above it', bar()._label.visible && bar()._label.text === one.app.get_name() && bar()._label.y + bar()._label.height <= by, bar()._label.text);
        await shot('hover');

        await point(x + 50, y + 400);
        await place(window, 300, height - 520, width - 600, 500);
        check('it steps aside for a window', !bar()._zone.visible && !!bar()._barrier);
        await pushDown();
        check('pushing against the edge brings it back', barOn());
        await sleep(1500);
        check('it stays while the pointer is on it', barOn());
        await shot('over-window');
        await point(x + 50, y + 400);
        await sleep(800);
        check('and goes when the pointer leaves', !bar()._zone.visible);
        await pushDown(x + 30);
        const shownFar = barOn();
        await sleep(1700);
        check('the whole edge works, and it goes when it is not used', shownFar && !bar()._zone.visible);

        await pushDown();
        await click(button1);
        check('a click on the app in use minimizes its only window', window.minimized);
        await point(x + 50, y + 400);
        await sleep(800);
        check('then nothing is in the way', barOn() && !one.actor.checked && one._running);
        await click(button1);
        check('another click brings the window back', !window.minimized && window.has_focus());

        await pushDown();
        const [cx, cy] = button1.get_transformed_position();
        await point(cx + 30, cy + 30);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_SECONDARY, 1);
        await sleep(30);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_SECONDARY, 0);
        await sleep(600);
        const menu = bar()._menu;
        check('a right click opens the menu of the app', menu?.isOpen && labels(menu.actor).includes('Một'), menu ? labels(menu.actor).filter(t => t).join(' | ') : '');
        await shot('menu');
        await point(x + 50, y + 200);
        await sleep(800);
        check('the bar stays while the menu is open', barOn());
        await press(Clutter.KEY_Escape);
        await sleep(900);
        check('Escape closes it, and then the bar goes', !bar()._menu && !bar()._zone.visible);

        const second = await openWindows('org.test.Two', 'Hai:500x400', 'Ba:500x400');
        const two = [...bar()._buttons.values()].at(-1);
        check('two windows of one app share a button', bar()._row.get_n_children() === pinned + 3);
        await pushDown();
        await click(two.actor);
        check('a click on an app in use with more windows lists them', bar()._menu?.isOpen && ['Hai', 'Ba'].every(t => labels(bar()._menu.actor).includes(t)));
        await press(Clutter.KEY_Escape);
        // the first of two running apps goes: it shrinks where it is and the other one does not jump
        const order = () => bar()._row.get_children().map(actor => [...bar()._buttons.values()].findIndex(b => b.actor === actor));
        const three = await openWindows('org.test.Three', 'Bốn:400x300');
        second.force_exit();
        let middle = '';
        for (let i = 0; i < 100 && !middle; i++) {
            await sleep(4);
            const gone = bar()._row.get_children().findIndex(actor => !actor.reactive);
            if (gone > 0)
                middle = `${gone} of ${order().length - 1}`;
        }
        check('its button shrinks where it was', middle === `${pinned + 2} of ${pinned + 3}`, middle);
        await sleep(1200);
        three.force_exit();
        await sleep(1500);
        check('a closed app leaves the bar', bar()._row.get_n_children() === pinned + 2 && ![...bar()._buttons.values()].includes(two));
        await place(window, 300, 100, 700, 500);
        check('the bar is back when the window moves away', barOn());

        const launched = [], activate = Shell.App.prototype.activate;
        Shell.App.prototype.activate = function () { launched.push(this.id); };
        await click([...bar()._buttons.values()][0].actor);
        Shell.App.prototype.activate = activate;
        check('a click starts a pinned app', launched.join() === [...bar()._buttons.keys()][0].id, launched.join());

        await click(bar()._start.actor);
        await sleep(800);
        check('the Start button opens the list of apps, and the bar stays', Main.overview.visible && Main.overview.dash.showAppsButton.checked && barOn());
        await shot('apps');
        await click(bar()._start.actor);
        await sleep(800);
        check('another click closes it', !Main.overview.visible);

        // pinning by dragging: the end of a drag, as GNOME calls it
        const favourites = () => global.settings.get_strv('favorite-apps');
        const before = favourites(), drop = async (app, at) => {
            const accepted = bar().acceptDrop({app}, null, at);
            await sleep(500);
            return accepted;
        };
        const buttons = [...bar()._buttons.values()], third = buttons[2].actor;
        await drop(buttons[0].app, third.x + third.width / 2 + 4);
        check('a pinned app moves where it is dropped', favourites().join() === [before[1], before[2], before[0], ...before.slice(3)].join(), favourites().join(' '));
        check('and the bar follows', [...bar()._row.get_children()].indexOf(buttons[0].actor) === 3);
        const other = Shell.AppSystem.get_default().lookup_app('org.gnome.Calculator.desktop');
        await drop(other, 0);
        check('another app is pinned where it is dropped', favourites()[0] === other.id && bar()._row.get_child_at_index(1) === bar()._buttons.get(other)?.actor);
        check('a window without an app is not', !await drop(one.app, 0));
        global.settings.set_strv('favorite-apps', before);
        await sleep(500);
        const from = [...bar()._buttons.values()][0].actor, [fx, fy] = from.get_transformed_position();
        await point(fx + 20, fy + 20);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, 1);
        for (let i = 0; i < 12; i++) {
            pointer.notify_relative_motion(GLib.get_monotonic_time(), 13, 0);
            await sleep(20);
        }
        await shot('drag');
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, 0);
        await sleep(900);
        check('dragging with the pointer does the same', favourites()[2] === before[0] && favourites().length === before.length, favourites().join(' '));
        global.settings.set_strv('favorite-apps', before);
        await sleep(500);

        const panel = button().menu;
        await click(button());
        button()._select('settings');
        await sleep(500);
        const page = button()._pages.settings;
        await click(page._autohide);
        check('without stepping aside the bar keeps its own space', !settings().get_boolean('bar-autohide') && free - area() === Math.round(h), `${free - area()} px`);
        await click(page._sizes[0]);
        check('the icons get smaller', settings().get_int('bar-icon-size') === 36 && bar()._start._size === 36 && free - area() === h - 20, `${free - area()} px`);
        await click(page._glasses[0]);
        check('the glass gets darker', settings().get_int('glass') === 0 && extension()._wallpaper.look.dark[0] > 0.5);
        await shot('settings-changed');
        settings().set_boolean('bar', false);
        await sleep(600);
        check('without the bar the button is in the top bar', !bar() && isOn() && Main.panel.visible && Main.panel._leftBox.get_children().indexOf(button().container) === 1);
        await click(button());
        await sleep(400);
        const [tx, ty] = panel.box.get_transformed_position();
        check('its panel opens there', panel.isOpen && ty < 100 && tx < x + 500, `${Math.round(tx)},${Math.round(ty)}`);
        await shot('top');
        panel.close();
        settings().set_boolean('bar', true);
        await sleep(900);
        check('and it can be switched on again', barOn() && bar().figures.contains(button()));
        settings().set_int('glass', 2);
        window.maximize(3);
        await sleep(700);
        const frame = window.get_frame_rect();
        check('a maximized window ends above it', barOn() && frame.y + frame.height <= bar()._area().y);
        settings().set_boolean('bar-autohide', true);
        settings().set_int('bar-icon-size', 56);
        await sleep(900);
        check('and it steps aside again', !bar()._zone.visible && area() === free);
        window.unmaximize(3);
        await place(window, 300, 100, 700, 500);

        const actors = uiChildren();
        settings().set_boolean('bar', false);
        await sleep(500);
        check('switched off, nothing of the bar is left', !bar() && !extension()._original && uiChildren() === actors - 2 && isOn(), `${actors - uiChildren()} actors removed`);
        settings().set_boolean('bar', true);
        await sleep(900);
        check('and it comes back', barOn());

        Main.overview.show();
        await sleep(900);
        check('it stays in the overview', barOn());
        Main.overview.hide();
        await sleep(1200);
        check('and back after it', barOn());

        settings().set_int('bar-icon-size', 64);
        await sleep(900);
        const sizes = [12, 25, 30, 60].map(count => bar()._fit(count));
        settings().set_int('bar-icon-size', 56);
        await sleep(900);
        const chosen = [12, 25, 30, 60].map(count => bar()._fit(count));
        check('icons shrink when there are many apps', chosen[0] === 56 && sizes[0] === 64 && sizes[1] > sizes[2] && sizes[2] > sizes[3] && sizes[3] === 28, `${chosen.join(' ')}; ${sizes.join(' ')}`);
        client.force_exit();
        await sleep(1200);
        settings().set_boolean('enabled', false);
        await sleep(600);
        check('Smooth switched off removes everything', !bar() && !button() && !extension()._switcher && !extension()._wallpaper && live.size === 0, [...live.values()].join());
    },

    async switcher() {
        const alt = state => keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Alt_L, state);
        const popup = () => extension()._switcher?._popup;
        const shift = state => keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Shift_L, state);
        const titles = () => popup()._items.map(({window}) => window.get_title());
        const focus = () => global.display.focus_window?.get_title();
        const a = await openWindows('org.test.One', 'Tài liệu ôn thi:1200x800', 'Báo cáo:900x1000', 'Ghi chú có tên rất dài để xem chữ có bị cắt gọn gàng hay không:700x400');
        const b = await openWindows('org.test.Two', 'Trình duyệt:1600x900', 'Nhạc:500x500');
        const actors = uiChildren(), before = focus();
        alt(1);
        await press(Clutter.KEY_Tab);
        await sleep(400);
        check('Alt+Tab opens the large previews', popup()?.visible && popup().opacity === 255 && popup()._items.length === 5, titles().map(t => t.slice(0, 12)).join(', '));
        check('the window before this one is chosen', popup()._selectedIndex === 1 && titles()[0] === before);
        await shot('open');
        const target = titles()[1];
        alt(0);
        await sleep(500);
        check('letting go of Alt goes to it', focus() === target && !popup());
        check('nothing is left behind', uiChildren() === actors);
        alt(1);
        await press(Clutter.KEY_Tab);
        alt(0);
        await sleep(500);
        check('a quick Alt+Tab goes back', focus() === before && !popup());

        alt(1);
        await press(Clutter.KEY_Tab);
        shift(1);
        await press(Clutter.KEY_Tab);
        await press(Clutter.KEY_Tab);
        shift(0);
        check('Shift goes backwards', popup()._selectedIndex === 4);
        await press(Clutter.KEY_Left);
        check('the arrow keys work', popup()._selectedIndex === 3);
        const closed = titles()[3];
        await press(Clutter.KEY_w);
        await sleep(600);
        check('W closes the chosen window', popup()._items.length === 4 && !titles().includes(closed) && popup()._selectedIndex === 3);
        await sleep(600);
        const card = popup()._items[2].card, wanted = titles()[2];
        await click(card);
        check('a click chooses a window', focus() === wanted && !popup());
        alt(0);
        await sleep(200);
        alt(1);
        await press(Clutter.KEY_Tab);
        await press(Clutter.KEY_Escape);
        await sleep(300);
        check('Escape changes nothing', focus() === wanted && !popup());
        alt(0);

        named(titles_first())?.minimize();
        const more = await openWindows('org.test.Many', ...Array.from({length: 26}, (_, i) => `Cửa sổ ${i + 1}:640x480`));
        alt(1);
        await press(Clutter.KEY_Tab);
        await sleep(500);
        const [, , width, height] = [0, 0, ...popup()._switcherList.get_size()];
        check('30 windows fit on the screen', width <= primary().width && height <= primary().height && popup()._items.length === 30, `${Math.round(width)}×${Math.round(height)} px, ${popup()._switcherList.columns} a row`);
        await press(Clutter.KEY_Down);
        check('down goes to the next row', popup()._selectedIndex === 1 + popup()._switcherList.columns);
        await shot('many');
        await press(Clutter.KEY_Escape);
        alt(0);
        await sleep(300);

        const open = async () => {
            const times = [];
            for (let i = 0; i < 7; i++) {
                alt(1);
                const {worst} = await stall(() => press(Clutter.KEY_Tab), 500);
                times.push(worst);
                await press(Clutter.KEY_Escape);
                alt(0);
                await sleep(300);
            }
            return times.sort((p, q) => p - q);
        };
        more.force_exit();
        await sleep(1500);
        let freed = 0;
        const registry = new FinalizationRegistry(() => freed++);
        for (let i = 0; i < 40; i++) {
            alt(1);
            await press(Clutter.KEY_Tab);
            registry.register(popup()._switcherList, null);
            await press(Clutter.KEY_Escape);
            alt(0);
            await sleep(130);
        }
        for (let i = 0; i < 3; i++) {
            System.gc();
            await sleep(300);
        }
        check('closed switchers are freed', freed > 36, `${freed} of 40`);
        const mine = await open();
        settings().set_boolean('switcher', false);
        await sleep(300);
        const theirs = await open();
        note(`longest stall while it opens with 4 windows: ${mine[3]} ms, GNOME's own ${theirs[3]} ms (median of 7)`);
        alt(1);
        await press(Clutter.KEY_Tab);
        await sleep(300);
        const stock = Main.uiGroup.get_children().find(actor => actor.style_class?.includes('switcher-popup'));
        check("switched off, Alt+Tab is GNOME's own again", !!stock && !stock._switcherList.columns);
        await press(Clutter.KEY_Escape);
        alt(0);
        settings().set_boolean('switcher', true);
        await sleep(300);
        alt(1);
        await press(Clutter.KEY_Tab);
        await sleep(300);
        settings().set_boolean('enabled', false);
        await sleep(600);
        check('switching Smooth off closes it as well', !Main.uiGroup.get_children().some(actor => actor.style_class?.includes('switcher-popup')) && live.size === 0);
        alt(0);
        a.force_exit();
        b.force_exit();
    },

    async panel() {
        check('button appears after login', isOn());
        check('it is in the bar', bar().figures.contains(button()));
        await sleep(3000);
        note(`button: ${labels(button()).join(' ')}`);
        check('button shows real values', !labels(button()).includes('–'));

        const name = button()._claude, number = button()._used, details = button()._limits, folder = `${GLib.get_user_state_dir()}/glassbar`, HOUR = 3600e3;
        const limits = async content => {
            const file = Gio.File.new_for_path(`${folder}/claude.json`);
            if (content === null)
                file.delete(null);
            else
                GLib.file_set_contents(file.get_path(), typeof content === 'string' ? content : JSON.stringify(content));
            await sleep(500);
        };
        const windows = (five, seven, ends = Date.now() + 2 * HOUR) => ({
            five_hour: {percent: five, resetsAt: new Date(ends).toISOString()},
            seven_day: {percent: seven, resetsAt: new Date(Date.now() + 90 * HOUR).toISOString()},
        });
        check('nothing about Claude before its figures are there', !name.visible && !number.visible && !details.visible);
        const narrow = button().width;
        await limits(windows(23.5, 14));
        const clock = ms => GLib.DateTime.new_from_unix_local(ms / 1000).format('%H:%M'), wide = button().width;
        check('the limits of Claude show up by themselves', name.visible && details.mapped && !number.visible && wide > narrow, `${details.data.map(row => Object.values(row).join(' ')).join(', ')}; ${Math.round(wide - narrow)} px wider, ${Math.round(button().width)} in all`);
        check('with the time they start again, and the day when it is far', details.data[0].again === `làm mới ${clock(Date.now() + 2 * HOUR)}` && /^làm mới (T[2-7]|CN) \d\d:\d\d$/.test(details.data[1].again));
        const [, inBox] = [0, details.get_transformed_position()[0] + details.width <= button().get_transformed_position()[0] + button().width];
        check('they fit in their button', inBox && details.height <= button().height, `${details.width}×${details.height} in ${button().width}×${button().height}`);
        await shot('limits');
        await limits('{"five_hour": {"per');
        check('a file that is half written changes nothing', details.data[0].percent === 23.5);
        await limits(windows(81, 14));
        await shot('limits-high');
        check('it is in another colour when it runs out', number.text === '81%' && details.data[0].percent === 81 && number.get_theme_node().get_foreground_color().to_string() === '#ffb454ff', number.get_theme_node().get_foreground_color().to_string());
        await limits(windows(81, 14, Date.now() + 1500));
        await sleep(3600);
        check('it starts at 0 when the 5 hours are over', number.text === '0%' && details.data[0].percent === 0 && details.data[0].again === 'đã làm mới' && !number.has_style_class_name('gb-high'), number.text);
        await limits({five_hour: {percent: 37}});
        check('one limit alone is shown too', details.data.length === 1 && details.mapped && details.data[0].again === '');
        await shot('limits-one');
        await limits(null);
        check('it goes with the file', !name.visible && !details.visible && button().width === narrow);
        await limits(windows(37, 14));

        await click(button());
        check('a click opens the panel', button().menu.isOpen);
        await sleep(4500);
        const text = shown();
        note(text.join(' | '));
        check('every value is filled in', !text.some(t => t === '–' || /NaN|undefined|null/.test(t)));
        check('the panel does not repeat what is in the bar', !text.some(t => /Claude/.test(t)));
        await shot('open');
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, y] = button()._pages.performance.actor.get_transformed_position(), h = button()._pages.performance.actor.height;
        note(`panel height ${Math.round(h)} px, bottom at ${Math.round(y + h)} of ${area.y + area.height}`);
        check('the panel fits a 1080p screen', h < 1080 - 91 - 40 - 60 && y + h <= bar()._area().y);
        await click(button()._cog);
        check('the cog opens the settings', button()._cog.checked && button()._pages.settings.actor.visible && !button()._pages.performance.actor.visible);
        await shot('settings');
        await click(button()._cog);
        check('and goes back', !button()._cog.checked && !button()._pages.settings.actor.visible && button()._pages.performance.actor.visible);

        button().menu.close();
        await sleep(33000);
        check('a closed panel leaves memory after 30 s', !button()._cog && Object.keys(button()._pages).length === 0 && button().menu.box.get_n_children() === 0);

        await click(button());
        const row = button().menu._getMenuItems()[0];
        await click(row);
        check('the switch turns it off', !button() && !settings().get_boolean('enabled'));
        check('no timer is left', live.size === 0, [...live.values()].join());
        await superG();
        check('Super+G turns it on', isOn());
        await click(button());
        await superG();
        check('Super+G turns it off with the panel open', !button() && live.size === 0);

        const quick = Main.panel.statusArea.quickSettings.menu;
        quick.open();
        await sleep(600);
        const tile = extension()._tile.quickSettingsItems[0];
        check('the tile says it is off', !tile.checked && tile.subtitle === 'Đã tắt', tile.subtitle);
        await click(tile);
        check('the tile turns it on', isOn() && tile.checked);
        await shot('tile');
        quick.open();
        await sleep(400);
        await click(tile);
        check('and off again', !button() && !bar() && live.size === 0);
        quick.close();
    },

    // Times the main thread, which also draws every frame. Run it alone.
    async speed() {
        claude();
        const date = Main.panel.statusArea.dateMenu.menu;
        const reference = await stall(() => date.open(), 700);
        date.close();
        await sleep(500);
        note(`first opening of GNOME's calendar, for comparison: ${reference.direct} ms in the click, longest stall ${reference.worst} ms`);
        {
            const page = 'panel';
            const clicks = [], stalls = [];
            for (let i = 0; i < 9; i++) {
                const {direct, worst} = await stall(() => button().menu.open(), 500);
                clicks.push(direct);
                stalls.push(worst);
                button().menu.close();
                await sleep(400);
            }
            const first = clicks.shift();
            check(`${page}: the first opening is faster than the calendar`, first < reference.direct, `${first} ms`);
            clicks.sort((a, b) => a - b);
            check(`${page}: opening it again takes under 10 ms`, clicks[4] <= 10, `median ${clicks[4]}, longest ${clicks[7]} ms`);
            note(`longest stall while it opens, frames included: ${stalls.join(', ')} ms`);
        }
        button().menu.open();
        await sleep(500);
        const change = await stall(() => button()._select('settings'), 500), back = await stall(() => button()._select('performance'), 500);
        check('changing the page takes under 10 ms', Math.max(change.direct, back.direct) <= 10,
            `building the other page ${change.direct} (longest stall ${change.worst}), back ${back.direct} ms (${back.worst})`);
        button().menu.close();
        await sleep(500);

        // The bar, with the pinned apps of the user, from nothing
        const builds = [], ours = extension(), sync = ours._sync;
        ours._sync = function () { const t = now(); sync.call(this); spent.push(now() - t); };
        for (let i = 0; i < 6; i++) {
            settings().set_boolean('enabled', false);
            await sleep(500);
            spent = [];
            settings().set_boolean('enabled', true);
            await sleep(900);
            builds.push(Math.max(...spent));
        }
        delete ours._sync;
        check('switching it on: no step is over 10 ms', barOn() && Math.max(...builds) <= 10, builds.map(ms => ms.toFixed(1)).join(' '));
        settings().set_boolean('bar-autohide', true);
        const client = await openWindows('org.test.One', 'Một:700x500');
        spent = [];
        const looked = now();
        for (let i = 0; i < 120; i++) { // as when it is dragged about over the bar
            named('Một').move_frame(false, primary().x + 300 + 5 * i, primary().y + primary().height - 550 + (i % 40) * 2);
            await sleep(16);
        }
        const busy = spent.reduce((sum, ms) => sum + ms, 0) / (now() - looked) * 100;
        check('dragging a window over the bar costs next to nothing', busy < 1 && Math.max(...spent) <= 10, `${busy.toFixed(2)}% of the time, longest step ${Math.max(...spent).toFixed(1)} ms`);
        client.force_exit();
        await sleep(800);

        // GNOME's own garbage collection takes 20 to 60 ms every 10 s with or without the extension,
        // so the steps of the extension are timed one by one.
        button().menu.open();
        await sleep(1500);
        const steps = {read: [], draw: [], scan: []}, b = button();
        const timed = (object, method, key) => {
            const original = object[method];
            object[method] = function (...args) {
                const t = now(), result = original.apply(this, args);
                steps[key].push(now() - t);
                return result;
            };
        };
        timed(b, '_tick', 'read');
        for (const [object, method, key] of [[b._pages.performance, '_update', 'draw'], [b._pages.performance._scanner, 'scan', 'scan']]) {
            const original = object[method];
            object[method] = function (...args) { const steps = original.apply(this, args); timed(steps, 'next', key); return steps; };
        }
        await sleep(12000);
        const longest = Object.entries(steps).map(([key, times]) => [key, Math.max(...times)]);
        check('no step is over 10 ms while open', steps.draw.length > 9 && longest.every(([, ms]) => ms <= 10),
            longest.map(([key, ms]) => `${key} ${ms.toFixed(1)}`).join(', '));
    },

    async battery() {
        check('login on battery builds nothing', !button() && !bar() && Main.panel.visible && live.size === 0);
        const tile = extension()._tile.quickSettingsItems[0];
        check('the tile is locked', !tile.reactive && !tile.checked, tile.subtitle);
        await superG();
        check('Super+G does not turn it on', !button() && settings().get_boolean('enabled'));
        check('Super+G explains why', Main.osdWindowManager._osdWindows.some(w => w.visible));
        await shot('hint');
        const plugged = now();
        setBattery(false);
        await sleep(1000);
        check('it waits after plugging in', !button());
        while (!(isOn() && barOn()) && now() - plugged < 6000)
            await sleep(20);
        const back = now() - plugged; // GLib counts whole seconds, so 2 s can be nearly 3
        check('then it comes back', isOn() && barOn() && back > 1900 && back < 4000, `after ${(back / 1000).toFixed(1)} s, button ${isOn()}, bar ${barOn()}`);
        button().menu.open();
        await sleep(1500);
        const t = now();
        setBattery(true);
        while ((button() || bar()) && now() - t < 2000)
            await sleep(10);
        check('unplugging removes button, open panel and bar', !button() && !bar() && live.size === 0, `${Math.round(now() - t)} ms`);
        let built = 0;
        const add = Main.panel.addToStatusArea;
        Main.panel.addToStatusArea = function (...args) { built++; return add.apply(this, args); };
        for (let i = 0; i < 10; i++) {
            setBattery(i % 2 === 1);
            await sleep(150);
        }
        await sleep(400);
        check('a loose plug causes no rebuild', built === 0 && !button());
        delete Main.panel.addToStatusArea;
        setBattery(false);
        await sleep(3000);
        await superG();
        setBattery(true);
        await sleep(300);
        setBattery(false);
        await sleep(3000);
        check('switched off by hand stays off after plugging in', !button());
        await superG();
        check('and can be switched on again', isOn());

        // what the lock screen does, here with the panel left open
        const actors = uiChildren();
        button().menu.open();
        await sleep(400);
        Main.extensionManager.disableExtension(UUID);
        await sleep(400);
        check('disabling removes everything', !button() && live.size === 0 && uiChildren() < actors,
            `${actors - uiChildren()} top-level actors removed`);
        Main.extensionManager.enableExtension(UUID);
        await sleep(1500);
        check('enabling brings it back', isOn() && Main.extensionManager.lookup(UUID).state === 1);
        // called directly: GNOME's own handling of quick changes runs out of order
        const ours = extension();
        ours.disable();
        ours.enable();
        ours.disable();
        await sleep(1000);
        check('disabling before UPower answers leaves nothing', !button() && live.size === 0);
        ours.enable();
        await sleep(1000);
        check('and it still works afterwards', isOn());
    },




    async cycle() {
        const round = async count => {
            for (let i = 0; i < count; i++) {
                settings().set_boolean('enabled', false);
                await sleep(230);
                settings().set_boolean('enabled', true);
                await sleep(60);
                button().menu.open();
                await sleep(230);
            }
            button().menu.close();
            settings().set_boolean('enabled', false);
            await sleep(500);
        };
        await round(8);
        const actors = uiChildren();
        await round(12);
        check('nothing is left after 20 rounds', uiChildren() === actors && live.size === 0);

        // Many more rounds without the fades. RAM is too noisy to show a small leak,
        // so the buttons and pages that the garbage collector really frees are counted.
        const ours = extension(), samples = [], freed = {button: 0, page: 0, bar: 0, launcher: 0, media: 0}, rounds = 80;
        const registry = new FinalizationRegistry(kind => freed[kind]++);
        settings().set_boolean('enabled', true);
        await sleep(300);
        for (const part of ['_button', '_bar', '_original', '_switcher', '_wallpaper']) {
            ours[part].destroy();
            if (part !== '_original')
                ours[part] = null;
        }
        const quick = async count => {
            for (let i = 0; i < count; i++) {
                ours._original = new ours._original.constructor();
                [...ours._build(true)];
                await sleep(20); // nobody can open it before it has been drawn
                button().menu.open();
                await sleep(100);
                registry.register(button(), 'button');
                registry.register(Object.values(button()._pages)[0], 'page');
                registry.register(bar(), 'bar');
                registry.register([...bar()._buttons.values()][0].actor, 'launcher');
                registry.register(bar()._media, 'media');
                button().destroy();
                ours._button = null;
                for (const part of ['_bar', '_original', '_switcher', '_wallpaper']) {
                    ours[part].destroy();
                    if (part !== '_original')
                        ours[part] = null;
                }
                await sleep(5);
            }
        };
        for (let n = 0; n < 3; n++) {
            await quick(rounds);
            for (let i = 0; i < 3; i++) {
                System.gc();
                await sleep(300);
            }
            samples.push(memory());
        }
        note(`RAM after every ${rounds} rounds with the panel opened: ${samples.map(value => value.toFixed(1)).join(', ')} MB`);
        check('removed buttons, pages and bars are freed', Math.min(...Object.values(freed)) > 2.7 * rounds, // the last few may still wait for their turn
            `${Object.entries(freed).map(([kind, count]) => `${kind} ${count}`).join(', ')} of ${3 * rounds}`);
        check('no actor is left', uiChildren() === actors);
        check('no timer is left', live.size === 0);
        ours._original = null;
        for (let i = 0; i < 9; i++) {
            settings().set_boolean('enabled', i % 2 === 1);
            await sleep(50);
        }
        await sleep(400);
        check('fast switching ends in the last state (off)', !button() && !bar() && !ours._original);
        for (let i = 0; i < 9; i++) {
            settings().set_boolean('enabled', i % 2 === 0);
            await sleep(50);
        }
        await sleep(400);
        check('fast switching ends in the last state (on)', isOn() && !!bar() && !!ours._original);
        const full = await stall(() => settings().set_boolean('enabled', false), 400);
        const back = await stall(() => settings().set_boolean('enabled', true), 400);
        note(`turning off: longest stall ${full.worst} ms; turning on: ${back.worst} ms`);
    },

    async screens() {
        const reads = async ms => {
            const sensors = button()._sensors, original = sensors.read;
            let count = 0;
            sensors.read = function (...args) { count++; return original.apply(this, args); };
            await sleep(ms);
            delete sensors.read;
            return count;
        };
        check('it reads about every 2 s', Math.abs(await reads(6500) - 3) <= 1);

        const where = () => Main.layoutManager.monitors.findIndex(m => {
            const [x] = button().get_transformed_position();
            return x >= m.x && x < m.x + m.width;
        });
        button().menu.open();
        await sleep(500);
        await setPrimary(1);
        check('it moves to the new main screen', where() === 1 && Main.layoutManager.primaryIndex === 1);
        check('an open panel closes when the main screen changes', !button().menu.isOpen);
        button().menu.open();
        await sleep(800);
        const [x, y] = button()._pages.performance.actor.get_transformed_position(), m = Main.layoutManager.primaryMonitor;
        check('the panel opens there and fits', x >= m.x && y + button()._pages.performance.actor.height < m.y + m.height);
        await shot('second');
        button().menu.close();
        await setPrimary(0);
        check('and back again', where() === 0 && isOn());

        const barFits = () => {
            const {x, y, width, height} = primary(), [left, top] = bar()._zone.get_transformed_position(), [w, h] = bar()._zone.get_size();
            return barOn() && Math.abs(left + w / 2 - x - width / 2) <= 1 && Math.abs(top + h - y - height) < 1 && w <= width;
        };
        check('the bar is on the main screen', barFits());
        for (const [name, ...screens] of [['only the laptop is left when the cable is pulled out', 1], ['the cable is plugged in again', 0, 1], ['the laptop becomes the main screen', 1, 0], ['only the big screen', 0], ['both again', 0, 1]]) {
            button().menu.open();
            await setScreens(...screens);
            await sleep(400);
            check(`${name}: button and bar follow`, isOn() && where() === Main.layoutManager.primaryIndex && barFits() && glassOff() < 1 && !button().menu.isOpen,
                `glass ${glassOff().toFixed(1)} px off, ${primary().width}×${primary().height} at ${primary().x}`);
        }
        settings().set_boolean('bar-autohide', true);
        const cover = await openWindows('org.test.One', 'Một:700x500');
        await place(named('Một'), 0, primary().height - 500, primary().width, 500);
        const covered = !bar()._zone.visible;
        await setScreens(1);
        await place(named('Một'), 0, primary().height - 500, primary().width, 500);
        await pushDown();
        check('the edge works on the other screen after pulling the cable', covered && barOn());
        await point(primary().x + 50, primary().y + 100);
        await setScreens(0, 1);
        await pushDown();
        check('and on the big one afterwards', barOn());
        cover.force_exit();
        await sleep(1000);

        const client = Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/fullscreen.js`], Gio.SubprocessFlags.STDERR_SILENCE);
        for (let i = 0; i < 50 && !Main.layoutManager.primaryMonitor.inFullscreen; i++)
            await sleep(200);
        check('a window is fullscreen', Main.layoutManager.primaryMonitor.inFullscreen);
        await sleep(500);
        const hidden = await reads(5000);
        check('nothing is read behind a fullscreen window', hidden === 0, `${hidden} reads in 5 s`);
        await pushDown();
        check('the bar leaves it alone', !bar().actor.visible);
        settings().set_boolean('enabled', false);
        await sleep(400);
        check('it can be switched off there', !button());
        settings().set_boolean('enabled', true);
        await sleep(400);
        check('and on, still without reading', !!button() && live.size === 0);
        client.force_exit();
        await sleep(1500);
        check('reading resumes afterwards', isOn() && await reads(4500) >= 1);
    },

    async coexist() {
        const manager = Main.extensionManager;
        const broken = () => manager.getUuids().filter(id => manager.lookup(id).state === 3);
        note(`active: ${manager.getUuids().filter(id => manager.lookup(id).state === 1).join(', ')}`);
        check('no extension failed', broken().length === 0, broken().join());
        check('button appears with the real UPower', isOn());
        const docks = () => Main.uiGroup.get_children().filter(({name}) => name === 'dashtodockContainer');
        const box = actor => [...actor.get_transformed_position(), ...actor.get_transformed_size()].map(Math.round);
        check('the bar takes the place of the dock', barOn() && docks().length > 0 && docks().every(dock => !dock.visible), `${docks().length} dock, bar ${box(bar()._zone).join()}`);
        const {panel} = Main, {clipboardIndicator, quickSettings, dateMenu} = panel.statusArea;
        check('the icons of the other extensions stay in the top bar', panel.mapped && [clipboardIndicator, quickSettings, dateMenu].every(icon => panel.contains(icon) && icon.mapped));
        await shot('bar');
        // as many apps as on the real desktop, where some come from folders that are not here
        const pinned = global.settings.get_strv('favorite-apps'), more = ['org.gnome.Calculator', 'org.gnome.clocks', 'org.gnome.Settings', 'org.gnome.SystemMonitor', 'org.gnome.Logs', 'org.gnome.Characters', 'org.gnome.baobab', 'org.gnome.DiskUtility', 'org.gnome.Evince', 'yelp'].map(id => `${id}.desktop`);
        const known = pinned.filter(id => Shell.AppSystem.get_default().lookup_app(id));
        global.settings.set_strv('favorite-apps', [...known, ...more].slice(0, 11));
        claude();
        await setPrimary(1);
        const player = Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/mock-player.js`], Gio.SubprocessFlags.STDOUT_SILENCE);
        await sleep(2500);
        const group = bar()._zone.child, count = bar()._buttons.size + 1;
        check('on the laptop everything fits next to music, with large icons', bar()._start._size === 56 && group.width <= primary().width - 24,
            `${count} icons of ${bar()._start._size} px, pieces ${group.get_children().map(piece => Math.round(piece.width)).join(' + ')} = ${Math.round(group.width)} of ${primary().width}`);
        await shot('laptop-music');
        check('the title of the song has room as well', bar()._media._text.visible && bar()._media.width >= 170, `${bar()._media.width} px`);
        await click(button());
        await sleep(1500);
        const [, high] = button().menu.actor.get_transformed_position(), end = high + button().menu.actor.height;
        check('the panel fits between the two bars', button().menu.isOpen && high >= primary().y + panel.height && end <= bar()._area().y + 8, `${Math.round(high)} to ${Math.round(end)}, from ${primary().y + panel.height} to ${bar()._area().y}`);
        await shot('laptop-panel');
        button().menu.close();
        await sleep(400);
        // three more apps than are pinned
        global.settings.set_strv('favorite-apps', [...known, ...more.filter(id => !known.includes(id) && Shell.AppSystem.get_default().lookup_app(id))].slice(0, 14));
        await sleep(1200);
        check('with more apps the music gives way first', group.width <= primary().width - 24 && bar()._start._size === 56 && !bar()._media._text.visible, `${bar()._buttons.size + 1} icons of ${bar()._start._size} px, music ${bar()._media.width}, ${Math.round(group.width)} px`);
        const [mx, my] = bar()._media.actor.get_transformed_position();
        await point(mx + 40, my + 30);
        await sleep(500);
        check('with room for the cover only, the pointer gets the key to pause', !bar()._media._song.visible && bar()._media._play.mapped && !bar()._media._next.visible && Math.round(bar()._media.actor.width) === 82);
        await shot('laptop-more');
        await point(primary().x + 50, primary().y + 300);
        global.settings.set_strv('favorite-apps', [...known, ...more].slice(0, 11));
        await sleep(1200);
        player.force_exit();
        await sleep(1500);
        note(`without music: icons of ${bar()._start._size} px, ${Math.round(group.width)} px wide`);
        await shot('laptop');
        global.settings.set_strv('favorite-apps', pinned);
        await setPrimary(0);
        const mine = await openWindows('org.test.One', 'Một:700x500');
        await place(named('Một'), 0, primary().height - 700, primary().width, 700);
        check('it steps aside for a window', !bar()._zone.visible);
        await pushDown();
        check("pushing against the edge brings the bar, not the dock", barOn() && docks().every(dock => !dock.visible));
        await point(primary().x + 100, primary().y + 300);
        await sleep(900);
        Main.overview.show();
        await sleep(1200);
        check('the overview has the bar, not the dock', barOn() && docks().every(dock => !dock.visible));
        await shot('overview');
        Main.overview.hide();
        settings().set_boolean('bar-autohide', false); // it has to be there to be clicked
        await sleep(1200);
        await click(bar()._start.actor);
        await sleep(900);
        check('the Start button opens the list of apps', Main.overview.visible && Main.overview.dash.showAppsButton.checked && docks().every(dock => !dock.visible),
            `overview ${Main.overview.visible}, apps ${Main.overview.dash.showAppsButton.checked}, docks ${docks().map(dock => dock.visible)}`);
        await shot('apps');
        await click(bar()._start.actor);
        await sleep(900);
        check('and closes it', !Main.overview.visible && docks().every(dock => !dock.visible));
        Main.overview.show();
        await sleep(1200);
        await click(bar()._start.actor);
        await sleep(900);
        check('from the windows it goes to the apps', Main.overview.visible && Main.overview.dash.showAppsButton.checked);
        await press(Clutter.KEY_Escape);
        await press(Clutter.KEY_Escape);
        await sleep(1200);
        if (Main.overview.visible)
            Main.overview.hide();
        await sleep(600);
        const alt = state => keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Alt_L, state);
        alt(1);
        await press(Clutter.KEY_Tab);
        await sleep(400);
        check('Alt+Tab is ours next to Tiling Assistant', !!extension()._switcher._popup);
        await press(Clutter.KEY_Escape);
        alt(0);
        mine.force_exit();
        await sleep(1000);
        const dockSettings = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.dash-to-dock'});
        dockSettings.set_int('dash-max-icon-size', 48);
        dockSettings.set_boolean('multi-monitor', true);
        await sleep(1500);
        check('a dock that is made anew stays away too', docks().length === 2 && docks().every(dock => !dock.visible), `${docks().length} docks`);
        settings().set_boolean('bar', false);
        await sleep(1200);
        check('without the bar the dock is back', !bar() && docks().every(dock => dock.visible && dock.opacity === 255) && docks()[0]._slider.slide_x === 1);
        await shot('dock-back');
        settings().set_boolean('bar', true);
        await sleep(1200);
        check('and away again with it', barOn() && docks().every(dock => !dock.visible));
        await superG();
        await sleep(500);
        check('switching Smooth off brings the dock back', docks().every(dock => dock.visible));
        await superG();
        await sleep(1000);
        const ours = extension();
        ours._onBattery = true; // the power supply here is the real one, so this is only pretended
        ours._sync();
        await sleep(600);
        check('so does running on battery', !bar() && !button() && docks().every(dock => dock.visible));
        ours._onBattery = false;
        ours._sync();
        await sleep(1000);
        const hiddenAgain = docks().every(dock => !dock.visible);
        manager.disableExtension(UUID);
        for (let i = 0; i < 50 && manager.lookup(UUID).state !== 2; i++) // GNOME restarts the others first
            await sleep(100);
        await sleep(600);
        note(`disabled: state ${manager.lookup(UUID).state}`);
        check('and disabling the extension', hiddenAgain && docks().every(dock => dock.visible && dock.opacity === 255));
        Main.extensionManager.enableExtension(UUID);
        const enabled = async () => {
            for (let i = 0; i < 40 && !(manager.lookup(UUID).state === 1 && isOn() && barOn()); i++)
                await sleep(100);
            return manager.lookup(UUID).state === 1;
        };
        if (!await enabled()) { // GNOME 46 now and then misses it, right after the others were restarted; any extension
            note(`GNOME did not enable it, it takes it for enabled: ${manager._enabledExtensions.includes(UUID)}; asked once more`);
            manager.disableExtension(UUID);
            await sleep(1500);
            manager.enableExtension(UUID);
            await enabled();
        }
        note(`enabled: state ${manager.lookup(UUID).state} ${manager.lookup(UUID).error ?? ''}, on battery ${extension()._onBattery}, ready ${extension()._ready}, button ${!!button()}, bar ${!!bar()}`);
        check('enabled again the bar takes its place', barOn() && docks().every(dock => !dock.visible));
        await sleep(1500);
        await click(button());
        await sleep(4500);
        check('the panel opens', button().menu.isOpen);
        await shot('open');
        const style = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        style.set_string('color-scheme', 'default');
        style.set_string('gtk-theme', 'Yaru-blue');
        await sleep(1500);
        await shot('light');
        button().menu.close();
        await superG();
        check('Super+G works', !button());
        await superG();
        check('and back', isOn());
        check('still no extension failed', broken().length === 0);
    },

    async noanim() {
        check('animations are off', !St.Settings.get().enable_animations);
        check('button appears', isOn());
        await click(button());
        await click(button().menu._getMenuItems()[0]);
        check('the switch turns it off', !button() && live.size === 0);
        await superG();
        check('Super+G turns it on', isOn());
    },

    // One state per session. GNOME's garbage collection runs every 10 s, so the window has to be much longer.
    // The pictures of the README. Everything in them is made up: no file, program or figure of this machine.
    async photos() {
        claude(37, 12);
        const wave = (i, low, high, pace) => low + (high - low) * (0.5 + 0.5 * Math.sin(i / pace) * Math.cos(i / (pace * 2.7))), gib = 1024 ** 3, mib = 1024 ** 2;
        let beat = 0;
        const sensors = button()._sensors;
        sensors.read = () => {
            beat++;
            return {
                cpu: wave(beat, 12, 34, 3), cpuTemp: 54000, gpu: wave(beat, 4, 18, 4), gpuTemp: 49000, gpuClock: 700e6,
                cores: [18, 42, 25, 9, 31, 14], clocks: [2.1e6, 3.2e6, 2.4e6, 1.4e6, 2.8e6, 1.7e6],
                ram: 6.2 * gib, ramTotal: 15 * gib, swap: 0, swapTotal: 2 * gib, vram: 310 * mib, vramTotal: 512 * mib, gtt: 0.6 * gib, gttTotal: 7.5 * gib,
                down: 1.4e6, up: 90e3, diskRead: 220e3, diskWrite: 1.1e6, power: 6.4e6,
            };
        };
        sensors.readSlow = (_cancellable, done) => done({ssdTemp: 38000, fan: 2600, battery: 80, batteryStatus: 'Charging'});
        const player = Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/mock-player.js`], Gio.SubprocessFlags.STDOUT_SILENCE);
        await sleep(3500);
        await point(primary().x + 500, primary().y + 400);
        await sleep(2500);
        await shot('bar');

        const time = GLib.get_monotonic_time() / 1e6;
        button()._samples = Array.from({length: 62}, (_, i) => ({time: time - 61 + i, cpu: wave(i, 8, 52, 4), gpu: wave(i + 9, 3, 26, 5)}));
        button().menu.open();
        await sleep(500);
        const page = button()._pages.performance, update = page._updatePrograms;
        page._updatePrograms = () => update.call(page, {
            cpu: [['trình duyệt', 9.4], ['gnome-shell', 3.1], ['trình soạn thảo', 2.2], ['pipewire', 0.6]].map(([name, cpu]) => ({name, cpu})),
            memory: [['trình duyệt', 1.6 * gib], ['trình soạn thảo', 540 * mib], ['gnome-shell', 230 * mib], ['tệp', 95 * mib]].map(([name, memory]) => ({name, memory})),
        });
        page._updatePrograms();
        await sleep(3500);
        page._updatePrograms();
        await sleep(200);
        await shot('panel');
        const [x, y] = button().menu.actor.get_transformed_position(), [w, h] = button().menu.actor.get_transformed_size();
        note(`panel ${[x, y, w, h].map(Math.round).join(' ')}`);
        button().menu.close();
        await sleep(500);

        const folder = GLib.getenv('XDG_RUNTIME_DIR'), text = `${folder}/ghi-chu.md`;
        GLib.file_set_contents(text, '# Ghi chú\n\n- Ôn chương 3 và 4\n- Vẽ lại sơ đồ mạng\n- Đọc phần bộ nhớ đệm\n\n## Việc trong tuần\n\n1. Viết báo cáo\n2. Sửa bài thử\n3. Chuẩn bị phần trình bày\n');
        const picture = GLib.filename_from_uri(new Gio.Settings({schema_id: 'org.gnome.desktop.background'}).get_string('picture-uri'))[0];
        for (const command of [['eog', picture], ['gnome-characters'], ['gnome-text-editor', '--standalone', text], ['gnome-clocks']]) {
            const count = windowList().length;
            Gio.Subprocess.new(command, Gio.SubprocessFlags.STDERR_SILENCE | Gio.SubprocessFlags.STDOUT_SILENCE);
            for (let i = 0; i < 80 && windowList().length === count; i++)
                await sleep(100);
            await sleep(1500);
        }
        note(`windows: ${windowList().map(window => window.get_title()).join(' | ')}`);
        keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Alt_L, 1);
        await press(Clutter.KEY_Tab);
        await sleep(700);
        await shot('switcher');
        keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Alt_L, 0);
        await sleep(300);
        player.force_exit();
        check('the pictures are taken', true);
    },
    // Weeks of use in half an hour. "ours" and "plain" do the same things, "plain" without the extension;
    // in "still" nobody touches anything while music plays.
    async soak() {
        const kind = env('GB_CASE').split('-')[1], isOurs = kind !== 'plain', isBusy = kind !== 'still';
        const {dateMenu: {menu: date}, quickSettings: {menu: quick}} = Main.panel.statusArea;
        const alt = state => keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Alt_L, state);
        const play = () => Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/mock-player.js`], Gio.SubprocessFlags.STDOUT_SILENCE);
        const middle = () => point(primary().x + primary().width / 2, primary().y + primary().height / 2);
        const use = async (menu, ms) => {
            menu.open();
            await sleep(ms);
            menu.close();
            await sleep(400);
        };
        const back = async () => {
            for (let i = 0; i < 60 && isOurs && !(isOn() && barOn()); i++)
                await sleep(100);
        };
        claude();
        const config = settings();
        if (!isOurs)
            Main.extensionManager.disableExtension(UUID);
        await openWindows('org.test.One', 'Một:1200x800', 'Hai:900x700');
        if (!isBusy)
            play();
        const from = now(), end = from + Number(env('GB_MINUTES') ?? 30) * 60000;
        let round = 0, sampled = from, missing = 0;
        const sample = async () => {
            await middle();
            await back();
            if (isOurs && !(isOn() && barOn()))
                missing++;
            for (let i = 0; i < 3; i++) { // memory is given back after a clean-up and once something is drawn
                System.gc();
                await sleep(300);
            }
            await use(date, 600);
            await use(date, 600);
            await sleep(1500);
            let files = 0;
            const dir = GLib.Dir.open('/proc/self/fd', 0);
            while (dir.read_name() !== null)
                files++;
            dir.close();
            lines.push(`${kind} ${((now() - from) / 60000).toFixed(1)} ${memory().toFixed(1)} ${gpuMemory().toFixed(1)} ${uiChildren()} ${live.size} ${files} ${Math.max(0, ...spent).toFixed(1)} ${round}`);
            spent = []; // or the test itself would grow
            sampled = now();
            GLib.file_set_contents(env('GB_OUT'), `${lines.join('\n')}\n`);
        };
        await sample();
        while (now() < end) {
            if (!isBusy) {
                await sleep(20000);
                claude(++round % 100);
            } else {
                round++;
                await use(date, 700);
                await use(quick, 700);
                claude(round % 100, round % 60);
                if (isOurs)
                    await use(button().menu, 2500);
                const window = named(round % 2 ? 'Một' : 'Hai');
                window.activate(global.get_current_time());
                window.maximize(3);
                await sleep(700);
                await point(primary().x + primary().width / 2, primary().y + primary().height - 60);
                for (let i = 0; i < 30; i++) {
                    pointer.notify_relative_motion(GLib.get_monotonic_time(), 0, 12);
                    await sleep(15);
                }
                await sleep(500);
                await middle();
                await sleep(700);
                window.unmaximize(3);
                await sleep(500);
                await place(window, 200, 100, 900, 700);
                alt(1);
                await press(Clutter.KEY_Tab);
                await sleep(400);
                alt(0);
                await sleep(400);
                config.set_boolean('enabled', false);
                await sleep(900);
                config.set_boolean('enabled', true);
                await back();
                if (round % 3 === 0) {
                    setBattery(true);
                    await sleep(1200);
                    setBattery(false);
                    await sleep(2500);
                    await back();
                }
                if (round % 4 === 0) {
                    const player = play();
                    await sleep(5000);
                    player.force_exit();
                    await sleep(500);
                }
                if (round % 5 === 0) {
                    const more = await openWindows('org.test.Two', 'Ba:800x600', 'Bốn:500x500');
                    more.force_exit();
                    await sleep(700);
                }
                if (round % 6 === 0) {
                    await setScreens(1);
                    await setScreens(0, 1);
                    await back();
                }
                if (round % 8 === 0) {
                    config.set_int('bar-icon-size', round % 16 ? 48 : 56);
                    config.set_int('glass', round % 16 ? 1 : 2);
                    await sleep(500);
                }
            }
            if (now() - sampled > 55000)
                await sample();
        }
        await sample();
        check('the bar was there at every sample', missing === 0, isOurs ? `${missing} times not` : 'without the extension');
    },
    async cost() {
        claude();
        const state = env('GB_CASE').split('-')[1];
        if (state === 'absent')
            Main.extensionManager.disableExtension(UUID);
        if (state === 'off')
            settings().set_boolean('enabled', false);
        if (state === 'toggled' || state === 'calendar') {
            // GNOME takes another buffer of a whole screen when something moves, so the bar coming and going is
            // compared with GNOME's calendar coming and going, without the extension
            const date = Main.panel.statusArea.dateMenu.menu, isOurs = state === 'toggled';
            Main.overview.hide();
            settings().set_boolean('enabled', false);
            if (!isOurs)
                Main.extensionManager.disableExtension(UUID);
            await sleep(6000);
            for (let i = 0; i < 12; i++) {
                if (isOurs)
                    settings().set_boolean('enabled', i % 2 === 0);
                else
                    date.toggle();
                await sleep(2000);
            }
            // how many buffers GNOME keeps goes by the last thing that moved, so that is the same for both
            const use = async () => {
                for (let i = 0; i < 4; i++) {
                    date.toggle();
                    await sleep(1000);
                }
                await sleep(3000);
            };
            await use();
            // textures wait for the garbage collector, which may take minutes when nothing happens: both are told
            const waiting = gpuMemory();
            for (let i = 0; i < 3; i++) {
                imports.system.gc();
                await sleep(700);
            }
            await use(); // the driver gives memory back only when something is drawn
            lines.push(`${state} 0 0 0 ${memory().toFixed(1)} ${gpuMemory().toFixed(1)} ${waiting.toFixed(1)}`);
            return;
        }
        if (state === 'open')
            button().menu.open();
        settings()?.set_boolean('bar-autohide', state !== 'videobar'); // over the video only when it is told to stay
        if (state === 'music')
            Gio.Subprocess.new(['gjs', '-m', `${env('GB_HOME')}/mock-player.js`], Gio.SubprocessFlags.STDOUT_SILENCE);
        if (state.startsWith('video')) { // something that moves all the time where the bar is
            const color = red => new Clutter.Color({red, green: 90, blue: 160, alpha: 255});
            const {x, y, width, height} = primary();
            const video = new Clutter.Actor({x: x + (width - 1280) / 2, y: y + height - 760, width: 1280, height: 760, background_color: color(0)});
            global.window_group.add_child(video);
            let step = 0;
            GLib.timeout_add(GLib.PRIORITY_HIGH, 16, () => { video.background_color = color(step = (step + 3) % 255); return true; });
            settings().set_boolean('enabled', state === 'videobar');
        }
        await sleep(12000);
        if (state === 'videobar')
            check('the bar is over the video', barOn());
        if (state === 'music')
            check('the wave is moving', bar()._media._sources.has('beat'));
        let frames = 0;
        global.stage.connect('after-paint', () => frames++);
        const windows = [];
        const power = [], number = path => Number(read(path)) / 1e6, battery = '/sys/class/power_supply/BAT0';
        for (let i = 0; i < 3; i++) {
            const cpu = cpuMs(), t = now();
            for (let k = 0; k < 5; k++) {
                await sleep(3000);
                if (env('GB_POWER')) // of the whole machine and of the chip, in W
                    power.push([number(`${battery}/current_now`) * number(`${battery}/voltage_now`), number(env('GB_POWER'))]);
            }
            windows.push(100 * (cpuMs() - cpu) / (now() - t));
        }
        if (env('GB_POWER'))
            lines.push(`power ${state} ${power.map(pair => pair.map(w => w.toFixed(2)).join('/')).join(' ')}`);
        lines.push(`${state} ${windows.map(w => w.toFixed(3)).join(' ')} ${memory().toFixed(1)} ${gpuMemory().toFixed(1)} ${frames}`);
    },
};

const titles_first = () => windowList()[0]?.get_title();

// `active` are the numbers of the screens that are plugged in, from left to right; the first one given is the main screen.
async function setScreens(...active) {
    const [serial, monitors] = (await call('GetCurrentState', null)).recursiveUnpack();
    let left = 0;
    const layout = [...active].sort().map(index => {
        const [[connector], modes] = monitors[index], x = left;
        left += modes[0][1];
        return [x, 0, 1, 0, index === active[0], [[connector, modes[0][0], {}]]];
    });
    await call('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [serial, 1, layout, {}]));
    await sleep(1500);
}

async function setPrimary(index) {
    const [serial, monitors] = (await call('GetCurrentState', null)).recursiveUnpack();
    await call('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [serial, 1,
        monitors.map(([[connector], modes], i) => [i ? 2560 : 0, 0, 1, 0, i === index, [[connector, modes[0][0], {}]]]), {}]));
    await sleep(1500);
}

function call(method, parameters) {
    return new Promise((done, fail) => Gio.DBus.session.call('org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
        'org.gnome.Mutter.DisplayConfig', method, parameters, null, 0, 5000, null,
        (bus, result) => { try { done(bus.call_finish(result)); } catch (e) { fail(e); } }));
}

export default class extends Extension {
    enable() {
        if (globalThis.gbTestStarted)
            return;
        globalThis.gbTestStarted = true;
        trackSources();
        this._run().catch(e => check('the test ran to its end', false, `${e}\n${e.stack}`)).finally(() => {
            GLib.file_set_contents(env('GB_OUT'), `${lines.join('\n')}\ndone\n`);
            global.context.terminate();
        });
    }

    async _run() {
        const name = env('GB_CASE');
        if (name !== 'noanim') {
            // a headless session switches animations off; put them back
            for (let i = 0; i < 5 && !St.Settings.get().enable_animations; i++)
                St.Settings.get().uninhibit_animations();
        }
        await sleep(4000);
        if (Main.overview.visible)
            Main.overview.hide();
        await sleep(1200);
        devices();
        await cases[name.split('-')[0]]();
    }

    disable() {}
}
