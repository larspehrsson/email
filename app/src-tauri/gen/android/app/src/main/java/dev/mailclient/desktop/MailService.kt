package dev.mailclient.desktop

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Android stops an app soon after another is in front, and its connections to the mail servers
 * with it. With this service running, and the notification Android asks for it, it goes on; the
 * work itself is the core's.
 */
class MailService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel("watching", getString(R.string.watching), NotificationManager.IMPORTANCE_MIN))
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    val notice = NotificationCompat.Builder(this, "watching")
      .setSmallIcon(R.drawable.ic_mail)
      .setContentTitle(getString(R.string.watching))
      .setContentIntent(open)
      .setOngoing(true)
      .build()
    val type = if (android.os.Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    ServiceCompat.startForeground(this, Int.MAX_VALUE, notice, type)
    // Without the app's screen there's no core to do the work: not started again on its own.
    return START_NOT_STICKY
  }
}
