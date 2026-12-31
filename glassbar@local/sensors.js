// Reads kernel counters from /proc and /sys. Starts no process and uses no network.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const PAGE = 4096;
const SECTOR = 512;
const TICKS_PER_SECOND = 100;
const MIN_INTERVAL = 0.25; // seconds; shorter gaps make rates too noisy
const BATCH = 30; // processes read per main-loop step
const BIG_PROCESS = 20 * 1024 * 1024;

const decoder = new TextDecoder();

function read(path) {
    try {
        return decoder.decode(GLib.file_get_contents(path)[1]);
    } catch {
        return null;
    }
}

function number(path) {
    const text = path && read(path);
    return text ? Number(text) : null;
}

function list(path) {
    const names = [];
    try {
        const dir = GLib.Dir.open(path, 0);
        for (let name = dir.read_name(); name !== null; name = dir.read_name())
            names.push(name);
        dir.close();
    } catch {
        // the directory does not exist on this machine
    }
    return names;
}

const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS);

export class Sensors {
    constructor() {
        const hwmon = {};
        for (const dir of list('/sys/class/hwmon')) {
            const path = `/sys/class/hwmon/${dir}`;
            hwmon[read(`${path}/name`)?.trim()] = path;
        }
        const card = list('/sys/class/drm').find(name =>
            /^card\d+$/.test(name) && exists(`/sys/class/drm/${name}/device/gpu_busy_percent`));
        const gpu = card && `/sys/class/drm/${card}/device`;
        const battery = list('/sys/class/power_supply').find(name => name.startsWith('BAT'));

        this._paths = {
            cpuTemp: hwmon.k10temp && `${hwmon.k10temp}/temp1_input`,
            gpuTemp: hwmon.amdgpu && `${hwmon.amdgpu}/temp1_input`,
            gpuClock: hwmon.amdgpu && `${hwmon.amdgpu}/freq1_input`,
            power: hwmon.amdgpu && `${hwmon.amdgpu}/power1_input`,
            gpu: gpu && `${gpu}/gpu_busy_percent`,
            vram: gpu && `${gpu}/mem_info_vram_used`,
            vramTotal: gpu && `${gpu}/mem_info_vram_total`,
            gtt: gpu && `${gpu}/mem_info_gtt_used`,
            gttTotal: gpu && `${gpu}/mem_info_gtt_total`,
        };
        // Each of these asks a controller and takes 1 to 7 ms, so they are only read off the main thread.
        this._slowPaths = {
            ssdTemp: hwmon.nvme && `${hwmon.nvme}/temp1_input`,
            fan: hwmon.dell_smm && `${hwmon.dell_smm}/fan1_input`,
            battery: battery && `/sys/class/power_supply/${battery}/capacity`,
            batteryStatus: battery && `/sys/class/power_supply/${battery}/status`,
        };
        this._physical = new Map();
        this._time = GLib.get_monotonic_time();
        this._counters = this._readCounters();
        this._rates = {cpu: null, cores: [], down: null, up: null, diskRead: null, diskWrite: null};
    }

    // Everything the button needs; `detailed` adds what only the open panel shows.
    read(detailed) {
        this._updateRates();
        const p = this._paths;
        const memory = this._readMemory();
        const values = {
            ...this._rates,
            ...memory,
            gpu: number(p.gpu),
            cpuTemp: number(p.cpuTemp),
        };
        if (!detailed)
            return values;

        return Object.assign(values, {
            clocks: this._rates.cores.map((_, i) =>
                number(`/sys/devices/system/cpu/cpu${i}/cpufreq/scaling_cur_freq`)),
            gpuTemp: number(p.gpuTemp),
            gpuClock: number(p.gpuClock),
            power: number(p.power),
            vram: number(p.vram),
            vramTotal: number(p.vramTotal),
            gtt: number(p.gtt),
            gttTotal: number(p.gttTotal),
        });
    }

    // Calls done({name: text}) once, when every sensor has answered or failed.
    readSlow(cancellable, done) {
        const values = {};
        const paths = Object.entries(this._slowPaths).filter(([, path]) => path);
        let waiting = paths.length;
        for (const [key, path] of paths) {
            Gio.File.new_for_path(path).load_contents_async(cancellable, (file, result) => {
                try {
                    values[key] = decoder.decode(file.load_contents_finish(result)[1]).trim();
                } catch {
                    // cancelled, or the sensor is asleep
                }
                if (--waiting === 0 && !cancellable?.is_cancelled())
                    done(values);
            });
        }
    }

