// How much of the limits of Claude is used. Claude Code writes the figures to a file on this machine (see claude/);
// they are only read here, when the file changes.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {AMBER, BLUE} from './drawing.js';

const FOLDER = GLib.build_filenamev([GLib.get_user_state_dir(), 'glassbar']);

const WINDOWS = {five_hour: '5 giờ', seven_day: '7 ngày'};
const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const DAY = 24 * 3600e3; // ms

export const HIGH = 80; // % from which it is in another colour

function clock(ms) {
    const time = GLib.DateTime.new_from_unix_local(ms / 1000);
    return `${ms - Date.now() > DAY ? `${DAYS[time.get_day_of_week() - 1]} ` : ''}${time.format('%H:%M')}`;
}

// A line for each limit: its name, how much is used, and when it starts again. In a card of 2.5 by WIDTH.
export const WIDTH = 18;
export function drawLimits(pen, rows) {
    const size = 0.85, start = 3, length = 5.5, height = 0.3;
    rows.forEach(({name, percent, again}, i) => {
        const y = pen.height / 2 + 1.2 * (i - (rows.length - 1) / 2);
        pen.text(name, 0, y, {size, dim: true});
        pen.ink(0.2);
        pen.bar(start, y - height / 2, length, height, height / 2);
        if (percent > 0) {
            pen.cr.setSourceRGBA(...percent >= HIGH ? AMBER : BLUE, 1);
            pen.bar(start, y - height / 2, Math.max(height, length * Math.min(1, percent / 100)), height, height / 2);
        }
        pen.text(`${Math.round(percent)}%`, start + length + 2.4, y, {size, align: 1});
        pen.text(again, start + length + 2.9, y, {size, dim: true});
    });
}

export class Limit {
    constructor(onChange) {
        this._onChange = onChange;
        this._windows = {};
        this._cancellable = new Gio.Cancellable();
        GLib.mkdir_with_parents(FOLDER, 0o700); // GLib would look for a missing folder every few seconds
        this._file = Gio.File.new_for_path(`${FOLDER}/claude.json`);
        this._monitor = this._file.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', (_monitor, _file, _other, event) => {
            if ([Gio.FileMonitorEvent.CHANGES_DONE_HINT, Gio.FileMonitorEvent.DELETED].includes(event))
                this._load();
        });
        this._load();
    }

    destroy() {
        this._cancellable.cancel();
        this._monitor.cancel();
    }

    // {percent, resetsAt} of the window of 5 hours ('five_hour') or of 7 days ('seven_day'), null when it is not known
    get(name) {
        const {percent, resetsAt} = this._windows[name] ?? {};
        if (!Number.isFinite(percent))
            return null;
        const ends = Date.parse(resetsAt);
        return ends <= Date.now() ? {percent: 0, resetsAt: null} : {percent, resetsAt: ends || null};
    }

    // the limits that are known: {name, percent, again}
    get rows() {
        return Object.entries(WINDOWS).map(([key, name]) => [name, this.get(key)]).filter(([, used]) => used)
            .map(([name, {percent, resetsAt}]) => ({name, percent, again: resetsAt ? `làm mới ${clock(resetsAt)}` : percent ? '' : 'đã làm mới'}));
    }

    _load() {
        this._file.load_contents_async(this._cancellable, (file, result) => {
            try {
                const [, bytes] = file.load_contents_finish(result);
                this._windows = JSON.parse(new TextDecoder().decode(bytes)) ?? {};
            } catch (error) {
                if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                if (!(error instanceof SyntaxError)) // half written: the rest follows
                    this._windows = {};
            }
            this._onChange();
        });
    }
}
