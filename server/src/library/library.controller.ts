import {
  Body, ConflictException, Controller, Delete, Get, MessageEvent, Param, Post, Put, Query, Res, Sse, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Response } from 'express';

const imageUpload = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
});
import { Observable, map, startWith } from 'rxjs';
import { ItemKind, LibraryKind } from '../common/enums';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { IAuthUser } from '../auth/auth.types';
import { LibraryService } from './library.service';
import { movieBrowseQueryParse } from './movie-browse';
import { musicAlbumsQueryParse } from './music-browse';
import { AlbumKind } from '../music/album-kind';
import { imageResized, imageWidthPick } from './image-resize';
import { LibraryJobService } from '../scan/library-job.service';
import { MatchKind, MatchService } from '../scan/match.service';
import { ScanService } from '../scan/scan.service';

@Controller('api')
@UseGuards(AuthGuard)
export class LibraryController {
  constructor(
    private readonly library: LibraryService,
    private readonly scan: ScanService,
    private readonly matchJob: MatchService,
    private readonly jobs: LibraryJobService,
  ) {}

  @Get('server')
  server() {
    return this.library.serverInfo();
  }

  @Put('settings')
  @UseGuards(AdminGuard)
  settings(@Body() body: { tmdbApiKey?: string; omdbApiKey?: string; ffmpegPath?: string; ffprobePath?: string }) {
    return this.library.settingsSave(body);
  }

  @Post('settings/tmdb/test')
  @UseGuards(AdminGuard)
  tmdbTest(@Body() body: { tmdbApiKey?: string }) {
    return this.library.tmdbKeyTest(body?.tmdbApiKey);
  }

  @Get('library/roots')
  @UseGuards(AdminGuard)
  roots() {
    return this.library.rootsList();
  }

  @Post('library/pick-folder')
  @UseGuards(AdminGuard)
  folderPick() {
    return this.library.folderPick();
  }

  @Post('library/roots')
  @UseGuards(AdminGuard)
  addRoot(@Body() body: { path: string; kind: LibraryKind; lookupCovers?: boolean }) {
    return this.library.rootAdd(body.path, body.kind, Boolean(body.lookupCovers));
  }

  @Put('library/roots/:id')
  @UseGuards(AdminGuard)
  updateRoot(@Param('id') id: string, @Body() body: { lookupCovers?: boolean }) {
    return this.library.rootUpdate(id, body || {});
  }

  @Delete('library/roots/:id')
  @UseGuards(AdminGuard)
  removeRoot(@Param('id') id: string) {
    return this.library.rootRemove(id);
  }

  @Post('library/scan')
  @UseGuards(AdminGuard)
  scanStart(@Body() body: { rootId?: string; kind?: LibraryKind; matchAfter?: boolean }) {
    if (this.jobs.isRunning()) throw new ConflictException('A library job is already running');
    void this.scan.scanStart({ rootId: body?.rootId, kind: body?.kind, matchAfter: body?.matchAfter });
    return { ok: true };
  }

  @Post('library/scan/cancel')
  @UseGuards(AdminGuard)
  scanCancel() {
    this.jobs.cancel();
    return { ok: true };
  }

  @Post('library/match')
  @UseGuards(AdminGuard)
  matchStart(@Body() body: { kind?: MatchKind; fileIds?: string[]; rootId?: string }) {
    if (this.jobs.isRunning()) throw new ConflictException('A library job is already running');
    void this.matchJob.matchStart({ kind: body?.kind, fileIds: body?.fileIds, rootIds: body?.rootId ? [body.rootId] : undefined });
    return { ok: true };
  }

  @Get('library/scan')
  scanStatus() {
    return this.jobs.progressGet();
  }

  @Sse('library/scan/progress')
  scanProgress(): Observable<MessageEvent> {
    return this.jobs.progress$.pipe(
      startWith(this.jobs.progressGet()),
      map((data) => ({ data }) as MessageEvent),
    );
  }

  @Get('home')
  home(@CurrentUser() user: IAuthUser) {
    return this.library.home(user.id);
  }

  @Get('movies')
  movies(@CurrentUser() user: IAuthUser, @Query('unwatched') unwatched?: string) {
    return this.library.moviesList(user.id, unwatched === '1' || unwatched === 'true');
  }

