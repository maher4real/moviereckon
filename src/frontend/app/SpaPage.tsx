import App from "@/frontend/app/App";
import { installGlobalSafeLogging } from "@/shared/utils/safeLogging";
import { dehydrate, QueryClient } from "@tanstack/react-query";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { MongoUser } from "@/frontend/api";
import { isShowcaseRoute, prefetchRouteData } from "./prefetch/routes";
import type { SearchParams } from "./prefetch/upcoming";
import { getUserById, getUserFromRequest } from "@/backend/services/auth/auth";

installGlobalSafeLogging();

type PageParams = {
  slug?: string | string[];
};

type SpaPageProps = {
  params?: Promise<PageParams>;
  searchParams?: Promise<SearchParams>;
};

const SSR_PREFETCH_BUDGET_MS = 1200;
// Landing and sign-in only need three cached lists for their poster showcase;
// never let a cold TMDB call hold that HTML for long.
const SSR_SHOWCASE_PREFETCH_BUDGET_MS = 600;

function normalizePathname(slug: string | string[] | undefined): string {
  if (!slug) return "/";
  const segments = Array.isArray(slug) ? slug : [slug];
  const normalized = segments.map((segment) => encodeURIComponent(segment)).join("/");
  return normalized.length > 0 ? `/${normalized}` : "/";
}

function normalizeSearch(searchParams: SearchParams | undefined): string {
  if (!searchParams) return "";
  const urlSearch = new URLSearchParams();

  Object.entries(searchParams).forEach(([key, value]) => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((item) => {
        urlSearch.append(key, item);
      });
      return;
    }
    urlSearch.set(key, value);
  });

  const queryString = urlSearch.toString();
  return queryString ? `?${queryString}` : "";
}

function getShortContentRedirectPath(pathname: string): string | null {
  const movieMatch = /^\/m\/(\d+)\/?$/.exec(pathname);
  if (movieMatch) return `/movie/${movieMatch[1]}`;

  const tvMatch = /^\/s\/(\d+)\/?$/.exec(pathname);
  if (tvMatch) return `/tv/${tvMatch[1]}`;

  return null;
}

const AUTH_COOKIE_PATTERN = /(?:^|;\s*)(?:moviereckon_access|moviereckon_refresh|[^=;\s]*better-auth[^=;\s]*)=/i;

async function resolveInitialUser(): Promise<{
  user: MongoUser | null;
  // True when the request carried no session cookie at all, so "anonymous" is
  // authoritative and the client can skip its /me + refresh round trips.
  knownAnonymous: boolean;
}> {
  try {
    const requestHeaders = await headers();
    const knownAnonymous = !AUTH_COOKIE_PATTERN.test(requestHeaders.get("cookie") ?? "");
    if (knownAnonymous) return { user: null, knownAnonymous };

    const payload = await getUserFromRequest({ headers: requestHeaders });
    if (!payload) return { user: null, knownAnonymous: false };
    const user = await getUserById(payload.id);
    return { user: (user as MongoUser | null) ?? null, knownAnonymous: false };
  } catch (error) {
    console.error("SSR auth bootstrap failed:", error);
    return { user: null, knownAnonymous: false };
  }
}

export default async function SpaPage({ params, searchParams }: SpaPageProps) {
  const resolvedParams = (await params) ?? {};
  const resolvedSearchParams = (await searchParams) ?? {};

  const pathname = normalizePathname(resolvedParams.slug);
  const queryString = normalizeSearch(resolvedSearchParams);
  const shortContentRedirectPath = getShortContentRedirectPath(pathname);
  if (shortContentRedirectPath) {
    redirect(`${shortContentRedirectPath}${queryString}`);
  }

  const { user: initialUser, knownAnonymous } = await resolveInitialUser();

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // The client retries on its own; a server retry only delays first paint.
        retry: 0,
        staleTime: 1000 * 60 * 10,
        gcTime: 1000 * 60 * 60,
      },
    },
  });

  // Never hold the HTML on a slow TMDB response. Whatever finished within the
  // budget is dehydrated (only successful queries are), the rest loads client-side.
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    prefetchRouteData(queryClient, pathname, resolvedSearchParams, Boolean(initialUser)).catch(() => undefined),
    new Promise<void>((resolve) => {
      budgetTimer = setTimeout(
        resolve,
        isShowcaseRoute(pathname) ? SSR_SHOWCASE_PREFETCH_BUDGET_MS : SSR_PREFETCH_BUDGET_MS,
      );
    }),
  ]);
  clearTimeout(budgetTimer);
  const dehydratedState = dehydrate(queryClient);

  return (
    <App
      initialLocation={`${pathname}${queryString}`}
      dehydratedState={dehydratedState}
      initialUser={initialUser}
      authResolved={Boolean(initialUser) || knownAnonymous}
    />
  );
}
