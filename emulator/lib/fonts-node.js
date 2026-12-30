// Loads the firmware fonts from ../fonts for Node.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFont } from "./font.js";
import { FONT_FILES } from "./raster.js";
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fonts");
export function loadFonts() {
  const out = {};
  for (const [name, file] of Object.entries(FONT_FILES)) out[name] = parseFont(fs.readFileSync(path.join(dir, file + ".font")));
  return out;
}
