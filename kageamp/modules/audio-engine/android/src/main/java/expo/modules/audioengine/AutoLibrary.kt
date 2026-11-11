package expo.modules.audioengine

import android.content.Context
import android.os.Bundle
import android.provider.MediaStore
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.MediaConstants
import org.json.JSONArray
import org.json.JSONObject

/**
 * Android Auto's browse tree, built natively from the server API so it works with the app closed.
 *
 * Tabs: Home (continue, stations, recently played/added), Albums, Artists, Playlists.
 * Ids: `home`, `albums`, `artists`, `playlists`, `album/<id>`, `artist/<id>`, `playlist/<id>`,
 * `station/<key>`, `artistshuffle/<id>`, `continue`, and tracks as
 * `t/<album|playlist>/<containerId>/<trackId>` so that picking a track plays its whole album or
 * playlist from there. Search and voice ("play X on KageAmp") use the server's music search.
 * All methods block (network).
 */
internal class AutoLibrary(private val context: Context, private val queueStore: QueueStore) {
  private val api = KageApi(context)

  /** A queue to play, with what the UI should call its source. */
  data class Resolved(val tracks: List<EngineTrack>, val startIndex: Int, val source: String?)

  fun root(): MediaItem = folder(ROOT_ID, "KageAmp", null, grid = false)

  fun children(parentId: String, page: Int, pageSize: Int): List<MediaItem> {
    val offset = page * pageSize
    return when {
      parentId == ROOT_ID -> listOf(
        folder(HOME, "Home", null, grid = true),
        folder(ALBUMS, "Albums", null, grid = true),
        folder(ARTISTS, "Artists", null, grid = false),
        folder(PLAYLISTS, "Playlists", null, grid = false),
      ).pageOf(page, pageSize)
      parentId == HOME -> home().pageOf(page, pageSize)
      parentId == ALBUMS -> {
        val json = api.getObject("/api/music/albums?sort=title&offset=$offset&limit=${pageSize.coerceIn(1, 200)}")
        json.getJSONArray("items").objects().map { albumItem(it, null) }
      }
      parentId == ARTISTS -> {
        val json = api.getObject("/api/music/artists?offset=$offset&limit=${pageSize.coerceIn(1, 200)}")
        json.getJSONArray("items").objects().map { artist ->
          folder("artist/${artist.getString("id")}", artist.getString("name"), artistSub(artist), grid = true, art = artist.optStringOrNull("imageUrl"))
        }
      }
      parentId == PLAYLISTS -> api.getArray("/api/music/playlists").objects().map { playlist ->
        playableFolder(
          "playlist/${playlist.getString("id")}",
          playlist.getString("name"),
          tracksText(playlist.optInt("trackCount")),
          null,
        )
      }.pageOf(page, pageSize)
      parentId.startsWith("artist/") -> {
        val artistId = parentId.removePrefix("artist/")
        val json = api.getObject("/api/music/artists/${KageApi.enc(artistId)}")
        val shuffleAll = playable("artistshuffle/$artistId", "Shuffle ${json.optString("name")}", tracksText(json.optInt("trackCount")), null, group = null)
        (listOf(shuffleAll) + json.getJSONArray("albums").objects().map { albumItem(it, null) }).pageOf(page, pageSize)
      }
      parentId.startsWith("album/") -> {
        val albumId = parentId.removePrefix("album/")
        val album = api.getObject("/api/albums/${KageApi.enc(albumId)}")
        playableTracks(album.getJSONArray("tracks")).map { trackItem(it, "album", albumId, album) }.pageOf(page, pageSize)
      }
      parentId.startsWith("playlist/") -> {
        val id = parentId.removePrefix("playlist/")
        val playlist = api.getObject("/api/music/playlists/${KageApi.enc(id)}")
        playlist.getJSONArray("tracks").objects().map { trackItem(it, "playlist", id, null) }.pageOf(page, pageSize)
      }
      else -> emptyList()
    }
  }

