// No games today; the next game is in 3 days.
import { ev, T } from "./fixtures.mjs";
export default (url) => {
  if (!url.includes("sports.core.api.espn.com")) return null;
  if (/dates=\d{8}&/.test(url)) return { count: 0, items: [] };
  const t = Date.now() + 3 * 86400e3;
  return { count: 1, items: [ev("9", t, "pre", "STATUS_SCHEDULED", "", T.ARS, T.CHE, 0, 0)] };
};
