@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package expo.modules.kageplayer

import android.app.Notification
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.PlatformScheduler
import androidx.media3.exoplayer.scheduler.Scheduler

/**
 * Foreground service (dataSync) that keeps downloads going with the app in the background, with
 * Media3's progress notification ("Downloading Severance S2 · E4", "Waiting for Wi-Fi"). The work
 * is [KageDownloads]' DownloadManager; PlatformScheduler restarts it when Wi-Fi or a connection
 * comes back.
 */
class KageDownloadService : DownloadService(
  NOTIFICATION_ID,
  DEFAULT_FOREGROUND_NOTIFICATION_UPDATE_INTERVAL,
  KageDownloads.channelId,
  R.string.kage_downloads_channel,
  0,
) {
  override fun getDownloadManager(): DownloadManager = KageDownloads.manager(this)

  override fun getScheduler(): Scheduler = PlatformScheduler(this, JOB_ID)

  override fun getForegroundNotification(downloads: MutableList<Download>, notMetRequirements: Int): Notification {
    val active = downloads.firstOrNull { it.state == Download.STATE_DOWNLOADING }
    val message = active?.let { KageDownloads.titleOf(it) }?.ifEmpty { null }
    return KageDownloads.notifications(this).buildProgressNotification(
      this,
      R.drawable.kage_download_icon,
      KageDownloads.launchIntent(this),
      message,
      downloads,
      notMetRequirements,
    )
  }

  private companion object {
    const val NOTIFICATION_ID = 7101
    const val JOB_ID = 7103
  }
}
