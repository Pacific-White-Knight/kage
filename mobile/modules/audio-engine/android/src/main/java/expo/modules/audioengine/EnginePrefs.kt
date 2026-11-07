package expo.modules.audioengine

import android.content.Context

/**
 * Server URL + session token, readable by the playback service without the JS runtime
 * (Android Auto and lock-screen controls can start the service with the app closed).
 * App-private storage; moving to Keystore-backed encryption is tracked in mobile/PLAN.md.
 */
internal object EnginePrefs {
  private const val FILE = "media_ninja_audio_engine"
  private const val KEY_SERVER = "serverUrl"
  private const val KEY_TOKEN = "token"

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  fun save(context: Context, serverUrl: String?, token: String?) {
    prefs(context).edit()
      .putString(KEY_SERVER, serverUrl)
      .putString(KEY_TOKEN, token)
      .apply()
  }

  fun token(context: Context): String? = prefs(context).getString(KEY_TOKEN, null)

  fun serverUrl(context: Context): String? = prefs(context).getString(KEY_SERVER, null)
}