  /** Paged + filtered list: ?offset&limit&q&status&genres&decades&ratings&quality&sort&dir&facets=1 */
  @Get('movies/browse')
  moviesBrowse(@CurrentUser() user: IAuthUser, @Query() query: Record<string, unknown>) {
    return this.library.moviesBrowse(user.id, movieBrowseQueryParse(query));
  }

  /** "More like this", each with its reason. ?next=1 (post-play): the collection's next film first. */
  @Get('movies/:id/similar')
  moviesSimilar(@Param('id') id: string, @CurrentUser() user: IAuthUser, @Query('next') next?: string) {
    return this.library.moviesSimilar(id, user.id, { next: next === '1' || next === 'true' });
  }

  /** The movie's TMDB collection in release order, films not in the library included; null when none. */
  @Get('movies/:id/collection')
  moviesCollection(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.moviesCollection(id, user.id);
  }

  @Get('movies/:id')
  movie(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.movieGet(id, user.id);
  }

  @Get('series')
  series(@CurrentUser() user: IAuthUser) {
    return this.library.seriesList(user.id);
  }

  /** Episode page: the episode, its guest stars and crew, and the rest of its season. */
  @Get('episodes/:id')
  episode(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.episodeDetailGet(id, user.id);
  }

  @Get('series/:id/similar')
  seriesSimilar(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.seriesSimilar(id, user.id);
  }

  @Get('series/:id')
  seriesOne(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.seriesGet(id, user.id);
  }

  @Get('albums')
  albums() {
    return this.library.albumsList();
  }

  @Get('albums/:id')
  album(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.albumGet(id, user.id);
  }

  @Get('search')
  search(@Query('q') q: string, @CurrentUser() user: IAuthUser) {
    return this.library.search(q || '', user.id);
  }

  @Get('history')
  history(@CurrentUser() user: IAuthUser) {
    return this.library.history(user.id);
  }

  /** Top-bar search: grouped, ranked results (movies, shows, episodes, music, people). */
  @Get('search/quick')
  searchQuick(@Query('q') q: string) {
    return this.library.searchQuick(q);
  }

  /** Titles for one person (target of a People result). */
  @Get('search/person')
  searchPerson(@Query('name') name: string, @CurrentUser() user: IAuthUser) {
    return this.library.searchPerson(name, user.id);
  }

  /** A movie not in the library, from TMDB ({ libraryId } when it is in the library). */
  @Get('tmdb/movies/:id')
  tmdbMovie(@Param('id') id: string) {
    return this.library.tmdbMovieGet(id);
  }

  /** "More like this" for a movie not in the library: TMDB's, without the library's titles. */
  @Get('tmdb/movies/:id/similar')
  tmdbMovieSimilar(@Param('id') id: string) {
    return this.library.tmdbMoreLike('movie', id);
  }

  /** The collection of a movie not in the library (null when it has none). */
  @Get('tmdb/movies/:id/collection')
  tmdbMovieCollection(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.tmdbMovieCollection(id, user.id);
  }

  /** "More like this" for a show not in the library: TMDB's, without the library's titles. */
  @Get('tmdb/tv/:id/similar')
  tmdbSeriesSimilar(@Param('id') id: string) {
    return this.library.tmdbMoreLike('tv', id);
  }

  /** A show not in the library, from TMDB ({ libraryId } when it is in the library). */
  @Get('tmdb/tv/:id')
  tmdbSeries(@Param('id') id: string) {
    return this.library.tmdbSeriesGet(id);
  }

  /** Person page: TMDB profile and the person's titles in the library. */
  @Get('people/:id')
  person(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.personGet(id, user.id);
  }

  @Delete('history/:id')
  historyClear(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.library.historyClear(user.id, id);
  }

  @Put('progress')
  progress(
    @CurrentUser() user: IAuthUser,
    @Body() body: { itemKind: ItemKind; itemId: string; positionSeconds: number; durationSeconds: number; watched?: boolean },
  ) {
    return this.library.progressSave(user.id, body);
  }

  @Put('watched')
  watched(
    @CurrentUser() user: IAuthUser,
    @Body() body: { itemKind: ItemKind; itemId: string; watched: boolean },
  ) {
    return this.library.watchedSet(user.id, body.itemKind, body.itemId, body.watched);
  }

