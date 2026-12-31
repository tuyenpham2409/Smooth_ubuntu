// The page behind the cog: what the bar and Alt+Tab do.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Switch} from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {DIM, box, button, label, textButton} from './widgets.js';

const SIZES = [36, 44, 48, 56, 64]; // px, of the icons
const GLASS = ['Đậm', 'Vừa', 'Trong'];

// '<Super>g' as people write it
const keys = shortcut => shortcut.replace(/<(\w+)>/g, '$1+').replace(/\w$/, letter => letter.toUpperCase());

export class SettingsPage {
    // `run` closes the panel and then calls the action
    constructor(settings, run) {
        this._settings = settings;
        this._autohide = this._switch('bar-autohide', 'Tự hạ xuống khi có cửa sổ che', 'Đẩy chuột xuống mép dưới để gọi thanh ra');
        this._glasses = GLASS.map((name, i) => textButton(name, () => settings.set_int('glass', i)));
        this._sizes = SIZES.map(size => textButton(`${size}`, () => settings.set_int('bar-icon-size', size)));
        const row = (name, chips) => box('gb-row gb-chips', false, [label('', {text: name, x_expand: true}), ...chips]);
        this._sizeRow = row('Cỡ biểu tượng', this._sizes);
        this._screen = label('gb-small', {opacity: DIM, x_expand: true});
        const displays = textButton('Đổi…', () => run(() => Shell.AppSystem.get_default().lookup_app('gnome-display-panel.desktop')?.activate()));
        this._help = label('gb-small', {opacity: DIM});
        this.actor = box('gb-page', true, [
            box('gb-card', true, [
                label('gb-title', {text: 'Thanh đáy'}),
                this._switch('bar', 'Thay dock', 'Tắt đi thì dock trở lại'), this._autohide, this._sizeRow,
                row('Kính', this._glasses),
            ]),
            box('gb-card', true, [
                label('gb-title', {text: 'Alt+Tab'}),
                this._switch('switcher', 'Ảnh xem trước lớn', 'Tắt đi thì dùng bản của GNOME'),
            ]),
            box('gb-card', true, [
                label('gb-title', {text: 'Màn hình chính'}),
                box('gb-row gb-chips', false, [this._screen, displays]),
            ]),
            this._help,
        ]);
    }

    start() {
        this._settings.connectObject('changed', () => this._update(), this);
        this._update();
    }

    stop() {
        this._settings.disconnectObject(this);
    }

    tick() {}

    destroy() {
        this.stop();
        this.actor.destroy();
    }

    _update() {
        const hasBar = this._settings.get_boolean('bar'), chosen = this._settings.get_int('bar-icon-size');
        this._autohide.visible = this._sizeRow.visible = hasBar;
        this._sizes.forEach((chip, i) => (chip.checked = SIZES[i] === chosen));
        this._glasses.forEach((chip, i) => (chip.checked = i === this._settings.get_int('glass')));
        const {width, height} = Main.layoutManager.primaryMonitor;
        this._screen.text = `${width}×${height}. Thanh luôn ở màn hình này`;
        const [toggle] = this._settings.get_strv('toggle-shortcut');
        this._help.text = `${keys(toggle ?? '–')}: bật/tắt Smooth`;
    }

    _switch(key, name, detail) {
        const mark = new Switch(false);
        mark.y_align = Clutter.ActorAlign.CENTER;
        this._settings.bind(key, mark, 'state', Gio.SettingsBindFlags.DEFAULT);
        const text = box('', true, [label('', {text: name}), label('gb-small', {text: detail, opacity: DIM})]);
        const row = button('gb-row', box('gb-line', false, [text, mark]), () => mark.toggle(), {x_expand: true});
        row.accessible_name = name;
        return row;
    }
}
