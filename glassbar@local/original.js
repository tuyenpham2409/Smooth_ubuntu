// Keeps Ubuntu's dock out of sight while the bar takes its place. No setting is changed and the extension of the dock
// is left alone, so it is back at once when the bar goes away, whatever happens. GNOME's top bar stays as it is.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DOCK = 'dashtodockContainer';

export class Original {
    constructor() {
        // the dock is made anew when its settings or the screens change
        Main.uiGroup.connectObject('child-added', (_group, actor) => {
            if (actor.name === DOCK)
                this._hide(actor);
        }, this);
        this._docks().forEach(dock => this._hide(dock));
        this._dash = this._docks().length ? null : Main.overview.dash; // without that dock GNOME has one in the overview
        this._dash?.hide();
    }

    destroy() {
        Main.uiGroup.disconnectObject(this);
        this._docks().forEach(dock => {
            dock.disconnectObject(this);
            dock.show();
        });
        this._dash?.show();
    }

    _docks() {
        return Main.uiGroup.get_children().filter(({name}) => name === DOCK);
    }

    _hide(dock) {
        dock.hide();
        dock.connectObject('show', () => dock.hide(), this);
    }
}
