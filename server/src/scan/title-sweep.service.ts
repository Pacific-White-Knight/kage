import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { ItemKind } from '../common/enums';
import { dataDirEnsure } from '../config/data-dir';
import { Album, Artist, Episode, MediaFile, Movie, PlaybackState, Season, Series, Track } from '../entities';

/**
 * Removes titles no file points at any more (movies, episodes → seasons → shows, tracks → albums
 * → artists), with their watch history and artwork. Run after files are removed or re-matched.
 */
@Injectable()
export class TitleSweepService {
  constructor(
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    @InjectRepository(Artist) private readonly artists: Repository<Artist>,
    @InjectRepository(Album) private readonly albums: Repository<Album>,
    @InjectRepository(Track) private readonly tracks: Repository<Track>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
  ) {}

  async run() {
    const files = await this.files.find({ select: ['movieId', 'episodeId', 'trackId'] });
    const usedMovies = new Set(files.map((file) => file.movieId).filter(Boolean));
    const usedEpisodes = new Set(files.map((file) => file.episodeId).filter(Boolean));
    const usedTracks = new Set(files.map((file) => file.trackId).filter(Boolean));

    const movies = await this.movies.find({ select: ['id'] });
    for (const movie of movies) {
      if (usedMovies.has(movie.id)) continue;
      await this.states.delete({ itemKind: ItemKind.MOVIE, itemId: movie.id });
      await this.movies.delete({ id: movie.id });
      this.imageDirRemove('movies', movie.id);
    }

    const seasonIds = new Set<string>();
    const seriesIds = new Set<string>();
    const episodes = await this.episodes.find({ select: ['id', 'seasonId', 'seriesId'] });
    for (const episode of episodes) {
      if (usedEpisodes.has(episode.id)) continue;
      await this.states.delete({ itemKind: ItemKind.EPISODE, itemId: episode.id });
      seasonIds.add(episode.seasonId);
      seriesIds.add(episode.seriesId);
      await this.episodes.delete({ id: episode.id });
      this.imageDirRemove('episodes', episode.id);
    }
    for (const seasonId of seasonIds) {
      if (await this.episodes.count({ where: { seasonId } })) continue;
      await this.seasons.delete({ id: seasonId });
      this.imageDirRemove('seasons', seasonId);
    }
    for (const seriesId of seriesIds) {
      if (await this.episodes.count({ where: { seriesId } })) continue;
      await this.seasons.delete({ seriesId });
      await this.series.delete({ id: seriesId });
      this.imageDirRemove('series', seriesId);
    }

    const albumIds = new Set<string>();
    const artistIds = new Set<string>();
    const tracks = await this.tracks.find({ select: ['id', 'albumId', 'artistId'] });
    for (const track of tracks) {
      if (usedTracks.has(track.id)) continue;
      await this.states.delete({ itemKind: ItemKind.TRACK, itemId: track.id });
      albumIds.add(track.albumId);
      artistIds.add(track.artistId);
      await this.tracks.delete({ id: track.id });
    }
    for (const albumId of albumIds) {
      if (await this.tracks.count({ where: { albumId } })) continue;
      await this.albums.delete({ id: albumId });
      this.imageDirRemove('albums', albumId);
    }
    for (const artistId of artistIds) {
      if (await this.tracks.count({ where: { artistId } })) continue;
      if (await this.albums.count({ where: { artistId } })) continue;
      await this.artists.delete({ id: artistId });
    }
  }

  private imageDirRemove(kind: string, id: string) {
    const dest = path.join(dataDirEnsure(), 'images', kind, id);
    try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
