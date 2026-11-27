# Cinema HQ 9.1 APK analysis

Static analysis of the Cinema HQ 9.1 Android release: how it finds links for movies and episodes, what else ships in the package, and what MovieReckon should and should not take from it.

Every finding below is labelled as an **observation** (read directly from the APK bytes), an **inference** (a reasonable reading of those bytes), or an **unknown** (not established). The APK was never installed or executed, so nothing here describes observed runtime behavior.

## Artifact and method

| Item | Value |
|---|---|
| Supplied file | `~/Downloads/Cinema-HQ-9.1/release.apk` is a 133-byte Git LFS pointer, not the APK. Its `oid` is `sha256:63ae4af6…6c25b4d` and its declared `size` is 35,153,898 bytes. |
| Analyzed bytes | A previously downloaded copy of the public release, 35,153,898 bytes, whose SHA-256 equals the pointer's `oid`: `63ae4af67f4e946a79ae2d485d752f4d767612cae60661480cdd314c6ec25b4d` |
| Package | `com.app.mlounge`, version **9.1**, version code **901**, min SDK **24**, target SDK **36** |
| Entry points | Application class `com.app.mlounge.CinemaHQApp`; launcher `MainActivity`; also `emulator.EmulatorActivity` |
| Form factor | Declares `android.software.leanback` (Android TV) and `android.hardware.touchscreen` |
| Archive | 1,372 ZIP entries; `classes.dex` (10,751 classes), `classes2.dex` (286), `classes3.dex` (1,706); native libraries for arm64-v8a, armeabi-v7a, x86 and x86_64 (9 libraries each) |
| Signing | APK Signature Scheme v2 only (no v1/v3). Certificate organization "Inside4ndroid Studios", SHA-256 fingerprint `49B193240AB845858C7F54D22264D70E05AD1D82070EF7EA0941B180C2147EB0`. Whether this matches earlier official releases was not checked. |

**Tools.** Manifest, signing, archive inventory, class lists, method code offsets, cross-references and the short disassembly excerpts quoted below were produced with Androguard 4.1.4, reading the bytes only. The REA MCP tools were not connected in this session, and its Android route needs Java and JADX, which this machine does not have. An earlier pass recorded REA archive Evidence `ev_e57185e6…2d3` for the same bytes; this revision did not re-open it. All code offsets are byte offsets of a method's code item in `classes.dex`; offsets inside a method are relative to the start of its instructions.

**Limits.** No decompilation to Java/Kotlin, no runtime or network observation, and no inspection of anything the app downloads after install. Cross-reference searches covered `classes.dex` only, unless noted. The README in the download folder was read as the developer's own description, not as evidence.

## Framework and architecture

| Layer | Evidence |
|---|---|
| UI | Native Android with Jetpack Compose UI 1.10.6, Material 3 1.4.0, Navigation Compose 2.9.7, Activity Compose 1.13.0 and Paging Compose 3.4.2. *Observation*: versions read from the `META-INF/*.version` files packaged with each AndroidX library. |
| Dependency injection and state | Dagger / Hilt 2.59.2 (with AndroidX Hilt 1.3.0), Lifecycle 2.10.0, Kotlin coroutines 1.10.2, Room 2.8.4, DataStore 1.2.1 and WorkManager 2.11.2. *Observation*: `META-INF/*.version` files. Which records each library stores was not traced. |
| Catalog and network | `com.app.mlounge.data.remote.api.TmdbApi` declares discovery, trending, search, movie, TV and season calls. `ProviderDeps` hands each adapter an OkHttp client. *Observation*: class declarations; `data/providers/h.b` (code at `0x2c7f44`) takes an `OkHttpClient` parameter. |
| Source resolution | `DynamicProvidersFactory.create(ProviderDeps)` (code at `0x318fc4`) returns a `Map` of providers. A bridge calls each provider and maps its `ApiChqStream` results into the app's `ChqStream` model. |
| Playback | `libffmpegJNI.so` and `libgav1JNI.so` are present for every ABI (*observation*); together with the Media3 decoder classes they indicate native decoding beyond the platform codecs (*inference*). |
| Other modules | Anime and IPTV packages, Trakt sync classes, a Firebase messaging service (`ChqMessagingService`), and a retro-game emulator: `libretrowrapper.so` with FCEUmm (NES), Snes9x (SNES) and Genesis Plus GX (Mega Drive) cores, launched from `EmulatorActivity`. |

## How movies and episodes get links

