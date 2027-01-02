package com.boblost.studio.live

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.annotation.MainThread
import androidx.core.net.toUri
import com.pedro.encoder.input.gl.render.filters.ViewFilterRender
import java.lang.ref.WeakReference
import java.net.URL

/**
 * Desenha o /output/:key (a mesma composição que o Streamlabs captura hoje) por cima do vídeo,
 * dentro da GPU, sem copiar quadros para a memória do app.
 *
 * Economia (de 4 GB até 1–2 GB):
 *  - Redesenho a [baseFps], com teto pela faixa do aparelho: 30 / 15 / 8 (A01) / 5 (1 GB).
 *  - Calor e pouca memória reduzem mais ([throttle]); em memória crítica o motor chama [release].
 *  - Se o renderizador da WebView morrer, ela é recriada no máximo [MAX_RENDERER_RESTARTS]
 *    vezes em 5 min. Depois disso o overlay desiste (evita laço quando a RAM acabou de vez).
 *
 * Onde a WebView fica pendurada:
 *  - Com "Sobrepor a outros apps": numa janela invisível do sistema (anima com o app minimizado).
 *  - Sem a permissão: dentro da Activity, fora da área visível. Ao destruir a Activity,
 *    [onActivityGone] tira a WebView dela (nada segura a Activity) e tenta a janela do sistema.
 *
 * Sem vazamento: a Activity só é lida pelo [activityProvider] (WeakReference no serviço) e
 * guardada aqui também como WeakReference; o [ctx] é o Service, que vive mais que a live.
 * Tudo aqui roda na thread principal.
 */
