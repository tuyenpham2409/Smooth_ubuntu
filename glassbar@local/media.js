// The music in the bar: cover, title and artist of the player that is playing, and its keys under the pointer.
// GNOME follows the players already, so its own objects are used and no second connection is made.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {loadPicture, showPicture} from './glass.js';
import {Sources} from './sources.js';
import {DIM, TEXT, box, button, label} from './widgets.js';

const COVER = 96; // px, as it is kept in memory; it is shown as large as the icons of the apps
const ROUND = 0.23; // of its width, at the corners
const WAVE = 5; // little bars
export const SMALL = size => size + 26; // px it takes with nothing but the cover, next to icons of so many px
const BEAT = 130; // ms between two shapes of the wave: enough to look alive, few enough to cost next to nothing

// Makes the corners of a picture see-through.
function round(picture) {
    const width = picture.get_width(), height = picture.get_height(), whole = picture.add_alpha(false, 0, 0, 0);
    const pixels = whole.get_pixels(), stride = whole.get_rowstride(), radius = ROUND * width;
    const over = (at, length) => Math.max(radius - at - 0.5, at + 0.5 - length + radius, 0);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++)
            pixels[y * stride + x * 4 + 3] = 255 * Math.clamp(radius + 0.5 - Math.hypot(over(x, width), over(y, height)), 0, 1);
    }
    return GdkPixbuf.Pixbuf.new_from_bytes(pixels, GdkPixbuf.Colorspace.RGB, true, 8, width, height, stride);
}

export class Media {
    // `onChange` hears when there is something to show and when there is not any more
    constructor(onChange) {
        this._onChange = onChange;
        this._sources = new Sources();
        this._section = Main.panel.statusArea.dateMenu._messageList._mediaSection;
        this._content = St.ImageContent.new_with_preferred_size(COVER, COVER);
        this._cover = new Clutter.Actor({content: this._content});
        this._shape = 1; // height by width
        this._size = 34; // until resize() is called
        this._icon = new St.Icon();
        this._title = label('gb-song');
        this._artist = label('gb-artist', {opacity: DIM});
        this._wave = box('gb-wave', false, Array.from({length: WAVE}, () => {
            const bar = new St.Widget({style_class: 'gb-wave-bar', y_align: Clutter.ActorAlign.CENTER, scale_y: 0.2});
            bar.set_pivot_point(0.5, 0.5);
            return bar;
        }));
        this._wave.x_expand = false;
        const key = (icon, action) => button('gb-key-button', new St.Icon({icon_name: icon}), () => this._player?.[action](),
            {y_align: Clutter.ActorAlign.CENTER});
        this._previous = key('media-skip-backward-symbolic', 'previous');
        this._play = key('media-playback-start-symbolic', 'playPause');
        this._next = key('media-skip-forward-symbolic', 'next');
        this._keys = box('', false, [this._previous, this._play, this._next]);
        this._keys.set({x_expand: false, visible: false});
        const text = box('', true, [this._title, this._artist]);
        text.y_align = Clutter.ActorAlign.CENTER;
        this._text = text;
        const song = this._song = button('gb-track', box('gb-track-box', false, [this._cover, this._icon, text]), () => this._player?.raise(), {x_expand: true});
        this.actor = new St.BoxLayout({style_class: 'gb-media', reactive: true, track_hover: true});
        [song, this._wave, this._keys].forEach(child => this.actor.add_child(child));
        this.actor.connect('notify::hover', () => this._arrange());
        this.actor.connect('notify::mapped', () => this._beat()); // not while a window is fullscreen

        this._section._list.connectObject('child-added', () => this._follow(), 'child-removed', () => this._follow(), this);
        this._follow();
    }

    destroy() {
        this._sources.clear();
        this._cancellable?.cancel();
        this._section._list.disconnectObject(this);
        this._players.forEach(player => player.disconnectObject(this));
        this._players = [];
        this._player = null;
    }

    // The keys take the place of the wave under the pointer. Without room for the title, the one key takes that of the cover.
    _arrange() {
        const {hover} = this.actor, small = this._small;
        this._text.visible = !small;
        this._song.visible = !small || !hover;
        this._wave.visible = !small && !hover;
        this._keys.visible = hover;
        this._keys.x_expand = small;
        this._keys.x_align = small ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL;
        this._previous.visible = this._next.visible = !small;
    }

    resize(size, width) {
        this.width = width;
        this._small = width === SMALL(size);
        this._arrange();
        this.actor.set({width, style: `font-size: ${TEXT(size).toFixed(3)}em;`});
        this._size = size - 2;
        this._icon.icon_size = this._size;
        this._cover.set_size(this._size, Math.round(this._size * this._shape));
    }

    get playing() {
        return this._player?.status === 'Playing';
    }

    _follow() {
        this._players?.forEach(player => player.disconnectObject(this));
        this._players = [...this._section._players.values()].filter(player => player._visible);
        this._players.forEach(player => player.connectObject(
            'changed', () => this._update(),
            'hide', () => this._follow(),
            'closed', () => this._follow(), this));
        this._update();
    }

    _update() {
        const player = this._player = this._players.find(p => p.status === 'Playing') ?? this._players[0] ?? null;
        if (player) {
            this._title.text = player.trackTitle;
            this._artist.text = player.trackArtists.join(', ');
            this._play.child.icon_name = this.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
            this._previous.reactive = player.canGoPrevious;
            this._next.reactive = player.canGoNext;
            this._showCover(player);
        }
        this._beat();
        this._onChange(!!player);
    }

    // Only pictures on this machine: a cover on the web would be fetched from the web. Then there is the icon of the player.
    _showCover(player) {
        const url = player.trackCoverUrl;
        if (url === this._url && this._app === player.app)
            return;
        this._url = url;
        this._app = player.app;
        this._cancellable?.cancel();
        this._cancellable = new Gio.Cancellable();
        this._cover.hide();
        this._icon.show();
        this._icon.gicon = player.app?.get_icon() ?? new Gio.ThemedIcon({name: 'audio-x-generic-symbolic'});
        loadPicture(url, COVER, COVER, this._cancellable, picture => {
            this._icon.hide();
            this._shape = picture.get_height() / picture.get_width();
            this._cover.set_size(this._size, Math.round(this._size * this._shape));
            showPicture(this._content, round(picture));
            this._cover.show();
        });
    }

    // The wave moves only while there is music and it can be seen.
    _beat() {
        const bars = this._wave.get_children();
        if (!this.playing || !this.actor.mapped) {
            this._sources.stop('beat');
            bars.forEach(bar => (bar.scale_y = 0.2));
            return;
        }
        if (this._sources.has('beat'))
            return;
        let time = 0;
        this._sources.repeat('beat', BEAT, () => {
            time += 1;
            bars.forEach((bar, i) => (bar.scale_y = 0.3 + 0.35 * (1 + Math.sin(time * (0.9 + 0.23 * i) + 1.7 * i) * Math.sin(time * 0.31 + i))));
        });
    }
}
