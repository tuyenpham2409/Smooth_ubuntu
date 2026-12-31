// The "Hiệu năng" page: everything the sensors know, once a second.
import Gio from 'gi://Gio';
import St from 'gi://St';

import {BLUE, Card, ORANGE} from './drawing.js';
import {ProcessScanner} from './sensors.js';
import {Sources} from './sources.js';

export const HISTORY = 60; // seconds
const TOP = 4; // programs per list
const PROCESS_INTERVAL = 3; // seconds
const SLOW_INTERVAL = 30;

// Told apart by people with any of the common colour vision deficiencies; checked on this background.
const CPU_COLOR = BLUE;
const GPU_COLOR = ORANGE;

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const BATTERY_STATUS = {
    'Charging': 'đang sạc',
    'Discharging': 'đang xả',
    'Not charging': 'không sạc',
    'Full': 'đầy',
};

const show = (value, format) => value === null || value === undefined ? '–' : format(value);
const decimal = value => value.toFixed(1).replace('.', ',');
const gib = value => decimal(value / GIB);
const ghz = value => show(value, v => `${decimal(v / 1e6)} GHz`);
const rate = value => show(value, v => v >= 1e6 ? `${decimal(v / 1e6)} MB/s` : `${Math.round(v / 1e3)} kB/s`);
export const percent = value => show(value, v => `${Math.round(v)}%`);
export const degrees = value => show(value, v => `${Math.round(v / 1000)}°C`);

function drawLoad(pen, {rows, samples, now}) {
    const {cr, width} = pen;
    rows.forEach(({name, info, value, color}, i) => {
        const y = 0.75 + 1.75 * i;
        cr.setSourceRGBA(...color, 1);
        cr.arc(0.3, y, 0.27, 0, 2 * Math.PI);
        cr.fill();
        const end = 0.95 + pen.text(name, 0.95, y, {bold: true});
        pen.text(info, end + 0.5, y, {dim: true});
        pen.text(value, width, y, {align: 1, size: 1.3, bold: true});
    });

    const top = 3.8, height = 3.6, line = 1 / pen.em;
    pen.ink(0.12);
    for (const y of [top, top + height / 2, top + height])
        pen.bar(0, y, width, line, 0);
    const x = sample => width * (1 - (now - sample.time) / HISTORY);
    const y = value => top + height * (1 - value / 100);
    cr.save();
    cr.rectangle(0, top - 0.1, width, height + 0.2);
    cr.clip();
    cr.setLineWidth(2 * line);
    for (const [key, color] of [['gpu', GPU_COLOR], ['cpu', CPU_COLOR]]) {
        const points = samples.filter(sample => sample[key] !== null);
        if (points.length < 2)
            continue;
        const trace = () => points.forEach(sample => cr.lineTo(x(sample), y(sample[key])));
        trace();
        cr.lineTo(x(points.at(-1)), top + height);
        cr.lineTo(x(points[0]), top + height);
        cr.closePath();
        cr.setSourceRGBA(...color, 0.12);
        cr.fill();
        trace();
        cr.setSourceRGBA(...color, 1);
        cr.stroke();
    }
    cr.restore();
    pen.text(`${HISTORY} giây qua`, 0, 8.15, {size: 0.85, dim: true});
    pen.text('0–100%', width, 8.15, {align: 1, size: 0.85, dim: true});
}

function drawCores(pen, cores) {
    const column = pen.width / cores.length, bar = 1.4, height = 1.7;
    cores.forEach(({usage, clock}, i) => {
        const middle = column * (i + 0.5), filled = Math.max(0.1, height * usage / 100);
        pen.ink(0.1);
        pen.bar(middle - bar / 2, 0, bar, height, 0.2);
        pen.cr.setSourceRGBA(...CPU_COLOR, 1);
        pen.bar(middle - bar / 2, height - filled, bar, filled, 0.2);
        pen.text(clock, middle, height + 0.75, {align: 0.5, size: 0.85, dim: true});
    });
}

function drawMeters(pen, rows) {
    rows.forEach(({name, value, fraction}, i) => {
        const y = 2.05 * i, height = 0.22;
        pen.text(name, 0, y + 0.7, {dim: true});
        pen.text(value, pen.width, y + 0.7, {align: 1});
        pen.ink(0.14);
        pen.bar(0, y + 1.5, pen.width, height, height / 2);
        if (fraction > 0) {
            pen.ink(0.7);
            pen.bar(0, y + 1.5, Math.max(height, pen.width * Math.min(1, fraction)), height, height / 2);
        }
    });
}

function drawRows(pen, rows) {
    rows.forEach(([name, value], i) => {
        pen.text(name, 0, 0.7 + 1.5 * i, {dim: true});
        pen.text(value, pen.width, 0.7 + 1.5 * i, {align: 1});
    });
}

function drawPrograms(pen, lists) {
    const gap = 1.2, column = (pen.width - gap) / 2;
    lists.forEach(({title, programs}, i) => {
        const x = (column + gap) * i;
        pen.text(title, x, 0.6, {size: 0.85, dim: true});
        programs.forEach(([name, value], j) => {
            const y = 1.95 + 1.35 * j;
            const width = pen.text(value, x + column, y, {align: 1});
            pen.text(name, x, y, {max: column - width - 0.4});
        });
    });
}

export class PerformancePage {
    constructor(sensors, limit) {
        this._sensors = sensors;
        this._limit = limit;
        this._sources = new Sources();
        this._slow = {};
        this._cards = {
            load: new Card(8.6, drawLoad),
            cores: new Card(2.9, drawCores),
            memory: new Card(7.95, drawMeters),
            limits: new Card(3.85, drawMeters),
            rows: new Card(8.95, drawRows),
            programs: new Card(6.7, drawPrograms),
        };
        this.actor = new St.BoxLayout({style_class: 'gb-page', vertical: true});
        // the drawing covers its whole actor, padding included, so the padding needs one of its own
        for (const child of Object.values(this._cards))
            this.actor.add_child(new St.Bin({style_class: 'gb-card', child}));
    }

    start() {
        this._scanner = new ProcessScanner();
        this._cancellable = new Gio.Cancellable();

        const scan = () => {
            this._sources.steps('step', this._scanner.scan(TOP), {done: programs => this._updatePrograms(programs)});
            return true;
        };
        scan();
        // CPU use needs two scans, so the second one follows soon
        this._sources.every('scan', 1, () => {
            scan();
            this._sources.every('scan', PROCESS_INTERVAL, scan);
            return false;
        });

        const readSlow = () => {
            this._sensors.readSlow(this._cancellable, values => {
                this._slow = values;
                this._updateRows();
            });
            return true;
        };
        readSlow();
        this._sources.every('slow', SLOW_INTERVAL, readSlow);
    }

    stop() {
        this._sources.clear();
        this._cancellable?.cancel();
        this._cancellable = this._scanner = null;
    }

    tick(values, samples, now) {
        this._sources.steps('draw', this._update(values, samples, now));
    }

    // A generator that draws one card per step.
    *_update(s, samples, now) {
        this._values = s;
        const clocks = s.clocks.filter(clock => clock !== null);
        const average = clocks.length ? clocks.reduce((a, b) => a + b, 0) / clocks.length : null;
        this._cards.load.update({
            samples,
            now,
            rows: [{
                name: 'CPU', color: CPU_COLOR, value: percent(s.cpu),
                info: `${ghz(average)} · ${degrees(s.cpuTemp)}`,
            }, {
                name: 'GPU', color: GPU_COLOR, value: percent(s.gpu),
                info: `${show(s.gpuClock, v => `${Math.round(v / 1e6)} MHz`)} · ${degrees(s.gpuTemp)}`,
            }],
        });
        yield;
        this._cards.cores.update(s.cores.map((usage, i) => ({usage, clock: ghz(s.clocks[i])})));
        yield;

        const meter = (name, used, total, format) => used === null || !total
            ? {name, value: '–', fraction: 0} : {name, value: format(used, total), fraction: used / total};
        const inGib = (used, total) => `${gib(used)} / ${gib(total)} GiB`;
        const inMib = (used, total) => `${Math.round(used / MIB)} / ${Math.round(total / MIB)} MiB`;
        this._cards.memory.update([
            meter('RAM', s.ram, s.ramTotal, inGib),
            meter('Swap', s.swap, s.swapTotal, inGib),
            meter('VRAM', s.vram, s.vramTotal, inMib),
            meter('GTT (RAM cho GPU)', s.gtt, s.gttTotal, inGib),
        ]);
        yield;
        this._updateLimits();
        yield;
        this._updateRows();
    }

    _updateLimits() {
        const rows = (this._limit?.rows ?? []).map(({name, percent: used, again}) => ({name: `Claude, ${name}`, value: `${percent(used)} · ${again}`, fraction: used / 100}));
        this._cards.limits.get_parent().visible = rows.length > 0;
        this._cards.limits.update(rows);
    }

    _updateRows() {
        const s = this._values;
        if (!s)
            return;
        const {ssdTemp, fan, battery, batteryStatus} = this._slow;
        this._cards.rows.update([
            ['Mạng', `↓ ${rate(s.down)}   ↑ ${rate(s.up)}`],
            ['Đĩa', `đọc ${rate(s.diskRead)}   ghi ${rate(s.diskWrite)}`],
            ['Công suất chip', show(s.power, v => `${decimal(v / 1e6)} W`)],
            ['Pin', battery && batteryStatus ? `${battery}% · ${BATTERY_STATUS[batteryStatus] ?? batteryStatus}` : '–'],
            ['Nhiệt độ SSD', degrees(ssdTemp)],
            ['Quạt', show(fan, v => `${v} vòng/phút`)],
        ]);
    }

    _updatePrograms({cpu, memory}) {
        this._cards.programs.update([{
            title: 'Dùng nhiều CPU',
            programs: cpu?.map(program => [program.name, `${decimal(program.cpu)}%`]) ?? [],
        }, {
            title: 'Dùng nhiều RAM',
            programs: memory.map(program => [program.name, program.memory >= GIB
                ? `${gib(program.memory)} GiB` : `${Math.round(program.memory / MIB)} MiB`]),
        }]);
    }

    destroy() {
        this.stop();
        this.actor.destroy();
    }
}
