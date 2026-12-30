# MovieReckon

MovieReckon is a movie and TV discovery app with personalized recommendations, rich detail pages, and account-based tracking.

Live app: `https://moviereckon.vercel.app/`

<img width="1724" height="911" alt="Screenshot 2026-02-01 at 5 43 09 pm" src="https://github.com/user-attachments/assets/b8aa225c-b976-4e23-827d-ff873c3f27be" />
<img width="1728" height="909" alt="Screenshot 2026-02-01 at 5 44 16 pm" src="https://github.com/user-attachments/assets/66ac84f0-389f-4754-9c8d-1ab7040daedd" />
<img width="1728" height="913" alt="Screenshot 2026-02-01 at 5 43 51 pm" src="https://github.com/user-attachments/assets/ed6774e4-a748-4ff8-aa79-b36d1a2ecf88" />
<img width="1728" height="897" alt="Screenshot 2026-02-01 at 5 46 48 pm" src="https://github.com/user-attachments/assets/e477b6cf-e998-44a9-abac-8c788b8919bc" />
<img width="1728" height="909" alt="Screenshot 2026-02-01 at 5 44 16 pm" src="https://github.com/user-attachments/assets/8729ccaa-a51c-4753-8a4d-aa8f4969cb70" />
<img width="1728" height="908" alt="Screenshot 2026-02-01 at 5 47 26 pm" src="https://github.com/user-attachments/assets/3f8790ab-073a-491d-9b85-1ce710bb5102" />
<img width="1660" height="899" alt="Screenshot 2026-02-01 at 5 47 46 pm" src="https://github.com/user-attachments/assets/50a274d0-834a-4fa6-b0a3-619bdff68412" />

## Highlights

- Personalized recommendations on the `Reckon` page
- Movie and TV detail pages with trailers, cast, keywords, providers, and related titles
- Watch history, likes, profile preferences, comments, and community feedback
- Advanced filtering for upcoming releases (movies + series)
- Hybrid rendering with server-side prefetch + client-side hydration for key routes
- MongoDB-only backend (Supabase removed)

## Full Feature Set

### Discovery and Browsing

- Home feed with multiple curated shelves:
  - Trending movies
  - Now Playing
  - Upcoming (movies + series)
  - Continue Watching
  - Bollywood, Hollywood, Tamil, Telugu, Gujarati shelves
  - Trending TV and Top Rated
- Movies screen:
  - Categories: All, Now Playing, Trending, Bollywood, Hollywood
  - Filters: genre, year, sort, Bollywood language
  - Infinite loading and prefetching for smoother browsing
- Series screen:
  - Categories: All, Popular, Top Rated, Upcoming, Korean, Indian, Anime
  - Filters: genre, year, sort, OTT platform, language
  - Infinite loading and smart filtering
- Upcoming screen:
  - Unified movie + series release discovery
  - Timeline/date grouping
  - Filters by section, genre, language, OTT, region-focused movie type
  - Date-specific browsing with load-more timeline
- Search screen:
  - Debounced multi-search
  - Type tabs (All, Movies, TV)
  - Recent searches persisted in browser
  - Dynamic popular suggestions sourced from trending data

### Detail Pages

- Movie detail page:
  - Hero with backdrop and trailer playback
  - Trailer modal
  - Overview, quick facts, release/certification/runtime/financial data
  - Keywords, cast, crew
  - Where to Watch providers
  - Similar movies carousel
  - Community feedback and comments
  - Watch/like actions
- TV detail page:
  - Hero with trailer playback and modal
  - Overview and quick facts
  - Keywords, cast, crew
  - Where to Watch providers
  - Season selector + episode list/details
  - Similar series carousel
  - Community feedback and comments
  - Watch/like actions

### Personalization and Recommendation Engine

- `Reckon` personalized recommendation feed
- Fallback to non-personalized trending signals when user history is limited
- Explainable recommendations (`Why?`) using reason labels and seed context
- Filtering inside Reckon by content type, genre, language
- Sorting inside Reckon by relevance, popularity, rating, release date
- Large-list optimization with incremental rendering and auto load-more

### Account and Profile

- Email/password signup and login
- Google OAuth sign-in
- Turnstile CAPTCHA protection on auth forms
- Cookie-based sessions with refresh flow
- Profile editing:
  - Username update
  - Avatar from preset options
  - Avatar upload with client-side optimization/compression
- Profile analytics and management:
  - Movies watched count
  - Series watched count
  - Total liked titles
  - Watch history listing + removal
  - Liked content listing

### Community Features

