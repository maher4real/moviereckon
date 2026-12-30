// Opt-in discovery audit. Reports counts only, never signed media URLs.
import { setTimeout as sleep } from "node:timers/promises";
const movies = "0133093 0111161 0068646 0468569 0109830 1375666 0816692 0110912 0120737 0137523 0499549 0120338 4154796 10872600 15398776 1517268 1160419 15239678 1254207 6751668 0245429 5311514 0110357 0910970 2096673 2380307 0114709 0317705 0120815 1392190 2911666 2338151 1187043 5074352 0986264 12844910 2631186 4849438 9389998 10698680 15354916 1285016 2582802 1675434 0407887 1853728 0993846 0209144 0482571 1130884".split(" ");
const shows = "2085059 0903747 0944947 4574334 1475582 0108778 0386676 3032476 2861424 0411008 2442560 7366338 0898266 0460649 0773262 1520211 0141842 0306414 0436992 0096697 0182576 0121955 2560140 0877057 0417299 0388629 0409591 9335498 12343534 6468322 5753856 10919420 1190634 8111088 11198330 14452776 3581920 2356777 1856010 0475784 2707408 5180504 2306299 0149460 0290978 0248654 6487482 6473300 9544034 6077448".split(" ");
const base = Buffer.from("https://a.111477.xyz/::sort=file-desc::limit=3").toString("base64url");
const providers = { "111477": "https://st.111477.xyz/config/"+base, plavio: "https://hd.plavio.site" };
const queue = movies.flatMap((id,i) => ["movie/tt"+id,"series/tt"+shows[i]+":1:2"]);
if (new Set(queue).size !== 100 || movies.length !== shows.length) throw Error("Invalid sample");
await Promise.all(Object.entries(providers).map(async ([name, origin]) => {
  for (const path of queue) {
    const row = { name, path };
    try {
      const res = await fetch(origin+"/stream/"+path+".json",{signal:AbortSignal.timeout(7000),redirect:"error"});
      row.status = res.status;
      if (res.status === 429) { console.log(JSON.stringify(row)); break; }
      if (res.ok) {
        const streams = (await res.json()).streams || [];
        row.total = streams.length;
        row.direct = streams.filter(s => {
          if (!s.url || s.behaviorHints?.proxyHeaders || s.behaviorHints?.notWebReady || s.infoHash) return false;
          const url = new URL(s.url);
          if(url.protocol!=="https:" || url.username || url.password || url.port || url.hash ||
            !(name==="111477"?url.hostname.endsWith(".workers.dev"):url.origin===origin)) return false;
          const title=s.behaviorHints?.filename||s.title||"";
          return /\.(mkv|mp4|webm)(?=\s|$)/i.test(title) && (path.startsWith("movie") || /\bS01E02\b/i.test(title));
        }).length;
      } else await res.body?.cancel();
    } catch { row.error = true; }
    console.log(JSON.stringify(row));
    await sleep(850);
  }
}));
