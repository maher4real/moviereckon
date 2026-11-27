/**
 * MongoDB Connection Helper
 * Shares one connection attempt and bounded pool per Node.js function instance.
 */
import { createHash } from "node:crypto";
import { MongoClient, Db, ObjectId } from "mongodb";

interface CachedConnection {
  client: MongoClient;
  db: Db;
}

type GenericDocument = Record<string, unknown>;

// Use globalThis for connection caching in serverless environment
declare global {
  var mongoConnection: CachedConnection | undefined;
  var mongoConnectionPromise: Promise<CachedConnection> | undefined;
  var mongoIndexBootstrapPromise: Promise<void> | undefined;
}

const INDEX_BOOTSTRAP_DISABLED = process.env.MONGODB_SKIP_INDEX_BOOTSTRAP === "true";

function getMongoConfig() {
  const uri = process.env.MONGODB_URI;
  const tlsInsecure = process.env.MONGODB_TLS_INSECURE === "true";

  if (tlsInsecure && process.env.NODE_ENV === "production") {
    throw new Error("MONGODB_TLS_INSECURE must never be enabled in production");
  }

  if (!uri) {
    throw new Error("Please define MONGODB_URI environment variable");
  }

  const maxPoolSize = Number(process.env.MONGODB_MAX_POOL_SIZE ?? 10);
  if (!Number.isInteger(maxPoolSize) || maxPoolSize < 1 || maxPoolSize > 100) {
    throw new Error("MONGODB_MAX_POOL_SIZE must be an integer between 1 and 100");
  }

  return {
    uri,
    dbName: process.env.MONGODB_DB_NAME || "moviereckon",
    tlsInsecure,
    maxPoolSize,
  };
}

// Set when any index in the current bootstrap fails, so its version is not recorded.
let indexBootstrapFailed = false;

function logIndexBootstrapWarning(name: string, error: unknown) {
  indexBootstrapFailed = true;
  const details = error instanceof Error ? error.message : String(error);
  console.warn(`Mongo index bootstrap warning (${name}): ${details}`);
}

async function createIndexSafe(
  db: Db,
  collectionName: string,
  keys: Record<string, 1 | -1>,
  options: Record<string, unknown>,
) {
  try {
    await db
      .collection<GenericDocument>(collectionName)
      .createIndex(keys, options);
  } catch (error) {
    logIndexBootstrapWarning(
      `${collectionName}:${JSON.stringify(keys)}`,
      error,
    );
  }
}

async function ensureMongoIndexes(db: Db): Promise<void> {
  if (INDEX_BOOTSTRAP_DISABLED) return;
  if (globalThis.mongoIndexBootstrapPromise) {
    return globalThis.mongoIndexBootstrapPromise;
  }

  // Index creation costs one round trip per index (44 today), which made every cold
  // start wait seconds before its first query. A deployment's index list is the
  // source of createAllIndexes, so record its hash once every index succeeded and
  // skip the work while it is unchanged. Changing an index changes the hash.
  globalThis.mongoIndexBootstrapPromise = (async () => {
    const version = createHash("sha256").update(createAllIndexes.toString()).digest("hex").slice(0, 16);
    const meta = db.collection<{ _id: string; version: string; at: Date }>("_schema_meta");
    const recorded = await Promise.resolve(meta.findOne?.({ _id: "indexes" })).catch(() => null);
    if (recorded?.version === version) return;
    indexBootstrapFailed = false;
    await createAllIndexes(db);
    if (!indexBootstrapFailed) {
      await Promise.resolve(meta.updateOne?.({ _id: "indexes" }, { $set: { version, at: new Date() } }, { upsert: true })).catch(() => undefined);
    }
  })();

  return globalThis.mongoIndexBootstrapPromise;
}