- Per-title community feedback voting with 4 options:
  - `Give it a go`
  - `One-time watch`
  - `Must Watch`
  - `Skip`
- Aggregated feedback counts + user selection state
- Comment section on detail pages

### UX, Routing, and Shared Pages

- Auth transition overlay and startup sound orchestration
- Global skeleton loaders and route-level loading fallbacks
- Error boundary for runtime crash protection
- Responsive layout with:
  - Desktop header navigation
  - Mobile bottom navigation
  - Rich footer navigation
- Support/legal static pages with working routes:
  - `/about`
  - `/feedback`
  - `/contact`
  - `/faq`
  - `/terms`
  - `/privacy`

### Backend and Data Layer

- MongoDB-backed API for auth + user data + recommendations
- Automatic MongoDB index bootstrap for high-volume collections (users, tokens, history, likes, feedback, comments)
- API routers:
  - `/api/auth/*`
  - `/api/user/*`
  - `/api/tmdb`
  - `/api/health`
- CORS allowlist and security headers
- Shared MongoDB rate limiting in production; bounded local counters in development
- TMDB proxy/data fetching for movie/TV catalogs and metadata

## Tech Stack

- Next.js 16 (App Router + API routes)
- React 19 + React Router
- TypeScript
- TanStack Query
- Tailwind CSS + Radix UI
- MongoDB
- TMDB API
- Cloudflare Turnstile (captcha)

The on-demand watch-link importer and its content lookup API are described
in [Watch source importer](docs/watch-source-importer.md).

## Architecture

This project uses a hybrid approach:

- Next.js serves the app and API routes.
- A catch-all app route (`src/app/[[...slug]]/page.tsx`) prefetches data server-side for important pages.
- The UI itself is routed by React Router in `src/frontend/app/App.tsx`.
- Pages API wrappers in `src/pages/api/` delegate to `src/backend/api/handlers/`. App Router endpoints live in `src/app/api/`.

### Rendering Strategy

- SSR-prefetch + hydration:
  - `/`, `/auth`
  - `/home`
  - `/search`
  - `/upcoming`
  - `/movie/:id`
  - `/tv/:id`
- Mostly client-rendered (with API calls after hydration):
  - `/profile`, `/reckon`, `/movies`, `/series`
  - static info pages: `/about`, `/feedback`, `/contact`, `/faq`, `/terms`, `/privacy`

## Project Structure

```txt
src/
  app/                           # Next.js layout, catch-all page and App Router APIs
  pages/api/                     # Pages Router API wrappers
  frontend/
    app/                         # Router, providers and server-side SpaPage
      prefetch/                  # Server queries for route hydration
    api/                         # Typed HTTP clients grouped by resource
    features/                    # Screens, hooks, helpers and tests by feature
    components/                  # Shared UI, media and layout components
    hooks/                       # Cross-feature hooks
    lib/                         # Browser utilities
    styles/                      # Styles and design tokens
  backend/
    api/handlers/                # Request handlers grouped by endpoint
    api/lib/                     # HTTP and input helpers
    services/                    # Account, auth, downloads, ratings, recommendations and watch
    providers/                   # Catalog, file, player and TMDB adapters
    database/                    # MongoDB connection and setup
    middleware/                  # Request limits and abuse telemetry
  shared/
    types/                       # Data contracts for browser and server
    constants/                   # Shared configuration and fallback values
    lib/                         # Domain logic used across layers
    utils/                       # General helpers
  test/                          # Test setup, integration suites and architecture checks
```

Keep feature-specific components, hooks and tests together. For playback work,
start in `frontend/features/watch/` for link selection, `frontend/features/player/`
for playback and `frontend/features/downloads/` for downloads. Browser code
calls `frontend/api/`. Only `SpaPage.tsx` and its server prefetch modules
import backend code inside `frontend/`. Shared modules stay independent of
both application layers.

Use Node 24 and npm. Run `npm run check` for lint, type checking, Vitest and
the production build. Run `python3 -m unittest discover -s scripts -p '*_test.py'`
for the optional Python resolver.

## Environment Variables

Copy `.env.example` to `.env` and fill values.

Required for full app behavior:

- `MONGODB_URI`
- `MONGODB_DB_NAME`
- `MONGODB_SKIP_INDEX_BOOTSTRAP` (optional; defaults to enabled)
- `JWT_SECRET` (min 32 chars)
- `TMDB_API_KEY`
- `TURNSTILE_SECRET_KEY`
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
- `TURNSTILE_VERIFY_TIMEOUT_MS`
- `TURNSTILE_MAX_TOKEN_AGE_SECONDS`

Public API base URL (optional in same-origin deploys):

