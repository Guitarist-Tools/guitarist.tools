# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Keep JNI-invoked MainActivity export/share helpers and @JavascriptInterface safe-area bridge.
-keepclassmembers class tools.guitarist.studio.MainActivity {
    public static java.lang.String shareAudioFile(android.content.Context, java.lang.String);
    public static java.lang.String exportAudioFile(android.content.Context, java.lang.String);
}
-keepclassmembers class tools.guitarist.studio.MainActivity$Companion {
    public java.lang.String shareAudioFile(android.content.Context, java.lang.String);
    public java.lang.String exportAudioFile(android.content.Context, java.lang.String);
}
-keepclassmembers class tools.guitarist.studio.MainActivity$SafeAreaBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile