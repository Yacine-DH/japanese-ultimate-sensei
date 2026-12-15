import { lazy, Suspense, useEffect, useState } from 'react';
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
