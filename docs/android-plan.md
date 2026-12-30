# MovieReckon for Android

Plan based on repository revision `08dd571`. The deliverable is one privately signed APK for Android phones and Android TV / Google TV. The existing web app stays in place. No Play Store release, separate hosting service or scheduled worker is planned.

## First milestone

Install the same debug APK on a phone and a TV. With the MovieReckon backend unreachable, browse a small sample catalog, select a movie or an exact episode, play an authorized sample, seek, close the app and resume. Use only the remote on TV. Test with both a local file and a direct network stream so failures can be isolated. A sample catalog proves the app and player work. Live discovery is a separate milestone.

## Reuse map

| Existing implementation | Android decision |
| --- | --- |
| [Design tokens](../DESIGN.md), [product notes](../PRODUCT.md), [icon](../public/app-icon.svg) | Preserve branding, convert assets and build native layouts for touch and remote input. |
| [TMDB models](../src/shared/types/tmdb.ts) and [watch contracts](../src/shared/types/watchSources.ts) | Translate only the fields needed by each screen. Test Kotlin decoding against sanitized JSON fixtures. Keep media type, title ID, season and episode separate. |
| [Watch UI](../src/frontend/features/watch/) and [download UI](../src/frontend/features/downloads/) | Recreate source selection and compact metadata. Use a swipe-down sheet on phones and a remote-driven list with visible focus on TV. |
| [Web player](../src/frontend/features/player/) | Replace Video.js, browser capability checks and localStorage with Media3, device capabilities and Room. Reuse behavioral tests as specifications. |
| [Playback memory](../src/frontend/features/player/watchProgress.ts) | Match the web resume rule for long videos. Offer resume from 30 seconds onward, clear within the last 90 seconds and cap history at 200 entries. Decide a separate short-video rule before supporting clips. |
| [Source matching](../src/backend/services/watch/matcher.ts) and [resolver](../src/backend/services/watch/resolve.ts) | Port identity checks and test fixtures. Classify each provider by direct device support, required server credentials or external-only access before promising coverage. |
| [Recommendation logic](../src/shared/lib/recommendation/) | Start with watchlist, viewing history and genre preferences on the device. Keep collaborative rankings and cloud profiles optional. |

## Project layout

Keep one Gradle application module initially. Use packages under `android/app/src/main/` for UI, data and playback. Separate Gradle modules can follow if build times or dependency boundaries warrant them.

    android/
      gradlew
      settings.gradle.kts
      app/
        src/main/
          AndroidManifest.xml
          java/<package>/
            core/        models, networking, Room, DataStore
            playback/    Media3, source selection, recovery
            features/    catalog, search, details, library
            ui/phone/    touch screens and bottom sheets
            ui/tv/       focus, D-pad navigation and TV controls
          res/           icons, TV banner, strings and theme
        src/test/        decoding, identity, ranking and resume tests
        src/androidTest/ navigation, playback and persistence tests

## Delivery sequence

1. **Prepare the project.** Android Studio and its bundled JDK are installed. Locate or install the Android SDK and platform tools. ADB was absent from PATH and the default SDK platforms folder was missing during planning. Check the actual devices' Android versions before setting the minimum SDK. Add the Gradle wrapper, one application ID, phone and TV launcher entries, optional touchscreen, TV banner and a debug build. Verify launcher visibility on both devices.
2. **Prove playback first.** Implement the first milestone above with Media3 ExoPlayer, Room and DataStore. Include two episodes with distinct progress. Test MP4 and HLS, seeking, audio and subtitle selection where available, pause on background and release on exit. Defer extra player engines until a reproducible compatibility gap justifies their APK size.
3. **Connect live discovery.** Add Home, Movies, Series, Search, details and episode browsing. Use a repository with local sample, cached and online data sources. Validate the existing TMDB API from Android before depending on it. Cache pages and artwork with size limits, deduplicate calls and fetch details on demand. When offline, label saved results and show a useful empty state on a fresh install.
4. **Connect watch sources.** Start with one authorized source for a movie and one for a specific episode. Verify that playback advances, including after a seek. A successful HTTP response or manifest alone is insufficient. Keep unverified candidates separate from confirmed playback. Put external pages in Other links, hide known failures and omit raw server counts. On a stall or expired URL, bound retries and switch only to the same title and episode. Test wrong episodes, season packs, 403s and unsupported codecs. Never send video bytes through Vercel.
5. **Complete the library and controls.** Add favorites, continue watching, next episode, local suggestions and permitted downloads. Display quality, size, language and subtitles when known. Test remote Back behavior, focus restoration, large text, phone rotation and full-screen playback. Keep login and cross-device sync outside the first release.
6. **Release privately.** Run JVM tests, lint, device tests and a release build. Measure APK size, cold start, memory and dropped frames on the actual TV. Verify no periodic backend calls at idle. Generate a private release key outside the repository, back it up securely and keep the package ID and signer stable. Install release v1, save progress, then install a higher-version test update without uninstalling. Verify progress and settings survive on both devices. Transfer the signed APK locally.

## Hosting and availability

- **Independent of Vercel** — local files, cached metadata, watchlist, settings, progress and directly accessible streams while valid. Network streams still need the provider.
- **Currently server-dependent** — [TMDB access](../src/backend/providers/tmdb/tmdbServer.ts) uses a private key. The [watch endpoints](../src/app/api/watch-sources/) include authenticated requests and browser-origin checks. Reusing them may require a separately authenticated native API path within the existing deployment. Preserve web protections. Never ship database credentials, signing secrets or private service keys in the APK.
- **If zero backend usage is mandatory** — limit live features to providers with supported client access and user-supplied media or catalogs. Keep the existing backend optional. A fresh installation cannot reproduce the website's full catalog and provider coverage from a cache.
- **If using the existing backend** — measure request counts and CPU for a typical browse and watch session before expanding coverage. No automatic bulk imports, continuous polling or background link scans. The goal is no additional hosting purchase. Free-tier capacity depends on usage.

## Acceptance checklist

- [ ] One APK launches from both home screens and TV navigation never needs touch.
- [ ] Movie and episode playback, switching, seeking and per-episode resume work on both physical devices.
- [ ] A dead link cannot be presented as verified or silently switch to the wrong episode.
- [ ] Backend outage, offline startup and empty cache each have a tested fallback.
- [ ] No secrets in the APK and no background provider polling.
- [ ] Signed update preserves data. Existing website checks still pass.

## Implementation references

[TV app manifest and launcher](https://developer.android.com/training/tv/get-started/create) · [Compose for TV](https://developer.android.com/training/tv/playback/compose) · [Media3 playback](https://developer.android.com/media/media3/exoplayer) · [App signing](https://developer.android.com/studio/publish/app-signing) · [Direct APK distribution](https://developer.android.com/distribute/marketing-tools/alternative-distribution)
