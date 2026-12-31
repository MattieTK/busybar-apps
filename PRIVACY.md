# Privacy

These apps run on your BUSY Bar. They have no server of their own, no accounts, no analytics and no ads, and nothing
is ever sent to the author.

What you type in an app's settings (names, tokens, API keys) is stored on your bar. To do their job, some apps then
ask a service on the internet for data. That service sees your internet address (IP), as with any website you open,
plus what is in this table.

| App | Contacts | What it sends | Their privacy policy |
|---|---|---|---|
| Agile Prices | Octopus Energy | Your region and tariff. Your postcode, only if you enter one, to look up the region | [Octopus Energy](https://octopus.energy/policies/privacy-policy/) |
| Notify | ntfy.sh, or your own ntfy server | Your topic, your access token if you set one, and, when you press Start, a "seen" reply with the message's title (its text if it has none) and your bar's name | [ntfy](https://docs.ntfy.sh/privacy/) |
| Now Playing | ListenBrainz or Last.fm, whichever you choose | Your username there, and your API key for Last.fm | [ListenBrainz](https://metabrainz.org/privacy), [Last.fm](https://www.last.fm/legal/privacy) |
| Transit | Transport for London | The stops and lines you enter, and your API key if you set one | [TfL](https://tfl.gov.uk/corporate/privacy-and-cookies/) |
| Follower Count | Only the services you add a counter for: GitHub, Bluesky, a Mastodon server, YouTube, npm, Codeberg | The account or project name to count, and your GitHub token or YouTube API key if you set one | [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement), [Bluesky](https://bsky.social/about/support/privacy-policy), your Mastodon server's own, [Google](https://policies.google.com/privacy), [npm](https://docs.npmjs.com/policies/privacy), [Codeberg](https://codeberg.org/Codeberg/org/src/branch/main/PrivacyPolicy.md) |
| Glance for HA | Your own Home Assistant, at the address you enter | Your access token, the entities you list and the actions you press | none, it is your server |
| Speed Test | A helper script on your own computer, which contacts Cloudflare | Meaningless test data, to measure the speed | [Cloudflare](https://www.cloudflare.com/privacypolicy/) |
| Scores | ESPN | The league and the dates you look at. Your list of teams stays on the bar | [ESPN (Disney)](https://privacy.thewaltdisneycompany.com/en/) |
| Ticker | CoinGecko and Yahoo Finance; CNBC if Yahoo does not answer | The coins and shares in your list | [CoinGecko](https://www.coingecko.com/en/privacy), [Yahoo](https://legal.yahoo.com/us/en/yahoo/privacy/index.html), [CNBC (Versant)](https://www.versantprivacy.com/privacy) |
| NET Cloud | Yahoo Finance | The share symbol | [Yahoo](https://legal.yahoo.com/us/en/yahoo/privacy/index.html) |
| World Clock, Countdown, Bar Dash | Nothing | Nothing: they work offline | |

ntfy topics on ntfy.sh are public: anyone who knows the name can read them, so pick one that is hard to guess.

To remove what an app has stored, clear its settings or remove the app from your bar.

Questions: [open an issue](https://github.com/MattieTK/busybar-apps/issues).
