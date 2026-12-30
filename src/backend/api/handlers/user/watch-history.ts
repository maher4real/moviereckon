/**
 * GET/POST/DELETE /api/user/watch-history
 * Manage user watch history
 */
import type { VercelRequest, VercelResponse } from "@/backend/api/lib/http";
import { connectToDatabase, ObjectId } from "@/backend/database/mongodb.js";
import { getUserFromRequest } from "@/backend/services/auth/auth.js";
import { sanitizeLanguageCode, sanitizeSingleLineText } from "@/backend/api/lib/input.js";
import { enforceRequestRateLimit } from "@/backend/middleware/request-rate-limit.js";
import { markTasteProfileStale } from "@/backend/services/recommendations/recommendationTaste";

type ContentType = "movie" | "tv";
type Database = Awaited<ReturnType<typeof connectToDatabase>>["db"];
const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 400;

interface WatchHistoryDoc {
  _id?: ObjectId;
  user_id: string;
  content_id: number;
  content_type: ContentType;
  title: string;
  poster_path: string | null;
  genres: number[];
  language: string;
  watched_at: string;
}

function normalizeContentType(value: unknown): ContentType | null {
  if (value === "movie" || value === "tv") return value;
  return null;
}

function normalizeContentId(value: unknown): number | null {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric <= 0) return null;
  return numeric;
}

function normalizeRequiredString(value: unknown, maxLength: number): string | null {
  return sanitizeSingleLineText(value, maxLength);
}

function normalizeOptionalString(value: unknown, maxLength: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  return sanitizeSingleLineText(value, maxLength);
}

function normalizeGenres(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<number>();
  for (const genreId of value) {
    const parsed = Number(genreId);
    if (Number.isInteger(parsed) && parsed > 0) unique.add(parsed);
    if (unique.size >= 20) break;
  }
  return [...unique];
}

function normalizeLanguage(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  return sanitizeLanguageCode(value);
}

function getQueryParam(req: VercelRequest, key: string): string | undefined {
  const value = req.query?.[key];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : undefined;
}

