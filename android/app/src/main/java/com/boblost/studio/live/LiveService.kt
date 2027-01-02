package com.boblost.studio.live

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.wifi.WifiManager
import android.os.Binder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Serviço em primeiro plano: mantém a live viva com o app minimizado (ex.: jogando),
 * segura CPU e Wi-Fi acordados e mostra a notificação com o botão Encerrar.
 *
 * Ciclo de vida:
 *  - Vive enquanto o plugin estiver ligado (bind) ou houver live (foreground).
 *  - A Activity só é guardada como WeakReference ([setActivity]); quando ela é destruída,
 *    o plugin chama setActivity(null) e o overlay sai dela.
 *  - goIdle() devolve tudo do sistema (projeção, travas, foreground) assim que a live para.
 *  - onDestroy: motor → projeção → travas → callbacks pendentes. Nada sobra.
 *
 * Todas as chamadas públicas são na thread principal.
 */
class LiveService : Service() {

    inner class LocalBinder : Binder() { val service: LiveService get() = this@LiveService }

    private val binder = LocalBinder()
    private val main = Handler(Looper.getMainLooper())
    lateinit var engine: LiveEngine; private set
    var eventSink: ((String, JSONObject) -> Unit)? = null
    private var activityRef: WeakReference<Activity>? = null
    private var projectionCallback: MediaProjection.Callback? = null
    private var destroyed = false

    private var projection: MediaProjection? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var foreground = false
    private var localCapture = false

    override fun onCreate() {
        super.onCreate()
        createChannel()
        engine = LiveEngine(this, { activityRef?.get() }, object : LiveEngine.Listener {
            override fun onEvent(type: String, data: JSONObject) {
                // Já estamos na principal (o motor só emite dela); post mantém a ordem e evita reentrância.
                main.post {
                    if (destroyed) return@post
                    eventSink?.invoke(type, data)
                    if (type == "liveState") onEngineState(data.optString("state"))
                }
            }
        })
    }

    override fun onBind(intent: Intent?): IBinder = binder

    /** null = a Activity foi destruída (o overlay sai dela). */
    fun setActivity(a: Activity?) {
        activityRef = a?.let { WeakReference(it) }
        if (a == null) engine.onActivityGone() else engine.onActivityAvailable()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> engine.stop("notification")
            else -> {
                if (engine.state == LiveEngine.State.IDLE) localCapture = intent?.getBooleanExtra(EXTRA_RECORDING, false) == true
                if (!promote(camera = true, withProjection = false)) stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    /**
     * Entra em primeiro plano com os tipos certos.
     * Android 14+: o tipo mediaProjection só pode entrar DEPOIS do consentimento de captura
     * e ANTES de getMediaProjection(); por isso [attachProjection] chama de novo.
     */
    var cameraForeground = false
        private set

    fun promote(camera: Boolean, withProjection: Boolean, reportFailure: Boolean = true): Boolean {
        var type = 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (granted(Manifest.permission.RECORD_AUDIO)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (camera && granted(Manifest.permission.CAMERA)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        }
        if (withProjection && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        }
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(if (localCapture) "Preparando a gravação…" else "Preparando a live…"), type)
        } catch (e: Exception) {
            // Android 12+: ForegroundServiceStartNotAllowedException (app em segundo plano);
            // Android 14+: SecurityException se faltar permissão do tipo pedido.
            if (reportFailure) eventSink?.invoke("liveState", JSONObject().put("state", "error")
                .put("message", "O Android não deixou iniciar a live agora. Abra o Studio e tente de novo."))
            return false
        }
        foreground = true
        com.boblost.studio.StudioUpdateGate.setCapture(true)
        // API 29 supports Camera2 from a foreground service without the camera
        // service-type bit (introduced in API 30). Promotion and runtime
        // CAMERA permission must still have succeeded.
        cameraForeground = camera && granted(Manifest.permission.CAMERA) &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || (type and ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA) != 0)
        acquireLocks()
        return true
    }

