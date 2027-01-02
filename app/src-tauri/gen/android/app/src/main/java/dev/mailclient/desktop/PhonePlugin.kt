package dev.mailclient.desktop

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.icu.util.TimeZone
import android.os.Build
import android.provider.CalendarContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.text.format.DateFormat
import android.webkit.MimeTypeMap
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset

@InvokeArg
class FileArgs {
  lateinit var path: String
}

/** When an event starts or ends, as `InviteTime` in `invite.rs` has it. */
@InvokeArg
class TimeArgs {
  var date: String? = null
  var at: Long? = null
  var local: String? = null
  var zone: String? = null
}

@InvokeArg
class EventArgs {
  /** Add it; else the calendar at its time. */
  var add: Boolean = true
  var title: String = ""
  var start: TimeArgs? = null
  var end: TimeArgs? = null
  var location: String? = null
  var description: String? = null
  var rule: String? = null
}

@InvokeArg
class CopyArgs {
  lateinit var uri: String
  lateinit var dir: String
}

@InvokeArg
class NoticeArgs {
  var title: String = ""
  var body: String = ""
  var folderId: Long = 0
  var messageId: Long? = null
  var sound: Boolean = true
}

@InvokeArg
class StatusBarArgs {
  var shown: Boolean = true
}

@InvokeArg
class OpenedArgs {
  lateinit var handler: Channel
}

/** An app's file (.apk): what Android's installer opens. */
private const val APP = "application/vnd.android.package-archive"

/** What the app asks of Android itself (src/phone.rs); the page never calls these. */
@TauriPlugin
class PhonePlugin(private val activity: Activity) : Plugin(activity) {
  private var opened: Channel? = null
  /** A notification the app was started by, before it listened. */
  private var waiting: JSObject? = null
  /** Which app opens email links was asked once: see `chosen`. */
  private var askedOnce = false
  /** Android suggests another app first each time, so it doesn't offer Always for Email. */
  private var stuck = false

  private fun typeOf(file: File): String =
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"

