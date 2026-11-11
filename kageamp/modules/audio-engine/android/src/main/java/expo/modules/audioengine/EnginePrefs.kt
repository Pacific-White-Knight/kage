package expo.modules.audioengine

import android.content.Context

/**
 * Server URL, session token and playback settings, readable by the playback service without the
 * JS runtime (Android Auto and lock-screen controls can start the service with the app closed).
 * App-private storage; moving to Keystore-backed encryption is tracked in kageamp/PLAN.md.
 */
internal object EnginePrefs {
  private const val FILE = "media_ninja_audio_engine"
  private const val KEY_SERVER = "serverUrl"
  private const val KEY_TOKEN = "token"
  private const val KEY_QUALITY = "quality"
  private const val KEY_PENDING_PLAYS = "pendingPlays"
  private const val KEY_OFFLINE = "offlineMode"
  private const val KEY_WIFI_ONLY = "wifiOnly"
  private const val KEY_LEVELING = "leveling"
  private const val KEY_EQ_ON = "eqOn"
  private const val KEY_EQ_GAINS = "eqGains"
  private const val KEY_EQ_PRESET = "eqPreset"
  private const val KEY_AUTOPLAY = "autoplay"
  private const val KEY_AUDIO_SPEED = "audioSpeed"

  /** Streaming quality: "original" (direct file), or an MP3 transcode bitrate ("320", "128"). */
  const val QUALITY_ORIGINAL = "original"
  /** "aac128" = AAC 128 kbps (Data saver); numbers = MP3 at that bitrate. */
  private val QUALITIES = setOf(QUALITY_ORIGINAL, "320", "256", "192", "128", "aac128")

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  fun save(context: Context, serverUrl: String?, token: String?) {
    prefs(context).edit()
      .putString(KEY_SERVER, serverUrl?.trimEnd('/'))
      .putString(KEY_TOKEN, token)
      .apply()
  }

  fun token(context: Context): String? = prefs(context).getString(KEY_TOKEN, null)

  fun serverUrl(context: Context): String? = prefs(context).getString(KEY_SERVER, null)

  fun signedIn(context: Context): Boolean = !serverUrl(context).isNullOrEmpty() && !token(context).isNullOrEmpty()

  fun quality(context: Context): String = prefs(context).getString(KEY_QUALITY, QUALITY_ORIGINAL) ?: QUALITY_ORIGINAL

  fun setQuality(context: Context, quality: String) {
    prefs(context).edit().putString(KEY_QUALITY, if (quality in QUALITIES) quality else QUALITY_ORIGINAL).apply()
  }

  /** Offline mode: play downloaded music only, even when connected. */
  fun offlineMode(context: Context): Boolean = prefs(context).getBoolean(KEY_OFFLINE, false)

  fun setOfflineMode(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_OFFLINE, on).apply()
  }

  /** Download over Wi-Fi only (default on). */
  fun wifiOnly(context: Context): Boolean = prefs(context).getBoolean(KEY_WIFI_ONLY, true)

  fun setWifiOnly(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_WIFI_ONLY, on).apply()
  }

  /** Loudness leveling (default on, as in the design). */
  fun leveling(context: Context): Boolean = prefs(context).getBoolean(KEY_LEVELING, true)

  fun setLeveling(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_LEVELING, on).apply()
  }

  /** "Keep playing similar music" when the queue runs out (default on, as in the design). */
  fun autoplay(context: Context): Boolean = prefs(context).getBoolean(KEY_AUTOPLAY, true)

  fun setAutoplay(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_AUTOPLAY, on).apply()
  }

  /** Playback speed for Audio library parts (audiobooks, radio); music always plays at 1×. */
  fun audioSpeed(context: Context): Float = prefs(context).getFloat(KEY_AUDIO_SPEED, 1f).coerceIn(0.5f, 3f)

  fun setAudioSpeed(context: Context, speed: Float) {
    prefs(context).edit().putFloat(KEY_AUDIO_SPEED, speed.coerceIn(0.5f, 3f)).apply()
  }

  fun eqOn(context: Context): Boolean = prefs(context).getBoolean(KEY_EQ_ON, false)

  fun eqGains(context: Context): FloatArray =
    (prefs(context).getString(KEY_EQ_GAINS, null) ?: "0,0,0,0,0,0").split(',').map { it.toFloatOrNull() ?: 0f }.toFloatArray()

  fun eqPreset(context: Context): String = prefs(context).getString(KEY_EQ_PRESET, "Flat") ?: "Flat"

  fun setEq(context: Context, on: Boolean, gains: FloatArray, preset: String) {
    prefs(context).edit()
      .putBoolean(KEY_EQ_ON, on)
      .putString(KEY_EQ_GAINS, gains.joinToString(","))
      .putString(KEY_EQ_PRESET, preset)
      .apply()
  }

  /** Play reports not yet accepted by the server (JSON array text). */
  fun pendingPlays(context: Context): String? = prefs(context).getString(KEY_PENDING_PLAYS, null)

  fun setPendingPlays(context: Context, json: String?) {
    prefs(context).edit().putString(KEY_PENDING_PLAYS, json).apply()
  }
}
