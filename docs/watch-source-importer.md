# Watch source importer

The importer discovers new and updated HDHub posts, collects every published
quality and watch button in their download sections, matches content using TMDB,
and stores a durable snapshot in MongoDB. The lookup API reads those snapshots;
it never scrapes on a viewer request. Video traffic stays with the external host.

## Configuration

Use the existing `MONGODB_URI`, `MONGODB_DB_NAME`, and `TMDB_API_KEY`. Add a separate
random `CRON_SECRET` of at least 32 characters to the server environment. Never
use a `NEXT_PUBLIC_` variable for this secret. The optional configuration is:

| Variable | Default | Purpose |
| --- | --- | --- |
| `HDHUB_BASE_URL` | `https://new8.hdhub4u.cl` | Current public HTTPS origin |
| `WATCH_IMPORTER_ENABLED` | enabled | Set `false` to disable imports |
| `WATCH_IMPORT_BATCH_SIZE` | 20 | Max post jobs per invocation; range 1–100 |
| `WATCH_IMPORT_CONCURRENCY` | 3 | Parallel post workers; range 1–5 |
| `WATCH_IMPORT_DISCOVERY_PAGES` | 2 | Recent index pages; range 1–10 |
| `WATCH_IMPORT_REFRESH_HOURS` | 24 | Refresh interval for matched pages; range 1–168 |

The current public WordPress REST posts endpoint returned 403 during verification,
so discovery uses the published `/sitemap.xml` post indexes, supplemented by the home page and `/page/2/` etc. Archive indexes are cached in MongoDB for six hours, with conditional revalidation and stale snapshots on failure. Traversal is limited to 50 same-origin post sitemaps and a 90-second discovery budget; incomplete coverage is reported as partial. A read-only live check on 2026-10-17 found 14,260 post URLs across 15 post sitemaps in 8.2 seconds. Only same-origin post paths
are queued. Request timeouts, response size limits and redirect restrictions
bound fetches. The importer does not execute source scripts or fetch video files.

