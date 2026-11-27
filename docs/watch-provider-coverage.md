# Cinema HQ source coverage

Checked November 27, 2026 against the 33 names in the TV screenshots, the [Cinema HQ v9.1 release](https://github.com/Inside4ndroid/Cinema-HQ/releases/tag/v9.1), provider-published routes, and public movie or episode pages. The sample titles were *Big Buck Bunny* (2008) and *Black Mirror* S1E1 unless indicated. These observations are from one network. An HTTP 200 for HTML establishes page access only. MovieReckon counts verified files and streams separately from external options.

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
| 111477 | [Public file catalog](https://a.111477.xyz/) | MovieReckon reads the movie folder or exact season listing, filters by title and episode, and checks bytes before displaying any file. The latest movie file probes returned 403 and the episode probes returned 429. The external listing remains available. |
| RiveStream | [Domain list](https://watch.rivestream.us/domains) and [API documentation](https://www.rivestream.app/embed/docs) | External watch and download pages on rivestream.pro. The .pro, .us and .win mirrors returned the episode download page. The movie download page displayed the correct title in Chrome. |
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
| VidZee | [Embed documentation](https://vidzee.wtf/) | External player. The exact episode route returned its episode player. |
| Vuflix | [App-listed catalog](https://vuflix.co/) | The movie and series URLs returned 403. |
| VixSrc | [Player documentation](https://vixsrc.to/) | The episode URL returned a challenge and the movie retry timed out. |
