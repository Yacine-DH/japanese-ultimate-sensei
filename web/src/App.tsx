import { Component, type ErrorInfo, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IslandStage } from './components/IslandStage';
import { useIslandData } from './components/useIslandData';
import { loadIslandSettings, routeFor, saveIslandSettings, timeOfDay } from './lib/island';
import { HomePage } from './pages/HomePage';
import { emitIsland } from './scene/bus';

export const routeLoaders = {
  library: () => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })),
  episodeDetail: () =>
    import('./pages/EpisodeDetailPage').then((m) => ({ default: m.EpisodeDetailPage })),
  player: () => import('./pages/PlayerPage').then((m) => ({ default: m.PlayerPage })),
  review: () => import('./pages/ReviewPage').then((m) => ({ default: m.ReviewPage })),
  words: () => import('./pages/WordsPage').then((m) => ({ default: m.WordsPage })),
  kana: () => import('./pages/KanaPage').then((m) => ({ default: m.KanaPage })),
  stats: () => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })),
  settings: () => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
} as const;

const LibraryPage = lazy(routeLoaders.library);
const EpisodeDetailPage = lazy(routeLoaders.episodeDetail);
const PlayerPage = lazy(routeLoaders.player);
const ReviewPage = lazy(routeLoaders.review);
const WordsPage = lazy(routeLoaders.words);
const KanaPage = lazy(routeLoaders.kana);
const StatsPage = lazy(routeLoaders.stats);
const SettingsPage = lazy(routeLoaders.settings);

function RouteLoadingFallback() {
  return <div className="card p-6 text-sm text-muted">Loading page…</div>;
}

const CHUNK_RELOAD_STORAGE_KEY = 'sensei_chunk_reload_path';

export function isChunkLoadError(error: unknown): boolean {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    name === 'ChunkLoadError' ||
    /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading chunk/i.test(
      msg,
    )
  );
}

/**
 * Triggers a single automatic reload when a stale post-deploy lazy chunk fails to load,
 * guarded by sessionStorage so a persistent failure renders the error fallback instead of looping.
 */
export function tryReloadOnceForChunkError(
  error: unknown,
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
  storage: Pick<Storage, 'getItem' | 'setItem'> | null =
    typeof window !== 'undefined' ? window.sessionStorage : null,
  reload: () => void = () => {
    if (typeof window !== 'undefined') window.location.reload();
  },
): boolean {
  if (!isChunkLoadError(error)) {
    return false;
  }
  try {
    if (storage?.getItem(CHUNK_RELOAD_STORAGE_KEY) === pathname) {
      return false;
    }
    storage?.setItem(CHUNK_RELOAD_STORAGE_KEY, pathname);
  } catch {
    return false;
  }
  reload();
  return true;
}

class RouteErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    tryReloadOnceForChunkError(error, this.props.resetKey);
  }

  override componentDidUpdate(prevProps: { resetKey: string }): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error !== null) {
      this.setState({ error: null });
    }
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="card p-6 space-y-3 max-w-lg">
          <h2 className="text-base font-bold text-ink">Page failed to load</h2>
          <p className="text-sm text-muted">
            {this.state.error.message || 'An unexpected error occurred loading this route.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn-primary px-4 py-1.5 text-sm"
          >
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const queryClient = new QueryClient();

const navItems = [
  { to: '/', jp: '島', label: 'Home', end: true },
  { to: '/library', jp: '書庫', label: 'Library' },
  { to: '/review', jp: '道場', label: 'Review' },
  { to: '/words', jp: '言葉', label: 'Words' },
  { to: '/kana', jp: '仮名', label: 'Kana' },
  { to: '/stats', jp: '上達', label: 'Progress' },
  { to: '/player', jp: '映写', label: 'Player' },
  { to: '/settings', jp: '設定', label: 'Settings' },
];

/** Time of day: follows the clock until you move it; double-click goes back to the clock. */
function Sundial() {
  const [value, setValue] = useState(() => loadIslandSettings().time ?? timeOfDay(new Date()));
  return (
    <label
      className="sundial"
      title="Time of day on the island. Double-click to follow your clock again."
      onDoubleClick={() => {
        saveIslandSettings({ time: null });
        const now = timeOfDay(new Date());
        setValue(now);
        emitIsland({ type: 'time', value: now });
      }}
    >
      <span lang="ja">朝</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        aria-label="Time of day on the island"
        onChange={(e) => {
          const next = Number(e.target.value);
          setValue(next);
          saveIslandSettings({ time: next });
          emitIsland({ type: 'time', value: next });
        }}
      />
      <span lang="ja">夜</span>
    </label>
  );
}

function Shell() {
  const { pathname } = useLocation();
  const route = routeFor(pathname);
  const island = useIslandData();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <>
      <IslandStage route={route} floors={island.floors} knownWords={island.knownWords} />
      <header className="topbar">
        <NavLink to="/" end className="brand" aria-label="Sensei Island, home">
          <span lang="ja">先生の島</span>
          <small>Sensei Island</small>
        </NavLink>
        <nav className="signpost" aria-label="Main">
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end}>
              <span lang="ja">{item.jp}</span>
              <em>{item.label}</em>
              {item.to === '/review' && island.due > 0 && (
                <i className="due not-italic" aria-label={`${island.due} due`}>
                  {island.due > 99 ? '99+' : island.due}
                </i>
              )}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="page" data-layout={route.layout} data-page={route.page}>
        <RouteErrorBoundary resetKey={pathname}>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/library" element={<LibraryPage />} />
              <Route path="/episodes/:id" element={<EpisodeDetailPage />} />
              <Route path="/episodes/:id/watch" element={<PlayerPage />} />
              <Route path="/player" element={<PlayerPage />} />
              <Route path="/review" element={<ReviewPage />} />
              <Route path="/words" element={<WordsPage />} />
              <Route path="/kana" element={<KanaPage />} />
              <Route path="/stats" element={<StatsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </main>
      {route.layout !== 'wide' && <Sundial />}
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
