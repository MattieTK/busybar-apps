// Starter app built on the kit: a frame redrawn on state changes, Back quits.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { C } from "@shared/ui";

const APP = manifest.id;
let count = 0;

function draw(f: Frame): void {
  f.text("title", manifest.name, 36, 0, { font: "small", color: C.white, align: "top_mid" });
  f.text("count", String(count), 36, 8, { font: "small", color: C.dim, align: "top_mid" });
}

function main(): void {
  const screen = new Screen(APP, draw);
  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (e.key === "encoder") { count += e.delta; screen.paint(); }
  });
  screen.paint();
}

main();