1. **Find the title.** TMDb supplies browse and search metadata. Season detail takes the show ID and the season number; the call is at `lb/t.invokeSuspend` (code at `0x613830`).
2. **Ask every bundled adapter.** The provider contract is `providersapi/DynProvider.getStreams(String, String, Integer, Integer, Continuation)`: two identifiers plus a nullable season and episode. The factory builds the registry from the bundled classes. Some adapters also fetch their own server lists at run time, for example `DynVuflixProvider.getBackends` reads `https://vuflix.co/api/player/providers` and `DynRiveStreamProvider.fetchServices` reads a RiveStream service list. That is remote **configuration**, not remote code (*inference* from the URLs and method names).
3. **Normalize the results.** `data/providers/c.a` (code at `0x2c77a0`) calls `getStreams`, reads the returned fields and constructs `ChqStream`. The model keeps URL, quality, stream type, size, request headers, subtitles and torrent fields (seeders, info hash, file index), so files, manifests and torrents keep their different requirements instead of being flattened to one embed URL.
4. **Resolve the chosen result.** `oc/u2.k` (code at `0x69d8b8`, takes a `ChqStream`) calls `lb/v.g` (code at `0x614c4c`). That method has separate calls into Real-Debrid, AllDebrid, TorBox, Premiumize and OffCloud managers, and a direct-stream branch. Debrid conversion happens only after a stream is picked, separate from searching.

*Unknown*: whether each adapter works today, which of them are enabled by default, and whether entries are checked for playability before they are shown. Static reading of the adapters did not find a step that verifies files or segments before display.

## How it gets to a playing stream without visible failures

Cinema HQ's "it just plays" comes from two mechanisms: it asks many providers at once but never lets one slow or broken provider block the rest, and in one-click mode it **tries candidates one by one and silently moves on** until one answers. Every step below is an *observation* from `classes.dex` unless marked otherwise.

### 1. Fan out to providers, at most four at a time

| Step | Code | What it does |
|---|---|---|
| Result cache | `lb/q.invokeSuspend` (code at `0x612280`) | Builds a key such as `tv:<id>:<season>:<episode>` and checks a cache (`lb/p0.a`) before searching. *Unknown*: how long entries live. |
| Launch per provider | `lb/q` (+`0x3c2`) | Calls `launch` once per registered provider (`data/providers/x`) into a shared channel, so results stream in as each provider finishes. |
| Concurrency limit | `lb/v.<init>` (+`0xc8`) | `Semaphore(4)`: no more than four providers run at the same moment. |
| Slot timeout | `lb/n.invokeSuspend` (code at `0x6118a8`, +`0x7a`) | Waits up to **120 s** (`withTimeoutOrNull(120000)`) for a slot. If none frees up, it logs `"Provider … skipped: no slot after 120000ms"` and sends an empty result instead of failing the search. |
| Run one provider | `lb/p.invokeSuspend` (code at `0x611e2c`) | Acquires the semaphore, calls the provider, sends `(name, streams)` to the channel, and releases the slot. If the provider throws, it logs `"Provider … failed:"` and sends an **empty** result, so one broken source never aborts the others. |
| Per-adapter limits | e.g. `DynRiveStreamProvider$getStreams$2` (+`0x190`), `DynVidQueenProvider…` (+`0x112`), `DynCnoProvider…` (+`0x10c`) | Ten adapters wrap their own network work in `withTimeout`, and several fan out internally with `async`/`awaitAll` (RiveStream and Cno also use their own semaphore). |

Some adapters prepare sessions before scraping. One opens a hidden `WebView` with JavaScript, DOM storage and cookies enabled, loads the site, and waits up to 15 s (`data/providers/g0.invokeSuspend`, code at `0x2cb4ec`). That is how a native app gets past cookie or JavaScript checks a plain HTTP client fails (*inference*).

### 2. One-click play: try, probe, fail over

The one-click flow is `lb/s.invokeSuspend` (code at `0x6127dc`). It reports its progress as states sent over a channel:

1. **Search.** Sends a searching state, then collects candidates through the fan-out above (`lb/j` for movies, `lb/o` for TV). If none come back it sends `Failed("No sources found.")`.
2. **Build a strict probe client** (+`0x84e`): OkHttp with a **12 s call timeout** and **10 s connect and read timeouts**.
3. **Walk the candidates in order** (+`0x88c`). For each one it sends `Trying(index, total, "Source")`, which is what the "Trying Source N" text in the UI shows (`pb/e0`).
4. **Resolve** (+`0x98a`–`0xa00`). If the candidate is a torrent, it goes through the debrid resolver (`lb/v.g`) first.
5. **Probe before playing** (+`0xafc`, `ec/s1.invokeSuspend` from +`0x2bc`). Sends an HTTP **HEAD** request to the final URL with the stream's own request headers:
   - **Alive:** status 200–399, or 405 (HEAD not allowed).
   - **Not probed:** `.m3u8` playlists and URLs on `googleusercontent.com` or `*.workers.dev` are accepted without a request.
