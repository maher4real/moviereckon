import { z } from "zod";
import { fetchSourceDocument } from "@/backend/services/watchSources/http";
import { normalizeSourceTitle } from "@/backend/services/watchSources/parser";

const searchInput = z.object({
  title: z.string().trim().min(1).max(160),
  year: z.string().regex(/^\d{4}$/),
  type: z.enum(["movie", "tv"]),
});

const searchResult = z.object({
  data: z.object({
    items: z.object({
      movies: z.object({
        items: z.array(z.object({
          id: z.number().int().positive(),
          type: z.enum(["movie", "tv"]),
          title: z.string(),
          release_date: z.string(),
        })).max(100),
      }),
    }),
  }),
});

export async function GET(request: Request) {
  const input = searchInput.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return new Response(null, { status: 400 });
  const { title, year, type } = input.data;
  const origin = "https://api.purstream.ad";
  const normalized = normalizeSourceTitle(title);
  const slug = normalized.replace(/[^a-z0-9 ]/g, "").trim().replace(/ +/g, "-");
  if (!slug) return new Response(null, { status: 404 });

  try {
    const response = await fetchSourceDocument(
      `${origin}/api/v1/search-bar/search/${encodeURIComponent(title)}`,
      origin, {}, { format: "json", signal: AbortSignal.any([request.signal, AbortSignal.timeout(4_000)]) },
    );
    const { data } = searchResult.parse(JSON.parse(response.html ?? ""));
    const matches = data.items.movies.items.filter((item) =>
      item.type === type && item.release_date.slice(0, 4) === year && normalizeSourceTitle(item.title) === normalized,
    );
    if (matches.length === 1) {
      const section = type === "tv" ? "serie" : "movie";
      return Response.redirect(`https://purstream.vc/${section}/${matches[0].id}-${slug}`, 302);
    }
  } catch {
    return new Response("The catalog is temporarily unavailable.", { status: 503 });
  }
  return new Response("No matching title was found in this catalog.", { status: 404 });
}
