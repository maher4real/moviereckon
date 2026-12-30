# MovieReckon provider engine

The authenticated watch APIs use two typed groups of `WatchProvider<Query, Result>`.
The catalog group streams matching pages and retains the existing MongoDB health,
cache and import policies. The file group returns transient, byte-checked files.
A file passing a range probe can still fail to play in a browser.

## Configuration

- The default `WATCH_NUVIO_REPOS=yoru,d3adlyrocket` enables local adaptations of
  the two checked-in metadata snapshots. Set it to an empty string to disable
  Nuvio enhancements. Native provider switches still apply.
- `WATCH_PLAVIO_ENABLED=true` opts into sending IMDb lookups to Plavio.
  The default is off. Only direct files on its own HTTPS origin qualify.
  Streams requiring custom headers, torrents and redirects are excluded.
  The existing 111477 add-on retains its separate mirror policy.
- Use **Search again** after changing configuration to bypass recent catalog results.

## Administration

Sign in as an admin and open **Profile → Watch providers** or visit
`/admin/providers`. The form accepts public raw GitHub manifest URLs.
It can add, refresh, disable and remove imported repositories. Built-ins can be
disabled. The Plavio switch controls the reviewed Stremio integration.
The dashboard writes to the MongoDB collection `watch_provider_settings`.
Environment switches initialize the repository list and Plavio setting.
After the first save, database settings take precedence.

The Vercel schedule requests `/api/cron/provider-manifests` daily during
the 03:00 UTC hour. Set a private `CRON_SECRET` of at least 32 characters.
Without this secret, refresh requests are refused. Failed updates keep the
previous metadata and display a warning. No scheduled job updates executable code.

## Updating a repository

From the project root, refresh a known repository with
`python3 scripts/import_nuvio.py yoru`. To import another repository, supply a
local name and a raw GitHub manifest URL, for example

```sh
python3 scripts/import_nuvio.py yoru https://raw.githubusercontent.com/yoruix/nuvio-providers/refs/heads/main/manifest.json
```

Review the diff in `src/backend/providers/core/nuvio.json`, add the name to
`WATCH_NUVIO_REPOS`, then rebuild. The manifest importer never runs downloaded JavaScript.
The importer only retains supported IDs, media types and enabled flags.
Unsupported scraper IDs require a new local implementation and tests.

## Optional Yoru runtime

Run `npm run nuvio:install` before building to enable the reviewed DahmerMovies,
MoviesMod, 4KHDHub and UHDMovies revisions. This is separate from importing manifests. Installation removes the
upstream TMDB keys, verifies each redacted SHA-256 and writes ignored local files.
A fresh checkout or deployment needs the install step to use the runtime.
Keep `yoru` in `WATCH_NUVIO_REPOS`. Set `WATCH_NUVIO_RUNTIME=false` to stop
execution while retaining the native directory aliases.

The files endpoint gives the plugin an existing directory listing and title metadata.
The plugin's `getStreams` runs in QuickJS WebAssembly in a child process with no
host bindings. The guest receives offline responses and records up to ten requested
HEAD targets. MovieReckon prioritizes matching native entries before its 12-file
probe limit. The plugin cannot add a host, override headers, or certify playback.
The runner checks the digest on each launch and limits guest memory to 16 MiB,
execution to 250 ms and child lifetime to 1.5 seconds. Missing files, mismatched
digests, overload and failures leave native discovery available.

Use `npm test -- src/backend/providers/core/nuvioRuntime.test.ts` after installing.
Plugin integration tests skip when their local sources are absent.

The catalog runtime receives at most 50 titles from existing search results.
The guest sees numeric row IDs in place of real links and returns a selection.
The host checks the origin, path, title and content identity. This supports the
search phase only. Redirects, media resolution and playback stay in MovieReckon.

The Watch panel also considers up to two verified directory MKV files labeled
AVC and AAC. Browsers must report decoded audio bytes, displayed frames and
an advancing timeline before the file gets a play button. Unsupported files
remain available in Downloads.

## Current coverage

| Nuvio entry | Local behavior |
| --- | --- |
| moviesmod | Adds an IMDb or title search with an optional season suffix alongside native discovery. Yoru can select a post from the content box. The normal matcher validates posts. |
| dahmermovies | Adds movie and series folder spelling variants for titles containing colons to the existing 111477 directory lookup. The optional Yoru runtime prioritizes file probes. |
| uhdmovies | Yoru can select a matching grid or latest-post article from native search results. |
| 4khdhub | Supplements title discovery with a year query and runs the title, media type and year filters on card metadata. |
| hdhub4u, moviesdrive, movies4u | Reuse the corresponding native catalog once. No additional upstream lookup. |

The registry deduplicates by provider ID. File results keep the first matching
filename and size, falling back to the URL when size is unknown. Add new file
origins only with a separate origin policy, exact content tests, and media
validation. Test a movie and an exact episode in the browser before enabling
a new source by default.

## Live verification

Run `WATCH_LIVE_AUDIT=true npm test -- src/backend/providers/catalogs/discovery.live.test.ts`
to check each configured homepage through the current adapters without writing
origin changes. Zero posts on any provider fails this opt-in check.
Run `node scripts/audit-addons.mjs` for 50 movie IDs and 50 S01E02 requests.
Each provider stops at HTTP 429. The direct count is a format and origin filter.
It does not check identity, media bytes, or playback.
