# Cinema HQ source coverage

Checked November 27, 2026 against the 33 names in the TV screenshots, the [Cinema HQ v9.1 release](https://github.com/Inside4ndroid/Cinema-HQ/releases/tag/v9.1), provider-published routes, and public movie or episode pages. The sample titles were *Big Buck Bunny* (2008) and *Black Mirror* S1E1 unless indicated. These observations are from one network. The 111477 add-on, RiveStream and VidZee rows were re-probed later the same day. An HTTP 200 for HTML establishes page access only. MovieReckon counts verified files and streams separately from external options.

| Screenshot name | Public address or evidence | MovieReckon coverage and observed result |
|---|---|---|
| HDHub | [Catalog](https://new17.hdhub4u.cl/) | Existing watch and download importer. The preceding host redirected here. Individual files still require verification. |
| 4KHDHub | [Catalog](https://4khdhub.one/) | Existing watch and download importer. Each file card is parsed independently so an unscoped pack cannot inherit the preceding episode. |
| VidSrc | [Published mirror list](https://vidsrc.domains/) | External player on the published vidsrc2.ru mirror. Movie and episode pages returned player frames. The app-listed vidsrc.buzz endpoint returned 403. |
| 2Embed | [Provider API examples](https://www.2embed.cc/) | External player. Both test URLs returned the correct title over HTTP. Browser testing did not confirm playback. |
| VidApi | [Movie and episode formats](https://vidapi.ru/api) | External player. The episode route on vaplayer.ru returned a player frame. |
| VidSrcSh | [Player documentation](https://vidsrc.sh/vidsrc/docs/) | External player. The .sh episode route returned a player frame. Shares a service with the VidSrc mirror. |
| CineSrc | [Player documentation](https://cinesrc.st/docs) | External player. The episode page responded using the documented season and episode parameters. |
| VidSpark | [Player documentation](https://vidspark.to/) | External player. The movie and exact episode routes responded. |
| VidRock | [Player documentation](https://vidrock.net/) | External player. The episode route responded. |
| VidNestTV | [Player documentation](https://vidnest.fun/) | External player. The episode route responded. The new.vidnest.fun host returned 523. |
| VidBolt | [App-listed domain](https://vidbolt.xyz/) | Blocked in both the HTTP and browser checks. The alternate .pro domain also returned 403. |
| CNO | [Episode page](https://cno.to/watch/show/42009-black-mirror/1/1) | External player. The movie page matched title and year. The episode page identified The National Anthem. |
| YaStream | [Public add-on manifest](https://yastream.tamthai.de/manifest.json) | The initial tests returned empty lists. A second movie returned a URL whose response did not contain a valid HLS manifest. |
| FrameXTV | [Related public player](https://streamos.top/) | The original site timed out. Cinema HQ lists StreamOS as a related host. External catalog search through StreamOS. The direct movie route displayed inconsistent titles across browser checks, so the integration uses title search. |
| MovieBox | [Title search](https://officialmoviebox.com/web/searchResult?keyword=Black%20Mirror) | External catalog search. The results included multiple Black Mirror seasons. The viewer selects an edition on the site. |
| 111477 | [Public file catalog](https://a.111477.xyz/) and [Stremio add-on](https://st.111477.xyz/manifest.json) | MovieReckon reads the movie folder or exact season listing, filters by title and episode, and checks bytes before displaying any file. The latest movie file probes returned 403 and the episode probes returned 429. **Add-on route (integrated in `addonFiles.ts`, listed before directory files and byte-checked the same way):** `st.111477.xyz/config/<base64url of "https://a.111477.xyz/::sort=file-desc::limit=3">/stream/{movie/<imdb>,series/<imdb>:<s>:<e>}.json` returns named files on `*.workers.dev` mirrors. Both sample titles returned exact matches (the S1E1 lookup returned three 1080p files). The sample MP4 answered a byte-range request with 206, `Access-Control-Allow-Origin: *`, MP4 `ftyp` bytes and no referrer requirement, so it can play in the browser; MKV results are downloads. The add-on host rate-limits quickly (Cloudflare 1015 after a few requests). |
| RiveStream | [Domain list](https://watch.rivestream.us/domains) and [API documentation](https://www.rivestream.app/embed/docs) | External watch and download pages on rivestream.pro. The .pro, .us and .win mirrors returned the episode download page. The movie download page displayed the correct title in Chrome. **Adapter not pursued:** the stream API (`/api/backendfetch`) answers `400 Missing secret key` on .pro and timed out on .app; Cinema HQ computes the key by re-implementing the site's obfuscated key scheme, which is an access control, not a public API. |
| ThugTV | [Player documentation](https://embed.thugtv.st/docs) | External player. Both title pages responded. Starting the movie reported an unavailable stream on the selected server. |
| VidQueen | [Player documentation](https://vidqueen.st/) | External player. Both title routes responded. The movie player reported the sample title unavailable. |
| WatchOut | [Provider's season feed](https://github.com/Watchout2025/api/tree/main/hls/tv/42009) | The feed lists episode-specific playlists. The S1E1 playlist could not be reached. The provider frontend redirects standalone visitors without a media URL. |
| PurStream | [Current domain status](https://purstream.wiki/api/status) | External catalog lookup. The public search returned an exact title and year match for Black Mirror, and the current public site listed its seasons and episodes. |
| LMScript | [App-listed origin](https://lmscript.xyz/) | The root returned diagnostic JSON. No usable public title-specific player or download was established. |
| LookMovie | [Official mirror list](https://lm2.cx/d/2-official-mirror-list) | External catalog search. The .to primary timed out. The .4 mirror (lookmovie4.to) returned a matching Black Mirror title result. |
| TrendiMovies | [App-listed catalog](https://trendimovies.com/) | The catalog returned 403 and sampled title routes did not respond. |
| VidLink | [Player documentation](https://vidlink.pro/) | External player. The exact episode route responded. |
| NetPlayz | api.hwnou.com in the Cinema HQ release | The API root returned 404. No public title-specific web player or download was established. |
| MeowTV | [App-listed frontend](https://meowtv.ru/) | The frontend and sample movie API request did not respond. |
| FSOnline | [Title search](https://www3.fsonline.tv/search?keyword=Black%20Mirror) | External catalog search. The .tv search returned the matching 2011 show. The .app host challenged requests. |
| Castle | api.hlowb.com in the Cinema HQ release | The API root returned 404. No public title-specific web player or download was established. |
| VidVault | [Episode download page](https://vidvault.to/tv/42009/1/1) | External conversion and download page. It listed 480p and 720p files with sizes for the correct episode. Both file probes returned 403. |
| VidZee | [Embed documentation](https://vidzee.wtf/) | External player. The exact episode route returned its episode player. **Not browser-playable:** `core.vidzee.wtf/streams/movie/<tmdb>?s=peak` returned an HLS playlist (other services returned 502), but the playlist host only serves requests whose `Origin` is `player.vidzee.wtf` (403 with no origin or a foreign origin, 200 with VidZee's own). Browsers set `Origin` themselves, so only a proxy could play it. |
| Vuflix | [App-listed catalog](https://vuflix.co/) | The movie and series URLs returned 403. |
| VixSrc | [Player documentation](https://vixsrc.to/) | The episode URL returned a challenge and the movie retry timed out. |

## Catalog status: live check on November 27, 2026

Requests used the importer's own User-Agent (`MovieReckon-SourceImporter/1.0`), one network, the search route each importer uses, and *Black Mirror* as the query. "Times out" means no response within 20 s; it can also mean a regional or ISP block on this network.

| Catalog | Working domain | Result |
|---|---|---|
| 4KHDHub | `4khdhub.one` | Home 0.5 s, search 0.7 s, 11 title matches |
| Bollyflix | `new1.bollyflix.tours` | Search 1.5 s, 26 matches. The configured default `bollyflix.co.za` and `bollyflix.church` time out. |
| UHDMovies | `uhdmovies.ceo` | Search 0.5 s, 21 matches. The default `.us.org` redirects to `.beauty`, which times out. |
| HDHub | `new17.hdhub4u.cl` (via `new14`) | Home 1.6 s. `new8` (the `HDHUB_BASE_URL` in `.env`) times out and `new10` no longer resolves. Its `?s=` search returns no results, so the importer reads the sitemap archive instead. |
| MoviesMod | none | `.fi` and `.meme` time out; `.tw` and `.uk.com` redirect to them; `.tw` search is behind a Cloudflare challenge. |
| Movies4U | none | `movies4u.one` times out. |
| RogMovies | none | `.cyou` and `.im` time out. |
| MoviesDrive | none | `new1.moviesdrive.cyou` times out. |
| 111477 directory | `a.111477.xyz` | Home answers with a Cloudflare challenge; the add-on route works (see above). |

All eleven external players in the panel (VidLink, CineSrc, VidSrc.sh, VidZee, VaPlayer, ThugTV, VidQueen, 2Embed, VidSrc2, RiveStream, VidVault) returned their episode page. Whether each plays inside the iframe was not checked.

## Fetch architecture

**What a search cost before.** Every search fans out to all eight catalogs. A dead default domain held each request for up to 10 s before the fallback domain was tried, and the working domain was remembered only in that server instance's memory for five minutes, so every cold instance paid it again. Catalogs that were down entirely were still searched every time, each until its own budget ran out. HDHub's sitemap crawl can take up to 90 s per search.

**What changed.**

| Change | Where |
|---|---|
| A finished search is reused for 6 hours (30 minutes if nothing was found); "Search again" forces a new one | `search.ts`, `cacheStore.ts` |
| Working-link verdicts are kept 45 minutes in Mongo; signed file and player URLs still expire on their own | `availability.ts` |
| Each catalog's working domain is saved in Mongo and tried first by every instance; a domain gets 6 s when another is left to try | `catalogDomains.ts` |
| A catalog whose last three searches failed is skipped for 15 minutes; "Search again" still tries it; the panel shows "N offline sources skipped" | `search.ts`, `cacheStore.ts` |
| Link checks run in parallel, best quality and healthiest hosts first; dead hosts go last | `useWorkingWatchLinks.ts`, `/api/watch-sources/health` |
| The 111477 add-on supplies browser-playable files directly | `addonFiles.ts` |

**Index ahead, resolve on demand.** The existing importer already builds a title index in Mongo (`watch_source_pages`, matched to TMDb). It used to run once a day with 20 pages per catalog, so on-demand search did most of the work. It now runs every 30 minutes as a Vercel Schedule (`watch-source-import`), skips catalogs that keep failing, keeps working domains saved, and timestamps its recent-posts snapshots so on-demand search reuses them (see `docs/watch-source-importer.md`, "Title index"). What still happens while the viewer waits is each catalog's own title search and fetching the matching post pages.

Possible further step: pre-import posts for titles that are trending or recently opened, so even the first viewer's search is a Mongo lookup.
