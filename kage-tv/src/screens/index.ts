import { ComponentType } from 'react';
import { ScreenName } from '../app/router';
import { ArtistScreen } from './Artist';
import { AudioScreen } from './Audio';
import { CollectionScreen } from './Collection';
import { HomeScreen } from './Home';
import { LibraryScreen } from './Library';
import { LiveScreen } from './Live';
import { MovieScreen } from './Movie';
import { MusicScreen } from './Music';
import { NowPlayingScreen } from './NowPlaying';
import { PersonScreen } from './Person';
import { PlayerScreen } from './Player';
import { ProfilesScreen } from './Profiles';
import { RecordingsScreen } from './Recordings';
import { SearchScreen } from './Search';
import { SettingsScreen } from './Settings';
import { ShowDetailScreen } from './ShowDetail';
import { ScreenProps } from './types';

/** Router screen → component. Movies and TV share the library grid; albums, playlists and audio collections share one track-list page. */
export const SCREENS: Record<ScreenName, ComponentType<ScreenProps<never>>> = {
  home: HomeScreen,
  movies: LibraryScreen,
  tv: LibraryScreen,
  live: LiveScreen,
  music: MusicScreen,
  audio: AudioScreen,
  search: SearchScreen,
  settings: SettingsScreen,
  recordings: RecordingsScreen,
  profiles: ProfilesScreen,
  movie: MovieScreen,
  show: ShowDetailScreen,
  person: PersonScreen,
  album: CollectionScreen,
  playlist: CollectionScreen,
  audioCollection: CollectionScreen,
  artist: ArtistScreen,
  nowPlaying: NowPlayingScreen,
  player: PlayerScreen,
} as Record<ScreenName, ComponentType<ScreenProps<never>>>;