  @Get('unmatched')
  @UseGuards(AdminGuard)
  unmatched(@Query('kind') kind?: MatchKind) {
    return this.library.unmatched(kind);
  }

  @Get('damaged')
  @UseGuards(AdminGuard)
  damaged() {
    return this.library.damagedList();
  }

  /** Body { ids }: damaged files to move to the Recycle Bin and remove from the library. */
  @Post('damaged/delete')
  @UseGuards(AdminGuard)
  damagedDelete(@Body() body: { ids?: string[] }) {
    return this.library.damagedDelete(body?.ids || []);
  }

  @Post('library/covers/retry')
  @UseGuards(AdminGuard)
  coverRetry() {
    if (this.jobs.isRunning()) throw new ConflictException('A library job is already running');
    void this.matchJob.coverRetryStart();
    return { ok: true };
  }

  @Get('files/:id')
  file(@Param('id') id: string) {
    return this.library.fileGet(id);
  }

  @Get('metadata/search')
  @UseGuards(AdminGuard)
  metadataSearch(@Query('q') q: string, @Query('type') type: 'movie' | 'tv' | 'music', @Query('year') year?: string) {
    const parsedYear = year ? Number(year) : null;
    return this.library.metadataSearch(q || '', type || 'movie', Number.isFinite(parsedYear) ? parsedYear : null);
  }

  @Post('files/:id/match')
  @UseGuards(AdminGuard)
  match(@Param('id') id: string, @Body() body: {
    type: 'movie' | 'episode' | 'track';
    tmdbId?: number;
    season?: number;
    episode?: number;
    releaseId?: string;
    title?: string;
  }) {
    return this.library.fileMatch(id, body);
  }

  @Post('files/:id/unmatch')
  @UseGuards(AdminGuard)
  unmatch(@Param('id') id: string) {
    return this.library.fileUnmatch(id);
  }

  @Post('files/:id/diagnose')
  @UseGuards(AdminGuard)
  diagnose(@Param('id') id: string) {
    return this.library.fileDiagnose(id);
  }

  @Post('files/:id/open')
  @UseGuards(AdminGuard)
  fileOpen(@Param('id') id: string) {
    return this.library.fileOpen(id);
  }

  /** Fix match: body { tmdbId, as?: 'movie' | 'tv' } (as: switch type; history kept only within a type). */
  @Post('movies/:id/rematch')
  @UseGuards(AdminGuard)
  rematchMovie(@Param('id') id: string, @Body() body: { tmdbId?: number; as?: 'movie' | 'tv' }) {
    return this.library.titleRematch('movie', id, body);
  }

  @Post('series/:id/rematch')
  @UseGuards(AdminGuard)
  rematchSeries(@Param('id') id: string, @Body() body: { tmdbId?: number; as?: 'movie' | 'tv' }) {
    return this.library.titleRematch('series', id, body);
  }

  /** Every file of the title goes back to Unmatched. */
  @Post('movies/:id/unmatch')
  @UseGuards(AdminGuard)
  unmatchMovie(@Param('id') id: string) {
    return this.library.titleUnmatch('movie', id);
  }

  @Post('series/:id/unmatch')
  @UseGuards(AdminGuard)
  unmatchSeries(@Param('id') id: string) {
    return this.library.titleUnmatch('series', id);
  }

  @Post('movies/:id/refresh')
  @UseGuards(AdminGuard)
  refreshMovie(@Param('id') id: string) {
    return this.library.itemRefresh('movie', id);
  }

  @Post('series/:id/refresh')
  @UseGuards(AdminGuard)
  refreshSeries(@Param('id') id: string) {
    return this.library.itemRefresh('series', id);
  }

  @Post('albums/:id/refresh')
  @UseGuards(AdminGuard)
  refreshAlbum(@Param('id') id: string) {
    return this.library.itemRefresh('album', id);
  }

  @Put('movies/:id')
  @UseGuards(AdminGuard)
  updateMovie(@Param('id') id: string, @Body() body: { title?: string; year?: number | null; overview?: string }) {
    return this.library.itemUpdate('movie', id, body);
  }

  @Put('series/:id')
  @UseGuards(AdminGuard)
  updateSeries(@Param('id') id: string, @Body() body: { title?: string; year?: number | null; overview?: string }) {
    return this.library.itemUpdate('series', id, body);
  }

