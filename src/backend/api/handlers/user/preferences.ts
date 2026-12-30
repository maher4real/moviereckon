/**
 * GET/PUT /api/user/preferences
 * Manage user preferences
 */
import type { VercelRequest, VercelResponse } from "@/backend/api/lib/http";
import { connectToDatabase } from "@/backend/database/mongodb.js";
import { getUserFromRequest } from "@/backend/services/auth/auth.js";
import { sanitizeLanguageCode } from "@/backend/api/lib/input.js";
import { enforceRequestRateLimit } from "@/backend/middleware/request-rate-limit.js";
import { markTasteProfileStale } from "@/backend/services/recommendations/recommendationTaste";
import {
  parseTastePreferenceFields,
  reconcileGenres,
  type TastePreferenceExtras,
} from "@/shared/lib/recommendation/preferences";

function normalizeLanguages(value: unknown): string[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return null;

  const normalized = value
    .filter((item): item is string => typeof item === "string")
    .map((language) => sanitizeLanguageCode(language))
    .filter((language): language is string => Boolean(language));

  return [...new Set(normalized)].slice(0, 10);
}

function normalizeGenres(value: unknown): number[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return null;

  const normalized = value
    .map((item) => Number(item))
    .filter((genreId) => Number.isInteger(genreId) && genreId > 0);

  return [...new Set(normalized)].slice(0, 20);
}

const EXTRA_DEFAULTS: TastePreferenceExtras = {
  disliked_genres: [],
  seed_titles: [],
  moods: [],
  pace: null,
  eras: [],
};

/**
 * When the viewer finished (or skipped) taste onboarding. Accounts created
 * before onboarding existed count as done once they have chosen anything.
 */
function onboardingCompletedAt(prefs: Record<string, any> | null | undefined): string | null {
  if (typeof prefs?.onboarding_completed_at === "string") return prefs.onboarding_completed_at;
  const hasExplicitTaste = (prefs?.preferred_languages?.length || 0) > 0 || (prefs?.preferred_genres?.length || 0) > 0;
  return hasExplicitTaste ? prefs?.updated_at || prefs?.created_at || null : null;
}

function serializePreferences(prefs: Record<string, any> | null | undefined, userId: string) {
  return {
    id: prefs?._id?.toString(),
    user_id: prefs?.user_id ?? userId,
    preferred_languages: prefs?.preferred_languages || [],
    preferred_genres: prefs?.preferred_genres || [],
    inferred_languages: prefs?.inferred_languages || [],
    inferred_genres: prefs?.inferred_genres || [],
    disliked_genres: prefs?.disliked_genres || EXTRA_DEFAULTS.disliked_genres,
    seed_titles: prefs?.seed_titles || EXTRA_DEFAULTS.seed_titles,
    moods: prefs?.moods || EXTRA_DEFAULTS.moods,
    pace: prefs?.pace ?? EXTRA_DEFAULTS.pace,
    eras: prefs?.eras || EXTRA_DEFAULTS.eras,
    onboarding_completed_at: onboardingCompletedAt(prefs),
    created_at: prefs?.created_at,
    updated_at: prefs?.updated_at,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Authenticate user
  const user = await getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  const method = (req.method || "GET").toUpperCase();
  const methodLimits: Record<
    string,
    { maxRequests: number; windowMs: number }
  > = {
    GET: { maxRequests: 60, windowMs: 5 * 60 * 1000 },
    PUT: { maxRequests: 24, windowMs: 10 * 60 * 1000 },
  };
  const methodLimit = methodLimits[method];
  if (
    methodLimit &&
    (await enforceRequestRateLimit({
      req,
      res,
      route: "user_preferences",
      reason: "preferences_limit",
      errorMessage: "Too many preference requests. Please try again shortly.",
      metadata: { method },
      rules: [
        {
          key: `user:preferences:user:${user.id}:${method}`,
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

  try {
    // GET - Fetch preferences (atomic creation on first access)
    if (req.method === "GET") {
      const now = new Date().toISOString();

      // Use findOneAndUpdate with upsert to atomically create if missing
      const result = await db.collection("user_preferences").findOneAndUpdate(
        { user_id: user.id },
        {
          $setOnInsert: {
            user_id: user.id,
            preferred_languages: [],
            preferred_genres: [],
            inferred_languages: [],
            inferred_genres: [],
            ...EXTRA_DEFAULTS,
            created_at: now,
            updated_at: now,
          },
        },
        {
          upsert: true,
          returnDocument: "after",
        },
      );

      const prefs = (result as any)?.value ?? result;
      if (!prefs) {
        return res
          .status(500)
          .json({ error: "Failed to fetch user preferences" });
      }

      return res.status(200).json({ data: serializePreferences(prefs, user.id) });
    }

    // PUT - Update preferences
    if (req.method === "PUT") {
      const body = req.body || {};
      const preferredLanguages = normalizeLanguages(body.preferred_languages);
      const preferredGenres = normalizeGenres(body.preferred_genres);
      const extras = parseTastePreferenceFields(body);
      const completesOnboarding = body.onboarding_completed === true;

      if (
        !extras.ok ||
        (body.onboarding_completed !== undefined && typeof body.onboarding_completed !== "boolean") ||
        (body.preferred_languages !== undefined && preferredLanguages === null) ||
        (body.preferred_genres !== undefined && preferredGenres === null)
      ) {
        return res.status(400).json({ error: "Invalid preference payload format" });
      }

      if (
        preferredLanguages === null &&
        preferredGenres === null &&
        Object.keys(extras.updates).length === 0 &&
        !completesOnboarding
      ) {
        return res.status(400).json({ error: "At least one preference field is required" });
      }

      const collection = db.collection("user_preferences");
      const existing = await collection.findOne({ user_id: user.id });

      const now = new Date().toISOString();
      const updates: Record<string, unknown> = { updated_at: now, ...extras.updates };
      const insertDefaults: Record<string, unknown> = {
        user_id: user.id,
        inferred_languages: [],
        inferred_genres: [],
        created_at: now,
      };
      if (preferredLanguages !== null) updates.preferred_languages = preferredLanguages;
      else insertDefaults.preferred_languages = [];
      if (preferredGenres !== null) updates.preferred_genres = preferredGenres;
      else insertDefaults.preferred_genres = [];
      // Saving or skipping onboarding stamps it once; later edits keep the date.
      if (completesOnboarding && typeof existing?.onboarding_completed_at !== "string") {
        updates.onboarding_completed_at = now;
      }

      // Liked beats disliked, whichever list this request touched.
      const finalPreferred =
        preferredGenres ?? ((existing?.preferred_genres as number[] | undefined) || []);
      const requestedDisliked =
        extras.updates.disliked_genres ??
        ((existing?.disliked_genres as number[] | undefined) || []);
      const reconciled = reconcileGenres(finalPreferred, requestedDisliked);
      if (
        extras.updates.disliked_genres !== undefined ||
        reconciled.length !== requestedDisliked.length
      ) {
        updates.disliked_genres = reconciled;
      }

      for (const [field, value] of Object.entries(EXTRA_DEFAULTS)) {
        if (!(field in updates)) insertDefaults[field] = value;
      }

      await collection.updateOne(
        { user_id: user.id },
        { $set: updates, $setOnInsert: insertDefaults },
        { upsert: true },
      );

      await markTasteProfileStale(db, user.id).catch((error) => {
        console.error("Failed to mark taste profile stale:", error);
      });

      const prefs = await collection.findOne({ user_id: user.id });
      return res.status(200).json({ data: serializePreferences(prefs, user.id) });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error("Preferences error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