    _updateRates() {
        const now = GLib.get_monotonic_time();
        const seconds = (now - this._time) / 1e6;
        if (seconds < MIN_INTERVAL)
            return;

        const before = this._counters;
        const after = this._readCounters();
        const usage = (a, b) => {
            const total = b.total - a.total;
            return total > 0 ? Math.max(0, 100 * (b.busy - a.busy) / total) : 0;
        };
        // a counter goes backwards when a device is unplugged
        const perSecond = key => Math.max(0, (after[key] - before[key]) / seconds);

        this._rates = {
            cpu: usage(before.cpus[0], after.cpus[0]),
            cores: after.cpus.slice(1).map((core, i) =>
                before.cpus[i + 1] ? usage(before.cpus[i + 1], core) : 0),
            down: perSecond('down'),
            up: perSecond('up'),
            diskRead: perSecond('diskRead'),
            diskWrite: perSecond('diskWrite'),
        };
        this._time = now;
        this._counters = after;
    }

    _readCounters() {
        const cpus = [];
        for (const line of read('/proc/stat').split('\n')) {
            if (!line.startsWith('cpu'))
                break;
            // user nice system idle iowait irq softirq steal; guest time is already part of user
            const t = line.trim().split(/\s+/).slice(1, 9).map(Number);
            const total = t.reduce((sum, value) => sum + value, 0);
            cpus.push({total, busy: total - t[3] - t[4]});
        }

        const counters = {cpus, down: 0, up: 0, diskRead: 0, diskWrite: 0};
        for (const line of read('/proc/net/dev').split('\n').slice(2)) {
            const [name, ...f] = line.trim().split(/[\s:]+/);
            if (name && this._isPhysical(`/sys/class/net/${name}/device`)) {
                counters.down += Number(f[0]);
                counters.up += Number(f[8]);
            }
        }
        for (const line of read('/proc/diskstats').split('\n')) {
            const f = line.trim().split(/\s+/);
            if (f.length > 9 && this._isPhysical(`/sys/block/${f[2]}/device`)) {
                counters.diskRead += Number(f[5]) * SECTOR;
                counters.diskWrite += Number(f[9]) * SECTOR;
            }
        }
        return counters;
    }

    // Leaves out loop devices, partitions, VPN tunnels and bridges, which would count traffic twice.
    _isPhysical(path) {
        let physical = this._physical.get(path);
        if (physical === undefined) {
            physical = exists(path);
            this._physical.set(path, physical);
        }
        return physical;
    }

    _readMemory() {
        const kib = {};
        for (const line of read('/proc/meminfo').split('\n')) {
            const colon = line.indexOf(':');
            kib[line.slice(0, colon)] = parseInt(line.slice(colon + 1));
        }
        return {
            ram: (kib.MemTotal - kib.MemAvailable) * 1024,
            ramTotal: kib.MemTotal * 1024,
            swap: (kib.SwapTotal - kib.SwapFree) * 1024,
            swapTotal: kib.SwapTotal * 1024,
        };
    }
}

// Adds up CPU time and memory by program name.
export class ProcessScanner {
    constructor() {
        this._ticks = null;
        this._time = 0;
        this._cores = GLib.get_num_processors();
    }

    // A generator: reading 360 processes in one go would hold up a frame.
    *scan(count) {
        const now = GLib.get_monotonic_time();
        const capacity = (now - this._time) / 1e6 * TICKS_PER_SECOND * this._cores;
        const before = this._ticks;
        const ticks = new Map();
        const programs = new Map();
        let done = 0;

        for (const pid of list('/proc')) {
            if (pid[0] < '0' || pid[0] > '9')
                continue;
            if (++done % BATCH === 0)
                yield null;

            const stat = read(`/proc/${pid}/stat`);
            if (!stat)
                continue; // it has just ended
            const end = stat.lastIndexOf(')');
            const name = stat.slice(stat.indexOf('(') + 1, end);
            const f = stat.slice(end + 2).split(' ');
            const used = Number(f[11]) + Number(f[12]);
            ticks.set(pid, used);

            let memory = Number(f[21]) * PAGE;
            if (memory > BIG_PROCESS) {
                // leave out shared pages, or programs with many processes would be counted many times
                const statm = read(`/proc/${pid}/statm`)?.split(' ');
                if (statm)
                    memory = (Number(statm[1]) - Number(statm[2])) * PAGE;
            }

            const program = programs.get(name) ?? {name, ticks: 0, memory: 0};
            program.ticks += Math.max(0, used - (before?.get(pid) ?? 0));
            program.memory += memory;
            programs.set(name, program);
        }

        this._ticks = ticks;
        this._time = now;
        const all = [...programs.values()];
        return {
            memory: all.sort((a, b) => b.memory - a.memory).slice(0, count),
            // the first scan has nothing to compare with
            cpu: before && all.sort((a, b) => b.ticks - a.ticks).slice(0, count)
                .map(({name, ticks: t}) => ({name, cpu: 100 * t / capacity})),
        };
    }
}