function parseLimit(raw: string | undefined): number {
  const numeric = Number(raw);
  if (!Number.isInteger(numeric) || numeric <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(numeric, MAX_PAGE_SIZE);
}

function decodeCursor(raw: string | undefined): { watchedAt: string; id: ObjectId } | null {
  if (!raw) return null;
  const separator = raw.lastIndexOf("|");
  if (separator <= 0 || separator >= raw.length - 1) return null;

  const watchedAt = raw.slice(0, separator);
  const idRaw = raw.slice(separator + 1);
  if (!watchedAt || !ObjectId.isValid(idRaw)) return null;

  return { watchedAt, id: new ObjectId(idRaw) };
}

function encodeCursor(item: { watched_at: string; _id: ObjectId }): string {
  return `${item.watched_at}|${item._id.toString()}`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Authenticate user
  const user = await getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  const method = (req.method || "GET").toUpperCase();
  const methodLimits: Record<string, { maxRequests: number; windowMs: number }> = {
    GET: { maxRequests: 120, windowMs: 5 * 60 * 1000 },
    POST: { maxRequests: 160, windowMs: 10 * 60 * 1000 },
    DELETE: { maxRequests: 160, windowMs: 10 * 60 * 1000 },
  };
  const methodLimit = methodLimits[method];
  if (
    methodLimit &&
    (await enforceRequestRateLimit({
      req,
      res,
      route: "user_watch_history",
      reason: "watch_history_limit",
      errorMessage: "Too many watch history requests. Please try again shortly.",
      metadata: { method },
      rules: [
        {
          key: `user:watch-history:user:${user.id}:${method}`,
          maxRequests: methodLimit.maxRequests,
          windowMs: methodLimit.windowMs,
          metadataKey: "user",
        },
      ],
    }))
  ) {
    return;
  }

  const { db } = await connectToDatabase();
  const watchHistoryCollection = db.collection<WatchHistoryDoc>("watch_history");

  try {
    // GET - Fetch watch history
    if (req.method === "GET") {
      const limitRaw = getQueryParam(req, "limit");
      const limit = parseLimit(limitRaw);
      const cursor = decodeCursor(getQueryParam(req, "cursor"));
      const usePagination = Boolean(limitRaw || cursor);
      const filter: Record<string, unknown> = { user_id: user.id };

      if (cursor) {
        filter.$or = [
          { watched_at: { $lt: cursor.watchedAt } },
          { watched_at: cursor.watchedAt, _id: { $lt: cursor.id } },
        ];
      }

      let query = watchHistoryCollection
        .find(filter, {
          projection: {
            user_id: 1,
            content_id: 1,
            content_type: 1,
            title: 1,
            poster_path: 1,
            genres: 1,
            language: 1,
            watched_at: 1,
          },
        })
        .sort({ watched_at: -1, _id: -1 });
      if (usePagination) {
        query = query.limit(limit + 1);
      }

      const history = await query.toArray();
      const hasMore = usePagination ? history.length > limit : false;
      const pageItems = usePagination && hasMore ? history.slice(0, limit) : history;
      const lastItem = pageItems[pageItems.length - 1];

      const payload: Record<string, unknown> = {
        data: pageItems.map((item) => ({
          id: item._id.toString(),
          user_id: item.user_id,
          content_id: item.content_id,
          content_type: item.content_type,
          title: item.title,
          poster_path: item.poster_path,
          genres: item.genres || [],
          language: item.language || "en",
          watched_at: item.watched_at,
        })),
      };

      if (usePagination) {
        payload.page = {
          limit,
          has_more: hasMore,
          next_cursor: hasMore && lastItem ? encodeCursor(lastItem) : null,
        };
      }

      return res.status(200).json(payload);
    }

    // POST - Add to watch history (upsert)
    if (req.method === "POST") {
      const body = req.body || {};
      const contentId = normalizeContentId(body.content_id);
      const contentType = normalizeContentType(body.content_type);
      const title = normalizeRequiredString(body.title, 220);
      const posterPath = normalizeOptionalString(body.poster_path, 300);
      const genres = normalizeGenres(body.genres);
      const language = normalizeLanguage(body.language);
      const persistedLanguage = language || "en";

      if (!contentId || !contentType || !title) {
        return res.status(400).json({ error: "content_id, content_type, and title are required" });
      }

      const now = new Date().toISOString();

      // Upsert - update if exists, insert if not
      const result = await watchHistoryCollection.findOneAndUpdate(
        {
          user_id: user.id,
          content_id: contentId,
          content_type: contentType,
        },
        {
          $set: {
            title,
            poster_path: posterPath,
            genres,
            language: persistedLanguage,
            watched_at: now,
          },
          $setOnInsert: {
            user_id: user.id,
            content_id: contentId,
            content_type: contentType,
          },
        },
        { upsert: true, returnDocument: "after" }
      );

      const item = result;

      // Update user preferences based on this watch
      // Watching is retained as neutral history/exclusion evidence. It does
      // not manufacture an inferred preference or a positive taste signal.
      await markTasteProfileStale(db, user.id).catch((error) => {
        console.error("Failed to mark taste profile stale:", error);
      });

      return res.status(200).json({
        data: {
          id: item?._id?.toString(),
          user_id: user.id,
          content_id: contentId,
          content_type: contentType,
          title,
          poster_path: posterPath,
          genres,
          language: persistedLanguage,
          watched_at: now,
        },
      });
    }

    // DELETE - Remove from watch history
    if (req.method === "DELETE") {
      const body = req.body || {};
      const contentId = normalizeContentId(body.content_id);
      const contentType = normalizeContentType(body.content_type);

      if (!contentId || !contentType) {
        return res.status(400).json({ error: "content_id and content_type are required" });
      }

      await watchHistoryCollection.deleteOne({
        user_id: user.id,
        content_id: contentId,
        content_type: contentType,
      });
      await markTasteProfileStale(db, user.id).catch((error) => {
        console.error("Failed to mark taste profile stale:", error);
      });

      return res.status(200).json({ message: "Removed from watch history" });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error("Watch history error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}

// Helper to update learned taste signals without overwriting explicit preferences
async function updateUserPreferences(
  db: Database,
  userId: string,
  language?: string,
  genres?: number[]
) {
  const now = new Date().toISOString();
  const incomingLanguages = language ? [language] : [];
  const incomingGenres = (genres || []).slice(0, 20);

  await db.collection("user_preferences").updateOne(
    { user_id: userId },
    [
      {
        $set: {
          user_id: userId,
          preferred_languages: { $ifNull: ["$preferred_languages", []] },
          preferred_genres: { $ifNull: ["$preferred_genres", []] },
          inferred_languages: {
            $slice: [
              {
                $setUnion: [
                  incomingLanguages,
                  { $ifNull: ["$inferred_languages", []] },
                ],
              },
              5,
            ],
          },
          inferred_genres: {
            $slice: [
              {
                $setUnion: [incomingGenres, { $ifNull: ["$inferred_genres", []] }],
              },
              10,
            ],
          },
          created_at: { $ifNull: ["$created_at", now] },
          updated_at: now,
        },
      },
    ],
    { upsert: true }
  );
}
