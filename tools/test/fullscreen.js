// A fullscreen window for the test session.
import Gtk from 'gi://Gtk?version=4.0';
const app = new Gtk.Application({application_id: 'org.test.Fullscreen'});
app.connect('activate', () => new Gtk.ApplicationWindow({application: app, fullscreened: true}).present());
app.run([]);
