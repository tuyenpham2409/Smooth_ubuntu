// Cards drawn with Cairo. Each card is a single picture instead of a tree of labels and boxes.
import Cairo from 'cairo';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

export const BLUE = [0x33 / 255, 0x8c / 255, 0xed / 255];
export const AMBER = [0xff / 255, 0xb4 / 255, 0x54 / 255];
export const ORANGE = [0xe7 / 255, 0x66 / 255, 0x24 / 255];

const tabular = new Pango.AttrList();
tabular.insert(Pango.attr_font_features_new('tnum=1'));

// Draws in units of the theme's font size, in the theme's text colour.
class Pen {
    constructor(cr, node, width, height) {
        this.cr = cr;
        this._layout = PangoCairo.create_layout(cr);
        this._layout.set_attributes(tabular);
        this._font = node.get_font().copy();
        this.em = this._font.get_size() / Pango.SCALE;
        this.width = width / this.em;
        this.height = height / this.em;
        const color = node.get_foreground_color();
        this._ink = [color.red / 255, color.green / 255, color.blue / 255];
        cr.scale(this.em, this.em);
    }

    ink(alpha) {
        this.cr.setSourceRGBA(...this._ink, alpha);
    }

    // One line centred on y. align: 0 starts at x, 0.5 is centred on x, 1 ends at x. Returns its width.
    text(string, x, y, {align = 0, size = 1, bold = false, dim = false, white = false, max = 0} = {}) {
        const {cr, em, _font: font, _layout: layout} = this;
        font.set_absolute_size(size * em * Pango.SCALE);
        font.set_weight(bold ? Pango.Weight.BOLD : Pango.Weight.NORMAL);
        cr.save();
        cr.scale(1 / em, 1 / em);
        layout.set_font_description(font);
        layout.set_ellipsize(max ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.NONE);
        layout.set_width(max ? max * em * Pango.SCALE : -1);
        layout.set_text(string, -1);
        const [width, height] = layout.get_pixel_size();
        cr.moveTo(Math.round(x * em - align * width), Math.round(y * em - height / 2));
        if (white)
            cr.setSourceRGB(1, 1, 1);
        else
            this.ink(dim ? 0.65 : 1);
        PangoCairo.show_layout(cr, layout);
        cr.restore();
        cr.newPath();
        return width / em;
    }

    bar(x, y, width, height, radius) {
        const {cr} = this;
        const r = Math.min(radius, width / 2, height / 2);
        cr.newSubPath();
        cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
        cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
        cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
        cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
        cr.fill();
    }
}

export const Card = GObject.registerClass(
class GlassbarCard extends St.DrawingArea {
    // Its size comes from the style, so new values never cause a relayout. Without a width it is as wide as there is room.
    _init(height, draw, width = 0) {
        super._init({style: `height: ${height}em;${width ? ` width: ${width}em;` : ''}`, x_expand: !width});
        this._draw = draw;
        this.data = null;
        this._stale = false;
        this._ink = '';
        // JavaScript does not see how much memory a picture holds, so it is freed by hand
        this.connect('destroy', () => this._setPicture(null));
    }

    update(data) {
        this.data = data;
        this._stale = true;
        this.queue_repaint();
    }

    setHeight(height) {
        this.style = `height: ${height}em;`;
    }

    _setPicture(picture) {
        this._picture?.finish();
        this._picture = picture;
    }

    // GNOME asks for this four or five times while a menu opens, with nothing new to show,
    // so the finished picture is kept until the data changes.
    vfunc_repaint() {
        if (!this.data)
            return;
        const [width, height] = this.get_surface_size();
        const ink = this.get_theme_node().get_foreground_color().to_string();
        if (ink !== this._ink) { // switched between the light and the dark style
            this._ink = ink;
            this._stale = true;
        }
        if (this._picture?.getWidth() !== width || this._picture.getHeight() !== height) {
            this._setPicture(new Cairo.ImageSurface(Cairo.Format.ARGB32, width, height));
            this._stale = true;
        }
        if (this._stale) {
            const cr = new Cairo.Context(this._picture);
            cr.setOperator(Cairo.Operator.CLEAR);
            cr.paint();
            cr.setOperator(Cairo.Operator.OVER);
            this._draw(new Pen(cr, this.get_theme_node(), width, height), this.data);
            cr.$dispose();
            this._stale = false;
        }
        const cr = this.get_context();
        cr.setSourceSurface(this._picture, 0, 0);
        cr.paint();
        cr.$dispose();
    }
});