6. **Play or move on.** If the probe passes it sends `Ready(stream, url)` (+`0xbde`) and playback starts. Any exception or failed probe is logged as `"Failover: <source> failed: …"` and the loop tries the next candidate.
7. **Give up only at the end.** After the last candidate it sends `Failed("All sources failed.")` (+`0xdbc`).

**During playback** the Media3 error listener (`ec/r1.p`, code at `0x3ed42c`) logs `"Auto-play source failed during playback: "` when one-click mode is on and puts an error message into the player state. Live TV channels get up to **3** recoverable attempts that re-resolve the URL. *Unknown*: whether a movie or episode stream that fails after starting automatically advances to the next candidate. That branch was not traced.

**What this means.** Cinema HQ does not guarantee working links. It hides failures by trying sources until one responds. Its liveness check is deliberately cheap: one HEAD request, a 405 counts as success, and HLS playlists skip the check. It only checks sources one at a time, and only until the first one passes. *Unknown*: how candidates are ordered before the walk; no sort was found in `lb/j` or `lb/o`.

### Compared with MovieReckon

| | Cinema HQ | MovieReckon today |
|---|---|---|
| Searching sources | Up to 4 providers at once, results streamed, failures become empty results | All catalogs at once (`search.ts`), results streamed, failures counted as `partial` |
| Checking links | Lazily, one candidate at a time, just before playing, with one HEAD request | Every link up front, in parallel batches, with real media verification (`verifiedPlaybackSources`) |
| Choosing | One click picks automatically | The user picks a card |
| Failure during play | Logs it and shows an error (live TV: 3 re-resolves) | `InlineWatchOption` refreshes the link once, then tries other verified sources for the same episode, then offers "Retry playback" |
| Reaching protected sites | Native headers, OkHttp, hidden WebView for cookies | Server-side fetching; the browser can't send custom headers to media hosts |

MovieReckon already fails over during playback and verifies more strictly. Two parts of the Cinema HQ approach would still help:

- **A "Play best" button.** Start the highest-quality verified option right away and reuse `InlineWatchOption`'s existing fallback chain, instead of making the user pick.
- **Play before every check finishes.** Order candidates by quality and start the first one that passes. MovieReckon currently waits for its checks to come in before offering Watch options; it could start playback as soon as one top-quality link passes, and keep checking the rest in the background.

## Provider adapters

`classes.dex` contains **39 concrete `Dyn…Provider` classes** in `com.app.mlounge.providers.dynamic`, plus the `providersapi/DynProvider` interface (*observation*; `classes2.dex` and `classes3.dex` contain none). That counts shipped classes, not enabled or working sources.

111477, 123Anime, 4KHDHub, AniZone, Anv, Castle, Cno, EasyNews, FrameXtv, FsOnline, HdHub, HiAnime, LMScript, LookMovie, MeowTv, MovieBox, NetPlayz, PurStream, ReCloudAnime, RiveStream, ThugTv, TorrentClaw, Torrentio, TrendiMovies, TryEmbedAnime, VidBolt, VidLink, VidNestAnime, VidNestTv, VidQueen, VidRock, VidSpark, VidSrcBuzz, VidVault, VidZee, VixSrc, Vuflix, WatchOut, YaStream.

Representative adapters, with every code offset re-checked against the bytes in this revision:

| Adapter | Observed behavior | Code evidence |
|---|---|---|
| HdHub | Finds the matching post, recognizes episode numbers, follows published redirects and lists file-host results. | `searchPost(String, String, String, boolean, int)` at `0x2fd1c0`; `episodeOf(String)` at `0x2fca80` |
| 4KHDHub | Picks a title card with a similarity helper, parses file blocks for a season and episode, and resolves the file-host destinations. | `pickCard` at `0x2f39c0`; `fileBlocks(String, boolean, int, int)` at `0x2f3efc` |
| 111477 | Queries a configured add-on with separate movie and series routes and reads a JSON `streams` array. MovieReckon instead lists the public directory (`directoryFiles.ts`). | `Dyn111477Provider$getStreams$2.invokeSuspend` at `0x2f0e48` |
| RiveStream | Passes season and episode to its resolver and runs lookups concurrently under a semaphore and timeout, then removes duplicate URLs. | Outer coroutine at `0x305b00`; `async`/`awaitAll` at `0x3057a8`; semaphore at `0x3055a0` (from the earlier pass; not re-checked) |
| VidVault | Builds movie and TV URLs, parses the returned options, resolves download entries and sorts by quality. | Coroutine at `0x313078` (earlier pass); `download(String, String)` at `0x313cbc` |
| WatchOut | Reads a published feed with separate movie and TV paths. | Coroutine at `0x3182c4` (earlier pass) |
| YaStream | JSON add-on keyed by TMDb IDs for movies and series. | Coroutine at `0x31893c` (earlier pass) |

