// A stand-in for UPower on the private bus of the test session. ONBATTERY=1 starts "on battery".
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

let onBattery = GLib.getenv('ONBATTERY') === '1';
const upower = Gio.DBusExportedObject.wrapJSObject(
    '<node><interface name="org.freedesktop.UPower"><property name="OnBattery" type="b" access="read"/></interface></node>',
    {get OnBattery() { return onBattery; }});
const control = Gio.DBusExportedObject.wrapJSObject(
    '<node><interface name="org.test.Power"><method name="Set"><arg type="b" direction="in"/></method></interface></node>',
    {Set(value) { onBattery = value; upower.emit_property_changed('OnBattery', new GLib.Variant('b', value)); }});
upower.export(Gio.DBus.session, '/org/freedesktop/UPower');
control.export(Gio.DBus.session, '/org/freedesktop/UPower');
Gio.bus_own_name(Gio.BusType.SESSION, 'org.freedesktop.UPower', Gio.BusNameOwnerFlags.NONE, null, null, null);
new GLib.MainLoop(null, false).run();
