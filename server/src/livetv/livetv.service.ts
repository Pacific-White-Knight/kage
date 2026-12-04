import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, In, Repository } from 'typeorm';
import { gunzipSync } from 'zlib';
import { LiveTvChannel, LiveTvFavorite, LiveTvProgram, LiveTvSource } from '../entities';
import { GUIDE_RULES_VERSION, guideTidy, IGuideRaw } from './guide-rules';
import { LiveTvLogos } from './livetv-logos';
import { BROWSER_UA, streamKindOf } from './livetv-relay';
import { m3uParse } from './m3u';
import { LIVE_TV_PRESETS } from './presets';
import { channelNameKey, IXmltvProgram, xmltvChannels, xmltvPrograms } from './xmltv';

/** Guides are refreshed this often (they run about two days ahead). */
const REFRESH_MS = 3 * 3600_000;
/** A failed refresh tries again after this. */
const RETRY_MS = 3600_000;
/** Programs kept: from a little before now to two days ahead. */
const KEEP_BEFORE_MS = 3 * 3600_000;
const KEEP_AHEAD_MS = 48 * 3600_000;
/** Guides from the playlist's own header: the first few (some list a hundred). */
const HEADER_GUIDES_MAX = 3;
const DOWNLOAD_MAX = 300 * 1024 * 1024;
/** The guide page asks for at most this much at once. */
const GUIDE_SPAN_MAX = 12 * 3600_000;
const PROGRAMS_CHANNELS_MAX = 120;

/** A guide program as the web's ILiveTvProgram (shared/src/types.ts). */
export interface IGuideProgram extends IGuideRaw {
  headline: string;
  secondary: string | null;
  muted: boolean;
}

/** A guide program as stored, cleaned up by the guide rules. */
const programRow = (sourceId: string, channelId: string, program: ReturnType<typeof guideTidy>[number]) => ({
  sourceId,
  channelId,
  start: program.start,
  stop: program.stop,
  title: program.title.slice(0, 300),
  subtitle: program.subtitle?.slice(0, 300) ?? null,
  description: program.desc?.slice(0, 2000) ?? null,
  category: program.category,
  image: program.image,
  episode: program.episode,
  headline: program.headline.slice(0, 300),
  secondary: program.secondary?.slice(0, 300) ?? null,
  muted: program.muted,
});

const channelIdFor = (sourceId: string, key: string) => createHash('sha1').update(`${sourceId}\n${key}`).digest('base64url').slice(0, 16);

const httpUrl = (value: unknown) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
};

/** Channel numbers in order: 2 before 10, 5.1 after 5; channels without one last. */
const numberOrder = (number: string | null) => {
  const n = number === null ? NaN : parseFloat(number);
  return Number.isFinite(n) ? n : Infinity;
};

const chunks = <T>(items: T[], size: number) => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