**Correction to the earlier version.** It suggested a remote provider bundle might replace these classes, because the bytecode contains class-loading code. In `classes.dex` the only `DexClassLoader` construction is in `com.imsdk.h.b` (see the next section), which belongs to a bundled bandwidth-sharing SDK, not the provider registry. The one `PathClassLoader` construction is in `vd/e.d`. No code path from the provider factory to a class loader was found. The bundled classes are therefore the best available description of this release's sources (*inference*, limited to `classes.dex`).

## Other shipped behavior the earlier version missed

### Bandwidth-sharing SDKs

The README says the app funds itself through the "EarnFM SDK, a background resource-sharing service that passively uses a small amount of your unused internet bandwidth", and that users can opt out. The binary contains **three** separate SDK namespaces of this kind:

| Namespace | What is present (*observation*) |
|---|---|
| `io.hopmonsdk` | `Hopmn`, `HopmnSrv`, `service.MoneytiserService` (declared in the manifest, with a `ProxyServiceBinder`), `seed.SeedDiscovery`, `report.BandwidthOptReporter`, `job.ConfigSyncJob`, a `support.NetworkStateReceiver`, and the native library `libhopmn.so` |
| `com.fleet.FleetSdk` | `initialize`, `storeConsent`, `startSdk`; a fallback domain `earnfm.is`. App log strings call it "EarnFM". |
| `com.imsdk` | `ImsdkActivation`, `ImsdkQueryWorker`; `com.imsdk.h.b` (code at `0x38ff4c`) checks a minimum SDK level, builds a `<name>-<version>.jar` file path and constructs a `DexClassLoader`, i.e. it loads code that is delivered separately from the APK |

How they are switched on (*observation*, from disassembly):

- **Hopmn.** `pc/l.f(Application)` (code at `0x6dbc44`) reads `Hopmn.getConsentChoice()`. If it is `NONE` and `pc/l.e` returns true, it calls `Hopmn.setConsent(true)`. `pc/l.e` (code at `0x6db884`) returns the `consent_asked` flag from the `resource_sharing_prefs` preferences (migrating it from `appsalt_prefs`). So the check is whether consent was **asked**, not what the user answered (*inference*; the answer may be stored elsewhere, which was not traced). `pc/l.g` (code at `0x6dbcf4`) then calls `Hopmn.start()` only when the choice is `AGREE`, after setting the notification text "Thank you for your support!".
- **FleetSdk / EarnFM.** In `bb/d.invokeSuspend` (code at `0x25d18c`) the app calls `initialize()`, then `storeConsent(<explanatory text>, …, "grant", {"user":"cinemahq"})` with `"grant"` as a constant, then `startSdk()`. What triggers this branch, and whether it only runs after an in-app prompt, was not traced.

