// Generates the breathing session-dot animations (1x1 px, 2 s cycle, 24 fps, sine ease 12% -> 100%).
//   node netcloud/design/make-pulse.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeAnim } from "../../tools/anim.mjs";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "animations");
const FPS = 24, FRAMES = 48, MIN = 0.12;
const COLORS = { amber: [0xff, 0xb0, 0x00], green: [0x34, 0xc7, 0x59] };
for (const [name, [r, g, b]] of Object.entries(COLORS)) {
  const frames = [];
  for (let i = 0; i < FRAMES; i++) {
    const k = MIN + (1 - MIN) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAMES));
    frames.push(Uint8Array.from([r * k, g * k, b * k, 255].map(Math.round)));
  }
  const file = path.join(out, `pulse_${name}_1x1.anim`);
  fs.writeFileSync(file, encodeAnim({ width: 1, height: 1, fps: FPS, frames }));
  console.log(file, fs.statSync(file).size, "bytes");
}
