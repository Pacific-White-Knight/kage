package expo.modules.audioengine

import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import org.json.JSONObject

/**
 * One queue entry, the same whether it came from the React UI, Android Auto or the saved queue.
 *
 * - The stream URI is `kageamp://track/<id>`; PlaybackService resolves it to the server's audio URL
 *   at load time, with the current server address and streaming quality.
 * - Artwork is a `content://` URI served by [ArtworkProvider], because Android Auto and System UI
 *   fetch artwork themselves and can't send our Bearer token.
 * - `pos` is the entry's place in the unshuffled order, so shuffle can be turned off again.
 */
internal data class EngineTrack(
  val id: String,
  val title: String,
  val artist: String?,
  val album: String?,
  val albumId: String?,
  val artistId: String?,
  /** Server-relative cover URL (e.g. /api/images/albums/<id>/cover.jpg?v=…). */
  val coverPath: String?,
  val durationMs: Long?,
  val pos: Double,
  /** Integrated loudness (LUFS) and true peak (dBTP), for loudness leveling. */
  val loudness: Double? = null,
  val peak: Double? = null,
  /**
   * [KIND_TRACK] (music) or [KIND_AUDIO]: a part of an Audio library collection (audiobook
   * chapter, radio episode). Audio parts stream from their own URL, resume where you stopped,
   * play at the audiobook speed and never count as music plays. For them albumId is the
   * collection's id and album its title.
   */
  val kind: String = KIND_TRACK,
) {
  val isAudio: Boolean get() = kind == KIND_AUDIO

  fun toMediaItem(context: Context): MediaItem {
    val uri = streamUri(id, kind)
    val metadata = MediaMetadata.Builder()
      .setTitle(title)
      .setArtist(artist)
      .setAlbumTitle(album)
      .setAlbumArtist(artist)
      .setArtworkUri(ArtworkProvider.coverUri(context, coverPath, ArtworkProvider.SIZE_PLAYER))
      .setDurationMs(durationMs)
      .setIsBrowsable(false)
      .setIsPlayable(true)
      .setMediaType(if (isAudio) MediaMetadata.MEDIA_TYPE_AUDIO_BOOK_CHAPTER else MediaMetadata.MEDIA_TYPE_MUSIC)
      .setExtras(Bundle().apply {
        putString(X_TRACK_ID, id)
        putString(X_KIND, kind)
        putString(X_ALBUM_ID, albumId)
        putString(X_ARTIST_ID, artistId)
        putString(X_COVER_PATH, coverPath)
        putDouble(X_POS, pos)
        loudness?.let { putDouble(X_LOUDNESS, it) }
        peak?.let { putDouble(X_PEAK, it) }
      })
      .build()
    return MediaItem.Builder()
      .setMediaId(id)
      .setUri(uri)
      // The URI is stripped when a controller sends items to the session; PlaybackService restores it.
      .setRequestMetadata(MediaItem.RequestMetadata.Builder().setMediaUri(uri).build())
      .setMediaMetadata(metadata)
      .build()
  }

  fun withPos(value: Double) = copy(pos = value)

  fun toJson(): JSONObject = JSONObject()
    .put("id", id)
    .put("title", title)
    .put("artist", artist)
    .put("album", album)
    .put("albumId", albumId)
    .put("artistId", artistId)
    .put("coverPath", coverPath)
    .put("durationMs", durationMs)
    .put("pos", pos)
    .put("loudness", loudness)
    .put("peak", peak)
    .put("kind", kind)

  fun toMap(): Map<String, Any?> = mapOf(
    "id" to id,
    "title" to title,
    "artist" to artist,
    "album" to album,
    "albumId" to albumId,
    "artistId" to artistId,
    "coverPath" to coverPath,
    "durationMs" to durationMs?.toDouble(),
    "kind" to kind,
  )

  companion object {
    const val SCHEME = "kageamp"
    private const val X_TRACK_ID = "kgTrackId"
    private const val X_ALBUM_ID = "kgAlbumId"
    private const val X_ARTIST_ID = "kgArtistId"
    private const val X_COVER_PATH = "kgCoverPath"
    private const val X_POS = "kgPos"
    private const val X_LOUDNESS = "kgLoudness"
    private const val X_PEAK = "kgPeak"
    private const val X_KIND = "kgKind"
    const val KIND_TRACK = "track"
    const val KIND_AUDIO = "audio"

    /** `kageamp://track/<id>` (music) or `kageamp://audio/<partId>` (Audio library part). */
    fun streamUri(id: String, kind: String = KIND_TRACK): Uri =
      Uri.Builder().scheme(SCHEME).authority(if (kind == KIND_AUDIO) KIND_AUDIO else KIND_TRACK).appendPath(id).build()

    fun fromMediaItem(item: MediaItem): EngineTrack {
      val meta = item.mediaMetadata
      val extras = meta.extras
      return EngineTrack(
        id = extras?.getString(X_TRACK_ID) ?: item.mediaId,
        title = meta.title?.toString() ?: "",
        artist = meta.artist?.toString(),
        album = meta.albumTitle?.toString(),
        albumId = extras?.getString(X_ALBUM_ID),
        artistId = extras?.getString(X_ARTIST_ID),
        coverPath = extras?.getString(X_COVER_PATH),
        durationMs = meta.durationMs,
        pos = extras?.getDouble(X_POS, 0.0) ?: 0.0,
        loudness = extras?.takeIf { it.containsKey(X_LOUDNESS) }?.getDouble(X_LOUDNESS),
        peak = extras?.takeIf { it.containsKey(X_PEAK) }?.getDouble(X_PEAK),
        kind = extras?.getString(X_KIND) ?: KIND_TRACK,
      )
    }

    fun fromJson(json: JSONObject): EngineTrack = EngineTrack(
      id = json.getString("id"),
      title = json.optString("title", ""),
      artist = json.optStringOrNull("artist"),
      album = json.optStringOrNull("album"),
      albumId = json.optStringOrNull("albumId"),
      artistId = json.optStringOrNull("artistId"),
      coverPath = json.optStringOrNull("coverPath"),
      durationMs = if (json.has("durationMs") && !json.isNull("durationMs")) json.getLong("durationMs") else null,
      pos = json.optDouble("pos", 0.0),
      loudness = json.optDoubleOrNull("loudness"),
      peak = json.optDoubleOrNull("peak"),
      kind = json.optStringOrNull("kind") ?: KIND_TRACK,
    )

    /** A track row from the server's music API (IMusicTrack / album detail track). */
    fun fromServer(json: JSONObject, pos: Double, album: JSONObject? = null): EngineTrack {
      val seconds = if (json.has("duration") && !json.isNull("duration")) json.getDouble("duration") else null
      return EngineTrack(
        id = json.getString("id"),
        title = json.optString("title", ""),
        artist = json.optStringOrNull("artistName") ?: album?.optStringOrNull("artistName"),
        album = json.optStringOrNull("albumTitle") ?: album?.optStringOrNull("title"),
        albumId = json.optStringOrNull("albumId") ?: album?.optStringOrNull("id"),
        artistId = json.optStringOrNull("artistId") ?: album?.optStringOrNull("artistId"),
        coverPath = json.optStringOrNull("coverUrl") ?: album?.optStringOrNull("coverUrl"),
        durationMs = seconds?.let { (it * 1000).toLong() },
        pos = pos,
        loudness = json.optDoubleOrNull("loudness"),
        peak = json.optDoubleOrNull("peak"),
      )
    }
  }
}

internal fun JSONObject.optDoubleOrNull(key: String): Double? =
  if (has(key) && !isNull(key)) optDouble(key).takeIf { !it.isNaN() } else null

internal fun JSONObject.optStringOrNull(key: String): String? =
  if (has(key) && !isNull(key)) optString(key).takeIf { it.isNotEmpty() } else null
