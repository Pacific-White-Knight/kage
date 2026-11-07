package expo.modules.audioengine

import android.app.Activity
import android.app.SearchManager
import android.content.ComponentName
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken

/**
 * Receives "play <query> on KageAmp" from Google Assistant / Gemini
 * (`android.media.action.MEDIA_PLAY_FROM_SEARCH`). Android Auto requires an activity with this
 * intent filter before the assistant will hand voice requests to a media app.
 *
 * Invisible: it forwards the query to PlaybackService as a search-query MediaItem (the same path
 * as the session's own play-from-search, see PlaybackService.onSetMediaItems) and finishes.
 */
class VoiceSearchActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val query = intent?.getStringExtra(SearchManager.QUERY) ?: ""
    val extras = Bundle().apply {
      intent?.extras?.let { source ->
        for (key in listOf(MediaStore.EXTRA_MEDIA_FOCUS, MediaStore.EXTRA_MEDIA_ARTIST, MediaStore.EXTRA_MEDIA_ALBUM, MediaStore.EXTRA_MEDIA_TITLE)) {
          source.getString(key)?.let { putString(key, it) }
        }
      }
    }
    val app = applicationContext
    val future = MediaController.Builder(app, SessionToken(app, ComponentName(app, PlaybackService::class.java))).buildAsync()
    future.addListener({
      try {
        val controller = future.get()
        val item = MediaItem.Builder()
          .setRequestMetadata(MediaItem.RequestMetadata.Builder().setSearchQuery(query).setExtras(extras).build())
          .build()
        controller.setMediaItems(listOf(item))
        controller.prepare()
        controller.play()
        // Let the session take the request before the controller goes away.
        Handler(Looper.getMainLooper()).postDelayed({ controller.release() }, 5_000)
      } catch (_: Exception) {
        /* service unavailable: nothing to do */
      }
    }, ContextCompat.getMainExecutor(app))
    finish()
  }
}