  /** Show a file from the app's cache in the app Android has for `type`. */
  private fun show(file: File, type: String) {
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
    activity.startActivity(
      Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, type)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    )
  }

  /** Android's installer, on a new version of this app: it asks the user, and the first time
   *  whether Email may install apps. */
  @Command
  fun installUpdate(invoke: Invoke) {
    try {
      show(File(invoke.parseArgs(FileArgs::class.java).path), APP)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  @Command
  fun openFile(invoke: Invoke) {
    val file = File(invoke.parseArgs(FileArgs::class.java).path)
    val type = typeOf(file)
    // Email may install apps, for its own updates only: never one that came in a message.
    if (type == APP) {
      invoke.reject("Email doesn't install apps")
      return
    }
    try {
      show(file, type)
      invoke.resolve()
    } catch (e: ActivityNotFoundException) {
      invoke.reject("no app on this phone opens this type of file")
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  /** An hour of `day` that's on that day here and in UTC: calendar apps read a whole day either way. */
  private fun during(day: LocalDate): Long {
    val here = ZoneId.systemDefault().rules.getOffset(day.atTime(12, 0).toInstant(ZoneOffset.UTC)).totalSeconds
    return day.atTime(12, 0).toInstant(ZoneOffset.UTC).toEpochMilli() - here * 500L
  }

  /** The moment of `t`; null for a zone nobody knows. */
  private fun moment(t: TimeArgs?): Long? {
    if (t == null) return null
    t.at?.let { return it * 1000 }
    t.date?.let { return during(LocalDate.parse(it)) }
    val local = t.local ?: return null
    return try {
      // (Windows has names of its own for them.)
      val zone = t.zone?.let { ZoneId.of(TimeZone.getIDForWindowsID(it, null) ?: it) } ?: ZoneId.systemDefault()
      LocalDateTime.parse(local).atZone(zone).toInstant().toEpochMilli()
    } catch (e: DateTimeException) {
      null
    }
  }

  /** An event in the phone's calendar app: a new one there, filled in, or the calendar at its time.
   *  No guests: saving it would send them invitations. */
  @Command
  fun showEvent(invoke: Invoke) {
    try {
      val event = invoke.parseArgs(EventArgs::class.java)
      val start = moment(event.start)
      val intent =
        if (event.add) {
          Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI).apply {
            putExtra(CalendarContract.Events.TITLE, event.title)
            start?.let { putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, it) }
            moment(event.end)?.let { putExtra(CalendarContract.EXTRA_EVENT_END_TIME, it) }
            if (event.start?.date != null) putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, true)
            event.location?.let { putExtra(CalendarContract.Events.EVENT_LOCATION, it) }
            // (An intent has little room: a long text would stop it from being opened at all.)
            event.description?.let { putExtra(CalendarContract.Events.DESCRIPTION, it.take(20_000)) }
            event.rule?.let { putExtra(CalendarContract.Events.RRULE, it) }
          }
        } else {
          val at = CalendarContract.CONTENT_URI.buildUpon().appendPath("time")
          ContentUris.appendId(at, start ?: System.currentTimeMillis())
          Intent(Intent.ACTION_VIEW, at.build())
        }
      activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      invoke.resolve(JSObject().put("shown", true))
    } catch (e: ActivityNotFoundException) {
      invoke.resolve(JSObject().put("shown", false))
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  /** Copy a file to the phone's Downloads (its name made unique by Android): the name it got. */
  @Command
  fun saveToDownloads(invoke: Invoke) {
    val file = File(invoke.parseArgs(FileArgs::class.java).path)
    val resolver = activity.contentResolver
    try {
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, file.name)
        put(MediaStore.Downloads.MIME_TYPE, typeOf(file))
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw Exception("Android refused a new file in Downloads")
      try {
        resolver.openOutputStream(uri)!!.use { out -> file.inputStream().use { it.copyTo(out) } }
        resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
      } catch (e: Exception) {
        resolver.delete(uri, null, null)
        throw e
      }
      invoke.resolve(JSObject().put("name", nameOf(uri) ?: file.name))
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  private fun nameOf(uri: android.net.Uri): String? =
    activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }

  @Command
  fun showDownloads(invoke: Invoke) {
    try {
      activity.startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS))
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  /** A file chosen in Android's picker, copied to `dir`: it's only lent to the app for now. */
  @Command
  fun copyIn(invoke: Invoke) {
    val args = invoke.parseArgs(CopyArgs::class.java)
    try {
      val uri = args.uri.toUri()
      // Another app names it: only a name, never a path.
      val name = (nameOf(uri) ?: "file").replace('/', '_').trimStart('.').ifEmpty { "file" }
      val file = File(File(args.dir).apply { mkdirs() }, name)
      activity.contentResolver.openInputStream(uri)!!.use { input -> file.outputStream().use { input.copyTo(it) } }
      invoke.resolve(JSObject().put("path", file.path))
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  // ------------------------------------------------------------- notifications

  /** Keep running while other apps are in front, watching for mail (MailService). */
  @Command
  fun keepRunning(invoke: Invoke) {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }
    try {
      ContextCompat.startForegroundService(activity, Intent(activity, MailService::class.java))
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  @Command
  fun notify(invoke: Invoke) {
    val args = invoke.parseArgs(NoticeArgs::class.java)
    val channel = if (args.sound) "mail" else "mail-silent"
    val manager = activity.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel("mail", activity.getString(R.string.new_mail), NotificationManager.IMPORTANCE_DEFAULT))
    manager.createNotificationChannel(
      NotificationChannel("mail-silent", activity.getString(R.string.new_mail_silent), NotificationManager.IMPORTANCE_LOW)
    )
    if (!NotificationManagerCompat.from(activity).areNotificationsEnabled()) {
      invoke.reject("notifications are off for Email in Android's settings")
      return
    }
    // One for each message; several at once, one for the folder.
    val id = (args.messageId ?: -args.folderId).toInt()
    val open = Intent(activity, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra("folderId", args.folderId)
    args.messageId?.let { open.putExtra("messageId", it) }
    val notice = NotificationCompat.Builder(activity, channel)
      .setSmallIcon(R.drawable.ic_mail)
      .setContentTitle(args.title)
      .setContentText(args.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(args.body))
      .setCategory(NotificationCompat.CATEGORY_EMAIL)
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(activity, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
      .build()
    try {
      manager.notify(id, notice)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  /** The clock setting, which the web view doesn't follow. */
  @Command
  fun clock(invoke: Invoke) = invoke.resolve(JSObject().put("is24Hour", DateFormat.is24HourFormat(activity)))

  /** The status bar, there or away: more room with the phone sideways. A swipe from the top
   *  shows it over the page for a moment, which stays as it is. */
  @Command
  fun statusBar(invoke: Invoke) {
    val args = invoke.parseArgs(StatusBarArgs::class.java)
    activity.runOnUiThread {
      val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
      bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      if (args.shown) bars.show(WindowInsetsCompat.Type.statusBars()) else bars.hide(WindowInsetsCompat.Type.statusBars())
      invoke.resolve()
    }
  }

  /** An email link, as a browser opens one. */
  private fun emailLink() = Intent(Intent.ACTION_VIEW, "mailto:".toUri()).addCategory(Intent.CATEGORY_BROWSABLE)

  /** The app that opens email links. None: not chosen, so Android asks each time (its question is
   *  then what would open, which isn't one of the apps that can). */
  private fun mailApp(): ActivityInfo? {
    val apps = activity.packageManager
    val opens = apps.resolveActivity(emailLink(), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo ?: return null
    return opens.takeIf { o ->
      apps.queryIntentActivities(emailLink(), PackageManager.MATCH_DEFAULT_ONLY).any { it.activityInfo.packageName == o.packageName }
    }
  }

  @Command
  fun defaultMail(invoke: Invoke) {
    val app = mailApp()
    val own = app?.packageName == activity.packageName
    val answer = JSObject().put("isDefault", own)
    if (app != null && !own) answer.put("other", app.loadLabel(activity.packageManager).toString())
    if (app != null) stuck = false
    answer.put("stuck", stuck)
    invoke.resolve(answer)
  }

  /** An app can't make itself the one: Android asks the user, on opening a link. Not once another
   *  is chosen: that's cleared in the other's settings, which this opens then. */
  @Command
  fun makeDefaultMail(invoke: Invoke) {
    val other = mailApp()?.packageName?.takeIf { it != activity.packageName }
    try {
      if (other == null) askMailApp()
      else activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$other".toUri()))
      askedOnce = other == null
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  private fun askMailApp() = activity.startActivity(emailLink().putExtra(CHOOSING, true))

  /** Email was chosen in Android's question. With another app suggested first, that was for once:
   *  only the one suggested has Always beside it. Email is suggested from then on, so ask again;
   *  unless the other was once chosen for once: Android stays with the first one that was, until
   *  it's chosen for always and that's cleared. */
  private fun chosen() {
    if (mailApp() == null) {
      if (askedOnce) askMailApp() else stuck = true
    }
    askedOnce = false
  }

  @Command
  fun onOpened(invoke: Invoke) {
    opened = invoke.parseArgs(OpenedArgs::class.java).handler
    take(activity.intent)
    waiting?.let { opened?.send(it) }
    waiting = null
    invoke.resolve()
  }

  override fun onNewIntent(intent: Intent) = if (intent.hasExtra(CHOOSING)) chosen() else take(intent)

  private fun take(intent: Intent) {
    if (!intent.hasExtra("folderId")) return
    val what = JSObject().put("folderId", intent.getLongExtra("folderId", 0))
    if (intent.hasExtra("messageId")) what.put("messageId", intent.getLongExtra("messageId", 0))
    // (Taken: the same intent is there again after the screen turns.)
    intent.removeExtra("folderId")
    opened?.send(what) ?: run { waiting = what }
  }
}