async function createAllIndexes(db: Db): Promise<void> {
  {
    await createIndexSafe(db, "users", { email: 1 }, { unique: true, name: "users_email_unique" });
    await createIndexSafe(db, "users", { username: 1 }, { unique: true, name: "users_username_unique" });
    await createIndexSafe(db, "users", { role: 1 }, { name: "users_role" });
    await createIndexSafe(db, "users", { verificationTokenHash: 1 }, {
      unique: true,
      sparse: true,
      name: "users_verification_token_hash_unique_sparse",
    });
    await createIndexSafe(db, "users", { passwordResetTokenHash: 1 }, {
      unique: true,
      sparse: true,
      name: "users_password_reset_token_hash_unique_sparse",
    });
    await createIndexSafe(db, "users", { google_sub: 1 }, {
      unique: true,
      sparse: true,
      name: "users_google_sub_unique_sparse",
    });

    await createIndexSafe(db, "user_preferences", { user_id: 1 }, {
      unique: true,
      name: "user_preferences_user_id_unique",
    });

    await createIndexSafe(db, "watch_history", { user_id: 1, content_id: 1, content_type: 1 }, {
      unique: true,
      name: "watch_history_user_content_unique",
    });
    await createIndexSafe(db, "watch_history", { user_id: 1, watched_at: -1, _id: -1 }, {
      name: "watch_history_user_time_desc",
    });

    await createIndexSafe(db, "liked_items", { user_id: 1, content_id: 1, content_type: 1 }, {
      unique: true,
      name: "liked_items_user_content_unique",
    });
    await createIndexSafe(db, "liked_items", { user_id: 1, liked_at: -1, _id: -1 }, {
      name: "liked_items_user_time_desc",
    });

    await createIndexSafe(db, "watchlist", { user_id: 1, content_id: 1, content_type: 1 }, {
      unique: true,
      name: "watchlist_user_content_unique",
    });
    await createIndexSafe(db, "watchlist", { user_id: 1, position: 1 }, {
      name: "watchlist_user_position",
    });
    await createIndexSafe(db, "account_lifecycle", { user_id: 1 }, {
      unique: true,
      name: "account_lifecycle_user_id_unique",
    });

    await createIndexSafe(db, "content_feedback", { user_id: 1, content_id: 1, content_type: 1 }, {
      unique: true,
      name: "content_feedback_user_content_unique",
    });
    await createIndexSafe(db, "content_feedback", { user_id: 1, updated_at: -1, _id: -1 }, {
      name: "content_feedback_user_time_desc",
    });
    await createIndexSafe(db, "content_feedback", { content_id: 1, content_type: 1, feedback_type: 1 }, {
      name: "content_feedback_content_feedback_type",
    });
    await createIndexSafe(db, "content_feedback_summary", { content_id: 1, content_type: 1 }, {
      unique: true,
      name: "content_feedback_summary_content_unique",
    });

    await createIndexSafe(db, "content_comments", { content_id: 1, content_type: 1, created_at: -1, _id: -1 }, {
      name: "content_comments_content_time_desc",
    });
    await createIndexSafe(db, "content_comments", { user_id: 1, created_at: -1, _id: -1 }, {
      name: "content_comments_user_time_desc",
    });

    await createIndexSafe(db, "refresh_tokens", { token_hash: 1 }, {
      unique: true,
      name: "refresh_tokens_hash_unique",
    });
    await createIndexSafe(db, "refresh_tokens", { user_id: 1, expires_at: -1 }, {
      name: "refresh_tokens_user_exp_desc",
    });
    await createIndexSafe(db, "refresh_tokens", { user_id: 1, created_at: -1, _id: -1 }, {
      name: "refresh_tokens_user_created_desc",
    });
    await createIndexSafe(db, "refresh_tokens", { user_id: 1, session_id: 1 }, {
      name: "refresh_tokens_user_session",
    });
    await createIndexSafe(db, "refresh_tokens", { expires_at: 1 }, {
      expireAfterSeconds: 0,
      name: "refresh_tokens_ttl_expires_at",
    });

    await createIndexSafe(db, "security_event_aggregates", { bucket_start: 1, event_field: 1 }, {
      name: "security_event_aggregates_bucket_field",
    });
    await createIndexSafe(db, "security_event_aggregates", { updated_at: -1 }, {
      name: "security_event_aggregates_updated_desc",
    });

    await createIndexSafe(db, "security_events", { created_at: -1 }, {
      name: "security_events_created_desc",
    });
    await createIndexSafe(db, "security_events", { created_at: 1 }, {
      expireAfterSeconds: Number(process.env.SECURITY_EVENTS_TTL_SECONDS || 14 * 24 * 60 * 60),
      name: "security_events_ttl_created_at",
    });

    await createIndexSafe(db, "rate_limit_buckets", { expires_at: 1 }, {
      expireAfterSeconds: 0,
      name: "rate_limit_buckets_ttl_expires_at",
    });
    await createIndexSafe(db, "rate_limit_buckets", { updated_at: -1 }, {
      name: "rate_limit_buckets_updated_desc",
    });


    // Recommendation v2 is durable state, so its indexes are provisioned with
    // the rest of the deployment schema instead of on a user-facing request.
    await createIndexSafe(db, "user_taste_profiles", { user_id: 1 }, {
      unique: true,
      name: "user_taste_profiles_user_id_unique",
    });
    await createIndexSafe(db, "recommendation_sessions", { session_id: 1, user_id: 1 }, {
      unique: true,
      name: "recommendation_sessions_session_user_unique",
    });
    await createIndexSafe(db, "recommendation_sessions", { expires_at: 1 }, {
      expireAfterSeconds: 0,
      name: "recommendation_sessions_ttl_expires_at",
    });
    await createIndexSafe(db, "recommendation_batches", { session_id: 1, page: 1 }, {
      unique: true,
      name: "recommendation_batches_session_page_unique",
    });
    await createIndexSafe(db, "recommendation_batches", { user_id: 1, expires_at: -1 }, {
      name: "recommendation_batches_user_expires_desc",
    });
    await createIndexSafe(db, "recommendation_batches", { expires_at: 1 }, {
      expireAfterSeconds: 0,
      name: "recommendation_batches_ttl_expires_at",
    });
    await createIndexSafe(db, "recommendation_deliveries", { session_id: 1, content_key: 1 }, {
      unique: true,
      name: "recommendation_deliveries_session_content_unique",
    });
    await createIndexSafe(db, "recommendation_deliveries", { user_id: 1, expires_at: -1 }, {
      name: "recommendation_deliveries_user_expires_desc",
    });
    await createIndexSafe(db, "recommendation_deliveries", { expires_at: 1 }, {
      expireAfterSeconds: 0,
      name: "recommendation_deliveries_ttl_expires_at",
    });
  }
}