  /** Turns a browse id the car asked to play into a queue. Null when it isn't one of ours. */
  fun resolve(mediaId: String): Resolved? = when {
    mediaId == CONTINUE -> queueStore.load()?.let { Resolved(it.items, it.index, it.source) }
    mediaId.startsWith("album/") -> albumQueue(mediaId.removePrefix("album/"), null)
    mediaId.startsWith("playlist/") -> playlistQueue(mediaId.removePrefix("playlist/"), null)
    mediaId.startsWith("artistshuffle/") -> artistQueue(mediaId.removePrefix("artistshuffle/"), shuffled = true)
    mediaId.startsWith("station/") -> {
      val key = mediaId.removePrefix("station/")
      val json = api.getObject("/api/music/stations/${KageApi.enc(key)}")
      val tracks = json.getJSONArray("tracks").objects().mapIndexed { i, t -> EngineTrack.fromServer(t, i.toDouble()) }
      Resolved(tracks, 0, source("STATION", json.optString("name", "Station"), null, null))
    }
    mediaId.startsWith("t/") -> {
      val parts = mediaId.split('/')
      if (parts.size < 4) {
        null
      } else {
        when (parts[1]) {
          "album" -> albumQueue(parts[2], parts[3])
          "playlist" -> playlistQueue(parts[2], parts[3])
          else -> null
        }
      }
    }
    else -> null
  }

  /** The car's search box: artists, albums, then tracks. */
  fun search(query: String): List<MediaItem> {
    val json = api.getObject("/api/music/search?q=${KageApi.enc(query)}")
    val artists = json.getJSONArray("artists").objects().map { artist ->
      folder("artist/${artist.getString("id")}", artist.getString("name"), artistSub(artist), grid = true, group = "Artists", art = artist.optStringOrNull("imageUrl"))
    }
    val albums = json.getJSONArray("albums").objects().map { albumItem(it, "Albums") }
    val tracks = json.getJSONArray("tracks").objects().map { t ->
      val track = EngineTrack.fromServer(t, 0.0)
      playable("t/album/${track.albumId}/${track.id}", track.title, listOfNotNull(track.artist, track.album).joinToString(" · "), track.coverPath, group = "Tracks", durationMs = track.durationMs)
    }
    return tracks + albums + artists
  }

  /**
   * Voice: "play <query> on KageAmp". Assistant may say what kind of thing it heard
   * (MediaStore.EXTRA_MEDIA_FOCUS + artist/album/title extras); otherwise the best text match wins.
   * An empty query means "just play something": the last queue, else Library radio.
   */
  fun resolveSearch(query: String, extras: Bundle?): Resolved? {
    val q = query.trim()
    if (q.isEmpty()) return resolve(CONTINUE) ?: resolve("station/library")
    val focus = extras?.getString(MediaStore.EXTRA_MEDIA_FOCUS)
    val artistHint = extras?.getString(MediaStore.EXTRA_MEDIA_ARTIST)
    val albumHint = extras?.getString(MediaStore.EXTRA_MEDIA_ALBUM)
    val titleHint = extras?.getString(MediaStore.EXTRA_MEDIA_TITLE)
    val json = api.getObject("/api/music/search?q=${KageApi.enc(titleHint ?: albumHint ?: artistHint ?: q)}")
    val artists = json.getJSONArray("artists").objects()
    val albums = json.getJSONArray("albums").objects()
    val tracks = json.getJSONArray("tracks").objects()
    val same = { a: String?, b: String -> a != null && a.trim().equals(b.trim(), ignoreCase = true) }

    val artist = artists.firstOrNull()
    val album = albums.firstOrNull()
    val track = tracks.firstOrNull()
    return when {
      focus == MediaStore.Audio.Artists.ENTRY_CONTENT_TYPE && artist != null -> artistQueue(artist.getString("id"), shuffled = true)
      focus == MediaStore.Audio.Albums.ENTRY_CONTENT_TYPE && album != null -> albumQueue(album.getString("id"), null)
      focus == "vnd.android.cursor.item/audio" && track != null -> trackQueue(track)
      artist != null && same(artist.optString("name"), q) -> artistQueue(artist.getString("id"), shuffled = true)
      album != null && same(album.optString("title"), q) -> albumQueue(album.getString("id"), null)
      track != null && same(track.optString("title"), q) -> trackQueue(track)
      track != null -> trackQueue(track)
      album != null -> albumQueue(album.getString("id"), null)
      artist != null -> artistQueue(artist.getString("id"), shuffled = true)
      else -> null
    }
  }

