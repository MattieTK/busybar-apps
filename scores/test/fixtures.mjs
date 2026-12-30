// Synthetic ESPN core v3 pages for emulator tests (shape copied from real responses).
const iso = (ms) => new Date(ms).toISOString().slice(0, 16) + "Z";
export function team(abbr, name, color, alt) { return { abbreviation: abbr, shortDisplayName: name, displayName: name, color, alternateColor: alt }; }
export function ev(id, startMs, state, name, short, home, away, hs, as, extra = {}) {
  return {
    id, date: iso(startMs), timeValid: true,
    competitions: [{
      date: iso(startMs), timeValid: true,
      status: { displayClock: extra.clock ?? "0:00", period: extra.period ?? 0, displayPeriod: extra.dp ?? "", type: { name, state, shortDetail: short, detail: extra.detail ?? short } },
      venue: { fullName: extra.venue ?? "Emirates Stadium", address: { city: extra.city ?? "London" } },
      situation: extra.situation,
      competitors: [
        { homeAway: "home", winner: state === "post" && +hs > +as, team: home, score: state === "pre" ? undefined : { displayValue: String(hs) } },
        { homeAway: "away", winner: state === "post" && +as > +hs, team: away, score: state === "pre" ? undefined : { displayValue: String(as) } },
      ],
    }],
  };
}
export const T = {
  ARS: team("ARS", "Arsenal", "e20520", "132257"), LIV: team("LIV", "Liverpool", "d11317", "ffffff"),
  CHE: team("CHE", "Chelsea", "144992", "ffffff"), MAN: team("MAN", "Man United", "da020e", "4169E1"),
  TOT: team("TOT", "Tottenham", "ffffff", "0B1426"), MNC: team("MNC", "Man City", "99c5ea", "000000"),
  NEW: team("NEW", "Newcastle", "000000", "ffffff"), AVL: team("AVL", "Aston Villa", "660e36", "000000"),
  PHI: team("PHI", "Eagles", "06424d", "000000"), WSH: team("WSH", "Commanders", "5a1414", "ffb612"),
  KC: team("KC", "Chiefs", "e31837", "ffb612"), BUF: team("BUF", "Bills", "00338d", "d50a0a"),
};
