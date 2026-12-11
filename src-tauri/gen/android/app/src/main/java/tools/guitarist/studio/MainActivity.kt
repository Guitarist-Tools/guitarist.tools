package tools.guitarist.studio

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
  companion object {
    private const val AUDIO_PERMISSION_REQUEST_CODE = 1001
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    configureLowLatencyAudioMode()
    ensureAudioInputPermission()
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
