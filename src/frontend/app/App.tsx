"use client";

// MovieReckon - Netflix-inspired movie recommendation platform
// Version: 2.1.0 - Enhanced recommendations and UI polish
import { Toaster } from "@/frontend/components/ui/toaster";
import { Toaster as Sonner } from "@/frontend/components/ui/sonner";
import { TooltipProvider } from "@/frontend/components/ui/tooltip";
import {
  HydrationBoundary,
  QueryClient,
  QueryClientProvider,
  type DehydratedState,
} from "@tanstack/react-query";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  StaticRouter,
  useLocation,
  useParams,
} from "react-router-dom";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { MotionConfig, motion, useReducedMotion } from "motion/react";
import { AuthProvider, useAuth } from "@/frontend/features/auth/useAuth";
import { UserDataProvider } from "@/frontend/hooks/useUserData";
import { WatchlistProvider } from "@/frontend/features/watchlist/useWatchlist";
import ErrorBoundary from "@/frontend/components/ErrorBoundary";
import StartupSoundManager from "@/frontend/components/StartupSoundManager";
import AuthTransitionOverlay from "@/frontend/features/auth/AuthTransitionOverlay";
import GlassPageFrame from "@/frontend/components/layout/GlassPageFrame";
import { CenteredAppSkeleton } from "@/frontend/components/AppSkeletons";
import { RouteSkeleton } from "@/frontend/components/PageSkeletons";
import BottomNav from "@/frontend/components/layout/BottomNav";
import type { MongoUser } from "@/frontend/api";
import ProtectedRoute from "@/frontend/features/auth/ProtectedRoute";
import OnboardingGate from "@/frontend/features/recommendations/OnboardingGate";

const routeLoaders = {
  auth: () => import("@/frontend/features/auth/Auth"),
  home: () => import("@/frontend/features/home/Home"),
  upcoming: () => import("@/frontend/features/upcoming/Upcoming"),
  search: () => import("@/frontend/features/search/Search"),
  movieDetail: () => import("@/frontend/features/movies/MovieDetail"),
  tvDetail: () => import("@/frontend/features/series/TVDetail"),
  personDetail: () => import("@/frontend/features/people/PersonDetail"),
  profile: () => import("@/frontend/features/profile/Profile"),
  profileEdit: () => import("@/frontend/features/profile/ProfileEdit"),
  reckon: () => import("@/frontend/features/recommendations/Reckon"),
  preferences: () => import("@/frontend/features/recommendations/PreferencesPage"),
  notFound: () => import("@/frontend/features/system/NotFound"),
  movies: () => import("@/frontend/features/movies/Movies"),
  series: () => import("@/frontend/features/series/Series"),
  infoPage: () => import("@/frontend/features/info/InfoPage"),
  forgotPassword: () => import("@/frontend/features/auth/ForgotPassword"),
  resetPassword: () => import("@/frontend/features/auth/ResetPassword"),
  landing: () => import("@/frontend/features/landing/Landing"),
} as const;

const Auth = lazy(routeLoaders.auth);
const Home = lazy(routeLoaders.home);
const Upcoming = lazy(routeLoaders.upcoming);
const Search = lazy(routeLoaders.search);
const MovieDetail = lazy(routeLoaders.movieDetail);
const TVDetail = lazy(routeLoaders.tvDetail);
const PersonDetail = lazy(routeLoaders.personDetail);
const Profile = lazy(routeLoaders.profile);
const ProfileEdit = lazy(routeLoaders.profileEdit);
const Reckon = lazy(routeLoaders.reckon);
const PreferencesPage = lazy(routeLoaders.preferences);
const NotFound = lazy(routeLoaders.notFound);
const Movies = lazy(routeLoaders.movies);
const Series = lazy(routeLoaders.series);
const InfoPage = lazy(routeLoaders.infoPage);
const ForgotPassword = lazy(routeLoaders.forgotPassword);
const ResetPassword = lazy(routeLoaders.resetPassword);
const ProviderAdmin = lazy(() => import("@/frontend/features/watch/ProviderAdmin"));
const Landing = lazy(routeLoaders.landing);
// Signed-in only (renders nothing for visitors) and pulls in dnd-kit, the vaul
// drawer and several Radix menus, so keep it out of the shared entry chunk.
const WatchlistPanel = lazy(() => import("@/frontend/features/watchlist/WatchlistPanel"));

