// Counter sources. Internally each is a spec, "<source>:<name>"; every request is a few KB at most.
//
//   github:torvalds                  followers     api.github.com/users/{u}            ~1.2 KB
//   github:busy-app/busybar-firmware stars         api.github.com/repos/{o}/{r}        ~6.4 KB
//   bsky:bsky.app                    followers     public.api.bsky.app getProfile      ~2.3 KB
//   mastodon:Gargron@mastodon.social followers     {instance}/api/v1/accounts/lookup   ~2 KB
//   youtube:UC... | youtube:@handle  subscribers   YouTube Data API v3 (API key)       ~0.2 KB
//   npm:react                        downloads/wk  api.npmjs.org/downloads/point       ~0.1 KB
//   codeberg:forgejo                 followers     codeberg.org/api/v1/users/{u}       ~1 KB

import { getJson, HttpError, qs } from "@shared/net";
import { ascii } from "@shared/text";

export type Kind = "github" | "repo" | "bsky" | "mastodon" | "youtube" | "npm" | "codeberg";

export interface Counter {
  /** The setting as typed, normalised: stable key for baselines. */
  key: string;
  kind: Kind;
  /** Shown under the number, e.g. "torvalds", "busybar-firmware". */
  label: string;
  /** "followers", "stars", "subs", "dl/wk". */
  unit: string;
  name: string;
  value: number | null;
  error: string;
  updatedAt: number;
}

export interface Keys { youtube: string; github: string }

const UNITS: Record<Kind, string> = { github: "followers", repo: "stars", bsky: "followers", mastodon: "followers", youtube: "subs", npm: "dl/week", codeberg: "followers" };

/** Parses "github:torvalds" etc. Returns an error string for unusable specs. */
export function parseSpec(spec: string): Counter | string {
  const s = spec.trim();
  const m = /^([a-z]+)\s*:\s*(.+)$/i.exec(s);
  if (!m) return `"${s.slice(0, 20)}": use source:name`;
  let src = m[1]!.toLowerCase();
  let name = m[2]!.trim().replace(/^@(?=[^@]+@)/, "");
  if (src === "gh") src = "github";
  if (src === "bluesky") src = "bsky";
  if (src === "yt") src = "youtube";
  if (src === "masto") src = "mastodon";
  let kind: Kind;
  let label = name;
  if (src === "github") {
    if (/^[\w.-]+\/[\w.-]+$/.test(name)) { kind = "repo"; label = name.split("/")[1]!; }
    else if (/^[\w-]+$/.test(name)) kind = "github";
    else return `GitHub: bad name "${name.slice(0, 16)}"`;
  } else if (src === "bsky") {
    name = name.replace(/^@/, "");
    if (!/^[\w.-]+$/.test(name)) return "Bluesky: use a handle";
    if (name.indexOf(".") === -1) name += ".bsky.social";
    kind = "bsky";
    label = name.replace(/\.bsky\.social$/, "");
  } else if (src === "mastodon") {
    if (!/^[\w.]+@[\w.-]+\.[a-z]{2,}$/i.test(name)) return "Mastodon: use user@instance";
    kind = "mastodon";
    label = name.split("@")[0]!;
  } else if (src === "youtube") {
    if (!/^(UC[\w-]{22}|@[\w.-]{3,30})$/.test(name)) return "YouTube: UC... id or @handle";
    kind = "youtube";
    label = name.charAt(0) === "@" ? name.slice(1) : "channel";
  } else if (src === "npm") {
    if (!/^(@[\w.-]+\/)?[\w.-]+$/.test(name)) return "npm: bad package name";
    kind = "npm";
    label = `${name} dl/wk`;
  } else if (src === "codeberg") {
    if (!/^[\w.-]+$/.test(name)) return "Codeberg: bad user name";
    kind = "codeberg";
  } else return `Unknown source "${src.slice(0, 10)}"`;
  return { key: `${kind}:${name.toLowerCase()}`, kind, label: ascii(label), unit: UNITS[kind], name, value: null, error: "", updatedAt: 0 };
}

/**
 * Builds a counter from the two settings: the source picked in the list and the account as typed.
 * Also takes a pasted profile link or a full "source:name", which then decide the source.
 */
