// Plain windows for the test session: gjs -m windows.js <app id> <title>:<width>x<height> ...
import Gtk from 'gi://Gtk?version=4.0';
const [id, ...windows] = ARGV;
const app = new Gtk.Application({application_id: id});
app.connect('activate', () => windows.forEach((text, i) => {
    const [, title, width, height] = /^(.*):(\d+)x(\d+)$/.exec(text);
    const child = new Gtk.Label({label: title, css_classes: ['title-1']});
    new Gtk.ApplicationWindow({application: app, title, child, default_width: Number(width), default_height: Number(height)}).present();
}));
app.run([]);
