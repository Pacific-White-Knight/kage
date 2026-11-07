package expo.modules.audioengine

import android.content.Context

/**
 * Server URL, session token and playback settings, readable by the playback service without the
 * JS runtime (Android Auto and lock-screen controls can start the service with the app closed).
 * App-private storage; moving to Keystore-backed encryption is tracked in mobile/PLAN.md.
 */
internal object EnginePrefs {
  private const val FILE = "media_ninja_audio_engine"
  private const val KEY_SERVER = "serverUrl"
  private const val KEY_TOKEN = "token"
  private const val KEY_QUALITY = "quality"
  private const val KEY_PENDING_PLAYS = "pendingPlays"

  /** Streaming quality: "original" (direct file), or an MP3 transcode bitrate ("320", "128"). */
  const val QUALITY_ORIGINAL = "original"
  private val QUALITIES = setOf(QUALITY_ORIGINAL, "320", "256", "192", "128")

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

  /** Play reports not yet accepted by the server (JSON array text). */
  fun pendingPlays(context: Context): String? = prefs(context).getString(KEY_PENDING_PLAYS, null)

  fun setPendingPlays(context: Context, json: String?) {
    prefs(context).edit().putString(KEY_PENDING_PLAYS, json).apply()
  }
}