function DeferredWatchlistPanel() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <Suspense fallback={null}>
      <WatchlistPanel />
    </Suspense>
  );
}

function useIdleRoutePreload(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof globalThis.window === "undefined") return;

    const browserWindow = globalThis.window as Window &
      typeof globalThis & {
        requestIdleCallback?: (
          callback: IdleRequestCallback,
          options?: IdleRequestOptions,
        ) => number;
        cancelIdleCallback?: (handle: number) => void;
      };

    const preload = () => {
      void Promise.allSettled([
        routeLoaders.movies(),
        routeLoaders.series(),
        routeLoaders.upcoming(),
        routeLoaders.search(),
        routeLoaders.reckon(),
        routeLoaders.profile(),
      ]);
    };

    if (browserWindow.requestIdleCallback && browserWindow.cancelIdleCallback) {
      const idleId = browserWindow.requestIdleCallback(preload, { timeout: 3000 });
      return () => browserWindow.cancelIdleCallback?.(idleId);
    }

    const timeoutId = browserWindow.setTimeout(preload, 1200);
    return () => browserWindow.clearTimeout(timeoutId);
  }, [enabled]);
}

function AuthenticatedRoutePreload() {
  const { user, isLoading } = useAuth();
  useIdleRoutePreload(Boolean(user) && !isLoading);

  // Start the most likely next chunk as soon as auth resolves, before idle.
  useEffect(() => {
    if (isLoading) return;
    void (user ? routeLoaders.home() : routeLoaders.auth()).catch(() => undefined);
  }, [isLoading, user]);

  return null;
}

function LandingRoute() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <CenteredAppSkeleton />;
  }

  return user ? <Navigate to="/home" replace /> : <Landing />;
}

function ShortContentRedirect({ contentType }: { contentType: "movie" | "tv" }) {
  const { id } = useParams<{ id: string }>();
  const basePath = contentType === "movie" ? "movie" : "tv";
  return <Navigate to={`/${basePath}/${id}`} replace />;
}

function RouteTransition({ children }: { children: ReactNode }) {
  const location = useLocation();
  const shouldReduceMotion = useReducedMotion();
  // The first location ("default" key) is the server-rendered page. Animating it
  // from opacity 0 would hide the SSR HTML until hydration, so only client-side
  // navigations fade in.
  const isInitialEntry = location.key === "default";

  // Enter-only animation: no exit phase, so navigation never waits on the
  // outgoing page.
  return (
    <motion.div
      key={location.pathname}
      initial={isInitialEntry ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: shouldReduceMotion ? 0.01 : 0.18, ease: [0.22, 1, 0.36, 1] }}
      className="min-h-screen"
    >
      <Routes location={location}>{children}</Routes>
    </motion.div>
  );
}

type AppProps = {
  initialLocation?: string;
  dehydratedState?: DehydratedState;
  initialUser?: MongoUser | null;
  authResolved?: boolean;
};

function AppRouter({
  children,
  initialLocation = "/",
}: {
  children: ReactNode;
  initialLocation?: string;
}) {
  if (typeof window === "undefined") {
    return <StaticRouter location={initialLocation}>{children}</StaticRouter>;
  }

  return <BrowserRouter>{children}</BrowserRouter>;
}

const protectedBottomNavRouteRoots = [
  "/home",
  "/upcoming",
  "/search",
  "/profile",
  "/reckon",
  "/movies",
  "/series",
];

const publicBottomNavRouteRoots = [
  "/about",
  "/feedback",
  "/contact",
  "/faq",
  "/terms",
  "/privacy",
];

const protectedBottomNavDetailPrefixes = ["/movie/", "/tv/", "/person/"];

