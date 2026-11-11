package expo.modules.audioengine

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Foreground service that keeps the process alive while albums download, with a progress
 * notification ("Downloading Low Orbit · 3 of 7"). The work itself runs in [DownloadEngine].
 */
class DownloadService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    channel(this)
    try {
      ServiceCompat.startForeground(
        this,
        NOTIFICATION_ID,
        notification(this, "Downloading music", null, 0, 0),
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0,
      )
    } catch (_: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    running = true
    // Make sure the engine (and its worker thread) exists.
    DownloadEngine.get(this)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL = "kageamp_downloads"
    private const val NOTIFICATION_ID = 2101

    @Volatile private var running = false

    /** Start (or keep) the foreground service. Ignored when Android doesn't allow it right now. */
    fun start(context: Context) {
      if (running) return
      try {
        ContextCompat.startForegroundService(context, Intent(context, DownloadService::class.java))
      } catch (_: Exception) {
        /* app in the background: downloads continue while the process lives */
      }
    }

    fun stop(context: Context) {
      if (!running) return
      running = false
      context.stopService(Intent(context, DownloadService::class.java))
    }

    /** Refresh the notification from the current download list. */
    fun update(context: Context, downloads: List<Map<String, Any?>>) {
      if (!running) return
      val active = downloads.firstOrNull { it["state"] == "downloading" }
      val pending = downloads.count { it["state"] != "done" && it["state"] != "paused" && it["state"] != "failed" }
      val title = when {
        active != null -> "Downloading ${active["title"]}"
        pending > 0 && downloads.any { it["state"] == "waitingWifi" } -> "Waiting for Wi-Fi"
        pending > 0 -> "Waiting for connection"
        else -> "Downloads"
      }
      val text = active?.let { "${it["doneCount"]} of ${it["trackCount"]} tracks" + if (pending > 1) " · ${pending - 1} more queued" else "" }
      val done = (active?.get("bytesDone") as? Double)?.toLong() ?: 0L
      val total = (active?.get("bytesTotal") as? Double)?.toLong() ?: 0L
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      manager.notify(NOTIFICATION_ID, notification(context, title, text, done, total))
    }

    private fun channel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      if (manager.getNotificationChannel(CHANNEL) == null) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW))
      }
    }

    private fun notification(context: Context, title: String, text: String?, done: Long, total: Long): Notification {
      channel(context)
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val pending = launch?.let { PendingIntent.getActivity(context, 1, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
      val scale = if (total > Int.MAX_VALUE) 1024L else 1L
      return NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.mn_notification_icon)
        .setContentTitle(title)
        .setContentText(text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setContentIntent(pending)
        .setProgress((total / scale).toInt(), (done / scale).toInt(), total <= 0)
        .build()
    }
  }
}
