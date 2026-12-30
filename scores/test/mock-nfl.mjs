// NFL: live game with down & distance, overtime final.
import { ev, T } from "./fixtures.mjs";
export default (url) => {
  if (!url.includes("sports.core.api.espn.com")) return null;
  const now = Date.now();
  return { count: 3, items: [
    ev("21", now - 3600e3, "in", "STATUS_IN_PROGRESS", "4:12 - 3rd", T.WSH, T.PHI, 17, 24, { clock: "4:12", period: 3, dp: "3rd", venue: "Northwest Stadium", city: "Landover", situation: { down: 2, distance: 4, isRedZone: true } }),
    ev("22", now - 5 * 3600e3, "post", "STATUS_FINAL", "Final/OT", T.BUF, T.KC, 30, 33, { venue: "Highmark Stadium", city: "Orchard Park" }),
    ev("23", now + 20 * 3600e3, "pre", "STATUS_SCHEDULED", "", T.KC, T.PHI, 0, 0, { venue: "GEHA Field at Arrowhead Stadium", city: "Kansas City" }),
  ] };
};
