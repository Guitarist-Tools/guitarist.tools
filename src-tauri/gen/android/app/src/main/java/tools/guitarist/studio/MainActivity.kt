package tools.guitarist.studio

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.media.AudioManager
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class MainActivity : TauriActivity() {
  companion object {
    private const val AUDIO_PERMISSION_REQUEST_CODE = 1001
    private const val SAFE_AREA_BRIDGE_NAME = "__gtAndroidSafeArea"

    @Volatile
    private var activeActivityRef: WeakReference<MainActivity>? = null

    @JvmStatic
    fun shareAudioFile(context: Context, path: String): String? {
      val sourceFile = File(path)
      if (!sourceFile.isFile) {
        return "Exported WAV file could not be found for sharing."
      }
      val shareable = ensureFileProviderShareable(context, sourceFile)
        ?: return "Unable to stage exported WAV file for sharing."
      val uri = try {
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", shareable)
      } catch (err: Exception) {
        return "Unable to prepare share URI: ${err.message ?: "unknown error"}"
      }
      val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = "audio/wav"
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_SUBJECT, shareable.name)
        clipData = ClipData.newRawUri(shareable.name, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      return launchChooserIntent(context, Intent.createChooser(sendIntent, shareable.name))
    }

    @JvmStatic
    fun exportAudioFile(context: Context, path: String): String? {
      val sourceFile = File(path)
      if (!sourceFile.isFile) {
        return "Exported WAV file could not be found."
      }
      val activity = activeActivityRef?.get()
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        return shareAudioFile(context, path)
      }
      val createIntent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "audio/wav"
        putExtra(Intent.EXTRA_TITLE, sourceFile.name)
      }
      activity.runOnUiThread {
        if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
        try {
          activity.launchActivityForResult(createIntent) { result ->
            val destUri = result
              ?.takeIf { it.resultCode == Activity.RESULT_OK }
              ?.data
              ?.data ?: return@launchActivityForResult
            copyFileToContentUriAsync(activity.applicationContext, sourceFile, destUri)
          }
        } catch (_: ActivityNotFoundException) {
          shareAudioFile(activity.applicationContext, path)
        }
      }
      return null
    }

    @JvmStatic
    fun openOAuthBrowser(context: Context, url: String): String? {
      val trimmed = url.trim()
      if (!trimmed.startsWith("https://")) {
        return "Refusing non-HTTPS URL for TONE3000 sign-in."
      }
      val parsedUri = runCatching { Uri.parse(trimmed) }.getOrNull()
        ?: return "Invalid TONE3000 authorization URL."
      val activity = activeActivityRef?.get()
      if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
        val latch = CountDownLatch(1)
        val launchErr = AtomicReference<String?>(null)
        activity.runOnUiThread {
          try {
            if (activity.isFinishing || activity.isDestroyed) {
              launchErr.set("Activity is no longer active for TONE3000 sign-in.")
              return@runOnUiThread
            }
            val customTabsOk = runCatching {
              val customTabs = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
              customTabs.launchUrl(activity, parsedUri)
            }.isSuccess
            if (!customTabsOk) {
              val fallback = Intent(Intent.ACTION_VIEW, parsedUri)
                .addCategory(Intent.CATEGORY_BROWSABLE)
              if (fallback.resolveActivity(activity.packageManager) == null) {
                launchErr.set("No web browser found on this device for TONE3000 sign-in.")
              } else {
                activity.startActivity(fallback)
              }
            }
          } catch (err: Exception) {
            launchErr.set("Unable to launch browser for TONE3000 sign-in: ${err.message ?: "unknown error"}")
          } finally {
            latch.countDown()
          }
        }
        if (!latch.await(3, TimeUnit.SECONDS)) {
          return "Timed out launching browser for TONE3000 sign-in."
        }
        return launchErr.get()
      }
      return try {
        val fallback = Intent(Intent.ACTION_VIEW, parsedUri).apply {
          addCategory(Intent.CATEGORY_BROWSABLE)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(fallback)
        null
      } catch (err: Exception) {
        "Unable to launch browser for TONE3000 sign-in: ${err.message ?: "no browser found"}"
      }
    }

    @JvmStatic
    fun returnFromOAuthBrowser(context: Context): String? {
      return try {
        val returnIntent = Intent(context, MainActivity::class.java).apply {
          addFlags(
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
              Intent.FLAG_ACTIVITY_SINGLE_TOP or
              Intent.FLAG_ACTIVITY_NEW_TASK,
          )
        }
        context.startActivity(returnIntent)
        null
      } catch (err: Exception) {
        "Unable to return to Guitarist Tools: ${err.message ?: "unknown error"}"
      }
    }

    private fun ensureFileProviderShareable(context: Context, sourceFile: File): File? {
      val authority = "${context.packageName}.fileprovider"
      val direct = runCatching { FileProvider.getUriForFile(context, authority, sourceFile) }
      if (direct.isSuccess) return sourceFile
      return runCatching {
        val shareDir = File(context.cacheDir, "gt-share").apply { mkdirs() }
        val staged = File(shareDir, sourceFile.name)
        sourceFile.copyTo(staged, overwrite = true)
        staged
      }.getOrNull()
    }

    private fun launchChooserIntent(context: Context, chooser: Intent): String? {
      val activity = activeActivityRef?.get()
      if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
        activity.runOnUiThread {
          if (!activity.isFinishing && !activity.isDestroyed) {
            runCatching { activity.startActivity(chooser) }
          }
        }
        return null
      }
      chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return try {
        context.startActivity(chooser)
        null
      } catch (err: Exception) {
        "Unable to launch Android share sheet: ${err.message ?: "no compatible app found"}"
      }
    }

    private fun copyFileToContentUriAsync(context: Context, sourceFile: File, destUri: Uri) {
      Thread {
        runCatching {
          context.contentResolver.openOutputStream(destUri)?.use { out ->
            sourceFile.inputStream().use { input ->
              input.copyTo(out)
            }
          }
        }
      }.start()
    }
  }

  private var activeWebView: WebView? = null
  private var bridgeAttached = false

  @Volatile
  private var latestInsets: Insets = Insets.NONE

  private inner class SafeAreaBridge {
    @JavascriptInterface
    fun getInsets(): String {
      val i = latestInsets
      return "${toCssPx(i.top)},${toCssPx(i.right)},${toCssPx(i.bottom)},${toCssPx(i.left)}"
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    activeActivityRef = WeakReference(this)
    syncSystemBarAppearance()
    installWindowInsetsBridge(findViewById(android.R.id.content))
    configureLowLatencyAudioMode()
    ensureAudioInputPermission()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    activeWebView = webView
    configureSafeAreaBridge(webView)
    installWindowInsetsBridge(webView)
    ViewCompat.requestApplyInsets(webView)
    applySafeAreaCss(webView)
  }

  override fun onResume() {
    super.onResume()
    syncSystemBarAppearance()
    activeWebView?.let {
      ViewCompat.requestApplyInsets(it)
      applySafeAreaCss(it)
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    syncSystemBarAppearance()
    activeWebView?.let {
      ViewCompat.requestApplyInsets(it)
      applySafeAreaCss(it)
    }
  }

  override fun onDestroy() {
    if (activeActivityRef?.get() === this) {
      activeActivityRef = null
    }
    activeWebView = null
    super.onDestroy()
  }

  private fun syncSystemBarAppearance() {
    val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
      Configuration.UI_MODE_NIGHT_YES
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = !isNight
    controller.isAppearanceLightNavigationBars = !isNight
  }

  private fun installWindowInsetsBridge(target: View?) {
    val view = target ?: return
    ViewCompat.setOnApplyWindowInsetsListener(view) { _, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      if (insets != latestInsets) {
        latestInsets = insets
        applySafeAreaCss(activeWebView)
      }
      windowInsets
    }
  }

  private fun configureSafeAreaBridge(webView: WebView) {
    if (bridgeAttached) return
    bridgeAttached = true
    webView.addJavascriptInterface(SafeAreaBridge(), SAFE_AREA_BRIDGE_NAME)
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      val script =
        "(function(){function apply(){var b=window.$SAFE_AREA_BRIDGE_NAME;" +
          "var r=document.documentElement;if(!b||!r)return;var p=b.getInsets().split(',');" +
          "if(p.length!==4)return;var s=r.style;" +
          "s.setProperty('--android-safe-top',p[0]);" +
          "s.setProperty('--android-safe-right',p[1]);" +
          "s.setProperty('--android-safe-bottom',p[2]);" +
          "s.setProperty('--android-safe-left',p[3]);}" +
          "apply();document.addEventListener('DOMContentLoaded',apply,{once:true});})();"
      WebViewCompat.addDocumentStartJavaScript(webView, script, setOf("*"))
    }
  }

  private fun applySafeAreaCss(webView: WebView?) {
    val target = webView ?: return
    val insets = latestInsets
    val top = toCssPx(insets.top)
    val right = toCssPx(insets.right)
    val bottom = toCssPx(insets.bottom)
    val left = toCssPx(insets.left)
    val js =
      "(function(){var r=document.documentElement;if(!r)return;var s=r.style;" +
        "s.setProperty('--android-safe-top','$top');" +
        "s.setProperty('--android-safe-right','$right');" +
        "s.setProperty('--android-safe-bottom','$bottom');" +
        "s.setProperty('--android-safe-left','$left');})();"
    target.post { target.evaluateJavascript(js, null) }
  }

  private fun toCssPx(px: Int): String {
    if (px <= 0) return "0px"
    val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
    return String.format(Locale.US, "%.2fpx", px / density)
  }

  private fun configureLowLatencyAudioMode() {
    val audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    // Keep normal unprocessed audio mode so USB-C amp modelers and interfaces bypass voice AGC.
    audioManager.mode = AudioManager.MODE_NORMAL
  }

  private fun ensureAudioInputPermission() {
    val granted = ContextCompat.checkSelfPermission(
      this,
      Manifest.permission.RECORD_AUDIO,
    ) == PackageManager.PERMISSION_GRANTED
    if (!granted) {
      ActivityCompat.requestPermissions(
        this,
        arrayOf(Manifest.permission.RECORD_AUDIO),
        AUDIO_PERMISSION_REQUEST_CODE,
      )
    }
  }
}
