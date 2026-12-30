// Emulator --mock for Now Playing. Pick a scenario with NP_MOCK=<name>:
//   Last.fm:      lfm-playing (array: now playing + last scrobble), lfm-idle (single object, 12 min ago),
//                 lfm-empty (no scrobbles), lfm-badkey (403 error 10), lfm-nouser (404 error 6),
//                 lfm-private (error 17), lfm-ratelimit (error 29), lfm-garbage (HTML 502)
//   ListenBrainz: lb-transition (playing for 2 polls, then stops; listens has the track),
//                 lb-empty (never listened), lb-404 (unknown user), lb-500, lb-nonascii
// Anything not matched passes through to the real network.
const MODE = process.env.NP_MOCK || "lfm-playing";
let lbCalls = 0;
const now = () => Math.floor(Date.now() / 1000);
const img = (size) => ({ size, "#text": `https://lastfm.freetls.fastly.net/i/u/${size}/2a96cbd8b46e442fc41c2b86b821562f.png` });

function lfmTrack(name, artist, album, playing, uts) {
  const t = {
    artist: { mbid: "", "#text": artist }, streamable: "0", image: [img("34s"), img("64s"), img("174s"), img("300x300")],
    mbid: "", album: { mbid: "", "#text": album }, name, url: `https://www.last.fm/music/${encodeURIComponent(artist)}/_/${encodeURIComponent(name)}`,
  };
  if (playing) t["@attr"] = { nowplaying: "true" };
  else t.date = { uts: String(uts), "#text": "02 Nov 2026, 01:00" };
  return t;
}
const lfmErr = (status, error, message) => new Response(JSON.stringify({ message, error }), { status, headers: { "content-type": "application/json" } });
const attr = { user: "testuser", totalPages: "4521", page: "1", perPage: "1", total: "4521" };

export default async function mock(url) {
  const u = new URL(url);
  if (u.hostname === "ws.audioscrobbler.com") {
    switch (MODE) {
      case "lfm-playing": return { recenttracks: { track: [
        lfmTrack("Everything In Its Right Place", "Radiohead", "Kid A", true),
        lfmTrack("Idioteque", "Radiohead", "Kid A", false, now() - 260)], "@attr": attr } };
      case "lfm-idle": return { recenttracks: { track: lfmTrack("Hyperballad", "Björk", "Post", false, now() - 12 * 60), "@attr": attr } };
      case "lfm-empty": return { recenttracks: { track: [], "@attr": { ...attr, total: "0" } } };
      case "lfm-badkey": return lfmErr(403, 10, "Invalid API key - You must be granted a valid key by last.fm");
      case "lfm-nouser": return lfmErr(404, 6, "User not found");
      case "lfm-private": return lfmErr(403, 17, "Login: User required to be logged in");
      case "lfm-ratelimit": return lfmErr(429, 29, "Rate Limit Exceeded");
      case "lfm-garbage": return new Response("<html><body>502 Bad Gateway</body></html>", { status: 502 });
    }
  }
  if (u.hostname === "api.listenbrainz.org") {
    const playingNow = u.pathname.endsWith("/playing-now");
    const meta = { artist_name: "Daft Punk", track_name: "Digital Love", release_name: "Discovery" };
    switch (MODE) {
      case "lb-transition":
        if (playingNow) {
          lbCalls++;
          return { payload: { count: lbCalls <= 2 ? 1 : 0, listens: lbCalls <= 2 ? [{ playing_now: true, track_metadata: meta }] : [], playing_now: true, user_id: "test" } };
        }
        return { payload: { count: 1, listens: [{ listened_at: now() - 30, track_metadata: meta }], user_id: "test" } };
      case "lb-empty":
        return { payload: { count: 0, listens: [], playing_now: playingNow || undefined, user_id: "test" } };
      case "lb-404":
        return new Response(JSON.stringify({ code: 404, error: "Cannot find user: nobody_here" }), { status: 404 });
      case "lb-500":
        return new Response("Internal Server Error", { status: 500 });
      case "lb-nonascii":
        if (playingNow) return { payload: { count: 1, listens: [{ playing_now: true, track_metadata: { artist_name: "Sigur Rós", track_name: "Hoppípolla", release_name: "Takk…" } }] } };
        return { payload: { count: 0, listens: [] } };
    }
  }
  return null;
}
