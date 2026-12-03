import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { BootScreen } from './components/BootScreen';
import { Layout } from './components/Layout';
import { fontsReady } from './lib/fonts';
import { useAuth } from './store/auth';
import { AlbumDetailPage } from './pages/AlbumDetailPage';
import { AudioCollectionPage } from './pages/AudioCollectionPage';
import { AudioPage } from './pages/AudioPage';
import { HomePage } from './pages/HomePage';
import { LiveTvPage } from './pages/LiveTvPage';
import { LoginPage } from './pages/LoginPage';
import { WhoIsWatchingPage } from './pages/WhoIsWatchingPage';
import { MovieDetailPage } from './pages/MovieDetailPage';
import { MoviesPage } from './pages/MoviesPage';
import { TmdbMovieDetailPage } from './pages/TmdbMovieDetailPage';
import { TmdbSeriesDetailPage } from './pages/TmdbSeriesDetailPage';
import { MusicPage } from './pages/MusicPage';
import { PersonPage } from './pages/PersonPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { SearchPage } from './pages/SearchPage';
import { SeriesDetailPage } from './pages/SeriesDetailPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { EpisodeDetailPage } from './pages/EpisodeDetailPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';
import { TvPage } from './pages/TvPage';
import { PlayRoute } from './pages/PlayRoute';

export const App = () => {
  const { ready, setupRequired, user, profilePicked, hydrate } = useAuth();
  // The boot screen stays up until the web fonts are in, so pages don't re-flow (fonts.ts).
  const [fonts, setFonts] = useState(false);
  useEffect(() => {
    let live = true;
    void fontsReady.then(() => { if (live) setFonts(true); });
    return () => { live = false; };
  }, []);
  useEffect(() => { void hydrate(); }, [hydrate]);
  useEffect(() => {
    const onUnauthorized = () => { void hydrate(); };
    window.addEventListener('mn:unauthorized', onUnauthorized);
    return () => window.removeEventListener('mn:unauthorized', onUnauthorized);
  }, [hydrate]);

  if (!ready || !fonts) return <BootScreen />;
  if (setupRequired) return <SetupPage />;
  if (!user) return <LoginPage />;
  if (!profilePicked) return <WhoIsWatchingPage />;

  const admin = user.role === 'admin';
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/movies" element={<MoviesPage />} />
        <Route path="/movies/:id" element={<MovieDetailPage />} />
        <Route path="/movies/tmdb/:tmdbId" element={<TmdbMovieDetailPage />} />
        <Route path="/tv" element={<TvPage />} />
        <Route path="/tv/:id" element={<SeriesDetailPage />} />
        <Route path="/tv/tmdb/:tmdbId" element={<TmdbSeriesDetailPage />} />
        <Route path="/episodes/:id" element={<EpisodeDetailPage />} />
        <Route path="/live" element={<LiveTvPage />} />
        <Route path="/music" element={<MusicPage />} />
        <Route path="/music/albums/:id" element={<AlbumDetailPage />} />
        <Route path="/music/playlists/:id" element={<PlaylistPage />} />
        <Route path="/audio" element={<AudioPage />} />
        <Route path="/audio/:id" element={<AudioCollectionPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/people/:id" element={<PersonPage />} />
        <Route path="/play/:fileId" element={<PlayRoute />} />
        {admin ? <Route path="/unmatched" element={<Navigate to={{ pathname: '/settings', hash: 'unmatched' }} replace />} /> : null}
        {admin ? <Route path="/downloads" element={<DownloadsPage />} /> : null}
        {admin ? <Route path="/settings" element={<SettingsPage />} /> : null}
        {admin ? <Route path="/settings/accounts" element={<Navigate to="/settings#accounts" replace />} /> : null}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
};
