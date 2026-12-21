# BOB LIVE — regras R8/ProGuard do módulo de live nativa.
# Só fazem efeito com minifyEnabled true (hoje o Overlay usa false). Ficam prontas para quando ligar.

# Capacitor encontra o plugin e os métodos por reflexão (@CapacitorPlugin / @PluginMethod / callbacks).
-keep @com.getcapacitor.annotation.CapacitorPlugin public class com.boblost.studio.live.BobLivePlugin { *; }
-keepclassmembers class com.boblost.studio.live.BobLivePlugin {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.ActivityCallback *;
    @com.getcapacitor.annotation.PermissionCallback *;
}

# Serviço declarado no manifesto (R8 já mantém, explícito para auditoria).
-keep class com.boblost.studio.live.LiveService { *; }

# RootEncoder: codecs e fontes usam reflexão/JNI em alguns caminhos (MediaCodec, Camera2, SRT/RTMP).
-keep class com.pedro.** { *; }
-dontwarn com.pedro.**

# Logs de depuração do módulo nunca saem em release.
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
}
