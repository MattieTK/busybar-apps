// "This app needs a setting only you can type" screen.
//
// The bar itself can only edit switches, numbers and lists. Text (a username, an API key, a stop name)
// is typed in the settings page the bar serves at http://<bar ip> > Apps > <app>. Nothing on the bar
// says so, so this does: the front names what is missing and where to add it, and the back display
// shows a QR code that opens the page on a phone. Pair it with watchSettings(), which restarts the
// app as soon as the setting is saved.

import { getAccessMode, getWifiAddress } from "./device";
import type { Frame } from "./frame";
import type { Lifecycle } from "./lifecycle";
import { qrXpm } from "./qr";
import type { Screen } from "./screen";
import { C, message } from "./ui";

/** Where the bar serves its settings page over a USB cable. */
const USB_ADDRESS = "10.0.4.20";

export class Setup {
  /** Null until known; "" when the page can't be reached over Wi-Fi. */
  private address: string | null = null;
  private code = "";
  private readonly appName: string;
  private readonly missing: string;

  /**
   * @param missing what to add, short enough for one line: "Add your username".
   * Repaints `screen` when the address is known, and keeps it current while the app runs.
   */
  constructor(app: Lifecycle, screen: Screen, appName: string, missing: string) {
    this.appName = appName;
    this.missing = missing;
    const look = () => {
      this.lookUp().then((address) => {
        if (app.stopped || address === this.address) return;
        this.address = address;
        this.code = address ? qrXpm(`HTTP://${address}`, 3) : "";
        screen.paint();
      }).catch((err: unknown) => console.error(`setup: ${err instanceof Error ? err.message : String(err)}`));
    };
    look();
    app.interval(look, 10_000);
  }

  private async lookUp(): Promise<string> {
    const address = await getWifiAddress();
    if (!address || (await getAccessMode()) === "disabled") return "";
    return address;
  }

  draw(f: Frame): void {
    const where = this.address || USB_ADDRESS;
    const over = this.address === "" ? "USB: " : "";
    message(f, this.missing, this.address === null ? "Finding address..." : `${over}${where} > Apps > ${this.appName}`);

    if (this.address === null) return;
    // Back display: 160x80, of which the firmware's status bar covers the last 12 columns.
    const back = "back" as const;
    f.rect("su-bg", 0, 0, 148, 80, { fill: C.black, display: back });
    let x = 4;
    if (this.code) {
      f.rect("su-paper", 0, 0, 80, 80, { fill: C.white, display: back });
      f.xpm("su-qr", this.code, 8, 8, undefined, back);
      x = 84;
    }
    const line = (id: string, text: string, y: number, color: string) => f.text(id, text, x, y, { font: "small", color, display: back, width: 147 - x, scroll: 600 });
    line("su-1", this.code ? "Scan, or open" : "No Wi-Fi access.", 4, C.dim);
    line("su-2", this.code ? where : `USB cable: ${where}`, 14, C.white);
    line("su-3", "then Apps >", 28, C.dim);
    line("su-4", this.appName, 38, C.white);
    line("su-5", this.missing, 60, C.white);
  }
}
