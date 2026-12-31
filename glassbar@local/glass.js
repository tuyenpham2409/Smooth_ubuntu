// The glass that the bar and the window switcher are made of. What shines through is a small, soft copy of the
// wallpaper, lying exactly where the wallpaper is; over a window it still shows the wallpaper. Blurring the screen itself (Shell.BlurEffect) took half a core with a video underneath.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SOFT = 96; // px on the long side; making the wallpaper this small is what blurs it
const FINE = 4; // times larger again, so that no blocks can be seen
const SPARE = 32; // px that the copy reaches over the edges of the screen, for glass that is still sliding into its place
const DARK = [[0.62, 0.86], [0.46, 0.80], [0.20, 0.74]]; // how dark the glass is over black and over white, by setting

// The last copy stays, 250 KB, so that switching on again does not have to read the whole wallpaper once more.
let last = {uri: null, picture: null, tint: [0.07, 0.07, 0.09]};

// Reads a picture and makes it smaller in a thread of GIO. Calls back with a pixbuf, or not at all.
export function loadPicture(uri, width, height, cancellable, done) {
    if (!uri?.startsWith('file://')) // nothing is ever fetched from the network
        return;
    const file = Gio.File.new_for_uri(uri);
    file.read_async(GLib.PRIORITY_LOW, cancellable, (_file, opened) => {
        let stream;
        try {
            stream = file.read_finish(opened);
        } catch {
            return;
        }
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, width, height, true, cancellable, (_source, loaded) => {
            let picture = null;
            try {
                picture = GdkPixbuf.Pixbuf.new_from_stream_finish(loaded);
            } catch {
                // not a picture, or replaced by a newer one
            }
            stream.close_async(GLib.PRIORITY_LOW, null, null);
            if (picture)
                done(picture);
        });
    });
}

export function showPicture(content, picture) {
    content.set_bytes(picture.read_pixel_bytes(), picture.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
        picture.get_width(), picture.get_height(), picture.get_rowstride());
}

// Nearly black, with a trace of the colour of the wallpaper.
function tintOf(picture) {
    const pixel = picture.scale_simple(1, 1, GdkPixbuf.InterpType.BILINEAR).get_pixels();
    const [r, g, b] = [...pixel.slice(0, 3)].map(value => value / 255), mean = (r + g + b) / 3 || 1;
    return [r, g, b].map(value => 0.07 * (0.7 + 0.3 * Math.min(value / mean, 2)));
}

const Material = GObject.registerClass(
class GlassbarMaterial extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Shell.SnippetHook.FRAGMENT, 'uniform vec2 size; uniform float radius; uniform vec3 tint; uniform vec2 dark;', `
            // the picture that effects work on is 3 px larger than the actor: 2 before it and 1 behind it
            vec2 at = cogl_tex_coord_in[0].xy * (size + 3.0) - 2.0, middle = at - size * 0.5;
            vec2 corner = abs(middle) - size * 0.5 + radius;
            float inside = radius - length(max(corner, 0.0)) - min(max(corner.x, corner.y), 0.0);

            // near the edge the glass is curved and shows what lies further in
            vec2 side = max(corner, 0.0001);
            float bend = 1.0 - clamp(inside / 14.0, 0.0, 1.0);
            vec2 from = at - sign(middle) * normalize(side) * bend * bend * 10.0;
            vec3 colour = texture2D(cogl_sampler0, (from + 2.0) / (size + 3.0)).rgb;

            // blurring takes the life out of colours; bright places need more shade for white text
            float light = dot(colour, vec3(0.299, 0.587, 0.114));
            colour = max(mix(vec3(light), colour, 1.5), 0.0);
            float down = at.y / size.y;
            colour = mix(colour, tint, min(mix(dark.x, dark.y, sqrt(light)) + 0.06 * down, 0.95));

            // light from above: a soft sheen, a thin rim, and grain against stripes in the dark
            colour += 0.045 * (1.0 - smoothstep(0.0, 0.55, down));
            colour += mix(0.36, 0.10, down) * clamp(1.6 - abs(inside - 0.8), 0.0, 1.0) * 0.8;
            colour += (fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;

            cogl_color_out = vec4(colour, 1.0) * clamp(inside + 0.5, 0.0, 1.0) * cogl_color_in.a;`, false);
    }

    set(name, values) {
        this.set_uniform_float(this.get_uniform_location(name), values.length, values);
    }
});

