import { z } from "zod";
import { getServerMovieDetails, getServerTVExternalIds, getServerTVShowDetails } from "@/backend/providers/tmdb/tmdbServer";
import { searchFiles } from "@/backend/providers/core/files";
import type { ResolvedDownload } from "@/shared/types/watchSources";
import { getUserFromRequest } from "@/backend/services/auth/auth";
import { consumeRateLimit } from "@/backend/middleware/rate-limit";

const input = z.discriminatedUnion("type", [
  z.object({ type: z.literal("movie"), id: z.coerce.number().int().min(1).max(2_147_483_647) }).strict(),
  z.object({ type: z.literal("tv"), id: z.coerce.number().int().min(1).max(2_147_483_647),
    season: z.string().regex(/^\d{1,3}$/).transform(Number),
    episode: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number) }).strict(),
]);

export async function GET(request: Request) {
  const parsed = input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return new Response(null, { status: 400 });
  const user = await getUserFromRequest(request);
  if (!user) return new Response(null, { status: 401 });
  const limit = await consumeRateLimit(`watch_directory_files:${user.id}`, 20, 60_000);
  if (!limit.allowed) return new Response(null, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });

  const { data } = parsed;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
  const json = (files: ResolvedDownload[]) =>
    Response.json({ files }, { headers: { "Cache-Control": "private, no-store" } });
  if (data.type === "movie") {
    const movie = await getServerMovieDetails(data.id, 4_000);
    const releaseYear = Number(movie.release_date?.slice(0, 4));
    if (!releaseYear) return json([]);
    return json(await searchFiles({ tmdbId: data.id, titles: [movie.title, movie.original_title], imdbId: movie.imdb_id, selection: {
      scope: "movie", season: null, episode: null, releaseYear, codec: null, resolution: null,
    } }, signal));
  }

  const [show, external] = await Promise.all([getServerTVShowDetails(data.id, 4_000), getServerTVExternalIds(data.id, 4_000).catch(() => null)]);
  const season = show.seasons?.find((entry) => entry.season_number === data.season);
  if (!season || data.episode > season.episode_count) return json([]);
  return json(await searchFiles({ tmdbId: data.id, titles: [show.name, show.original_name], imdbId: external?.imdb_id, selection: {
    scope: "episode", season: data.season, episode: data.episode, releaseYear: null, codec: null, resolution: null,
  } }, signal));
}
