package tools.guitarist.gpui

import android.webkit.JavascriptInterface

/**
 * JNI bridge linking the pure-Rust GPUI canvas to native Android AAudio LowLatency
 * USB audio interface capture, real-time YIN pitch recognition, and NAM rig engine.
 */
class NativeAudioBridge {
    companion object {
        init {
            System.loadLibrary("guitarist_android_audio")
        }

        @JvmStatic
        external fun nativeStart(bufferFrames: Int, minPitchHz: Double): Boolean

        @JvmStatic
        external fun nativeStop()

        @JvmStatic
        external fun nativeSnapshotJson(): String
    }

    @JavascriptInterface
    fun startAudio(bufferFrames: Int, minPitchHz: Double): Boolean =
        nativeStart(bufferFrames, minPitchHz)

    @JavascriptInterface
    fun stopAudio() {
        nativeStop()
    }

    @JavascriptInterface
    fun getSnapshotJson(): String = nativeSnapshotJson()
}