// One picture for every piece of glass. It follows the wallpaper and the light or dark style.
export class Wallpaper {
    constructor(settings) {
        this.content = St.ImageContent.new_with_preferred_size(SOFT, SOFT);
        this.pieces = new Set();
        this._ours = settings;
        this._ours.connectObject('changed::glass', () => this._update(), this);
        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._settings.connectObject('changed', () => this._load(), this);
        St.Settings.get().connectObject('notify::color-scheme', () => this._load(), this);
        this._load();
    }

    destroy() {
        this._cancellable?.cancel();
        [this._ours, this._settings, St.Settings.get()].forEach(source => source.disconnectObject(this));
    }

    get aspect() {
        return last.picture ? last.picture.get_width() / last.picture.get_height() : 16 / 9;
    }

    get look() {
        return {tint: last.tint, dark: DARK[this._ours.get_int('glass')]};
    }

    // Without a picture the glass is just dark.
    _load() {
        this._cancellable?.cancel();
        const dark = St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK;
        const uri = this._settings.get_string(dark ? 'picture-uri-dark' : 'picture-uri');
        if (uri === last.uri) {
            this._show();
            return;
        }
        this._cancellable = new Gio.Cancellable();
        loadPicture(uri, SOFT, SOFT, this._cancellable, small => {
            const picture = small.scale_simple(small.get_width() * FINE, small.get_height() * FINE, GdkPixbuf.InterpType.HYPER);
            last = {uri, picture, tint: tintOf(small)};
            this._show();
        });
    }

    _show() {
        showPicture(this.content, last.picture);
        this._update();
    }

    _update() {
        this.pieces.forEach(piece => piece.refresh());
    }
}

// Fills its parent without asking for any space itself. `radius` null: as round as it can be.
export const Glass = GObject.registerClass(
class GlassbarGlass extends St.Widget {
    _init(wallpaper, radius = null) {
        super._init({clip_to_allocation: true, x_expand: true, y_expand: true});
        this._wallpaper = wallpaper;
        this._radius = radius;
        this._picture = new Clutter.Actor({content: wallpaper.content});
        this.add_child(this._picture);
        this._material = new Material();
        this.add_effect(this._material);
        wallpaper.pieces.add(this);
        this.connect('destroy', () => wallpaper.pieces.delete(this));
        this.refresh();
    }

    refresh() {
        const {tint, dark} = this._wallpaper.look;
        this._material.set('tint', tint);
        this._material.set('dark', dark);
        this.queue_relayout(); // the picture may have another shape now
    }

    vfunc_get_preferred_width() {
        return [0, 0];
    }

    vfunc_get_preferred_height() {
        return [0, 0];
    }

    // Its place on the stage once nothing slides or grows any more.
    _find() {
        let left = 0, top = 0;
        for (let actor = this; actor; actor = actor.get_parent()) {
            const {x1, y1} = actor.allocation;
            left += x1;
            top += y1;
        }
        return [left, top];
    }

    // To be called when something around it has moved: Clutter does not lay out again what only came along.
    settle() {
        if (this._place && this._find().some((value, i) => value !== this._place[i]))
            this.queue_relayout();
    }

    // The picture lies where the wallpaper is: over the whole screen, cut off where its shape is another one.
    vfunc_allocate(box) {
        this.set_allocation(box);
        const [width, height] = box.get_size();
        const screen = Main.layoutManager.primaryMonitor ?? {x: 0, y: 0, width, height};
        const [left, top] = this._place = this._find();
        const {aspect} = this._wallpaper;
        const wide = Math.max(screen.width, screen.height * aspect) + 2 * SPARE, high = wide / aspect;
        const x1 = screen.x - left + (screen.width - wide) / 2, y1 = screen.y - top + (screen.height - high) / 2;
        this._picture.allocate(new Clutter.ActorBox({x1, y1, x2: x1 + wide, y2: y1 + high}));
        this._material.set('size', [width, height]);
        this._material.set('radius', [Math.min(this._radius ?? Infinity, width / 2, height / 2)]);
    }
});
