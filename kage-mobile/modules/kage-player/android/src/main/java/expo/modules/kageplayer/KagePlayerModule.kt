package expo.modules.kageplayer

import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** What to play: a URL (the server's direct stream), its auth headers, and where to start. */
class VideoSource : Record {
  @Field val uri: String = ""
  @Field val headers: Map<String, String> = emptyMap()
  @Field val startSeconds: Double = 0.0
  /** HLS playlist instead of a file (a server transcode); direct play leaves this false. */
  @Field val hls: Boolean = false
}

/**
 * The Android side of kage-mobile's player: one native view (Media3 ExoPlayer in a PlayerView).
 * JS sees it through src/player/VideoSurface.tsx; iOS will get its own implementation behind the
 * same props and events.
 */
class KagePlayerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KagePlayer")

    View(KagePlayerView::class) {
      Events("onPlaybackState", "onProgress", "onTracks", "onPlaybackError")

      Prop("source") { view: KagePlayerView, source: VideoSource? ->
        view.sourceSet(source)
      }
      Prop("paused") { view: KagePlayerView, paused: Boolean ->
        view.pausedSet(paused)
      }

      AsyncFunction("seekTo") { view: KagePlayerView, seconds: Double ->
        view.seekTo(seconds)
      }.runOnQueue(Queues.MAIN)

      OnViewDestroys { view: KagePlayerView ->
        view.release()
      }
    }
  }
}