@Injectable()
export class LiveTvService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('LiveTv');
  private readonly running = new Map<string, Promise<void>>();
  private readonly lastTry = new Map<string, number>();
  private bootTimer: NodeJS.Timeout | null = null;
  /** Re-applying changed guide rules to the stored guides (startup); refreshes wait for it. */
  private retidying: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private readonly logos = new LiveTvLogos();

  constructor(
    @InjectRepository(LiveTvSource) private readonly sources: Repository<LiveTvSource>,
    @InjectRepository(LiveTvChannel) private readonly channels: Repository<LiveTvChannel>,
    @InjectRepository(LiveTvProgram) private readonly programs: Repository<LiveTvProgram>,
    @InjectRepository(LiveTvFavorite) private readonly favorites: Repository<LiveTvFavorite>,
    private readonly db: DataSource,
  ) {}

  onApplicationBootstrap() {
    this.retidying = this.guideRetidy();
    // Only stale guides are fetched, so a restart (nest --watch) doesn't download them again.
    this.bootTimer = setTimeout(() => { void this.refreshStale().then(() => this.logosSync()); }, 30_000);
    this.timer = setInterval(() => { void this.refreshStale(); }, 30 * 60_000);
  }

  onModuleDestroy() {
    if (this.bootTimer) clearTimeout(this.bootTimer);
    if (this.timer) clearInterval(this.timer);
  }

  presets() {
    return LIVE_TV_PRESETS.map(({ id, name, regions }) => ({ id, name, regions }));
  }

  private sourceDto(source: LiveTvSource) {
    return {
      id: source.id,
      name: source.name,
      playlistUrl: source.playlistUrl,
      guideUrl: source.guideUrl,
      streamTemplate: source.streamTemplate,
      enabled: source.enabled,
      channelCount: source.channelCount,
      programCount: source.programCount,
      refreshedAt: source.refreshedAt ? new Date(source.refreshedAt).toISOString() : null,
      error: source.error,
      refreshing: this.running.has(source.id),
    };
  }

  private async sourcesOrdered() {
    return this.sources.find({ order: { sortOrder: 'ASC', createdAt: 'ASC' } });
  }

  async sourceList() {
    const sources = await this.sourcesOrdered();
    const hidden = await this.channels.createQueryBuilder('c')
      .select('c.sourceId', 'sourceId').addSelect('COUNT(*)', 'n')
      .where('c.hidden = 1').groupBy('c.sourceId')
      .getRawMany<{ sourceId: string; n: number }>();
    const hiddenBy = new Map(hidden.map((row) => [row.sourceId, Number(row.n)]));
    return sources.map((source) => ({ ...this.sourceDto(source), hiddenCount: hiddenBy.get(source.id) ?? 0 }));
  }

  private async sourceGet(id: string) {
    const source = await this.sources.findOneBy({ id });
    if (!source) throw new NotFoundException('No such source');
    return source;
  }

  /** { preset, region } for a built-in service, or { name, playlistUrl, guideUrl } for a playlist. */
  async sourceCreate(body: { preset?: unknown; region?: unknown; name?: unknown; playlistUrl?: unknown; guideUrl?: unknown }) {
    const last = await this.sources.createQueryBuilder('s').select('MAX(s.sortOrder)', 'max').getRawOne<{ max: number | null }>();
    const source = this.sources.create({ enabled: true, sortOrder: (last?.max ?? -1) + 1 });
    if (body.preset) {
      const preset = LIVE_TV_PRESETS.find((item) => item.id === body.preset);
      const region = preset?.regions.find((item) => item.id === body.region);
      if (!preset || !region) throw new BadRequestException('Pick a service and a region');
      source.name = `${preset.name} · ${region.label}`;
      source.playlistUrl = null;
      source.guideUrl = preset.guideUrl(region.id);
      source.streamTemplate = preset.streamTemplate;
    } else {
      const playlistUrl = httpUrl(body.playlistUrl);
      if (!playlistUrl) throw new BadRequestException('The playlist address has to start with http:// or https://');
      const guideRaw = typeof body.guideUrl === 'string' ? body.guideUrl.trim() : '';
      const guideUrl = guideRaw ? httpUrl(guideRaw) : null;
      if (guideRaw && !guideUrl) throw new BadRequestException('The guide address has to start with http:// or https://');
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : new URL(playlistUrl).hostname;
      source.name = name;
      source.playlistUrl = playlistUrl;
      source.guideUrl = guideUrl;
      source.streamTemplate = null;
    }
    const saved = await this.sources.save(source);
    void this.refresh(saved.id).catch(() => undefined);
    return this.sourceDto(saved);
  }

  /**
   * { name, enabled } for any source; a playlist's own source also takes { playlistUrl, guideUrl }
   * (guideUrl '' = the playlist's own guide). New addresses load at once.
   */
  async sourceUpdate(id: string, body: { name?: unknown; enabled?: unknown; playlistUrl?: unknown; guideUrl?: unknown }) {
    const source = await this.sourceGet(id);
    if (typeof body.name === 'string' && body.name.trim()) source.name = body.name.trim().slice(0, 80);
    if (typeof body.enabled === 'boolean') source.enabled = body.enabled;
    let moved = false;
    if (source.playlistUrl && body.playlistUrl !== undefined) {
      const playlistUrl = httpUrl(body.playlistUrl);
      if (!playlistUrl) throw new BadRequestException('The playlist address has to start with http:// or https://');
      moved ||= playlistUrl !== source.playlistUrl;
      source.playlistUrl = playlistUrl;
    }
    if (source.playlistUrl && body.guideUrl !== undefined) {
      const guideRaw = typeof body.guideUrl === 'string' ? body.guideUrl.trim() : '';
      const guideUrl = guideRaw ? httpUrl(guideRaw) : null;
      if (guideRaw && !guideUrl) throw new BadRequestException('The guide address has to start with http:// or https://');
      moved ||= guideUrl !== source.guideUrl;
      source.guideUrl = guideUrl;
    }
    await this.sources.save(source);
    if (source.enabled && (moved || !source.refreshedAt)) {
      // A refresh already under way read the old addresses: load again once it's done.
      const under = this.running.get(source.id) ?? Promise.resolve();
      void under.catch(() => undefined).then(() => this.refresh(source.id)).catch(() => undefined);
    }
    return this.sourceDto(source);
  }

  async sourceDelete(id: string) {
    await this.sourceGet(id);
    await this.db.transaction(async (m) => {
      const ids = (await m.find(LiveTvChannel, { where: { sourceId: id }, select: { id: true } })).map((row) => row.id);
      for (const part of chunks(ids, 400)) await m.delete(LiveTvFavorite, { channelId: In(part) });
      await m.delete(LiveTvProgram, { sourceId: id });
      await m.delete(LiveTvChannel, { sourceId: id });
      await m.delete(LiveTvSource, { id });
    });
    return { ok: true };
  }

  async unhideAll(sourceId: string) {
    await this.channels.update({ sourceId, hidden: true }, { hidden: false });
    return { ok: true };
  }

  async channelHide(id: string, hidden: boolean) {
    const result = await this.channels.update({ id }, { hidden });
    if (!result.affected) throw new NotFoundException('No such channel');
    return { ok: true };
  }

  async favoriteSet(userId: string, channelId: string, on: boolean) {
    await this.channelGet(channelId);
    if (on) await this.favorites.upsert({ userId, channelId }, ['userId', 'channelId']);
    else await this.favorites.delete({ userId, channelId });
    return { ok: true };
  }

  async channelGet(id: string) {
    const channel = await this.channels.findOneBy({ id });
    if (!channel) throw new NotFoundException('No such channel');
    return channel;
  }

  async refreshStale() {
    const now = Date.now();
    for (const source of await this.sources.find({ where: { enabled: true } })) {
      const age = source.refreshedAt ? now - new Date(source.refreshedAt).getTime() : Infinity;
      if (age < REFRESH_MS) continue;
      if (now - (this.lastTry.get(source.id) ?? 0) < RETRY_MS) continue;
      await this.refresh(source.id).catch(() => undefined);
    }
  }

  /** Fetches a source's channels and guide again (one at a time per source). */
  refresh(id: string): Promise<void> {
    const running = this.running.get(id);
    if (running) return running;
    const work = this.refreshRun(id).finally(() => this.running.delete(id));
    // The new channels' logos, downloaded to the server once the guide is in.
    void work.then(() => this.logosSync(), () => undefined);
    this.running.set(id, work);
    return work;
  }

  private async download(url: string) {
    const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA }, redirect: 'follow', signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
    const length = Number(res.headers.get('content-length') || 0);
    if (length > DOWNLOAD_MAX) throw new Error(`${new URL(url).hostname} sent a file too big to read`);
    let bytes = Buffer.from(await res.arrayBuffer());
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
    return bytes.toString('utf8');
  }

  /**
   * Guides stored under older guide rules, tidied again from their raw fields (no download). Only
   * when GUIDE_RULES_VERSION changed, so a restart (nest --watch) doesn't redo it.
   */
  private async guideRetidy() {
    try {
      const sources = (await this.sources.find()).filter((source) => source.guideRules !== GUIDE_RULES_VERSION);
      for (const source of sources) {
        const started = Date.now();
        const names = new Map((await this.channels.find({ where: { sourceId: source.id }, select: { id: true, name: true } })).map((row) => [row.id, row.name]));
        const stored = await this.programs.find({ where: { sourceId: source.id } });
        const rows = this.programsTidy(source.id, names, stored.map((row) => ({
          channelId: row.channelId,
          start: Number(row.start),
          stop: Number(row.stop),
          title: row.title,
          subtitle: row.subtitle,
          desc: row.description,
          category: row.category,
          image: row.image,
          episode: row.episode,
        })));
        await this.db.transaction(async (m) => {
          await m.delete(LiveTvProgram, { sourceId: source.id });
          for (const part of chunks(rows, 400)) await m.insert(LiveTvProgram, part);
          await m.update(LiveTvSource, { id: source.id }, { guideRules: GUIDE_RULES_VERSION, programCount: rows.length });
        });
        this.logger.log(`${source.name}: guide tidied again (${stored.length} → ${rows.length} programs, ${Date.now() - started} ms)`);
      }
    } catch (err) {
      this.logger.warn(`Guide tidy: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Programs of many channels → stored rows, each channel's tidied (guide-rules.ts). */
  private programsTidy(sourceId: string, names: Map<string, string>, programs: Array<IGuideRaw & { channelId: string }>) {
    const byChannel = new Map<string, IGuideRaw[]>();
    for (const { channelId, ...program } of programs) {
      const list = byChannel.get(channelId);
      if (list) list.push(program);
      else byChannel.set(channelId, [program]);
    }
    const rows: ReturnType<typeof programRow>[] = [];
    for (const [channelId, list] of byChannel) {
      for (const program of guideTidy(names.get(channelId) ?? '', list)) rows.push(programRow(sourceId, channelId, program));
    }
    return rows;
  }

  private async refreshRun(id: string) {
    await this.retidying;
    this.lastTry.set(id, Date.now());
    const source = await this.sourceGet(id);
    const started = Date.now();
    const from = started - KEEP_BEFORE_MS;
    const to = started + KEEP_AHEAD_MS;
    const problems: string[] = [];
    try {
      type Row = Omit<LiveTvChannel, 'hidden'>;
      const rows: Row[] = [];
      /** Guide channel id → our channel ids. */
      const byGuideId = new Map<string, string[]>();
      const programs: Array<IXmltvProgram & { channelId: string }> = [];
      const link = (guideId: string, channelId: string) => {
        const list = byGuideId.get(guideId);
        if (list) list.push(channelId);
        else byGuideId.set(guideId, [channelId]);
      };

      if (source.playlistUrl) {
        const playlist = m3uParse(await this.download(source.playlistUrl));
        if (!playlist.channels.length) throw new Error('The playlist has no channels a browser can play');
        playlist.channels.forEach((entry, position) => {
          rows.push({
            id: channelIdFor(source.id, entry.url),
            sourceId: source.id,
            name: entry.name.slice(0, 200),
            number: entry.number,
            logo: entry.logo,
            groupTitle: entry.group,
            guideId: entry.tvgId,
            streamUrl: entry.url,
            userAgent: entry.userAgent,
            referrer: entry.referrer,
            position,
          });
        });
        const guideUrls = source.guideUrl ? [source.guideUrl] : playlist.guideUrls.slice(0, HEADER_GUIDES_MAX);
        for (const url of guideUrls) {
          let text: string;
          try {
            text = await this.download(url);
          } catch (err) {
            problems.push(`Guide: ${err instanceof Error ? err.message : String(err)}`);
            continue;
          }
          // Playlist channels meet guide ones by tvg-id, or else by name.
          const guideChannels = xmltvChannels(text);
          const guideIds = new Set(guideChannels.map((channel) => channel.id));
          const byName = new Map<string, string>();
          for (const channel of guideChannels) {
            for (const name of channel.names) {
              const key = channelNameKey(name);
              if (key && !byName.has(key)) byName.set(key, channel.id);
            }
          }
          const wanted = new Map<string, string[]>();
          for (const row of rows) {
            const guideId = row.guideId && guideIds.has(row.guideId)
              ? row.guideId
              : byName.get(channelNameKey(row.name)) ?? null;
            if (!guideId) continue;
            const list = wanted.get(guideId);
            if (list) list.push(row.id);
            else wanted.set(guideId, [row.id]);
          }
          for (const program of xmltvPrograms(text, { channels: new Set(wanted.keys()), from, to })) {
            for (const channelId of wanted.get(program.channel) ?? []) programs.push({ ...program, channelId });
          }
        }
      } else if (source.guideUrl && source.streamTemplate) {
        const text = await this.download(source.guideUrl);
        const guideChannels = xmltvChannels(text);
        if (!guideChannels.length) throw new Error('The guide lists no channels');
        guideChannels.forEach((channel, position) => {
          const id = channelIdFor(source.id, channel.id);
          rows.push({
            id,
            sourceId: source.id,
            name: (channel.names[0] || channel.id).slice(0, 200),
            number: null,
            logo: channel.icon,
            groupTitle: null,
            guideId: channel.id,
            streamUrl: source.streamTemplate!.replace('{id}', encodeURIComponent(channel.id)),
            userAgent: null,
            referrer: null,
            position,
          });
          link(channel.id, id);
        });
        for (const program of xmltvPrograms(text, { from, to })) {
          for (const channelId of byGuideId.get(program.channel) ?? []) programs.push({ ...program, channelId });
        }
      } else {
        throw new Error('The source has no playlist or guide');
      }

      // A guide's programs once each per channel, and a genre for channels without a group.
      const seen = new Set<string>();
      const unique = programs.filter((program) => {
        const key = `${program.channelId}\n${program.start}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const genres = new Map<string, Map<string, number>>();
      for (const program of unique) {
        if (!program.category) continue;
        const counts = genres.get(program.channelId) ?? new Map<string, number>();
        counts.set(program.category, (counts.get(program.category) ?? 0) + 1);
        genres.set(program.channelId, counts);
      }
      for (const row of rows) {
        if (row.groupTitle) continue;
        const counts = genres.get(row.id);
        if (!counts) continue;
        row.groupTitle = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      }

      const programRows = this.programsTidy(source.id, new Map(rows.map((row) => [row.id, row.name])), unique);
      await this.db.transaction(async (m) => {
        const hidden = new Set((await m.find(LiveTvChannel, { where: { sourceId: source.id, hidden: true }, select: { id: true } })).map((row) => row.id));
        await m.delete(LiveTvProgram, { sourceId: source.id });
        await m.delete(LiveTvChannel, { sourceId: source.id });
        const ids = new Set<string>();
        const channelRows = rows.filter((row) => (ids.has(row.id) ? false : (ids.add(row.id), true)))
          .map((row) => ({ ...row, hidden: hidden.has(row.id) }));
        for (const part of chunks(channelRows, 400)) await m.insert(LiveTvChannel, part);
        for (const part of chunks(programRows, 400)) await m.insert(LiveTvProgram, part);
        await m.update(LiveTvSource, { id: source.id }, {
          channelCount: channelRows.length,
          programCount: programRows.length,
          refreshedAt: new Date(),
          guideRules: GUIDE_RULES_VERSION,
          error: problems.length ? problems.join(' · ').slice(0, 500) : null,
        });
      });
      this.logger.log(`${source.name}: ${rows.length} channels, ${unique.length} programs in ${programRows.length} guide cells (${Math.round((Date.now() - started) / 100) / 10} s)`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`${source.name}: refresh failed: ${message}`);
      await this.sources.update({ id: source.id }, { error: message.slice(0, 500) });
      throw err;
    }
  }

  /** Keeps a copy of every channel's logo on the server (<data>/images/livetv/logos). */
  async logosSync() {
    try {
      const rows = await this.channels.createQueryBuilder('c').select('DISTINCT c.logo', 'logo').where('c.logo IS NOT NULL').getRawMany<{ logo: string }>();
      await this.logos.sync(rows.map((row) => row.logo));
    } catch (err) {
      this.logger.warn(`Logos: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Every channel of the enabled sources in guide order, each with what's on now (for search and
   * the rows not loaded yet). The programs come separately, a screenful at a time (programsFor).
   */
  async channelList(userId: string) {
    const sources = (await this.sourcesOrdered()).filter((source) => source.enabled);
    if (!sources.length) return { sources: [], channels: [], guideVersion: '' };
    const order = new Map(sources.map((source, index) => [source.id, index]));
    const sourceIds = sources.map((source) => source.id);
    const rows = await this.channels.find({ where: { sourceId: In(sourceIds), hidden: false } });
    rows.sort((a, b) => (order.get(a.sourceId)! - order.get(b.sourceId)!)
      || (numberOrder(a.number) - numberOrder(b.number))
      || (a.position - b.position));
    const now = Date.now();
    const airing = await this.programs.createQueryBuilder('p')
      .select(['p.channelId', 'p.title', 'p.headline', 'p.muted', 'p.start', 'p.stop'])
      .where('p.sourceId IN (:...ids)', { ids: sourceIds })
      .andWhere('p.start <= :now AND p.stop > :now', { now })
      .getMany();
    const nowBy = new Map(airing.map((row) => [row.channelId, {
      title: row.title, headline: row.headline || row.title, muted: row.muted, start: Number(row.start), stop: Number(row.stop),
    }]));
    const favorite = new Set((await this.favorites.find({ where: { userId }, select: { channelId: true } })).map((row) => row.channelId));
    // A new refresh or new rules changes it, and the apps drop the programs they loaded before.
    const guideVersion = createHash('sha1')
      .update(sources.map((source) => `${source.id}@${source.refreshedAt ? new Date(source.refreshedAt).getTime() : 0}/${source.guideRules}`).join('|'))
      .digest('base64url').slice(0, 12);
    return {
      sources: sources.map((source) => ({ id: source.id, name: source.name })),
      guideVersion,
      channels: rows.map((row) => {
        const logo = this.logos.get(row.logo);
        return {
          id: row.id,
          sourceId: row.sourceId,
          name: row.name,
          number: row.number,
          logo: logo.url,
          logoDark: logo.dark,
          group: row.groupTitle,
          hidden: row.hidden,
          now: nowBy.get(row.id) ?? null,
          stream: streamKindOf(row.id, row.streamUrl),
          favorite: favorite.has(row.id),
        };
      }),
    };
  }

  /** The programs of some channels (at most PROGRAMS_CHANNELS_MAX) between `from` and `to`. */
  async programsFor(idsRaw: unknown, fromRaw: unknown, toRaw: unknown) {
    const ids = [...new Set(String(idsRaw || '').split(',').map((id) => id.trim()).filter(Boolean))].slice(0, PROGRAMS_CHANNELS_MAX);
    const from = Number(fromRaw);
    const to = Number(toRaw);
    if (!ids.length || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw new BadRequestException('Ask for channels and a time span');
    const found = await this.programs.createQueryBuilder('p')
      .where('p.channelId IN (:...ids)', { ids })
      .andWhere('p.stop > :from AND p.start < :to', { from, to: Math.min(to, from + GUIDE_SPAN_MAX) })
      .orderBy('p.channelId').addOrderBy('p.start')
      .getMany();
    const programs: Record<string, IGuideProgram[]> = {};
    for (const id of ids) programs[id] = [];
    for (const row of found) {
      programs[row.channelId].push({
        start: Number(row.start),
        stop: Number(row.stop),
        title: row.title,
        subtitle: row.subtitle,
        desc: row.description,
        category: row.category,
        image: row.image,
        episode: row.episode,
        headline: row.headline || row.title,
        secondary: row.secondary,
        muted: row.muted,
      });
    }
    return programs;
  }
}