  /** A track from search: its album, starting at that track. */
  private fun trackQueue(track: JSONObject): Resolved = albumQueue(track.getString("albumId"), track.getString("id"))

  private fun artistQueue(artistId: String, shuffled: Boolean): Resolved {
    val page = api.getObject("/api/music/tracks?artistId=${KageApi.enc(artistId)}&sort=album&limit=200")
    var tracks = page.getJSONArray("items").objects().mapIndexed { i, t -> EngineTrack.fromServer(t, i.toDouble()) }
    if (shuffled) tracks = tracks.shuffled()
    val name = tracks.firstOrNull()?.artist ?: "Artist"
    return Resolved(tracks, 0, source("ARTIST", name, "artist", artistId))
  }

  /** A row the car shows when browsing can't work (signed out, server unreachable). */
  fun notice(title: String, subtitle: String): MediaItem = MediaItem.Builder()
    .setMediaId("notice/${title.hashCode()}")
    .setMediaMetadata(
      MediaMetadata.Builder()
        .setTitle(title)
        .setSubtitle(subtitle)
        .setIsBrowsable(false)
        .setIsPlayable(false)
        .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
        .build(),
    )
    .build()

  private fun albumQueue(albumId: String, startTrackId: String?): Resolved {
    val album = api.getObject("/api/albums/${KageApi.enc(albumId)}")
    val tracks = playableTracks(album.getJSONArray("tracks")).mapIndexed { i, t -> EngineTrack.fromServer(t, i.toDouble(), album) }
    val start = startTrackId?.let { id -> tracks.indexOfFirst { it.id == id } }?.takeIf { it >= 0 } ?: 0
    return Resolved(tracks, start, source("ALBUM", album.optString("title"), "album", albumId))
  }

  private fun playlistQueue(playlistId: String, startTrackId: String?): Resolved {
    val playlist = api.getObject("/api/music/playlists/${KageApi.enc(playlistId)}")
    val tracks = playlist.getJSONArray("tracks").objects().mapIndexed { i, t -> EngineTrack.fromServer(t, i.toDouble()) }
    val start = startTrackId?.let { id -> tracks.indexOfFirst { it.id == id } }?.takeIf { it >= 0 } ?: 0
    return Resolved(tracks, start, source("PLAYLIST", playlist.optString("name"), "playlist", playlistId))
  }

  private fun home(): List<MediaItem> {
    val items = mutableListOf<MediaItem>()
    queueStore.load()?.let { saved ->
      val current = saved.items.getOrNull(saved.index)
      items += playable(CONTINUE, current?.title ?: "Continue", current?.artist, current?.coverPath, group = "Continue")
    }
    val home = api.getObject("/api/music/home")
    home.getJSONArray("stations").objects().filter { it.optBoolean("available") }.forEach { station ->
      items += playable("station/${station.getString("key")}", station.getString("name"), station.optString("sub"), null, group = "Stations")
    }
    home.getJSONArray("recentlyPlayed").objects().forEach { items += albumItem(it, "Recently played") }
    home.getJSONArray("recentlyAdded").objects().forEach { items += albumItem(it, "Recently added") }
    return items
  }

  // ---------- item builders ----------

  private fun albumItem(album: JSONObject, group: String?): MediaItem {
    val year = if (album.isNull("year")) null else album.optInt("year")
    val sub = listOfNotNull(album.optStringOrNull("artistName"), year?.toString()).joinToString(" · ")
    return playableFolder("album/${album.getString("id")}", album.getString("title"), sub, album.optStringOrNull("coverUrl"), group)
  }

  private fun trackItem(track: JSONObject, kind: String, containerId: String, album: JSONObject?): MediaItem {
    val t = EngineTrack.fromServer(track, 0.0, album)
    val sub = if (kind == "album") t.artist else listOfNotNull(t.artist, t.album).joinToString(" · ")
    return playable("t/$kind/$containerId/${t.id}", t.title, sub, t.coverPath, group = null, durationMs = t.durationMs)
  }

