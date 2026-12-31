// The small building blocks that the pages share.
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

export const DIM = 166; // the same 65% as in the drawings; follows the text colour of the light and the dark style

// of the size the text has in the top bar, next to icons of so many px; after 48 px the room goes to the icons
export const TEXT = size => 0.75 + Math.min(size, 48) / 144;

export function label(styleClass, params = {}) {
    const actor = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...params});
    actor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return actor;
}

export function box(styleClass, vertical, children) {
    const actor = new St.BoxLayout({style_class: styleClass, vertical, x_expand: true});
    children.forEach(child => actor.add_child(child));
    return actor;
}

export function button(styleClass, child, onClicked, params = {}) {
    const actor = new St.Button({style_class: styleClass, child, can_focus: true, ...params});
    actor.connect('clicked', onClicked);
    return actor;
}

export const textButton = (text, onClicked) =>
    button('gb-chip', new St.Label({text, x_align: Clutter.ActorAlign.CENTER}), onClicked);