function isRouteRootMatch(pathname: string, roots: string[]) {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

function isProtectedBottomNavRoute(pathname: string) {
  return (
    isRouteRootMatch(pathname, protectedBottomNavRouteRoots) ||
    protectedBottomNavDetailPrefixes.some((prefix) => pathname.startsWith(prefix))
  );
}

function MobileBottomNav() {
  const location = useLocation();
  const { user, isLoading } = useAuth();

  if (isRouteRootMatch(location.pathname, publicBottomNavRouteRoots)) {
    return <BottomNav />;
  }

  if (isProtectedBottomNavRoute(location.pathname) && user && !isLoading) {
    return <BottomNav />;
  }

  return null;
}

const App = ({
  initialLocation = "/",
  dehydratedState,
  initialUser,
  authResolved = false,
}: AppProps) => {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 1000 * 60 * 10, // 10 minutes
            gcTime: 1000 * 60 * 60,    // 60 minutes — keep data in memory longer
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
          },
        },
      }),
  );

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <HydrationBoundary state={dehydratedState}>
          <AuthProvider initialUser={initialUser} authResolved={authResolved}>
            <UserDataProvider>
              <WatchlistProvider>
                <TooltipProvider>
                  <Toaster />
                  <Sonner />
                  <MotionConfig reducedMotion="user">
                    <AppRouter initialLocation={initialLocation}>
                      <StartupSoundManager />
                      <AuthenticatedRoutePreload />
                      <AuthTransitionOverlay />
                      <DeferredWatchlistPanel />
                      <Suspense fallback={<RouteSkeleton />}>
                        <GlassPageFrame>
                          <RouteTransition>
                          {/* Public routes */}
                          <Route path="/" element={<LandingRoute />} />
                          <Route path="/auth" element={<Auth />} />
                          <Route path="/verify-email" element={<Navigate to="/auth" replace />} />
                          <Route path="/forgot-password" element={<ForgotPassword />} />
                          <Route path="/reset-password" element={<ResetPassword />} />

                          {/* Redirect aliases */}
                          <Route path="/browse" element={<Navigate to="/upcoming" replace />} />
                          <Route path="/browse/movies" element={<Navigate to="/upcoming?section=movies" replace />} />
                          <Route path="/browse/bollywood" element={<Navigate to="/upcoming?section=movies&movieType=bollywood" replace />} />
                          <Route path="/browse/hollywood" element={<Navigate to="/upcoming?section=movies&movieType=hollywood" replace />} />
                          <Route path="/browse/tv" element={<Navigate to="/upcoming?section=series" replace />} />
                          <Route path="/m/:id" element={<ShortContentRedirect contentType="movie" />} />
                          <Route path="/s/:id" element={<ShortContentRedirect contentType="tv" />} />

                          {/* Protected routes */}
                          <Route path="/home" element={<ProtectedRoute><OnboardingGate><Home /></OnboardingGate></ProtectedRoute>} />
                          <Route path="/upcoming" element={<ProtectedRoute><Upcoming /></ProtectedRoute>} />
                          <Route path="/search" element={<ProtectedRoute><Search /></ProtectedRoute>} />
                          <Route path="/movie/:id" element={<ProtectedRoute><MovieDetail /></ProtectedRoute>} />
                          <Route path="/tv/:id" element={<ProtectedRoute><TVDetail /></ProtectedRoute>} />
                          <Route path="/person/:id" element={<ProtectedRoute><PersonDetail /></ProtectedRoute>} />
                          <Route path="/admin/providers" element={<ProtectedRoute requiredRole="admin"><ProviderAdmin /></ProtectedRoute>} />
                          <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
                          <Route path="/profile/edit" element={<ProtectedRoute><ProfileEdit /></ProtectedRoute>} />
                          <Route path="/reckon" element={<ProtectedRoute><OnboardingGate><Reckon /></OnboardingGate></ProtectedRoute>} />
                          <Route path="/welcome" element={<ProtectedRoute><PreferencesPage mode="onboarding" /></ProtectedRoute>} />
                          <Route path="/reckon/preferences" element={<ProtectedRoute><PreferencesPage /></ProtectedRoute>} />
                          <Route path="/movies" element={<ProtectedRoute><Movies /></ProtectedRoute>} />
                          <Route path="/series" element={<ProtectedRoute><Series /></ProtectedRoute>} />
                          <Route path="/about" element={<InfoPage page="about" />} />
                          <Route path="/feedback" element={<InfoPage page="feedback" />} />
                          <Route path="/contact" element={<InfoPage page="contact" />} />
                          <Route path="/faq" element={<InfoPage page="faq" />} />
                          <Route path="/terms" element={<InfoPage page="terms" />} />
                          <Route path="/privacy" element={<InfoPage page="privacy" />} />
                          {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                          <Route path="*" element={<NotFound />} />
                          </RouteTransition>
                        </GlassPageFrame>
                      </Suspense>
                      <MobileBottomNav />
                    </AppRouter>
                  </MotionConfig>
                </TooltipProvider>
              </WatchlistProvider>
            </UserDataProvider>
          </AuthProvider>
        </HydrationBoundary>
      </QueryClientProvider>
    </ErrorBoundary>
  );
};

export default App;