  @Put('albums/:id')
  @UseGuards(AdminGuard)
  updateAlbum(@Param('id') id: string, @Body() body: { title?: string; year?: number | null; artistName?: string; albumKind?: AlbumKind | null }) {
    return this.library.itemUpdate('album', id, body);
  }

  @Get('movies/:id/artwork')
  @UseGuards(AdminGuard)
  movieArtwork(@Param('id') id: string) {
    return this.library.artworkList('movie', id);
  }

  @Get('series/:id/artwork')
  @UseGuards(AdminGuard)
  seriesArtwork(@Param('id') id: string) {
    return this.library.artworkList('series', id);
  }

  @Get('albums/:id/artwork')
  @UseGuards(AdminGuard)
  albumArtwork(@Param('id') id: string) {
    return this.library.artworkList('album', id);
  }

  @Post('movies/:id/artwork/pick')
  @UseGuards(AdminGuard)
  movieArtworkPick(@Param('id') id: string, @Body() body: { slot: 'poster' | 'backdrop'; tmdbPath?: string; url?: string }) {
    return this.library.artworkPick('movie', id, body);
  }

  @Post('series/:id/artwork/pick')
  @UseGuards(AdminGuard)
  seriesArtworkPick(@Param('id') id: string, @Body() body: { slot: 'poster' | 'backdrop'; tmdbPath?: string; url?: string }) {
    return this.library.artworkPick('series', id, body);
  }

  @Post('albums/:id/artwork/pick')
  @UseGuards(AdminGuard)
  albumArtworkPick(@Param('id') id: string, @Body() body: { slot: 'cover'; tmdbPath?: string; url?: string }) {
    return this.library.artworkPick('album', id, body);
  }

  @Post('movies/:id/artwork/upload')
  @UseGuards(AdminGuard)
  @UseInterceptors(imageUpload)
  movieArtworkUpload(
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string },
    @Body() body: { slot?: 'poster' | 'backdrop' },
  ) {
    return this.library.artworkUpload('movie', id, body.slot || 'poster', file);
  }

  @Post('series/:id/artwork/upload')
  @UseGuards(AdminGuard)
  @UseInterceptors(imageUpload)
  seriesArtworkUpload(
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string },
    @Body() body: { slot?: 'poster' | 'backdrop' },
  ) {
    return this.library.artworkUpload('series', id, body.slot || 'poster', file);
  }

  @Post('albums/:id/artwork/upload')
  @UseGuards(AdminGuard)
  @UseInterceptors(imageUpload)
  albumArtworkUpload(
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string },
  ) {
    return this.library.artworkUpload('album', id, 'cover', file);
  }

  /**
   * Cached artwork. `?w=` returns a downscaled copy (JPEG, or WebP with `&f=webp`), made once and
   * kept on disk. URLs carrying `?v=<mtime>` change whenever the image does, so those are cached
   * by the browser for good.
   */
  @Get('images/:kind/:id/:file')
  async image(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Param('file') file: string,
    @Query('w') widthRaw: string | undefined,
    @Query('f') formatRaw: string | undefined,
    @Query('v') version: string | undefined,
    @Res() res: Response,
  ) {
    const dest = this.library.imagePath(kind, id, file);
    const width = imageWidthPick(widthRaw);
    const format = formatRaw === 'webp' ? 'webp' : 'jpeg';
    const cache = version ? 'private, max-age=31536000, immutable' : 'private, max-age=86400';
    if (width) {
      try {
        const resized = await imageResized(dest, width, format);
        res.setHeader('Cache-Control', cache);
        res.type(format === 'webp' ? 'image/webp' : 'image/jpeg');
        res.sendFile(resized);
        return;
      } catch {
        /* unreadable by sharp: fall through to the original */
      }
    }
    res.setHeader('Cache-Control', version ? cache : 'no-store');
    res.sendFile(dest);
  }

  /** Paged album cards: ?offset&limit&q&sort=added|title|artist|year&artistId */
  @Get('music/albums')
  musicAlbums(@Query() query: Record<string, unknown>) {
    return this.library.musicAlbumsBrowse(musicAlbumsQueryParse(query));
  }
}