export function parseAccount(source: string, account: string): Counter | string {
  let a = account.trim();
  if (/^(github|gh|bsky|bluesky|mastodon|masto|youtube|yt|npm|codeberg)\s*:/i.test(a)) return parseSpec(a);
  let src = source === "repo" ? "github" : source;
  const link = /^(?:https?:\/\/)?(?:www\.)?([\w-]+(?:\.[\w-]+)+)\/(.+?)\/*(?:[?#].*)?$/i.exec(a);
  if (link) {
    const host = link[1]!.toLowerCase();
    const path = link[2]!;
    if (host === "github.com") { src = "github"; a = path.split("/").slice(0, 2).join("/"); }
    else if (host === "bsky.app") { src = "bsky"; a = path.replace(/^profile\//, "").split("/")[0]!; }
    else if (host === "youtube.com" || host === "m.youtube.com") { src = "youtube"; a = path.replace(/^channel\//, "").split("/")[0]!; }
    else if (host === "npmjs.com") { src = "npm"; a = path.replace(/^package\//, ""); }
    else if (host === "codeberg.org") { src = "codeberg"; a = path.split("/")[0]!; }
    else if (path.charAt(0) === "@") { src = "mastodon"; a = `${path.split("/")[0]}@${host}`; }
  } else if (source === "repo" && a.indexOf("/") === -1) return "Repo: use owner/name";
  if (src === "github" || src === "codeberg") a = a.replace(/^@/, "");
  if (src === "youtube" && !/^(@|UC[\w-]{22}$)/.test(a)) a = `@${a}`;
  return parseSpec(`${src}:${a}`);
}

const GH_HEADERS = (token: string): Record<string, string> => {
  const h: Record<string, string> = { "User-Agent": "BUSY-Bar-Follower-Count", Accept: "application/vnd.github+json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
};

/** Fetches the current count. Throws Error with a short, screen-ready message. */
export async function fetchCount(c: Counter, keys: Keys): Promise<number> {
  try {
    switch (c.kind) {
      case "github": {
        const d = await getJson<{ followers?: number }>(`https://api.github.com/users/${encodeURIComponent(c.name)}`, GH_HEADERS(keys.github));
        return need(d.followers);
      }
      case "repo": {
        const d = await getJson<{ stargazers_count?: number }>(`https://api.github.com/repos/${c.name}`, GH_HEADERS(keys.github));
        return need(d.stargazers_count);
      }
      case "bsky": {
        const d = await getJson<{ followersCount?: number }>(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile${qs({ actor: c.name })}`);
        return need(d.followersCount);
      }
      case "mastodon": {
        const [user, host] = c.name.split("@");
        const d = await getJson<{ followers_count?: number }>(`https://${host}/api/v1/accounts/lookup${qs({ acct: user })}`);
        return need(d.followers_count);
      }
      case "youtube": {
        if (!keys.youtube) throw new Error("Needs YouTube API key");
        const by = c.name.charAt(0) === "@" ? { forHandle: c.name } : { id: c.name };
        const d = await getJson<{ items?: Array<{ statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }> }>(
          `https://www.googleapis.com/youtube/v3/channels${qs({ part: "statistics", ...by, fields: "items(statistics(subscriberCount,hiddenSubscriberCount))", key: keys.youtube })}`,
        );
        const st = d.items?.[0]?.statistics;
        if (!st) throw new Error("Channel not found");
        if (st.hiddenSubscriberCount) throw new Error("Subscriber count hidden");
        return need(Number(st.subscriberCount));
      }
      case "npm": {
        const d = await getJson<{ downloads?: number }>(`https://api.npmjs.org/downloads/point/last-week/${c.name}`);
        return need(d.downloads);
      }
      case "codeberg": {
        const d = await getJson<{ followers_count?: number }>(`https://codeberg.org/api/v1/users/${encodeURIComponent(c.name)}`);
        return need(d.followers_count);
      }
    }
  } catch (err) {
    throw new Error(friendly(err, c));
  }
}

function need(n: number | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n)) throw new Error("No count in reply");
  return n;
}

function friendly(err: unknown, c: Counter): string {
  if (err instanceof HttpError) {
    if (err.status === 404 || (err.status === 400 && c.kind === "bsky")) return c.kind === "repo" ? "Repo not found" : c.kind === "npm" ? "Package not found" : "Account not found";
    if (err.status === 403 && c.kind === "youtube") return "YouTube key rejected";
    if (err.status === 400 && c.kind === "youtube") return "YouTube key invalid";
    if (err.status === 403 || err.status === 429) return "Rate limited, waiting";
    if (err.status === 401) return "Token rejected";
    return `HTTP ${err.status}`;
  }
  const m = err instanceof Error ? err.message : String(err);
  if (/timed out/.test(m)) return "Timed out";
  if (/unreachable|fetch failed|network/i.test(m)) return "No connection";
  return m.slice(0, 32);
}