class OverlayLayer(
    private val ctx: Context,
    private val width: Int,
    private val height: Int,
    private val activityProvider: () -> Activity?,
    baseFps: Int,
    private val onWarning: (String, String) -> Unit,
) {
    var filter = ViewFilterRender(); private set
    private var webView: WebView? = null
    private var host: Host = Host.NONE
    private var hostActivity: WeakReference<Activity>? = null
    private var lastUrl: String? = null
    private var baseFps = baseFps.coerceIn(LiveLimits.OVERLAY_FPS_MIN, LiveLimits.OVERLAY_FPS_MAX)
    private var throttleFps: Int? = null
    private val rendererRestarts = ArrayDeque<Long>()
    var released = false; private set

    private enum class Host { NONE, WINDOW_MANAGER, ACTIVITY }

    init { configure(filter) }

    private fun configure(f: ViewFilterRender) {
        f.setScale(100f, 100f)
        f.setPosition(0f, 0f)
        f.targetFps = effectiveFps()
        f.view = webView
    }

    /**
     * Filtro novo para um novo GlStreamInterface (troca de resolução no meio da live).
     * O filtro antigo é liberado pelo stream antigo; a WebView continua a mesma, sem recarregar.
     */
    @MainThread
    fun rebindFilter(): ViewFilterRender {
        filter.view = null
        filter = ViewFilterRender().also { configure(it) }
        return filter
    }

    @MainThread
    fun load(url: String) {
        check(!released) { "overlay liberado" }
        requireAllowed(url)
        lastUrl = url
        val wv = webView ?: create() ?: return
        wv.loadUrl(url)
    }

    /** Pass only SDP, never native session credentials, to the pinned Studio main document. */
    @MainThread
    fun updateRecordingFacecam(signal: org.json.JSONObject?, onReply: (org.json.JSONObject) -> Unit = {}) {
        val view = webView ?: return
        val url = view.url ?: return
        if (released || runCatching { requireAllowed(url) }.isFailure ||
            url.toUri().getQueryParameter("facecam") != "a01") return
        val json = signal?.toString() ?: "null"
        if (json.length > 16_000) return
        val argument = org.json.JSONObject.quote(json)
        view.evaluateJavascript("JSON.stringify(window.BobNativeRecordingFacecam?.state(JSON.parse($argument)) || null)") { encoded ->
            if (released || view !== webView || url != view.url || encoded == null || encoded.length > 16_000) return@evaluateJavascript
            val reply = runCatching {
                val text = org.json.JSONTokener(encoded).nextValue() as? String ?: return@runCatching null
                org.json.JSONObject(text)
            }.getOrNull() ?: return@evaluateJavascript
            onReply(reply)
        }
    }

    @MainThread
    internal fun setNativeSceneCameraActive(active: Boolean) {
        val view = webView ?: return
        val url = view.url ?: return
        if (released || url != lastUrl || runCatching { requireAllowed(url) }.isFailure ||
            url.toUri().getQueryParameter("native") != "1") return
        view.evaluateJavascript("window.BobNativeSceneCamera?.setActive($active)", null)
    }

    @MainThread
    internal fun readNativeFacecamPresentation(sceneCamera: Boolean, onPlacement: (FacecamPlacement?, Boolean?, Boolean?, Boolean, Boolean?) -> Unit) {
        val view = webView ?: return
        val url = view.url ?: return
        if (released || url != lastUrl || runCatching { requireAllowed(url) }.isFailure ||
            url.toUri().getQueryParameter("native") != "1" ||
            (!sceneCamera && url.toUri().getQueryParameter("facecam") != "g42")) return
        // Retry the pinned document's opt-in on every tick; no WebView reload
        // or second producer, including when a camera is enabled mid-session.
        view.evaluateJavascript("(function(){if($sceneCamera&&window.BobNativeSceneCamera?.setActive(true)!==true)return null;return JSON.stringify({placement:window.BobNativeFacecamPlacement || null, visible:window.BobNativeFacecamVisible ?? null,mirror:window.BobNativeFacecamMirror ?? null,transition:window.BobNativeStingerActive===true,captureEnabled:window.BobNativeFacecamCaptureEnabled ?? null,ready:typeof window.BobNativeFacecamVisible!=='undefined'})})()") { encoded ->
            if (released || view !== webView || url != view.url || encoded == null || encoded.length > 512) return@evaluateJavascript
            val presentation = runCatching {
                val value = org.json.JSONTokener(encoded).nextValue() as? String ?: return@runCatching null
                org.json.JSONObject(value)
            }.getOrNull() ?: return@evaluateJavascript
            if (!presentation.optBoolean("ready")) return@evaluateJavascript
            val placement = presentation.optJSONObject("placement")?.let { FacecamPlacement.from(it) }
            val visible = presentation.opt("visible") as? Boolean
            onPlacement(placement, visible, presentation.opt("mirror") as? Boolean, presentation.optBoolean("transition"), presentation.opt("captureEnabled") as? Boolean)
        }
    }

    /** Read projected native input geometry from the pinned output document only. */
    @MainThread
    internal fun readScreenPlacement(onPlacement: (ScreenPlacement?) -> Unit) {
        val view = webView ?: run { onPlacement(null); return }
        val url = view.url ?: run { onPlacement(null); return }
        if (released || url != lastUrl || runCatching { requireAllowed(url) }.isFailure ||
            url.toUri().getQueryParameter("native") != "1") {
            onPlacement(null); return
        }
        // Legacy web bundles have no screen layer at all; keep their fullscreen
        // behavior. Never use a legacy default if stored geometry is present.
        view.evaluateJavascript(
            "JSON.stringify(window.BobNativeScreenPlacement || " +
                "(!window.BobLostSceneOutput?.nativeScreenPlacement && " +
                "Array.isArray(window.__BOB_LOST_OUTPUT_BOOT__?.layers) && " +
                "!window.__BOB_LOST_OUTPUT_BOOT__.layers.some(l=>l?.type==='screen') " +
                "? {x:50,y:50,width:100,height:100,visible:true} : null))"
        ) { encoded ->
            if (released || view !== webView || url != view.url || url != lastUrl || encoded == null || encoded.length > 512) {
                onPlacement(null); return@evaluateJavascript
            }
            val placement = runCatching {
                val value = org.json.JSONTokener(encoded).nextValue() as? String ?: return@runCatching null
                ScreenPlacement.from(org.json.JSONObject(value))
            }.getOrNull()
            onPlacement(placement)
        }
    }

    /** Request a compact profile only on a new output revision, never each poll. */
    @MainThread
    internal fun readSourceFilters(known: String?, onGpuError: (() -> Unit)?=null, done: (SourceFilterSnapshot?) -> Unit) {
        val view=webView ?: run { done(null); return }
        val url=view.url ?: run { done(null); return }
        if(released || url!=lastUrl || runCatching { requireAllowed(url) }.isFailure ||
            url.toUri().getQueryParameter("native")!="1") { done(null);return }
        val knownJson=org.json.JSONObject.quote(known ?: "")
        view.evaluateJavascript(
            "JSON.stringify((function(){const p=window.BobNativeSourceFilters;" +
                "if(window.BobNativeSourceFilterError===true)return {gpuError:true};" +
                "return p&&p.revision!=="+knownJson+"?p:null;})())"
        ) { encoded ->
            if(released||view!==webView||url!=view.url||url!=lastUrl||encoded==null||encoded.length>100000){
                done(null);return@evaluateJavascript
            }
            val result=runCatching{
                val value=org.json.JSONTokener(encoded).nextValue() as? String ?: return@runCatching null
                if(value=="null")return@runCatching null
                val json=org.json.JSONObject(value)
                if(json.opt("gpuError")==true){onGpuError?.invoke();return@runCatching null}
                val rev=json.optString("revision")
                if(!rev.matches(Regex("[A-Za-z0-9:-]{1,80}")))return@runCatching null
                SourceFilterSnapshot(rev,SourceVideoFilterConfig.parse(json.optJSONArray("screen")),
                    SourceVideoFilterConfig.parse(json.optJSONArray("camera")),json.optJSONObject("placement")?.let{ScreenPlacement.from(it)})
            }.getOrNull()
            done(result)
        }
    }

    @MainThread
    internal fun awaitSourceFilters(required: Boolean, done: (SourceFilterSnapshot?) -> Unit) {
        val view=webView ?: run { done(null);return }
        val deadline=SystemClock.elapsedRealtime()+12_000
        fun check(){
            if(released||view!==webView){done(null);return}
            readSourceFilters(null){result->
                if(result!=null||!required||SystemClock.elapsedRealtime()>=deadline)done(result)
                else view.postDelayed({check()},250)
            }
        }
        check()
    }

    @MainThread
    internal fun awaitScreenPlacement(done: (ScreenPlacement?) -> Unit) {
        val view = webView ?: run { done(null); return }
        val deadline = SystemClock.elapsedRealtime() + 12_000
        fun check() {
            if (released || view !== webView) { done(null); return }
            readScreenPlacement { placement ->
                if (placement != null || SystemClock.elapsedRealtime() >= deadline) done(placement)
                else view.postDelayed({ check() }, 250)
            }
        }
        check()
    }

    /** Wait for scene data AND WebView's visual state, not only a ready DOM.
     * A ready DOM may still be waiting for its first compositor frame; recording
     * immediately afterwards can produce an MP4 without the authored overlay.
     */
    @MainThread
    fun awaitScene(done: (Boolean) -> Unit) {
        val view = webView ?: run { done(false); return }
        val deadline = SystemClock.elapsedRealtime() + 12_000
        val handler = android.os.Handler(android.os.Looper.getMainLooper())
        var finished = false
        fun finish(ready: Boolean) {
            if (finished) return
            finished = true
            if (!released && view === webView) done(ready)
        }
        handler.postDelayed({ finish(false) }, 12_000)
        fun check() {
            if (finished || released || view !== webView) return
            view.evaluateJavascript(
                "Boolean(document.documentElement.classList.contains('output-mode') && " +
                "(window.__BOB_LOST_OUTPUT_BOOT__ || {}).currentScene && " +
                "(document.querySelector('#output .output-canvas') || {style:{}}).style.width && " +
                "Array.from(document.querySelectorAll('#output .layer-out img, #output img.layer-out'))" +
                ".every(img => img.complete && img.naturalWidth > 0))"
            ) { result ->
                if (finished || released || view !== webView) return@evaluateJavascript
                if (result == "true") {
                    // The next draw after this callback includes DOM updates up
                    // to this point. Keep the existing timeout; fail closed.
                    view.postVisualStateCallback(deadline, object : WebView.VisualStateCallback() {
                        override fun onComplete(requestId: Long) { finish(true) }
                    })
                } else if (SystemClock.elapsedRealtime() >= deadline) finish(false)
                else handler.postDelayed({ check() }, 250)
            }
        }
        check()
    }

    @MainThread
    fun setBaseFps(fps: Int) { baseFps = fps.coerceIn(LiveLimits.OVERLAY_FPS_MIN, LiveLimits.OVERLAY_FPS_MAX); applyFps() }

    /** null = sem limite extra. */
    @MainThread
    fun throttle(fps: Int?) { throttleFps = fps; applyFps() }

    private fun effectiveFps() = minOf(baseFps, throttleFps ?: baseFps).coerceAtLeast(1)
    private fun applyFps() { filter.targetFps = effectiveFps() }

    @SuppressLint("SetJavaScriptEnabled")
    @MainThread
    private fun create(): WebView? {
        if (released) return null
        val wv = WebView(ctx)
        wv.setBackgroundColor(Color.TRANSPARENT)
        wv.isVerticalScrollBarEnabled = false
        wv.isHorizontalScrollBarEnabled = false
        wv.isFocusable = false
        wv.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        with(wv.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false // vídeo mudo da camada de câmera (modo Tela)
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
        }
        // O renderizador do overlay é o último que o Android deve matar quando a memória aperta.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        }
        wv.webViewClient = Client(this)
        if (!attach(wv)) {
            wv.destroy()
            onWarning("overlay_fatal", "Não foi possível montar a overlay. A transmissão será encerrada.")
            return null
        }
        val ws = View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY)
        val hs = View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
        wv.measure(ws, hs)
        wv.layout(0, 0, width, height)
        webView = wv
        filter.view = wv
        return wv
    }

    /** WebViewClient estático com referência fraca: não prende o OverlayLayer depois do release. */
    private class Client(owner: OverlayLayer) : WebViewClient() {
        private val ref = WeakReference(owner)

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            // O overlay nunca navega para fora do Studio (iframes de widgets não passam por aqui).
            request.isForMainFrame && runCatching { requireAllowed(request.url.toString()) }.isFailure

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            ref.get()?.onRendererGone(view)
            return true // nunca derruba o app
        }
    }

    @MainThread
    private fun onRendererGone(view: WebView) {
        if (view !== webView) { runCatching { view.destroy() }; return }
        onWarning("overlay_fatal", "Renderizador da overlay indisponível. Encerrando para proteger a cena.")
        destroyWebView()
    }


    private fun attach(wv: WebView): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Settings.canDrawOverlays(ctx)) {
            val wm = ctx.getSystemService(WindowManager::class.java)
            val lp = WindowManager.LayoutParams(
                width, height,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = 0; y = 0
                alpha = 0f // invisível na tela; só a live vê o overlay
            }
            if (runCatching { wm.addView(wv, lp) }.isSuccess) { host = Host.WINDOW_MANAGER; return true }
        }
        val activity = activityProvider()?.takeIf { !it.isFinishing && !it.isDestroyed } ?: return false
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return false
        wv.translationX = -(width + 64).toFloat() // fora da área visível
        root.addView(wv, FrameLayout.LayoutParams(width, height))
        host = Host.ACTIVITY
        hostActivity = WeakReference(activity)
        return true
    }

    private fun detach(wv: WebView) {
        runCatching {
            when (host) {
                Host.WINDOW_MANAGER -> ctx.getSystemService(WindowManager::class.java).removeViewImmediate(wv)
                Host.ACTIVITY -> (wv.parent as? ViewGroup)?.removeView(wv)
                Host.NONE -> Unit
            }
        }
        host = Host.NONE
        hostActivity = null
    }

    /** A Activity vai embora: solta a WebView dela e tenta a janela do sistema. */
    @MainThread
    fun onActivityGone() {
        val wv = webView ?: return
        if (host != Host.ACTIVITY) return
        detach(wv)
        wv.translationX = 0f
        if (!attach(wv)) {
            // Fica desanexada: o filtro ainda desenha o último quadro; as animações podem parar.
            onWarning("overlay_paused", "O Studio foi fechado: o overlay pode ficar parado até você voltar ao app.")
        }
    }

    /** A Activity voltou: se a WebView ficou sem lugar, pendura de novo. */
    @MainThread
    fun onActivityAvailable() {
        val wv = webView ?: return
        if (host == Host.NONE) attach(wv)
    }

    /** Idempotente. Depois disso o objeto não volta a ser usado. */
    @MainThread
    fun release() {
        if (released) return
        released = true
        filter.view = null
        destroyWebView()
        lastUrl = null
        rendererRestarts.clear()
    }

    private fun destroyWebView() {
        val wv = webView ?: return
        webView = null
        filter.view = null
        detach(wv)
        runCatching {
            wv.stopLoading()
            wv.loadUrl("about:blank")
            wv.clearHistory()
            wv.removeAllViews()
            wv.destroy()
        }
    }

    companion object {
        private const val MAX_RENDERER_RESTARTS = 3

        fun requireAllowed(url: String) {
            val u = runCatching { URL(url) }.getOrNull() ?: throw IllegalArgumentException("URL do overlay inválida")
            require(u.protocol == "https" && u.host == LiveApi.STUDIO_HOST && (u.port == -1 || u.port == 443) &&
                u.userInfo == null && u.ref == null && Regex("^/output/[a-zA-Z0-9_-]{4,80}$").matches(u.path)) {
                "O overlay precisa ser o /output do Studio"
            }
        }

        fun canDrawOverlays(ctx: Context): Boolean = Settings.canDrawOverlays(ctx)

        fun overlaySettingsUri(ctx: Context): Uri = Uri.fromParts("package", ctx.packageName, null)
    }
}
