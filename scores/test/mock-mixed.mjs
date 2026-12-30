// A busy Premier League day: two live games (one ARS), a final, upcoming kickoffs.
import { ev, T } from "./fixtures.mjs";
let calls = 0;
export default (url) => {
  if (!url.includes("sports.core.api.espn.com")) return null;
  calls++;
  const now = Date.now();
  // The ARS score changes on the second poll, to exercise the goal flash + LED.
  const arsGoals = calls >= 2 ? 2 : 1;
  return { count: 5, items: [
    ev("1", now - 2 * 3600e3, "post", "STATUS_FULL_TIME", "FT", T.CHE, T.MAN, 2, 0, { venue: "Stamford Bridge" }),
    ev("2", now - 50 * 60e3, "in", "STATUS_SECOND_HALF", "67'", T.ARS, T.LIV, arsGoals, 1, { clock: "67'", period: 2 }),
    ev("3", now - 40 * 60e3, "in", "STATUS_HALFTIME", "HT", T.TOT, T.MNC, 0, 0, { venue: "Tottenham Hotspur Stadium" }),
    ev("4", now + 90 * 60e3, "pre", "STATUS_SCHEDULED", "", T.NEW, T.AVL, 0, 0, { venue: "St James' Park", city: "Newcastle" }),
    ev("5", now + 26 * 3600e3, "pre", "STATUS_SCHEDULED", "", T.MNC, T.ARS, 0, 0, { venue: "Etihad Stadium", city: "Manchester" }),
  ] };
};
