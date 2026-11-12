package expo.modules.audioengine

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject

/**
 * The phone's copy of the music library (catalogue only, not audio), synced from
 * `GET /api/music/sync`, plus download bookkeeping. Shared by the React UI (through the module),
 * Android Auto and the player, so browsing is instant and works without a connection.
 *
 * Rows go out as maps with the same keys as the server API (IMusicTrack, IAlbumCard,
 * IMusicArtist…) plus `downloaded`, so the UI can use either source.
 */
internal class LibraryDb private constructor(context: Context) :
  SQLiteOpenHelper(context.applicationContext, "kageamp-library.db", null, VERSION) {

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE artists (id TEXT PRIMARY KEY, name TEXT NOT NULL, genre TEXT, imageUrl TEXT)")
    db.execSQL("CREATE TABLE albums (id TEXT PRIMARY KEY, title TEXT NOT NULL, year INTEGER, artistId TEXT, coverUrl TEXT, coverColor TEXT, createdAt TEXT)")
    db.execSQL(
      "CREATE TABLE tracks (id TEXT PRIMARY KEY, albumId TEXT, artistId TEXT, title TEXT NOT NULL, trackNumber INTEGER, " +
        "discNumber INTEGER, duration REAL, genre TEXT, coverUrl TEXT, coverColor TEXT, size INTEGER, loudness REAL, peak REAL)",
    )
    db.execSQL("CREATE INDEX tracks_album ON tracks(albumId)")
    db.execSQL("CREATE INDEX tracks_artist ON tracks(artistId)")
    db.execSQL("CREATE INDEX albums_artist ON albums(artistId)")
    db.execSQL("CREATE TABLE likes (trackId TEXT PRIMARY KEY, pos INTEGER)")
    statsTablesCreate(db)
    db.execSQL("CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, pos INTEGER)")
    db.execSQL("CREATE TABLE playlist_tracks (playlistId TEXT, trackId TEXT, pos INTEGER)")
    db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
    // Downloads: one row per album/playlist the user downloaded; files are per track (shared).
    db.execSQL(
      "CREATE TABLE downloads (key TEXT PRIMARY KEY, kind TEXT, refId TEXT, title TEXT, coverUrl TEXT, " +
        "state TEXT NOT NULL, error TEXT, addedAt INTEGER)",
    )
    db.execSQL("CREATE TABLE download_items (downloadKey TEXT, trackId TEXT, pos INTEGER)")
    db.execSQL("CREATE INDEX download_items_key ON download_items(downloadKey)")
    db.execSQL("CREATE TABLE download_files (trackId TEXT PRIMARY KEY, path TEXT NOT NULL, size INTEGER, doneAt INTEGER)")
    audioTablesCreate(db)
  }

  /**
   * Downloaded Audio library collections (audiobooks, radio): the collection as the server sent
   * it (for browsing offline) and each part's file size (download progress). Their files are in
   * download_files like tracks, keyed by part id.
   */
  private fun audioTablesCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE IF NOT EXISTS audio_collections (id TEXT PRIMARY KEY, json TEXT NOT NULL, savedAt INTEGER)")
    db.execSQL("CREATE TABLE IF NOT EXISTS audio_part_sizes (partId TEXT PRIMARY KEY, size INTEGER)")
  }

  /** This profile's star ratings (from the sync) and play counts (from /api/music/play-counts). */
  private fun statsTablesCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE IF NOT EXISTS ratings (trackId TEXT PRIMARY KEY, stars INTEGER NOT NULL)")
    db.execSQL("CREATE TABLE IF NOT EXISTS play_counts (trackId TEXT PRIMARY KEY, n INTEGER NOT NULL)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    // Downloads are kept; the catalogue is a cache, so clearing its version forces a full re-sync.
    if (oldVersion < 2) {
      db.execSQL("ALTER TABLE tracks ADD COLUMN loudness REAL")
      db.execSQL("ALTER TABLE tracks ADD COLUMN peak REAL")
    }
    if (oldVersion < 3) db.execSQL("ALTER TABLE artists ADD COLUMN imageUrl TEXT")
    if (oldVersion < 4) audioTablesCreate(db)
    if (oldVersion < 5) statsTablesCreate(db)
    db.execSQL("DELETE FROM meta")
  }

  // ---------- sync ----------

  fun version(): String? = meta("version")

  fun syncedAt(): Long = meta("syncedAt")?.toLongOrNull() ?: 0L

  /** Replaces the catalogue in one transaction (readers never see a half-written library). */
  fun replaceCatalogue(json: JSONObject) {
    val db = writableDatabase
    db.beginTransaction()
    try {
      for (t in listOf("artists", "albums", "tracks", "likes", "ratings", "playlists", "playlist_tracks")) db.delete(t, null, null)
      insertColumns(db, "artists", json.getJSONObject("artists"))
      insertColumns(db, "albums", json.getJSONObject("albums"))
      insertColumns(db, "tracks", json.getJSONObject("tracks"))
      val likes = json.getJSONArray("likes")
      for (i in 0 until likes.length()) {
        db.insert("likes", null, ContentValues().apply { put("trackId", likes.getString(i)); put("pos", i) })
      }
      json.optJSONObject("ratings")?.let { ratings ->
        for (trackId in ratings.keys()) {
          val stars = ratings.optInt(trackId, 0)
          if (stars in 1..5) db.insert("ratings", null, ContentValues().apply { put("trackId", trackId); put("stars", stars) })
        }
      }
      val lists = json.getJSONArray("playlists")
      for (i in 0 until lists.length()) {
        val list = lists.getJSONObject(i)
        db.insert("playlists", null, ContentValues().apply {
          put("id", list.getString("id")); put("name", list.getString("name"))
          put("description", list.optStringOrNull("description")); put("pos", i)
        })
        val ids = list.getJSONArray("trackIds")
        for (j in 0 until ids.length()) {
          db.insert("playlist_tracks", null, ContentValues().apply { put("playlistId", list.getString("id")); put("trackId", ids.getString(j)); put("pos", j) })
        }
      }
      setMeta(db, "version", json.getString("version"))
      setMeta(db, "syncedAt", System.currentTimeMillis().toString())
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  fun playCountsVersion(): String? = meta("playsVersion")

  /** Replaces the play counts ({ counts: { trackId: n } }). */
  fun replacePlayCounts(json: JSONObject, version: String?) {
    val db = writableDatabase
    db.beginTransaction()
    try {
      db.delete("play_counts", null, null)
      val counts = json.optJSONObject("counts")
      if (counts != null) {
        val stmt = db.compileStatement("INSERT OR REPLACE INTO play_counts (trackId, n) VALUES (?, ?)")
        for (trackId in counts.keys()) {
          stmt.clearBindings(); stmt.bindString(1, trackId); stmt.bindLong(2, counts.optLong(trackId, 0)); stmt.executeInsert()
        }
      }
      if (version != null) setMeta(db, "playsVersion", version)
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  fun markSynced() = setMeta(writableDatabase, "syncedAt", System.currentTimeMillis().toString())

  private fun insertColumns(db: SQLiteDatabase, table: String, block: JSONObject) {
    val fields = block.getJSONArray("fields")
    val rows = block.getJSONArray("rows")
    // Only columns this version knows: a newer server can add fields without breaking the sync.
    val known = db.rawQuery("PRAGMA table_info($table)", null).use { c ->
      generateSequence { if (c.moveToNext()) c.getString(c.getColumnIndexOrThrow("name")) else null }.toSet()
    }
    val columns = (0 until fields.length()).map { it to fields.getString(it) }.filter { it.second in known }
    val names = columns.map { it.second }
    val stmt = db.compileStatement("INSERT OR REPLACE INTO $table (${names.joinToString(",")}) VALUES (${names.joinToString(",") { "?" }})")
    for (r in 0 until rows.length()) {
      val row = rows.getJSONArray(r)
      stmt.clearBindings()
      for ((c, entry) in columns.withIndex()) {
        val v = row.opt(entry.first)
        when {
          v == null || v == JSONObject.NULL -> stmt.bindNull(c + 1)
          v is Int -> stmt.bindLong(c + 1, v.toLong())
          v is Long -> stmt.bindLong(c + 1, v)
          v is Double -> stmt.bindDouble(c + 1, v)
          v is Boolean -> stmt.bindLong(c + 1, if (v) 1 else 0)
          else -> stmt.bindString(c + 1, v.toString())
        }
      }
      stmt.executeInsert()
    }
  }

  private fun meta(key: String): String? = readableDatabase.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use {
    if (it.moveToFirst()) it.getString(0) else null
  }

  private fun setMeta(db: SQLiteDatabase, key: String, value: String) {
    db.insertWithOnConflict("meta", null, ContentValues().apply { put("key", key); put("value", value) }, SQLiteDatabase.CONFLICT_REPLACE)
  }

  fun counts(): Map<String, Any?> = mapOf(
    "version" to version(),
    "syncedAt" to syncedAt().toDouble(),
    "artists" to count("SELECT COUNT(*) FROM artists"),
    "albums" to count("SELECT COUNT(*) FROM albums"),
    "tracks" to count("SELECT COUNT(*) FROM tracks"),
  )

  private fun count(sql: String, args: Array<String> = emptyArray()): Int = readableDatabase.rawQuery(sql, args).use { if (it.moveToFirst()) it.getInt(0) else 0 }

  // ---------- likes ----------

  fun likedIds(): List<String> = readableDatabase.rawQuery("SELECT trackId FROM likes ORDER BY pos", null).use { c ->
    generateSequence { if (c.moveToNext()) c.getString(0) else null }.toList()
  }

  fun setLiked(trackId: String, liked: Boolean) {
    val db = writableDatabase
    if (liked) {
      db.execSQL("UPDATE likes SET pos = pos + 1")
      db.insertWithOnConflict("likes", null, ContentValues().apply { put("trackId", trackId); put("pos", 0) }, SQLiteDatabase.CONFLICT_REPLACE)
    } else {
      db.delete("likes", "trackId = ?", arrayOf(trackId))
    }
  }

  // ---------- playlist edits ----------
  // The app writes the server's answer here right away, so lists are right before the next sync.

  /** Create or replace a playlist; it moves to the top (the server orders by last change). */
  fun putPlaylist(id: String, name: String, description: String?, trackIds: List<String>) {
    val db = writableDatabase
    db.beginTransaction()
    try {
      db.execSQL("UPDATE playlists SET pos = pos + 1")
      db.insertWithOnConflict("playlists", null, ContentValues().apply {
        put("id", id); put("name", name); put("description", description); put("pos", 0)
      }, SQLiteDatabase.CONFLICT_REPLACE)
      db.delete("playlist_tracks", "playlistId = ?", arrayOf(id))
      trackIds.forEachIndexed { j, trackId ->
        db.insert("playlist_tracks", null, ContentValues().apply { put("playlistId", id); put("trackId", trackId); put("pos", j) })
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  fun deletePlaylist(id: String) {
    val db = writableDatabase
    db.delete("playlist_tracks", "playlistId = ?", arrayOf(id))
    db.delete("playlists", "id = ?", arrayOf(id))
  }

  // ---------- browse queries (same shapes as the server API) ----------

  private val downloadedExpr = "EXISTS (SELECT 1 FROM download_files df WHERE df.trackId = t.id)"

  private val trackFrom = """
      FROM tracks t
      JOIN albums a ON a.id = t.albumId
      LEFT JOIN artists ar ON ar.id = t.artistId
      LEFT JOIN ratings r ON r.trackId = t.id
      LEFT JOIN play_counts pc ON pc.trackId = t.id
  """

  private val trackSelect = """
    SELECT t.id, t.title, t.duration, t.trackNumber, t.discNumber, t.genre, t.albumId, a.title AS albumTitle,
           t.artistId, ar.name AS artistName, COALESCE(t.coverUrl, a.coverUrl) AS coverUrl,
           COALESCE(t.coverColor, a.coverColor) AS coverColor, t.size, t.loudness, t.peak, $downloadedExpr AS downloaded,
           r.stars AS rating, COALESCE(pc.n, 0) AS plays
      $trackFrom
  """

  private val albumSelect = """
    SELECT a.id, a.title, a.year, a.artistId, ar.name AS artistName, a.coverUrl, a.coverColor, a.createdAt,
           (SELECT COUNT(*) FROM tracks t WHERE t.albumId = a.id) AS trackCount,
           (SELECT COUNT(*) FROM tracks t WHERE t.albumId = a.id AND $downloadedExpr) AS downloadedCount
      FROM albums a
      LEFT JOIN artists ar ON ar.id = a.artistId
  """

  private val artistSelect = """
    SELECT ar.id, ar.name, ar.genre, ar.imageUrl,
           (SELECT COUNT(*) FROM albums a WHERE a.artistId = ar.id) AS albumCount,
           (SELECT COUNT(*) FROM tracks t WHERE t.artistId = ar.id) AS trackCount,
           (SELECT COUNT(*) FROM tracks t WHERE t.artistId = ar.id AND $downloadedExpr) AS downloadedCount
      FROM artists ar
  """

  /**
   * Albums by `sort` (title | artist | year | added); `desc` reverses the main key only (ties stay
   * A–Z). Null `desc` is each sort's natural direction: newest first for year and added.
   */
  fun albums(offset: Int, limit: Int, sort: String, q: String?, downloadedOnly: Boolean, artistId: String?, desc: Boolean? = null): Map<String, Any?> {
    val where = mutableListOf<String>()
    val args = mutableListOf<String>()
    if (!q.isNullOrBlank()) {
      where += "(a.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\')"
      args += like(q); args += like(q)
    }
    if (artistId != null) { where += "a.artistId = ?"; args += artistId }
    if (downloadedOnly) where += "EXISTS (SELECT 1 FROM tracks t WHERE t.albumId = a.id AND $downloadedExpr)"
    val clause = if (where.isEmpty()) "" else "WHERE ${where.joinToString(" AND ")}"
    val down = desc ?: (sort == "added" || sort == "year")
    val dir = if (down) "DESC" else "ASC"
    val order = when (sort) {
      "added" -> "a.createdAt $dir, a.title COLLATE NOCASE"
      "artist" -> "ar.name COLLATE NOCASE $dir, a.year, a.title COLLATE NOCASE"
      "year" -> "a.year IS NULL, a.year $dir, a.title COLLATE NOCASE"
      else -> "a.title COLLATE NOCASE $dir"
    }
    val items = rows("$albumSelect $clause ORDER BY $order LIMIT $limit OFFSET $offset", args, ::albumMap)
    val total = count("SELECT COUNT(*) FROM albums a LEFT JOIN artists ar ON ar.id = a.artistId $clause", args.toTypedArray())
    return page(items, total, offset, limit)
  }

  /** Artists by `sort` (name | added: their newest album); `desc` as for [albums]. */
  fun artists(offset: Int, limit: Int, q: String?, downloadedOnly: Boolean, sort: String? = null, desc: Boolean? = null): Map<String, Any?> {
    val where = mutableListOf<String>()
    val args = mutableListOf<String>()
    if (!q.isNullOrBlank()) { where += "ar.name LIKE ? ESCAPE '\\'"; args += like(q) }
    if (downloadedOnly) where += "EXISTS (SELECT 1 FROM tracks t WHERE t.artistId = ar.id AND $downloadedExpr)"
    val clause = if (where.isEmpty()) "" else "WHERE ${where.joinToString(" AND ")}"
    val added = sort == "added"
    val dir = if (desc ?: added) "DESC" else "ASC"
    val order = if (added) {
      "(SELECT MAX(a.createdAt) FROM albums a WHERE a.artistId = ar.id) $dir, ar.name COLLATE NOCASE"
    } else {
      "ar.name COLLATE NOCASE $dir"
    }
    val items = rows("$artistSelect $clause ORDER BY $order LIMIT $limit OFFSET $offset", args, ::artistMap)
    return page(items, count("SELECT COUNT(*) FROM artists ar $clause", args.toTypedArray()), offset, limit)
  }

  /** The Tracks tab's filters (they combine). `ratings`: star counts to keep, 0 = unrated. */
  data class TrackFilter(val liked: Boolean = false, val genre: String? = null, val ratings: List<Int> = emptyList())

  private fun trackWhere(q: String?, downloadedOnly: Boolean, artistId: String?, filter: TrackFilter, withRatings: Boolean = true): Pair<String, List<String>> {
    val where = mutableListOf<String>()
    val args = mutableListOf<String>()
    if (!q.isNullOrBlank()) {
      where += "(t.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\')"
      args += like(q); args += like(q)
    }
    if (artistId != null) { where += "t.artistId = ?"; args += artistId }
    if (downloadedOnly) where += downloadedExpr
    if (filter.liked) where += "EXISTS (SELECT 1 FROM likes l WHERE l.trackId = t.id)"
    if (!filter.genre.isNullOrBlank()) { where += "t.genre = ? COLLATE NOCASE"; args += filter.genre }
    val stars = filter.ratings.filter { it in 0..5 }.distinct()
    if (withRatings && stars.isNotEmpty()) where += "COALESCE(r.stars, 0) IN (${stars.joinToString(",")})"
    return Pair(if (where.isEmpty()) "" else "WHERE ${where.joinToString(" AND ")}", args)
  }

  /**
   * Tracks by `sort`: title | artist | albumTitle | added | rating | plays | duration, or "album"
   * (an artist's catalogue in album order, for Play / Shuffle). `desc` reverses the main key;
   * null is the natural direction (newest, highest, most played first).
   */
  fun tracks(
    offset: Int, limit: Int, q: String?, downloadedOnly: Boolean, artistId: String?, sort: String?,
    desc: Boolean? = null, filter: TrackFilter = TrackFilter(),
  ): Map<String, Any?> {
    val (clause, args) = trackWhere(q, downloadedOnly, artistId, filter)
    val dir = if (desc ?: (sort == "added" || sort == "rating" || sort == "plays")) "DESC" else "ASC"
    val albumOrder = "COALESCE(t.discNumber, 1), COALESCE(t.trackNumber, 999)"
    val order = when (sort) {
      "album" -> "a.year IS NULL, a.year, a.title COLLATE NOCASE, $albumOrder"
      "artist" -> "ar.name COLLATE NOCASE $dir, a.title COLLATE NOCASE, $albumOrder"
      "albumTitle" -> "a.title COLLATE NOCASE $dir, $albumOrder"
      "added" -> "a.createdAt $dir, a.title COLLATE NOCASE, $albumOrder"
      "rating" -> "COALESCE(r.stars, 0) $dir, t.title COLLATE NOCASE"
      "plays" -> "COALESCE(pc.n, 0) $dir, t.title COLLATE NOCASE"
      "duration" -> "t.duration IS NULL, t.duration $dir, t.title COLLATE NOCASE"
      else -> "t.title COLLATE NOCASE $dir, ar.name COLLATE NOCASE"
    }
    val items = rows("$trackSelect $clause ORDER BY $order LIMIT $limit OFFSET $offset", args, ::trackMap)
    return page(items, count("SELECT COUNT(*) $trackFrom $clause", args.toTypedArray()), offset, limit)
  }

  /**
   * What the Tracks tab's chips offer under the other filters: tracks per star count (0 = unrated;
   * the rating filter itself left out, so its counts don't hide each other) and the genres.
   */
  fun trackFacets(downloadedOnly: Boolean, filter: TrackFilter): Map<String, Any?> {
    val (clause, args) = trackWhere(null, downloadedOnly, null, filter, withRatings = false)
    val ratings = mutableMapOf<String, Int>()
    readableDatabase.rawQuery("SELECT COALESCE(r.stars, 0) AS s, COUNT(*) $trackFrom $clause GROUP BY s", args.toTypedArray()).use { c ->
      while (c.moveToNext()) ratings[c.getInt(0).toString()] = c.getInt(1)
    }
    val (genreClause, genreArgs) = trackWhere(null, downloadedOnly, null, TrackFilter())
    val genreWhere = (if (genreClause.isEmpty()) "WHERE" else "$genreClause AND") + " t.genre IS NOT NULL AND TRIM(t.genre) <> ''"
    val genres = rows(
      "SELECT MIN(t.genre) AS genre, COUNT(*) AS n $trackFrom $genreWhere GROUP BY t.genre COLLATE NOCASE ORDER BY MIN(t.genre) COLLATE NOCASE",
      genreArgs,
    ) { c -> mapOf("name" to c.str("genre"), "trackCount" to c.int("n")) }
    return mapOf("ratings" to ratings, "genres" to genres)
  }

  /** IMusicAlbumDetail: album card + tracks (album order) + more by the artist. Null if unknown. */
  fun album(id: String): Map<String, Any?>? {
    val album = rows("$albumSelect WHERE a.id = ?", listOf(id), ::albumMap).firstOrNull() ?: return null
    val tracks = rows("$trackSelect WHERE t.albumId = ? ORDER BY COALESCE(t.discNumber, 1), COALESCE(t.trackNumber, 999), t.title", listOf(id), ::trackMap)
    val moreBy = rows("$albumSelect WHERE a.artistId = ? AND a.id <> ? ORDER BY a.year IS NULL, a.year DESC LIMIT 12", listOf(album["artistId"] as String? ?: "", id), ::albumMap)
    val bytes = tracks.sumOf { (it["size"] as? Long) ?: 0L }
    return album + mapOf(
      "tracks" to tracks,
      "moreBy" to moreBy,
      "audioSummary" to if (bytes > 0) "${Math.max(1L, Math.round(bytes / (1024.0 * 1024.0)))} MB" else null,
    )
  }

  /** IMusicArtistDetail without play history: popular = opening tracks of each album. */
  fun artist(id: String): Map<String, Any?>? {
    val artist = rows("$artistSelect WHERE ar.id = ?", listOf(id), ::artistMap).firstOrNull() ?: return null
    val albums = rows("$albumSelect WHERE a.artistId = ? ORDER BY a.year IS NULL, a.year DESC, a.title COLLATE NOCASE", listOf(id), ::albumMap)
    val popular = rows("$trackSelect WHERE t.artistId = ? ORDER BY COALESCE(t.trackNumber, 99), a.year IS NULL, a.year DESC LIMIT 5", listOf(id), ::trackMap)
    return artist + mapOf("albums" to albums, "popular" to popular)
  }

  fun playlists(): List<Map<String, Any?>> {
    val liked = readableDatabase.rawQuery(
      "SELECT COUNT(*), COALESCE(SUM(t.duration), 0) FROM likes l JOIN tracks t ON t.id = l.trackId", null,
    ).use { if (it.moveToFirst()) Pair(it.getInt(0), it.getDouble(1)) else Pair(0, 0.0) }
    val own = rows(
      """SELECT p.id, p.name, p.description,
                (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlistId = p.id) AS n,
                (SELECT COALESCE(SUM(t.duration), 0) FROM playlist_tracks pt JOIN tracks t ON t.id = pt.trackId WHERE pt.playlistId = p.id) AS d
           FROM playlists p ORDER BY p.pos""",
      emptyList(),
    ) { c ->
      mapOf(
        "id" to c.str("id"), "kind" to "user", "name" to c.str("name"), "description" to c.str("description"),
        "trackCount" to c.int("n"), "durationSeconds" to c.dbl("d").toInt(),
      )
    }
    val likedRow = mapOf(
      "id" to "liked", "kind" to "liked", "name" to "Liked tracks", "description" to "Everything you’ve hearted",
      "trackCount" to liked.first, "durationSeconds" to liked.second.toInt(),
    )
    return listOf(likedRow) + own
  }

  fun playlist(id: String): Map<String, Any?>? {
    val head = playlists().firstOrNull { it["id"] == id } ?: return null
    val tracks = if (id == "liked") {
      rows("$trackSelect JOIN likes l ON l.trackId = t.id ORDER BY l.pos", emptyList(), ::trackMap)
    } else {
      rows("$trackSelect JOIN playlist_tracks pt ON pt.trackId = t.id WHERE pt.playlistId = ? ORDER BY pt.pos", listOf(id), ::trackMap)
    }
    return head + mapOf("tracks" to tracks)
  }

  /** Same shape as GET /api/music/search, from the local copy. */
  fun search(q: String, downloadedOnly: Boolean): Map<String, Any?> {
    val needle = q.trim()
    if (needle.isEmpty()) return mapOf("artists" to emptyList<Any>(), "albums" to emptyList<Any>(), "tracks" to emptyList<Any>())
    val l = like(needle)
    val dl = if (downloadedOnly) " AND $downloadedExpr" else ""
    val artists = rows(
      "$artistSelect WHERE (ar.name LIKE ? ESCAPE '\\' OR ar.genre = ? COLLATE NOCASE)" +
        (if (downloadedOnly) " AND EXISTS (SELECT 1 FROM tracks t WHERE t.artistId = ar.id AND $downloadedExpr)" else "") +
        " ORDER BY (ar.name = ? COLLATE NOCASE) DESC, trackCount DESC LIMIT 6",
      listOf(l, needle, needle), ::artistMap,
    )
    val albums = rows(
      "$albumSelect WHERE (a.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM tracks gt WHERE gt.albumId = a.id AND gt.genre = ? COLLATE NOCASE))" +
        (if (downloadedOnly) " AND EXISTS (SELECT 1 FROM tracks t WHERE t.albumId = a.id AND $downloadedExpr)" else "") +
        " ORDER BY (a.title = ? COLLATE NOCASE) DESC, a.year DESC LIMIT 10",
      listOf(l, l, needle, needle), ::albumMap,
    )
    val tracks = rows(
      "$trackSelect WHERE (t.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\' OR t.genre = ? COLLATE NOCASE)$dl" +
        " ORDER BY (t.title = ? COLLATE NOCASE) DESC, t.title COLLATE NOCASE LIMIT 8",
      listOf(l, l, needle, needle), ::trackMap,
    )
    return mapOf("artists" to artists, "albums" to albums, "tracks" to tracks)
  }

  fun genres(): List<Map<String, Any?>> = rows(
    "SELECT genre, COUNT(*) AS n FROM tracks WHERE genre IS NOT NULL AND genre <> '' GROUP BY genre COLLATE NOCASE ORDER BY n DESC LIMIT 12",
    emptyList(),
  ) { c -> mapOf("name" to c.str("genre"), "trackCount" to c.int("n")) }

  // ---------- downloaded Audio library collections ----------

  /** Keeps a collection's details and part sizes, for browsing it offline and download progress. */
  fun audioCollectionPut(id: String, json: String, sizes: Map<String, Long>) {
    val w = writableDatabase
    w.beginTransaction()
    try {
      w.insertWithOnConflict("audio_collections", null, ContentValues().apply {
        put("id", id); put("json", json); put("savedAt", System.currentTimeMillis())
      }, SQLiteDatabase.CONFLICT_REPLACE)
      for ((partId, size) in sizes) {
        w.insertWithOnConflict("audio_part_sizes", null, ContentValues().apply { put("partId", partId); put("size", size) }, SQLiteDatabase.CONFLICT_REPLACE)
      }
      w.setTransactionSuccessful()
    } finally {
      w.endTransaction()
    }
  }

  fun audioCollection(id: String): String? =
    readableDatabase.rawQuery("SELECT json FROM audio_collections WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.getString(0) else null }

  /** Every saved collection (downloaded ones), as the server's JSON. */
  fun audioCollections(): List<String> =
    readableDatabase.rawQuery("SELECT json FROM audio_collections ORDER BY savedAt DESC", null).use { c ->
      generateSequence { if (c.moveToNext()) c.getString(0) else null }.toList()
    }

  fun audioCollectionDelete(id: String) {
    writableDatabase.delete("audio_collections", "id = ?", arrayOf(id))
  }

  /** Tracks for a download (album / playlist / liked), in order. */
  fun trackIdsFor(kind: String, refId: String): List<String> {
    val sql = when (kind) {
      "album" -> "SELECT id FROM tracks WHERE albumId = ? ORDER BY COALESCE(discNumber, 1), COALESCE(trackNumber, 999)"
      "playlist" -> if (refId == "liked") "SELECT trackId FROM likes WHERE ? IS NOT NULL ORDER BY pos" else "SELECT trackId FROM playlist_tracks WHERE playlistId = ? ORDER BY pos"
      else -> return emptyList()
    }
    return readableDatabase.rawQuery(sql, arrayOf(refId)).use { c -> generateSequence { if (c.moveToNext()) c.getString(0) else null }.toList() }
  }

  fun trackRow(id: String): Map<String, Any?>? = rows("$trackSelect WHERE t.id = ?", listOf(id), ::trackMap).firstOrNull()

  // ---------- row mapping ----------

  private fun albumMap(c: Cursor): Map<String, Any?> {
    val total = c.int("trackCount")
    val done = c.int("downloadedCount")
    return mapOf(
      "id" to c.str("id"), "title" to c.str("title"), "year" to c.intOrNull("year"),
      "artistId" to c.str("artistId"), "artistName" to (c.str("artistName") ?: ""),
      "coverUrl" to c.str("coverUrl"), "coverColor" to c.str("coverColor"), "createdAt" to c.str("createdAt"),
      "trackCount" to total, "downloadedCount" to done, "downloaded" to (total > 0 && done == total),
    )
  }

  private fun artistMap(c: Cursor): Map<String, Any?> = mapOf(
    "id" to c.str("id"), "name" to c.str("name"), "genre" to c.str("genre"),
    "albumCount" to c.int("albumCount"), "trackCount" to c.int("trackCount"),
    "downloadedCount" to c.int("downloadedCount"), "imageUrl" to c.str("imageUrl"),
  )

  private fun trackMap(c: Cursor): Map<String, Any?> = mapOf(
    "id" to c.str("id"), "title" to c.str("title"), "duration" to c.dblOrNull("duration"),
    "trackNumber" to c.intOrNull("trackNumber"), "discNumber" to c.intOrNull("discNumber"), "genre" to c.str("genre"),
    "albumId" to c.str("albumId"), "albumTitle" to (c.str("albumTitle") ?: ""), "artistId" to c.str("artistId"),
    "artistName" to (c.str("artistName") ?: ""), "coverUrl" to c.str("coverUrl"), "coverColor" to c.str("coverColor"),
    "size" to c.longOrNull("size"), "loudness" to c.dblOrNull("loudness"), "peak" to c.dblOrNull("peak"),
    "downloaded" to (c.int("downloaded") == 1),
    "rating" to c.intOrNull("rating"), "plays" to c.int("plays"),
  )

  private fun <T> rows(sql: String, args: List<String>, map: (Cursor) -> T): List<T> =
    readableDatabase.rawQuery(sql, args.toTypedArray()).use { c -> generateSequence { if (c.moveToNext()) map(c) else null }.toList() }

  private fun page(items: List<Any>, total: Int, offset: Int, limit: Int) = mapOf("items" to items, "total" to total, "offset" to offset, "limit" to limit)

  private fun like(q: String) = "%" + q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

  companion object {
    private const val VERSION = 5

    @Volatile private var instance: LibraryDb? = null

    fun get(context: Context): LibraryDb = instance ?: synchronized(this) {
      instance ?: LibraryDb(context).also {
        it.setWriteAheadLoggingEnabled(true)
        instance = it
      }
    }
  }
}

private fun Cursor.idx(name: String) = getColumnIndexOrThrow(name)
internal fun Cursor.str(name: String): String? = idx(name).let { if (isNull(it)) null else getString(it) }
internal fun Cursor.int(name: String): Int = idx(name).let { if (isNull(it)) 0 else getInt(it) }
internal fun Cursor.intOrNull(name: String): Int? = idx(name).let { if (isNull(it)) null else getInt(it) }
internal fun Cursor.longOrNull(name: String): Long? = idx(name).let { if (isNull(it)) null else getLong(it) }
internal fun Cursor.dbl(name: String): Double = idx(name).let { if (isNull(it)) 0.0 else getDouble(it) }
internal fun Cursor.dblOrNull(name: String): Double? = idx(name).let { if (isNull(it)) null else getDouble(it) }