*Unknown*: what traffic these SDKs carry, which servers they contact, what the separately loaded code does, and whether the in-app opt-out stops all three. These SDKs route other parties' traffic through the device's connection (*inference* from the class names `ProxyServiceBinder`, `SeedDiscovery` and `BandwidthOptReporter` and from the README's description).

### Permissions and update channel

- **Sensitive permissions requested** (*observation*): fine, coarse and **background** location, `RECORD_AUDIO`, `MANAGE_EXTERNAL_STORAGE`, `REQUEST_INSTALL_PACKAGES`, `RECEIVE_BOOT_COMPLETED` (with `com.app.mlounge.BootReceiver`), foreground data-sync and special-use services, and the advertising ID. Declarations show what the app may ask for, not what it uses; call sites were not traced.
- **Self-update outside the Play Store**: `ad/a.run` references `https://chq-api.ddns.me/chqdl/release.apk`, and the app requests `REQUEST_INSTALL_PACKAGES` (*observation*). Together they indicate an in-app updater that downloads and installs new APKs (*inference*).

## Evidence index

| Claim | Static evidence |
|---|---|
| Identity | SHA-256 above; manifest values via Androguard `APK` |
| Library versions | `META-INF/androidx.compose.ui_ui.version` (1.10.6), `androidx.compose.material3_material3.version` (1.4.0), `com.google.dagger_hilt-android.version` (2.59.2), `androidx.room_room-runtime.version` (2.8.4), `androidx.datastore_datastore.version` (1.2.1), `androidx.work_work-runtime.version` (2.11.2), `androidx.navigation_navigation-compose.version` (2.9.7) |
| Registry initialization | `data/providers/h.b` at `0x2c7f44` → `DynamicProvidersFactory.create` at `0x318fc4` |
| Stream normalization | `data/providers/c.a` at `0x2c77a0` |
| Selection and debrid | `oc/u2.k` at `0x69d8b8` → `lb/v.g` at `0x614c4c` |
| Season lookup | `lb/t.invokeSuspend` at `0x613830` |
| Class loading | `DexClassLoader.<init>` called only from `com/imsdk/h.b` (+`0xca`); `PathClassLoader.<init>` from `vd/e.d` (+`0x132`) |
| Bandwidth SDK consent | `pc/l.f` at `0x6dbc44`, `pc/l.e` at `0x6db884`, `pc/l.g` at `0x6dbcf4`, `bb/d.invokeSuspend` at `0x25d18c` (+`0x116`–`0x15e`) |
| Native media and games | `lib/*/libffmpegJNI.so`, `libgav1JNI.so`, `libretrowrapper.so`, `libfceumm_libretro_android.so`, `libsnes9x_libretro_android.so`, `libgenesis_plus_gx_libretro_android.so` |
| Bandwidth SDK native code | `lib/*/libhopmn.so` |

## Implications for MovieReckon

**Already in place.** The earlier version framed these as things to add; MovieReckon already has them:

- **Exact episode scoping.** Links carry `scope`, `season` and `episode`; `lookupContentSources` filters to the requested episode, including episode ranges.
- **Concurrent, bounded searching.** Every catalog is searched in parallel (`search.ts`), each with its own concurrency limit (`contentImport.ts`), and link checks run in parallel batches within the check API's rate limit.
- **Expiry.** Checks carry `validUntil` and resolved files carry `expiresAt`; working-link verdicts are cached for 45 minutes while signed URLs expire on their own schedule.
- **Media verification before display.** `verifiedPlaybackSources` only accepts a stream that is `mediaVerified` or has a validated `hlsPlaylist`. Cinema HQ, as far as static reading shows, lists adapter output without such a step, so on this point MovieReckon is stricter.

**The real gap.** The sources in `src/frontend/components/AlternateWatchPlayers.tsx` are still plain links or iframes: RiveStream, VidVault, the 111477 directory link and about ten embed players (VidZee, VidQueen, ThugTv, VidSrc and others). Cinema HQ has structured adapters for RiveStream, VidVault, VidZee, VidQueen, ThugTv and a 111477 add-on. These are the candidates for MovieReckon adapters that return a `WatchSourceLink` with quality and scope, then pass through the existing check and verification. HdHub and 4KHDHub are already covered by MovieReckon's catalog importers.

**Constraints.**

- **Re-implement, don't port.** Use what the adapters reveal about each site's public pages and APIs, but write MovieReckon's own code; the decompiled app code is the developer's copyrighted work.
- **Browser limits still apply.** Cinema HQ plays through OkHttp and native decoders, so it can send custom headers and play formats a browser can't. A MovieReckon adapter is only useful when its result plays in Video.js or is a direct download; check this per site before building one.
- **Keep debrid optional and separate**, as Cinema HQ does: user-supplied keys, used only after a result is chosen.
- **Do not copy the monetization model.** The bandwidth-sharing SDKs, background location and the off-store updater are unrelated to finding links and carry privacy and trust costs.

## Open questions

| Question | Status |
|---|---|
| Which adapters are enabled by default and currently working | Unknown; needs runtime observation |
| Whether any provider code is loaded remotely | Answered for `classes.dex`: no path from the provider factory to a class loader; `classes2`/`classes3` not cross-referenced |
| Whether the Hopmn consent stored by the app reflects the user's answer | Partially answered: the gate checks `consent_asked`; where the answer is stored was not traced |
| What triggers FleetSdk's `"grant"` consent branch | Unknown |
| What the separately loaded `com.imsdk` code does | Unknown; the code is not in the APK |
| Whether the signing certificate matches earlier releases | Not checked |
| How one-click orders candidates before probing | Unknown; no sort found in `lb/j` / `lb/o` |
| Whether a movie stream that fails mid-playback auto-advances | Unknown; `ec/r1.p` shows logging and an error state only |
| How long the search result cache (`lb/p0`) keeps entries | Unknown |