- `NEXT_PUBLIC_MONGODB_API_URL`
- fallback keys supported: `NEXT_PUBLIC_VITE_MONGODB_API_URL`, `VITE_MONGODB_API_URL`

Optional auth/email variables:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `APP_URL` (canonical HTTPS application origin in production)
- `BETTER_AUTH_URL` (preferred explicit server-only Better Auth origin)
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_SECURE`
- `SMTP_USER`
- `SMTP_PASS`
- `SMTP_FROM_EMAIL`
- `SMTP_FROM_NAME`
- `SMTP_REPLY_TO_EMAIL`
- `EMAIL_TOKEN_PEPPER`
- `EMAIL_VERIFICATION_DISABLED`
- `REFRESH_TOKEN_PEPPER`
- `SESSION_COOKIE_SECURE`
- `SESSION_COOKIE_SAMESITE`
- `BLOB_READ_WRITE_TOKEN` (required for Vercel Blob-backed avatar uploads)
- `CORS_ORIGIN`

### Production Security Requirements

Production uses shared MongoDB rate-limit buckets with atomic counters and TTL
cleanup. Requests fail closed with `503` when the shared limiter is unavailable.
Development and tests use bounded per-instance counters. Set:

- `RBAC_ENFORCE_DB=true`
- `SESSION_BINDING_STRICT=true`
- `REFRESH_TOKEN_PEPPER` to a separate random value of at least 32 characters
- `SECURITY_TELEMETRY_ENABLED=true`

`GET /api/health` returns `503` in production when required security controls are missing.

Administration uses the normal HttpOnly user session and the current
database-backed `admin` role. There is no separate admin password or browser-stored
admin bearer token. Bootstrap an initial administrator with `ADMIN_EMAILS`, then
manage the persisted user role in MongoDB.

During the Better Auth migration, `/api/better-auth/*` remains the provider-native
namespace and `/api/auth/*` remains the compatibility contract used by the current
frontend. Keep both enabled until login, registration, session, logout, email, and
OAuth smoke tests pass in the deployed environment.

## Local Development

Use Node.js 22.22.2 or a version supported by `package.json`'s `engines` range.
The updated jsdom test environment requires this minimum patch version. If you
use nvm, run `nvm install` and `nvm use`; `.nvmrc` selects Node 22.22.2.

TypeScript stays at 6.0.3 because the current `typescript-eslint` release supports
versions below 6.1. Node type definitions stay on the maintained 22.x line to
match the pinned runtime.

1. Install dependencies:

```bash
npm install
```

2. Create env file:

```bash
cp .env.example .env
```

3. Run development server:

```bash
npm run dev
```

4. Open:

`http://localhost:3000`

## Scripts

- `npm run dev` - start dev server
- `npm run build` - production build
- `npm run start` - start production server
- `npm run lint` - run ESLint
- `npm run test` - run Vitest once
- `npm run test:watch` - run Vitest in watch mode

## API Routes

Auth routes:

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `POST /api/auth/verify-email`
- `POST /api/auth/resend-verification`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `GET /api/auth/google-start`
- `GET /api/auth/google-callback`

User routes:

- `/api/user/watch-history`
- `/api/user/liked-items`
- `/api/user/preferences`
- `/api/user/profile`
- `/api/user/clear-history`
- `/api/user/comments`
- `/api/user/feedback`
- `/api/user/recommendations`

Other:

- `GET /api/health`
- `GET /api/tmdb` (server proxy endpoint)

## Auth Notes

- Session is cookie-based (`HttpOnly` access + refresh cookies).
- Turnstile captcha is enforced for login and signup, with backend action, hostname, and challenge-age validation.
- Email/password accounts require verified email in production by default.
- Email verification uses nodemailer for transactional emails with signed JWT tokens.
- Refresh tokens are stored hashed in MongoDB.
- Google OAuth is optionally supported as a federated auth provider.
- User sessions and authentication state are managed via MongoDB and signed cookies.
- `EMAIL_VERIFICATION_DISABLED` can explicitly force behavior:
  - `true`: bypass verification checks (useful for local/staging).
  - `false`: enforce verification checks in every environment.
  - unset: bypass verification by default.

## Deployment

Recommended: Vercel.

The backend uses Next.js Node.js Functions with Fluid compute, the existing
MongoDB database, Vercel Blob for avatars, and manual authenticated imports.
See [Backend architecture](docs/backend-architecture.md) for workload choices,
connection limits, execution budgets, and deployment validation.

- Build command: `npm run build`
- Start command: `npm run start`
- Configure all required env vars in Vercel Project Settings.
