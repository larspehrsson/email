package dev.mailclient.desktop

import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** On the empty email link the app opens itself, so that Android asks which app opens them
 *  (PhonePlugin.kt, makeDefaultMail): choosing Email there isn't a message to write. */
const val CHOOSING = "dev.mailclient.desktop.CHOOSING"

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // Opened again from the recent apps, or made again by Android: its link was taken before.
    val again = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    intent = if (again && isEmailLink(intent)) Intent(Intent.ACTION_MAIN) else asLink(intent)
    // Back with nothing open over the list leaves the app as Home does, watching for mail; ending
    // the screen would end the app. Added before the web view's own, which then comes first.
    onBackPressedDispatcher.addCallback(this) { moveTaskToBack(true) }
    super.onCreate(savedInstanceState)
    // The page keeps clear of the status and navigation bars, a camera cutout and the keyboard:
    // the web view doesn't tell the page about all of these on every Android version.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onNewIntent(intent: Intent) = super.onNewIntent(asLink(intent))

  private fun isEmailLink(intent: Intent) = intent.data?.scheme.equals("mailto", ignoreCase = true)

  /** An email another app asks to have written (SENDTO), as the link the page takes: what's to be
   *  in it may be beside the address, in extras. Anything else is as it was. */
  private fun asLink(intent: Intent): Intent {
    if (!isEmailLink(intent)) return intent
    if (intent.hasExtra(CHOOSING)) return Intent(Intent.ACTION_MAIN).putExtra(CHOOSING, true)
    if (intent.action != Intent.ACTION_SENDTO) return intent
    val link = intent.data.toString()
    val extras = buildList {
      for ((extra, field) in listOf(Intent.EXTRA_EMAIL to "to", Intent.EXTRA_CC to "cc", Intent.EXTRA_BCC to "bcc"))
        intent.getStringArrayExtra(extra)?.forEach { add(field to it) }
      for ((extra, field) in listOf(Intent.EXTRA_SUBJECT to "subject", Intent.EXTRA_TEXT to "body"))
        intent.getCharSequenceExtra(extra)?.let { add(field to it.toString()) }
    }
      // Said in the link too: once is enough.
      .filterNot { (field, _) -> Regex("[?&]$field=", RegexOption.IGNORE_CASE).containsMatchIn(link) }
      .joinToString("&") { (field, value) -> "$field=${Uri.encode(value)}" }
    val url = if (extras.isEmpty()) link else link + (if ('?' in link) "&" else "?") + extras
    return Intent(Intent.ACTION_VIEW, url.toUri())
  }

  // Android's light or dark theme switched while the app runs: the bars' icons and what's behind
  // them change with the page.
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    enableEdgeToEdge()
    window.setBackgroundDrawable(ContextCompat.getDrawable(this, R.color.window))
  }
}