    /** Recebe o resultado do pedido de captura (tela e/ou som do celular). */
    fun attachProjection(resultCode: Int, data: Intent): MediaProjection? {
        // camera = true: no modo Tela a facecam da WebView (/output) também precisa seguir em segundo plano.
        if (!promote(camera = true, withProjection = true)) return null
        releaseProjection()
        val mpm = getSystemService(MediaProjectionManager::class.java)
        val mp = runCatching { mpm.getMediaProjection(resultCode, data) }.getOrNull() ?: return null
        val cb = object : MediaProjection.Callback() {
            override fun onStop() {
                main.post {
                    if (destroyed || projection !== mp) return@post
                    projection = null
                    projectionCallback = null
                    engine.setProjection(null)
                    if (engine.isLocalRecording) {
                        engine.stop("projection_stopped")
                        return@post
                    }
                    if (engine.state != LiveEngine.State.IDLE) {
                        if (engine.source == LiveConfig.SOURCE_SCREEN) engine.setSource(LiveConfig.SOURCE_CAMERA, null)
                        if (engine.audioMode != LiveConfig.AUDIO_MIC) engine.setAudio(LiveConfig.AUDIO_MIC)
                        eventSink?.invoke("liveWarning", JSONObject().put("code", "projection_stopped")
                            .put("message", "A captura de tela foi encerrada pelo sistema. Voltei para câmera e a entrada selecionada no Mixer."))
                    }
                }
            }
        }
        // Android 14+: o callback precisa estar registrado antes de criar a tela virtual.
        mp.registerCallback(cb, main)
        projection = mp
        projectionCallback = cb
        engine.setProjection(mp)
        return mp
    }

    private fun releaseProjection() {
        val mp = projection ?: return
        projectionCallback?.let { runCatching { mp.unregisterCallback(it) } }
        projectionCallback = null
        projection = null
        runCatching { mp.stop() }
    }

    fun startLive(cfg: LiveConfig) {
        localCapture = cfg.localRecording
        engine.onCaptureForeground(cameraForeground)
        engine.start(cfg, projection)
    }

    /** Live não chegou a começar (permissão negada etc.): sai do primeiro plano na hora. */
    fun cancelIfIdle() { if (engine.state == LiveEngine.State.IDLE) goIdle() }

    private fun onEngineState(state: String) {
        val text = when (state) {
            "live" -> "AO VIVO"
            "recording" -> "GRAVANDO NO CELULAR"
            "stopping" -> if (localCapture) "Salvando a gravação…" else null
            "starting" -> if (localCapture) "Preparando a gravação…" else "Conectando…"
            "reconnecting" -> "Reconectando…"
            "adjusting" -> "Ajustando a qualidade…"
            "error" -> "A live parou"
            else -> null
        }
        if (text != null && foreground) {
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification(text))
        }
        if (state == "idle") goIdle()
    }

    private fun goIdle() {
        com.boblost.studio.StudioUpdateGate.setCapture(false)
        releaseProjection()
        if (!destroyed) engine.setProjection(null)
        releaseLocks()
        if (foreground) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            foreground = false
            cameraForeground = false
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (destroyed) return
        engine.onTrimMemory(level)
        if (engine.state != LiveEngine.State.IDLE) eventSink?.invoke("liveMemory", JSONObject().put("level", level))
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        engine.stop("app_closed")
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        engine.release()      // para a live, libera câmera/encoder/overlay e o executor de rede
        destroyed = true
        goIdle()              // projeção, travas, foreground
        main.removeCallbacksAndMessages(null)
        eventSink = null
        activityRef = null
        super.onDestroy()
    }

    // ------------------------------------------------------------------ travas de energia

    private fun acquireLocks() {
        if (wakeLock?.isHeld != true) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BobLive:stream")
                .apply { setReferenceCounted(false); acquire(8 * 60 * 60 * 1000L) }
        }
        if (!localCapture && wifiLock?.isHeld != true) {
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            else @Suppress("DEPRECATION") WifiManager.WIFI_MODE_FULL_HIGH_PERF
            wifiLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
                .createWifiLock(mode, "BobLive:wifi").apply { setReferenceCounted(false); acquire() }
        }
    }

    /** Trava de 8 h é o teto de segurança; ao parar a live ela é solta na hora. */
    private fun releaseLocks() {
        wakeLock?.takeIf { it.isHeld }?.release(); wakeLock = null
        wifiLock?.takeIf { it.isHeld }?.release(); wifiLock = null
    }

    // ------------------------------------------------------------------ notificação

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Transmissão ao vivo", NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) }
            )
        }
    }

    private fun buildNotification(text: String): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val stop = PendingIntent.getService(this, 1, Intent(this, LiveService::class.java).setAction(ACTION_STOP), flags)
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        val open = launch?.let { PendingIntent.getActivity(this, 2, it, flags) }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle("BOB LOST STUDIO")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .apply { open?.let { setContentIntent(it) } }
            .addAction(0, if (localCapture) "Parar gravação" else "Encerrar live", stop)
            .build()
    }

    private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    companion object {
        const val ACTION_STOP = "com.boblost.studio.live.STOP"
        const val EXTRA_CAMERA = "camera"
        const val EXTRA_RECORDING = "recording"
        private const val CHANNEL_ID = "bob_live"
        private const val NOTIFICATION_ID = 7301
    }
}
