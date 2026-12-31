// Compares sensors.js with other tools while this script creates a known load. Uses about 6 s of load on 2 cores.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {ProcessScanner, Sensors} from '../../glassbar@local/sensors.js';

const sleep = ms => new Promise(done => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { done(); return false; }));
const check = (name, ok, detail) => print(`${ok ? 'ok   ' : 'FAIL '} ${name}: ${detail}`);
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const run = argv => new Promise(done => {
    const process = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    process.communicate_utf8_async(null, null, (p, r) => done(p.communicate_utf8_finish(r)[1]));
});
const scan = scanner => { let step; const steps = scanner.scan(6); do step = steps.next(); while (!step.done); return step.value; };

async function main() {
    const cores = GLib.get_num_processors(), sensors = new Sensors(), scanner = new ProcessScanner();
    scan(scanner);
    // `exec -a` does not change the name in /proc/pid/stat, a copied binary does
    const dir = GLib.dir_make_tmp('gbload-XXXXXX');
    Gio.File.new_for_path('/bin/dash').copy(Gio.File.new_for_path(`${dir}/gbload`), 0, null, null);
    const load = [0, 1].map(() => Gio.Subprocess.new([`${dir}/gbload`, '-c', 'while :; do :; done'], 0));
    await sleep(500);
    sensors.read(true);
    scan(scanner);
    const [vmstat] = await Promise.all([run(['vmstat', '5', '2']), sleep(5000)]);
    const values = sensors.read(true), programs = scan(scanner);
    load.forEach(process => process.force_exit());
    GLib.unlink(`${dir}/gbload`);
    GLib.rmdir(dir);

    const idle = Number(vmstat.trim().split('\n').at(-1).trim().split(/\s+/)[14]) + Number(vmstat.trim().split('\n').at(-1).trim().split(/\s+/)[15]);
    check('CPU matches vmstat', near(values.cpu, 100 - idle, 4), `${values.cpu.toFixed(1)}% against ${100 - idle}%`);
    const average = values.cores.reduce((a, b) => a + b, 0) / cores;
    check('the cores average to the total', near(average, values.cpu, 1.5), `${average.toFixed(1)}%`);
    const mine = programs.cpu.find(program => program.name === 'gbload')?.cpu ?? 0;
    check('two busy loops are found by name', near(mine, 200 / cores, 4), `${mine.toFixed(1)}% against ${(200 / cores).toFixed(1)}%`);

    const free = (await run(['free', '-b'])).split('\n').map(line => line.split(/\s+/).map(Number));
    const now = sensors.read(true);
    check('RAM matches free', near(now.ram, free[1][1] - free[1][6], 100 * 1024 ** 2), `${(now.ram / 1024 ** 3).toFixed(2)} of ${(now.ramTotal / 1024 ** 3).toFixed(2)} GiB`);
    check('swap matches free', near(now.swap, free[2][2], 20 * 1024 ** 2), `${(now.swap / 1024 ** 3).toFixed(2)} GiB`);

    const file = `${GLib.get_user_cache_dir()}/gb-disk-check`;
    await sleep(300);
    sensors.read(true);
    const start = GLib.get_monotonic_time();
    await run(['dd', 'if=/dev/zero', `of=${file}`, 'bs=1M', 'count=200', 'oflag=direct']);
    await sleep(300);
    const written = sensors.read(true).diskWrite * (GLib.get_monotonic_time() - start) / 1e6;
    GLib.unlink(file);
    check('disk writes match a 200 MiB file', near(written / 1024 ** 2, 200, 30), `${(written / 1024 ** 2).toFixed(0)} MiB`);

    const missing = Object.entries(now).filter(([, value]) => value === null || Number.isNaN(value)).map(([key]) => key);
    check('every sensor answers', missing.length === 0, missing.join() || `${Object.keys(now).length} values`);
    const slow = await new Promise(done => sensors.readSlow(null, done));
    check('SSD temperature, fan and battery answer', Object.keys(slow).length === 4, JSON.stringify(slow));

    const time = (count, action) => { const t = GLib.get_monotonic_time(); for (let i = 0; i < count; i++) action(); return (GLib.get_monotonic_time() - t) / 1000 / count; };
    const step = (() => { const steps = scanner.scan(4); let worst = 0, total = 0, done = false; while (!done) { const t = GLib.get_monotonic_time(); done = steps.next().done; const ms = (GLib.get_monotonic_time() - t) / 1000; worst = Math.max(worst, ms); total += ms; } return [worst, total]; })();
    print(`      one read: ${time(100, () => sensors.read(false)).toFixed(2)} ms closed, ${time(100, () => sensors.read(true)).toFixed(2)} ms open`);
    print(`      process scan: ${step[1].toFixed(1)} ms in total, longest step ${step[0].toFixed(1)} ms`);
    print('done');
}
main().catch(e => print(`FAIL  ${e}\n${e.stack}`)).finally(() => loop.quit());
const loop = new GLib.MainLoop(null, false);
loop.run();
