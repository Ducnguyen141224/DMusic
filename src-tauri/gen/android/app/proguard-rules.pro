# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Keep line numbers and generic signatures for reflection and readable crash traces.
-keepattributes SourceFile,LineNumberTable,Signature,InnerClasses,EnclosingMethod,*Annotation*
-keep class kotlin.Metadata { *; }

# Tauri plugins, annotations and JS bridge reflection
-keep class vn.dmusic.app.DevicePlugin { *; }
-keep class app.tauri.** { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keep class * extends app.tauri.plugin.Plugin {
    public <init>(android.app.Activity);
    @app.tauri.annotation.Command *;
    @app.tauri.annotation.ActivityCallback *;
    @app.tauri.annotation.PermissionCallback *;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.ActivityCallback <methods>;
    @app.tauri.annotation.PermissionCallback <methods>;
}

# AndroidManifest components (activities, Media3 service, home-screen widgets)
-keep class vn.dmusic.app.MainActivity { *; }
-keep class vn.dmusic.app.GoogleAuthorizationActivity { *; }
-keep class vn.dmusic.app.YouTubePlayerActivity { *; }
-keep class vn.dmusic.app.PlaybackService { *; }
-keep class vn.dmusic.app.DMusicWidget { *; }
-keep class vn.dmusic.app.BaseExtraWidget { *; }
-keep class * extends vn.dmusic.app.BaseExtraWidget { *; }

# Media3 / ExoPlayer & Google Play Services Auth reflection
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
-keep class com.google.android.gms.auth.** { *; }
-keep class com.google.android.gms.common.** { *; }
-dontwarn com.google.android.gms.**
-keep class androidx.webkit.** { *; }
-dontwarn androidx.webkit.**