export async function connectToDatabase(): Promise<CachedConnection> {
  if (globalThis.mongoConnection) {
    return globalThis.mongoConnection;
  }

  // Fluid compute handles concurrent requests in one instance. Cache the
  // in-flight attempt before waiting, so cold requests cannot create extra pools.
  if (globalThis.mongoConnectionPromise) {
    return globalThis.mongoConnectionPromise;
  }

  // Ensure common Atlas options exist on the connection string.
  // This avoids subtle runtime differences across environments (like Vercel Node/OpenSSL).
  const mongoConfig = getMongoConfig();
  const uri = new URL(mongoConfig.uri);
  const params = uri.searchParams;
  if (!params.has("retryWrites")) params.set("retryWrites", "true");
  if (!params.has("w")) params.set("w", "majority");
  if (!params.has("appName")) params.set("appName", "moviereckon");
  // With Atlas SRV URIs, TLS is implied, but we set it explicitly for clarity.
  if (!params.has("tls") && !params.has("ssl")) params.set("tls", "true");

  const client = new MongoClient(uri.toString(), {
    maxPoolSize: mongoConfig.maxPoolSize,
    minPoolSize: 0,
    maxConnecting: 2,
    maxIdleTimeMS: 60_000,
    waitQueueTimeoutMS: 5_000,
    // Fail fast in serverless when the cluster/network is misconfigured
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
    socketTimeoutMS: 20_000,
    // TLS settings
    tls: true,
    ...(mongoConfig.tlsInsecure
      ? {
          tlsInsecure: true,
          tlsAllowInvalidCertificates: true,
        }
      : {}),
  });
  globalThis.mongoConnectionPromise = (async () => {
    try {
      await client.connect();
      const db = client.db(mongoConfig.dbName);
      await ensureMongoIndexes(db);
      const connection = { client, db };
      globalThis.mongoConnection = connection;
      return connection;
    } catch (error) {
      // A transient connection failure must not poison every later request.
      // Close the failed pool, preserving the original error if close also fails.
      await client.close().catch(() => undefined);
      globalThis.mongoConnectionPromise = undefined;
      globalThis.mongoIndexBootstrapPromise = undefined;
      throw error;
    }
  })();

  return globalThis.mongoConnectionPromise;
}

// Export ObjectId for use in handlers
export { ObjectId };
