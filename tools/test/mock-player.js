// A music player for the test session. Prints every call it gets. The second song has its cover on the web.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const songs = [['Bài hát thử', ['Ca sĩ A', 'Ca sĩ B'], 'file:///usr/share/pixmaps/ubuntu-logo-text.png'],
    ['Bài kế tiếp', ['Ca sĩ C'], 'https://example.invalid/cover.jpg']];
const cover = ['/usr/share/icons/Yaru/256x256/apps/rhythmbox.png', '/usr/share/icons/hicolor/48x48/apps/firefox.png']
    .find(path => GLib.file_test(path, GLib.FileTest.EXISTS));
if (cover)
    songs[0][2] = `file://${cover}`;
let song = 0, status = 'Playing';
const metadata = () => ({
    'xesam:title': new GLib.Variant('s', songs[song][0]),
    'xesam:artist': new GLib.Variant('as', songs[song][1]),
    'mpris:artUrl': new GLib.Variant('s', songs[song][2]),
});
const root = Gio.DBusExportedObject.wrapJSObject(`<node><interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/><property name="CanRaise" type="b" access="read"/><property name="Identity" type="s" access="read"/>
    </interface></node>`, {Raise() { print('Raise'); }, CanRaise: true, Identity: 'Máy phát thử'});
const player = Gio.DBusExportedObject.wrapJSObject(`<node><interface name="org.mpris.MediaPlayer2.Player">
    <method name="PlayPause"/><method name="Next"/><method name="Previous"/>
    <property name="CanGoNext" type="b" access="read"/><property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/><property name="Metadata" type="a{sv}" access="read"/>
    <property name="PlaybackStatus" type="s" access="read"/></interface></node>`, {
    PlayPause() {
        print('PlayPause');
        status = status === 'Playing' ? 'Paused' : 'Playing';
        player.emit_property_changed('PlaybackStatus', new GLib.Variant('s', status));
    },
    Next() {
        print('Next');
        song = 1;
        player.emit_property_changed('Metadata', new GLib.Variant('a{sv}', metadata()));
    },
    Previous() { print('Previous'); },
    CanGoNext: true, CanGoPrevious: false, CanPlay: true,
    get Metadata() { return metadata(); },
    get PlaybackStatus() { return status; },
});
root.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
player.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
Gio.bus_own_name(Gio.BusType.SESSION, 'org.mpris.MediaPlayer2.gbtest', Gio.BusNameOwnerFlags.NONE, null, null, null);
new GLib.MainLoop(null, false).run();