`vercel.json` declares a [Vercel Schedule](https://vercel.com/docs/schedules) named
`watch-source-import` that calls the protected GET endpoint every 30 minutes
(`*/30 * * * *`, UTC). Schedules allow a 15-minute minimum on Hobby, where the
older Cron Jobs were limited to once a day; Hobby adds up to 15 minutes of jitter,
which still fits a 30-minute cadence. Keep the schedule name stable: renaming it
resets its history. The endpoint still checks `Authorization: Bearer CRON_SECRET`
because it is a public path (it also serves manual `POST` seeding). New static
schedules start active in production and inactive in Preview. Local development
does not run schedules automatically; with the Vercel CLI, `vercel schedules invoke
watch-source-import --local` triggers one run.

## Run and preview

Signed-in users open **Watch movie / Watch series** on a detail page. A popup searches that TMDB title automatically and streams saved and newly matched results into separate Watch and Download tabs. Season and episode buttons open the same popup with the matching scope selected. Other provider pages are listed directly below supported actions.

The button calls `POST /api/watch-sources/fetch` using the existing HttpOnly
user session, a trusted Origin and the AJAX header. It never receives the cron
secret. The server requires authentication and limits each user to
six requests per minute. `TMDB_API_KEY` and `MONGODB_URI` are required; `CRON_SECRET`
is only needed by the scheduled/bearer endpoint below.

Automatic per-title discovery checks previously saved source pages, all cached post sitemap entries, and the configured recent-release index pages. Original and display titles select candidates; IMDb/TMDB identity still determines whether a page belongs to the selected title. Up to 100 matching candidate pages are checked per request; a limit or deadline cutoff reports partial coverage. HDHub's JS search proxy returned 403 to
server requests during verification. For a title missing from the published indexes, submit
its source-page URL through the authenticated endpoint's optional `sourceUrl` field. The server fetches
the title's canonical identity from TMDB and imports only matching candidates;
a supplied page for a different movie/series returns a validation error. This
manual action does not enqueue or import unrelated catalog entries.

The body for the session endpoint is:

```json
{ "contentId": 1078605, "contentType": "movie", "sourceUrl": "/weapons-2025-hindi-studio-dub-bluray-full-movie/" }
```

`sourceUrl` is optional and must belong to `HDHUB_BASE_URL`. Without it the server
discovers candidates automatically. The response distinguishes imported,
partially refreshed, not-found and busy states and includes the saved sources
directly, avoiding stale cached lookup responses after a manual import.

`GET /api/import/watch-sources` discovers archive and recent pages, enqueues them, and
processes a bounded batch. It requires the cron bearer secret. Responses report
discovery, queued/processed counts, updated/unchanged pages, matches, pending
matches, review items, errors and remaining due jobs. `skipped: true` indicates
another run holds the database lease or the importer is disabled.

`POST /api/import/watch-sources` with the same bearer header accepts:

```json
{
  "urls": ["/weapons-2025-hindi-studio-dub-bluray-full-movie/"],
  "dryRun": true
}
```

A dry run returns parsed links and matching results without MongoDB writes.
It accepts up to 10 URLs. With `dryRun: false`, up to 100 supplied URLs are queued
for refresh, and a bounded batch of those pages is processed. Subsequent runs
process remaining jobs. Send `{}` to POST to run normal discovery.

All manually supplied URLs must belong to `HDHUB_BASE_URL`. URL credentials,
non-HTTP links, IP literals, and cross-origin fetch redirects are rejected.

## Read sources for a MovieReckon title

```text
GET /api/watch-sources?contentType=movie&contentId=123
GET /api/watch-sources?contentType=tv&contentId=456&season=1
GET /api/watch-sources?contentType=tv&contentId=456&season=1&episode=2
```

`contentId` is the TMDB ID. The response contains source-page URLs, check times,
and link records with `kind` (`download`, `watch`, `collection`), quality,
resolution, codec, bit depth, size, formats, languages, season/episode scope and
`verification: "unverified"`. A watch link is a published player-page destination,
not a verified direct MP4/HLS URL. Collection links point to additional quality
pages; they remain labeled as collections and are not crawled on another origin.

Series-wide links and season packs are excluded from an episode lookup. An
explicit episode range is retained as `episode-range`, including its boundaries.
No missing episodes are synthesized. Movie, series, season and episode controls
open the same lazy popup with the selected scope. The popup shares one cached
snapshot per title; it does not request each episode separately. Saved and newly
matched results update that cache while the search runs. Detail pages make no
watch-source request before the popup opens. These controls are available to
signed-in viewers and are separate from Cinema administration.

## Matching and persistence

An IMDb ID is resolved with TMDB `/find`. Only one result of the expected media
type is assigned. Without an IMDb ID, a unique exact normalized title and release
year can match. Ambiguous or insufficient metadata is stored for review rather
than attached to a similar title. Pending/review pages retry every six hours so
new TMDB records can be matched later. Matching is independent of catalog caching:
the source appears when MovieReckon displays that TMDB title.

Mongo collections:

- `watch_source_pages`: one record per provider/post path, including link snapshot,
  match, validators, content hash, status, errors, and next check time.
- `watch_source_discovery`: cached discovered URLs and conditional-request validators.
- `watch_import_state`: atomic run lease and last run counters.

The importer uses conditional GETs, hashes parsed content rather than ads/sidebar
HTML, reuses known matches, and collapses repeated TMDB lookups within a run.
Discovery cannot reset an existing page's refresh time. Failures back off from
15 minutes up to 48 hours and preserve the last successful link snapshot.
Queue and match indexes are created before an import starts. Overlapping runs
are excluded using a Mongo lease; work stops starting new pages before the
function deadline and unfinished jobs remain due for the next run.

Changing `HDHUB_BASE_URL` keeps post identities stable across domain rotations.
Catalog redirects follow the provider-specific trusted origins described below; unknown domains still require configuration.
Old pages are periodically refreshed even when they leave the recent-post index.
Archive URLs enter the durable queue; each scheduled run processes a bounded batch, so initial catalog import completes over multiple runs. Per-title fetch checks matching archive candidates immediately without importing unrelated titles.
Source layout changes may require parser updates, and scraping success does not
establish whether third-party playback or iframe embedding works.

## Direct playback and external pages

### Additional watch players

Streamtape and MultiCloud watch links participate in the same availability checks as the existing players. Streamtape accepts the observed `streamtape.com`, `streamtape.cc`, `stape.fun`, and `shavetape.cash` aliases and opens the canonical embed page for that file ID. MultiCloud accepts its numbered `new` domains and requires redirects to preserve the player route and file ID.

GreenMotors watch buttons can resolve to these players directly or through a published HBLInks archive. Download and watch destination policies remain separate. Archives check every supported mirror in bounded batches, even after one succeeds. No provider scripts execute, no arbitrary redirect hosts are followed, and no full movie files are downloaded by the server.

Each new adapter requires a matching title, release year when supplied, exact episode, resolution and codec, then checks a bounded media prefix for MP4 or WebM. Deleted files, expired URLs, HTML responses, unsupported Matroska files and mismatched releases stay hidden. Checks expire within two minutes or before the signed media URL expires. The check response supplies `watchUrl` so **Watch** opens the verified player instead of the original wrapper. Provider names stay out of the visible action labels.

### Python resolver and deferred UI

Movie/series details render without importing the watch-source module or making a saved-source request. Clicking **Watch movie**, **Watch series**, or a scoped season/episode control loads the popup and starts its search. A circular indicator appears during loading. Every episode uses the same cached title snapshot, and mounting/focusing another episode does not trigger another refresh. Search results cancel any pending saved read before replacing that cache, so a late read cannot overwrite fresh links.

Search runs inside the lazy popup with loading, retry, cached results and separate Watch/Download tabs. Download qualities display as rows; **Get file link** checks only the selected file, then reveals its download action. Fetching/importing a title never resolves all final files in parallel.

`scripts/resolve_watch_links.py` is an independent Python 3.10+ resolver using the standard library. It accepts one JSON object `{ "title": "The Trap", "link": { ...savedWatchSourceLink } }` on stdin and returns `{ "downloads": [...] }`. Use `npm run resolve:links < /path/to/input.json`. It preserves the provider allowlists, title/episode/quality/codec matching, expiry checks, document caps and headers/one-byte probes used by the TypeScript resolver. It executes no third-party scripts and downloads no full media files.

`WATCH_SOURCE_RESOLVER=auto` starts the Python script only when a local **Get file link** request arrives, and uses TypeScript if Python is absent. `WATCH_SOURCE_RESOLVER=typescript` explicitly selects the existing engine. `WATCH_SOURCE_RESOLVER=python` requires a working Python executable locally or a configured worker. Each request selects one engine; a provider failure does not launch a second scrape in another language. No Python process starts during page loading or an ordinary saved-source lookup.

On Vercel, do not assume Python can be spawned inside a Node.js function. To use Python there, run `npm run worker:links` on a separate Python host, set `WATCH_SOURCE_PYTHON_SECRET` (32+ characters) on both services, and set `WATCH_SOURCE_PYTHON_URL=https://your-worker/resolve` on the app. The worker binds to `127.0.0.1:8765` by default; use a TLS reverse proxy for remote access. It accepts authenticated POST requests only and limits active resolutions to two. Without a worker, auto mode retains TypeScript on Vercel. `WATCH_SOURCE_PYTHON_BIN` selects a local executable. `WATCH_SOURCE_CA_BUNDLE` adds a trusted CA bundle; TLS verification always remains enabled.

Run Python checks with `python3 -B -m unittest discover -s scripts -p '*_test.py'`.

**Get file link** resolves supported HubCDN, HubDrive, directly published HubCloud and GreenMotors-wrapped downloads on demand. GreenMotors is decoded as bounded data: the observed payload selects either one supported provider file page or one `hblinks.lol/archives/<id>` page, whose content-area links expose supported mirrors. The resolver skips the advertising landing page, tries all bounded trusted mirrors under one deadline, preserves original title/quality/episode metadata, and deduplicates final file destinations (up to eight). HubCDN's published redirect data is decoded without loading its advertising page; HubDrive's file button is followed only through the known HubCloud and Gamerxyt paths. Only published R2 storage buttons and the exact `video-downloads.googleusercontent.com` host are considered. Returned filenames must match the selected title, season/episode or season pack, resolution and known codec. Newly parsed movie links also bind the release year immediately after the normalized title so remakes and longer sequel titles cannot substitute for the movie; TV episode matching uses season/episode rather than a series release year. A HEAD probe (or a one-byte range for a signed GET URL) checks file headers and availability. A 405/501 HEAD response retries once with a ranged GET. When Content-Disposition is absent, the URL basename may supply the filename, but the same title, episode, quality, codec, and MIME checks still apply. Underscore-separated release metadata is supported. HTML responses, redirects, wrong episodes, ambiguous targets and expired URLs are rejected. This checks filenames/headers, not the movie's contents. The final file goes directly from the storage host to the viewer; the API never buffers/proxies the full video. File links are generated when requested and can be refreshed because signed URLs expire. Other domains and unsupported/challenged flows retain their external-page option.

The document CSP allows HTTPS connections/media and local blob media/workers so HLS can run after SPA navigation. This broadens the connection/media destinations for rotating media hosts; script nonces and the existing frame allowlist remain enforced. No provider scripts are embedded in the player.

Imported labels such as WATCH or 1080p describe the publisher's link; they do not prove that the URL is a working video. Most saved URLs lead to third-party player/download pages. Unsupported pages appear directly below supported actions in each popup tab, labelled **Other provider pages · may show ads**.

**Play here** uses a native video element for HTTPS MP4/WebM files and lazily loaded hls.js for HLS, with native HLS as a compatibility fallback. It supports movie links and explicitly scoped single-episode links. Season packs and episode ranges are never substituted for a single episode. HLS quality and audio choices come from the actual manifest. Published MP4/WebM, MKV/MOV/AVI and ZIP/RAR/7z URLs have **Open / save file**; cross-origin servers and browsers determine whether they save or open. HLS manifests are not offered as movie downloads.

The signed-in `POST /api/watch-sources/resolve` endpoint accepts only a content ID/type and saved link ID, with origin/AJAX checks and a 20/minute per-user limit. It resolves Play4u movie pages by reading their published JSON and comparing both TMDB and IMDb identity. It does not execute provider scripts, follow ad chains, or fetch arbitrary URLs. Resolution happens on play, returns `no-store`, and is not persisted because stream URLs can expire. HDStream movie and single-episode pages are also supported: a bounded dictionary decoder reads the published JSON `links` object as text and never evaluates the packed player or advertising code. Provider-origin proxy alternatives are excluded because the observed endpoint omits CORS headers despite HTTP 200; the direct CDN master retains its actual quality variants. Hash-based HubStream links are also supported. The resolver reads the fixed-origin encrypted info/video API using its published HTTPS response protocol and checks both filenames, the saved ID and returned swarm ID. It follows the published TikTok configuration to read a master and up to two complete media playlists (1 MiB each), accepting only the observed signed CDN URL structure and fresh tokens. A capped 1 KiB range probe checks each variant's first segment for CORS and MPEG-TS packet sync. Validated playlist text travels in the resolution response and becomes a temporary browser Blob, released when the player closes. hls.js omits the app referrer where required. No provider script executes and no video segment is proxied; unverified or blocked alternatives are excluded.

Video segments and ordinary manifests travel directly from browser to media host. HubStream's bounded playlist metadata uses the resolution response because its playlist endpoint omits browser CORS headers. Vercel serves the app and resolution metadata, with at most a capped first-segment probe; it does not proxy playback. The host can still reject playback because of CORS, referrer restrictions, expiry or outages. A successful JSON resolution is not verification of playback, language, quality or movie contents. Playback errors stay inside the app and never automatically open the provider's ad page. Existing saved links need no migration for this UI; newly discovered file links are picked up when the popup searches or **Search again** is used.

Resolved MP4/WebM downloads also offer **Play here** without opening the provider page. Other formats remain downloads. Expired signed file links disappear from the UI and show a refresh action. Browser/host behavior still determines whether a cross-origin file saves or opens; filename and header checks cannot establish the actual video contents.


### Popup search and multiple catalogs

The detail page renders only a **Watch movie / Watch series** button (or a scoped season/episode button). Opening it mounts the query code and starts an authenticated NDJSON search. Saved links appear first; validated pages appear as they are persisted. Watch and Download tabs separate actionable sources; other provider pages appear directly below the actionable sources, with clear availability labels. Final media URLs are resolved only on Play/Get file link, so expiring links are fresh. Closing the popup cancels the browser request; any completed import writes stay saved. Reopening within two minutes reuses the search result; Search again explicitly refreshes it.

HDHub uses its archive sitemaps and recent releases. 4KHDHub uses its title search and recent content cards, with independent persistent queues and leases. Both require a unique IMDb or exact title/year TMDB match. Set `WATCH_4KHDHUB_ENABLED=false` to disable the secondary catalog. Its unsupported redirect pages are not represented as confirmed downloads. No provider is guaranteed to publish every title or every release.

### Frequent new-release sync

Scheduled imports reserve up to 75% of each batch for due recent releases and the remainder for older archive work. Recent matched releases refresh hourly; other matched pages use `WATCH_IMPORT_REFRESH_HOURS`. Failed pages keep their last good data and back off. This prevents a large archive from starving new titles.

The Vercel schedule above now provides frequent discovery on every plan. `.github/workflows/watch-sources.yml` remains as an optional 15-minute alternative (for example on a host without Vercel Schedules); do not enable both, as each run would only find the other's lease held. To use it after deploying, configure:

- Repository variable `WATCH_IMPORT_ORIGIN`: your deployed HTTPS origin, without a trailing slash.
- Repository secret `WATCH_IMPORT_CRON_SECRET`: the same value as deployment `CRON_SECRET` (minimum 32 characters).

The workflow is inactive until the origin variable is set. It has no checkout/write permissions and prevents overlapping runs. GitHub schedules can be delayed; discovery is eventual, not instantaneous. Each call runs bounded batches, so a full archive backfill takes multiple runs. Opening a title's popup also searches that title directly, independently of backfill progress.


### Content-wise resolution verification

All automatic searches, including JSON and streamed responses, now query the enabled independent catalogs. Saved sources are emitted even when TMDB identity lookup fails, preserving already available results. Collection and final media resolution remain separate: opening a detail page performs neither; the popup searches when opened, and a particular file/player resolves only when requested.

REA investigation of Prahaar identified all nine published entries, including two formerly unsupported GreenMotors downloads and HubStream Player-2. Backend file validation and browser playback verification are recorded separately; a successful playlist request alone does not prove playback. Evidence references:

- GreenMotors redirect data and three-mirror archive: `ev_7ff0b2f5d7d7979df7eebccb5c576e58b7818bd283c4d5805115a74be719cf47`, `ev_a1549ac606504fb28f0a75ca2e906c1ea5fe92a3e06ea81af581d37929f0a96b`.
- HubStream API/title and manifest discovery: `ev_f3ff502450135221f9d75e53a7aea673bfadd2291461472b1cbee0e4c6c17e34`.

These are provider-specific adapters, reusable across matching content, rather than an unconditional promise of every internet host. Provider protocol changes, challenges, deleted files and unavailable releases remain possible. Automated checks cover filenames, HTTP headers/ranges and HLS playlists; they do not establish the video contents, language or complete playback.

Live verification on 2026-10-17 found all nine published Prahaar entries: seven download rows resolving to 13 final file mirrors, plus HDStream and HubStream watch providers. Chrome playback advanced for HDStream and both HubStream qualities (720p and 1080p). UI checks used fixture API responses with real media, confirmed no requests before opening the popup, and checked desktop/mobile layouts; they did not establish live authentication, TMDB or MongoDB coverage. Downloads were validated by matching filenames and file headers, not by downloading entire films. A separate GreenMotors entry from the Weapons 4K catalog also resolved through its directly wrapped HubCloud destination. HubStream's blocked native-media route and HDStream's CORS-incompatible proxy are not offered as working fallbacks.

### Additional providers

The popup also searches **MoviesMod**, **BollyFlix**, **UHDMovies**, **MoviesDrive**, **Movies4U**, and **RogMovies**. Each catalog
has its own queue identity and lease, runs independently, and must pass the same
IMDb/TMDB or exact title/year matching checks before its links are saved. The
WordPress adapters read published release rows, retain quality/codec/size and
explicit season/episode scope, and exclude navigation, recommendations and trailers.
Search uses each catalog's public title search and recent pages. Download-prefixed
post slugs are normalized for candidate selection; a title match alone never
establishes identity. These catalogs also participate in scheduled imports.

| Variable | Default |
| --- | --- |
| `MOVIESMOD_BASE_URL` | `https://moviesmod.uk.com` |
| `BOLLYFLIX_BASE_URL` | `https://bollyflix.co.za` |
| `UHDMOVIES_BASE_URL` | `https://uhdmovies.us.org` |
| `MOVIES4U_BASE_URL` | `https://movies4u.one` |
| `ROGMOVIES_BASE_URL` | `https://rogmovies.im` |
| `MOVIESDRIVE_BASE_URL` | `https://new1.moviesdrive.cyou` |
| `FOUR_KHDHUB_BASE_URL` | `https://4khdhub.one` |

Use `WATCH_MOVIESMOD_ENABLED=false`, `WATCH_BOLLYFLIX_ENABLED=false`,
`WATCH_UHDMOVIES_ENABLED=false`, `WATCH_MOVIESDRIVE_ENABLED=false`,
`WATCH_MOVIES4U_ENABLED=false`, `WATCH_ROGMOVIES_ENABLED=false`, or `WATCH_4KHDHUB_ENABLED=false` to disable a
catalog independently. Origin overrides must be public HTTPS origins; cross-origin
redirects remain rejected except for the provider-specific policies below. The origins and published movie/series layouts were
checked on 2026-10-23. Domain rotation requires updating the corresponding setting.

MoviesDrive was checked on 2026-11-01. Its WordPress search redirects to a JavaScript
shell, so the adapter reads the public `/search.php?q=...&page=...` JSON endpoint
(up to five pages per title) and supplements it with recent poster cards. Failed,
malformed, or truncated searches report partial results. Quality-only release buttons
inside the post body retain their resolution, codec and size, including underscore
separators. The resolver reads only `https://mdrive.lol/archive/<id>` file indexes,
checks their title/year, and passes supported image-button mirrors to the configured
Python or TypeScript engine. Final filename and file-header validation still applies;
the file index itself is never offered as a verified download.

A live Weapons (2025) BluRay 720p x264 release resolved through MoviesDrive and
HubCloud to a matching 1,357,235,482-byte file. The older WEB-DL mirror returned no
verified file. This validates discovery and file resolution, not full-film playback
or a deployed authenticated browser session.

#### MoviesDrive domain changes

Catalog and file-index requests follow HTTPS redirects to the root or numbered
`new<N>` subdomains of `moviesdrive.cyou` and `mdrive.lol`, respectively. Other
domains must be explicitly configured; the adapter never guesses new TLDs or
trusts a domain merely because it contains the provider name.

For a new catalog domain, update `MOVIESDRIVE_BASE_URL`. Set
`MOVIESDRIVE_FALLBACK_ORIGINS` to up to three comma-separated verified backup or
previous origins. When the primary is unreachable, the adapter tries these origins
with the same path and query. Trusted absolute links in returned search results and
poster cards are rebased to the configured catalog origin, preserving queue IDs.

For a file-index move, update `MOVIESDRIVE_ARCHIVE_BASE_URL` and optionally
`MOVIESDRIVE_ARCHIVE_FALLBACK_ORIGINS` using the same format. Published archive URLs
are normalized to the original `mdrive.lol` identity; saved links keep their IDs,
while resolution fetches the currently configured domain. Old custom origins should
remain in the corresponding fallback list if the provider still publishes their URLs.

Working origins are remembered for five minutes per process and discarded when they
fail. Recovery shares a 20-second budget, with an eight-second limit per candidate;
requests retain the document size cap and redirect limit. Conditional-cache validators
are neither forwarded nor saved across origins. Redirect loops, untrusted hosts,
credentials, private/IP addresses and HTTPS downgrades are rejected. If no trusted
origin works, search remains partial and retains previously saved links.

External player shortcuts such as VidLink are no longer listed unconditionally.
A successful HTML response or a valid-looking TMDB player URL does not establish
that media is available for the requested title and episode.

Published download buttons from the new catalogs may lead to link collections or
external pages. The existing direct-file resolver still accepts only its supported
hosts and validates filenames and headers. New external pages are not presented
as verified direct downloads; no general-purpose ad-chain traversal was added.

Series identity handling also reads 4KHDHub's title-matched Open Graph year and
normalizes explicit series year ranges to their first broadcast year. This avoids
losing otherwise valid series releases without weakening unique title/year matching.

VidSrc and VidFast were evaluated but excluded: direct VidSrc launches became blank
pages, and VidFast returned a blocked response in the test browser. VidLink loaded
matching movie and episode media and advanced playback for Weapons and Breaking Bad
S1 E1 during a short browser check on 2026-10-23. The check used keyboard playback
controls because an ad overlay intercepted pointer clicks; third-party ads and
availability remain provider-controlled. Published catalog links are not guarantees of final-file access.

### Working links only (2026-10-24)

Opening the popup still triggers discovery across all enabled catalogs. Discovery
and availability checking continue after the first successful source; every
supported candidate is checked, and failed batches do not stop later batches.
Rows and tab counts include only successfully checked links. Pending, failed,
expired, unsupported and unverified external pages stay hidden.

`POST /api/watch-sources/check` accepts the selected content identity and at most
four saved link IDs, never arbitrary URLs. It requires the same authenticated,
same-origin AJAX checks as resolution and limits requests to 20 batches/minute.
Checks use the existing filename, episode, MIME, expiry and trusted storage
validation for downloads, or validated playlists plus media-byte probes for
streams. Extracting a URL from a player page alone is insufficient. Full media
is not buffered or proxied. Generic player and collection pages without a
reliable media checker remain hidden even when their HTML loads successfully.

Successful checks are cached for at most two minutes, shortened to 30 seconds
before a signed file expires. Failed checks are cached for 30 seconds. Cache
identity includes the title, content identity, saved URL and link metadata;
concurrent requests for the same source share a probe. The client checks batches
progressively, respects API cooldowns, cancels stale episode/title requests and
reuses final download files immediately. Expired evidence removes a row until it
passes again. Search again forces fresh checks; a failed manual file refresh
removes that source. Closing the popup stops client work.

Live validation confirmed a Weapons HubCDN download and HDStream stream and
rejected a Play4u source without validated media evidence. Browser UI checks used
synthetic check responses to verify pending/failed/unknown-source hiding, refresh
removal, exact episode scope, and desktop/mobile layouts. This does not establish
live authenticated MongoDB/TMDB coverage or guarantee that a provider stays online
after a recent successful check.

#### Movies4U and RogMovies

Movies4U uses the public DLE `/index.php?do=search&subaction=search&story=...&search_start=...`
search and numeric `.html` post paths. RogMovies uses `/ts-search.php?q=...&page=...`
JSON search and poster cards. Both searches are bounded to five pages per title and
report incomplete searches as partial. Movie and exact episode identity checks remain
required before importing links. Only published release rows are parsed.

NexDrive (`nexdrive.help` and `nexdrive.beer`) file indexes can expand to supported
HubCloud/HubDrive/HubCDN mirrors and FastDL (`fast-dl.one/dl/<code>`). The TypeScript
resolver handles these entries even when the Python engine is configured. It reads
FastDL's published prepare button and JSON response, then probes only existing trusted
storage hosts. Challenges, ads, foreign redirects, wrong filenames, and non-media
responses are not working downloads. Up to four distinct mirrors are attempted under
a shared 22-second deadline; one failed mirror does not hide the others.

These two catalogs support explicit HTTPS base-origin overrides for domain changes;
existing queue identities retain their post paths. Unlike MoviesDrive, they do not
automatically discover an unknown replacement domain. NexDrive redirects are restricted
to its two observed origins, and FastDL redirects remain same-origin.

Live checks on 2026-11-01 confirmed both adapters' catalog searches and post parsing:
five Weapons release rows from Movies4U and two Secret Weapon rows from RogMovies.
All seven were attempted through the resolver; none produced a verified final file.
A separately inspected FastDL preparation request was challenged. No new-provider
final file or browser playback was confirmed. Successful file resolution, mirror fallback,
and rejection paths are covered by mocked tests; those tests do not establish live availability.

#### Shared catalog domain recovery

On 2026-11-01, live requests reproduced redirects from `new8.hdhub4u.cl` to
`new10.hdhub4u.cl`, `moviesmod.uk.com` through `moviesmod.meme` to `moviesmod.tw`,
`bollyflix.co.za` to `bollyflix.church`, and `uhdmovies.us.org` to `uhdmovies.beauty`.
The shared catalog fetcher now allows these exact per-provider origins. HDHub also
allows numbered `new<N>.hdhub4u.cl` hosts. Unknown TLDs, other catalogs, non-HTTPS
redirects, and private destinations are not trusted automatically.

All default search, scheduled-import, and preview requests use this fetcher.
Published post/sitemap links are rebased to the configured logical origin before
parsing, preserving saved post identities and same-origin discovery. A successful
domain-only move is remembered for five minutes; failures evict it. Requests have a
shared 20-second budget, propagate cancellation, and can fall back from a dead known
origin to its observed current origin. Explicit custom origins remain operator-controlled.
Cross-origin validators are discarded and cross-origin 304 responses are rejected.

Live verification recovered 14,318 HDHub post URLs with no sitemap errors and parsed
Weapons releases in all four affected catalogs. Final header checks confirmed Weapons
(2025) downloads in 480p, 720p and 1080p through the existing resolver. The Mongoose
was absent from that complete archive and the other inspected catalog results did not
match it; this fix does not establish availability for that title. Full-film playback
and a deployed authenticated search were not verified.


### Title index: background work and on-demand search

The scheduled importer is what keeps a viewer's search fast. Each run, per catalog:

1. Skips the catalog if its last three runs or searches failed (`watch_catalog_state.openUntil`, 15 minutes), and records this run's outcome.
2. Fetches through the catalog fetcher, which tries the last working domain first and saves any newly working one, so neither runs nor viewers wait on a dead default domain.
3. Refreshes the recent-posts pages and stores them as discovery snapshots with `checkedAt`; for HDHub it also keeps the sitemap archive cached (refreshed when older than six hours).
4. Imports a bounded batch of queued pages and matches them to TMDb, so `lookupContentSources` can answer from Mongo alone.

An on-demand search then reuses this work: a recent-posts snapshot younger than 50 minutes replaces fetching those pages, HDHub's archive is read from its cached sitemaps, and a title searched within the last six hours is served from the saved result. What remains on the request path is each catalog's own title search and fetching the few post pages that match.
