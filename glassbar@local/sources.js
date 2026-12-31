// Timeouts and idle callbacks by name, so that none of them can be left behind.
import GLib from 'gi://GLib';

const STEP = 2000; // µs after which the rest waits, so that a frame can be drawn or a key handled

export class Sources {
    constructor() {
        this._ids = {};
    }

    // Repeats until the callback returns false. Starting a name again replaces the old source.
    every(name, seconds, callback) {
        this._add(name, run => GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, run), callback);
    }

    // The same in milliseconds, for things that move.
    repeat(name, ms, callback) {
        this._add(name, run => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, run), () => {
            callback();
            return true;
        });
    }

    after(name, ms, callback) {
        this._add(name, run => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, run), () => {
            callback();
            return false;
        });
    }

    soon(name, callback) {
        this._add(name, run => GLib.idle_add(GLib.PRIORITY_DEFAULT, run), () => {
            callback();
            return false;
        });
    }

    // Runs a generator a few steps at a time, so that frames can be drawn in between.
    // `urgent` is for what the user is waiting for: only keys and clicks go first then.
    steps(name, generator, {done, urgent = false} = {}) {
        this._add(name, run => GLib.idle_add(urgent ? GLib.PRIORITY_HIGH_IDLE : GLib.PRIORITY_DEFAULT_IDLE, run), () => {
            const start = GLib.get_monotonic_time();
            let step;
            do
                step = generator.next();
            while (!step.done && GLib.get_monotonic_time() - start < STEP);
            if (step.done)
                done?.(step.value);
            return !step.done;
        });
    }

    has(name) {
        return name in this._ids;
    }

    stop(name) {
        if (this._ids[name])
            GLib.source_remove(this._ids[name]);
        delete this._ids[name];
    }

    clear() {
        Object.keys(this._ids).forEach(name => this.stop(name));
    }

    _add(name, start, callback) {
        this.stop(name);
        const id = start(() => {
            const again = callback();
            // the callback may have stopped this source or started a new one under its name
            if (this._ids[name] !== id)
                return GLib.SOURCE_REMOVE;
            if (!again)
                delete this._ids[name];
            return again ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        });
        this._ids[name] = id;
    }
}