  private fun folder(id: String, title: String, subtitle: String?, grid: Boolean, group: String? = null, art: String? = null): MediaItem = MediaItem.Builder()
    .setMediaId(id)
    .setMediaMetadata(
      MediaMetadata.Builder()
        .setTitle(title)
        .setSubtitle(subtitle)
        .setArtworkUri(ArtworkProvider.coverUri(context, art, ArtworkProvider.SIZE_TILE))
        .setIsBrowsable(true)
        .setIsPlayable(false)
        .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
        .setExtras(styleExtras(grid, group))
        .build(),
    )
    .build()

  /** Albums and playlists: open to see tracks, or play straight from the list. */
  private fun playableFolder(id: String, title: String, subtitle: String?, coverPath: String?, group: String? = null): MediaItem =
    MediaItem.Builder()
      .setMediaId(id)
      .setMediaMetadata(
        MediaMetadata.Builder()
          .setTitle(title)
          .setSubtitle(subtitle)
          .setArtist(subtitle)
          .setArtworkUri(ArtworkProvider.coverUri(context, coverPath, ArtworkProvider.SIZE_TILE))
          .setIsBrowsable(true)
          .setIsPlayable(true)
          .setMediaType(if (id.startsWith("playlist/")) MediaMetadata.MEDIA_TYPE_PLAYLIST else MediaMetadata.MEDIA_TYPE_ALBUM)
          .setExtras(styleExtras(grid = false, group))
          .build(),
      )
      .build()

  private fun playable(
    id: String,
    title: String,
    subtitle: String?,
    coverPath: String?,
    group: String?,
    durationMs: Long? = null,
  ): MediaItem = MediaItem.Builder()
    .setMediaId(id)
    .setMediaMetadata(
      MediaMetadata.Builder()
        .setTitle(title)
        .setSubtitle(subtitle)
        .setArtist(subtitle)
        .setArtworkUri(ArtworkProvider.coverUri(context, coverPath, ArtworkProvider.SIZE_TILE))
        .setDurationMs(durationMs)
        .setIsBrowsable(false)
        .setIsPlayable(true)
        .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
        .setExtras(styleExtras(grid = false, group))
        .build(),
    )
    .build()

  /** Content style for this item's children (grid or list) and its group heading in a mixed list. */
  private fun styleExtras(grid: Boolean, group: String?) = Bundle().apply {
    val style = if (grid) MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM else MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
    putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, style)
    putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM)
    if (group != null) putString(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_GROUP_TITLE, group)
  }

  private fun artistSub(artist: JSONObject): String {
    val albums = artist.optInt("albumCount")
    val genre = artist.optStringOrNull("genre")
    return listOfNotNull(genre, "$albums album${if (albums == 1) "" else "s"}").joinToString(" · ")
  }

  private fun playableTracks(tracks: JSONArray): List<JSONObject> =
    tracks.objects().filter { (it.optJSONArray("files")?.length() ?: 1) > 0 }

  companion object {
    const val ROOT_ID = "root"
    const val HOME = "home"
    const val ALBUMS = "albums"
    const val ARTISTS = "artists"
    const val PLAYLISTS = "playlists"
    const val CONTINUE = "continue"

    /** Same shape the React UI uses for "Playing from …". */
    fun source(kind: String, name: String, type: String?, id: String?): String = JSONObject()
      .put("kind", kind)
      .put("name", name)
      .put("nav", if (type != null && id != null) JSONObject().put("type", type).put("id", id) else JSONObject.NULL)
      .toString()
  }
}

private fun tracksText(n: Int) = if (n == 1) "1 track" else "$n tracks"

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

private fun <T> List<T>.pageOf(page: Int, pageSize: Int): List<T> {
  if (pageSize <= 0 || pageSize >= Int.MAX_VALUE / 2) return this
  val from = (page * pageSize).coerceAtMost(size)
  return subList(from, (from + pageSize).coerceAtMost(size))
}
