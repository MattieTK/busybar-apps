// Counts that grow on every refresh: the repo crosses 1,000 stars on the 2nd poll (party + LED + chime);
// a YouTube channel (needs a key: pass --set youtube_api_key='"x"') and npm.
let n = 0;
export default (url) => {
  if (url.includes("api.github.com/repos/")) { n++; return { stargazers_count: n === 1 ? 995 : 1003 }; }
  if (url.includes("api.github.com/users/")) return { followers: 12345 + n * 7 };
  if (url.includes("googleapis.com/youtube")) return url.includes("key=bad") ? new Response(JSON.stringify({ error: { code: 400 } }), { status: 400 }) : { items: [{ statistics: { subscriberCount: "2480000", hiddenSubscriberCount: false } }] };
  if (url.includes("api.npmjs.org")) return { downloads: 244728980 - n * 1000 };
  if (url.includes("bsky")) return { followersCount: 999999 + n };
  return null;
};
