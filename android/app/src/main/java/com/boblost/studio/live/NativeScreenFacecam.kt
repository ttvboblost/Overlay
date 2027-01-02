package com.boblost.studio.live

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.OrientationEventListener
import android.hardware.SensorManager
import android.view.WindowManager
import androidx.annotation.MainThread
import org.json.JSONObject
import kotlin.math.abs

internal data class FacecamPlacement(val x: Float, val y: Float, val width: Float, val height: Float) {
    val left get() = x - width / 2f
    val top get() = y - height / 2f

    companion object {
        // Percentages, with x/y at the center just like Studio's scene layers.
        val DEFAULT = FacecamPlacement(82f, 80f, 24f, 30f)
        fun from(json: JSONObject): FacecamPlacement? {
            val x = (json.opt("x") as? Number)?.toFloat() ?: return null
            val y = (json.opt("y") as? Number)?.toFloat() ?: return null
            val w = (json.opt("width") as? Number)?.toFloat() ?: return null
            val h = (json.opt("height") as? Number)?.toFloat() ?: return null
            return normalized(x, y, w, h)
        }
        internal fun normalized(x: Float, y: Float, w: Float, h: Float): FacecamPlacement? {
            if (w !in 5f..100f || h !in 5f..100f || x !in 0f..100f || y !in 0f..100f) return null
            return FacecamPlacement(x.coerceIn(w/2, 100-w/2), y.coerceIn(h/2, 100-h/2), w, h)
        }
    }
}

/** Sole producer: Camera2 -> SurfaceTexture in the already-running screen compositor. */
@MainThread
internal class NativeScreenFacecam(
    private val context: Context,
    private val facing: String,
    private val onState: (String) -> Unit,
) {
    private val handler = Handler(Looper.getMainLooper())
    private var camera: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    @Volatile private var canDraw = false
    @Volatile private var firstFrame = false
    @Volatile private var shown = true
    private var closed = false
    private var opening = false
    private var sensorOrientation = 0
    private var deviceOrientation = 0
    private val orientationListener = object : OrientationEventListener(context, SensorManager.SENSOR_DELAY_NORMAL) {
        override fun onOrientationChanged(orientation: Int) {
            if (orientation == ORIENTATION_UNKNOWN || closed) return
            // Hysteresis prevents flapping when the phone is near a diagonal.
            val distance = abs(orientation - deviceOrientation).let { minOf(it, 360 - it) }
            if (distance < 60) return
            deviceOrientation = ((orientation + 45) / 90 * 90) % 360
            updateOrientation()
        }
    }
    private fun updateOrientation() {
        filter.cameraRotation = relativeFacecamRotation(sensorOrientation, deviceOrientation, facing == "front")
    }
    private val timeout = Runnable { if (!closed && !firstFrame) problem() }
    val filter: SourceFilteredCameraRender = object : SourceFilteredCameraRender({ texture -> handler.post { open(texture) } },{handler.post{problem()}}) {
        override fun drawFilter() {
            alpha = if (firstFrame && canDraw && shown) 1f else 0f
            super.drawFilter()
            if (canDraw && !firstFrame && (surfaceTexture?.timestamp ?: 0L) > 0L) {
                firstFrame = true
                handler.post {
                    if (!closed) {
                        handler.removeCallbacks(timeout)
                        onState("active")
                    }
                }
            }
        }
    }

    fun mount(placement: FacecamPlacement) {
        filter.alpha = 0f
        filter.cameraMirror = facing == "front"
        @Suppress("DEPRECATION")
        val displayRotation = runCatching { context.getSystemService(WindowManager::class.java).defaultDisplay.rotation }.getOrDefault(Surface.ROTATION_0)
        deviceOrientation = when(displayRotation) {
            Surface.ROTATION_90 -> 270
            Surface.ROTATION_180 -> 180
            Surface.ROTATION_270 -> 90
            else -> 0
        }
        if (orientationListener.canDetectOrientation()) orientationListener.enable()
        place(placement)
        handler.postDelayed(timeout, 7000L)
    }

    fun setVisible(visible: Boolean) { shown = visible }
    fun setMirror(mirror: Boolean) { filter.cameraMirror = mirror }

    fun place(placement: FacecamPlacement) {
        filter.setScale(placement.width, placement.height)
        filter.setPosition(placement.left, placement.top)
    }

    @Suppress("DEPRECATION")
    @SuppressLint("MissingPermission")
    private fun open(texture: SurfaceTexture) {
        if (closed || opening || camera != null || session != null) return
        if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return problem()
        val surface = filter.surface ?: return problem()
        try {
            val manager = context.getSystemService(CameraManager::class.java)
            val lens = if (facing == "back") CameraCharacteristics.LENS_FACING_BACK else CameraCharacteristics.LENS_FACING_FRONT
            val id = manager.cameraIdList.firstOrNull {
                manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == lens
            } ?: return problem()
            val chars = manager.getCameraCharacteristics(id)
            val sizes = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                ?.getOutputSizes(SurfaceTexture::class.java).orEmpty()
            val size = sizes.filter { it.width.toLong() * it.height in 76_800L..480_000L }
                .minByOrNull { abs(it.width-640) + abs(it.height-480) } ?: return problem()
            texture.setDefaultBufferSize(size.width, size.height)
            filter.sourceSize = size.width to size.height
            // The camera buffer is in sensor orientation; only the sampler rotates.
            sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
            updateOrientation()
            val fps = chars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES).orEmpty()
                .filter { it.lower > 0 && it.upper <= 30 }
                .minByOrNull { abs(it.upper-15)*2 + abs(it.lower-15) }
            opening = true
            manager.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    opening = false
                    if (closed) { device.close(); return }
                    camera = device
                    try {
                        device.createCaptureSession(listOf(surface), object : CameraCaptureSession.StateCallback() {
                            override fun onConfigured(s: CameraCaptureSession) {
                                if (closed) { s.close(); return }
                                session = s
                                try {
                                    val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                                        addTarget(surface)
                                        if (fps != null) set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fps)
                                    }.build()
                                    s.setRepeatingRequest(request, null, handler)
                                    canDraw = true
                                } catch (_: Exception) { problem() }
                            }
                            override fun onConfigureFailed(s: CameraCaptureSession) { s.close(); problem() }
                        }, handler)
                    } catch (_: Exception) { problem() }
                }
                override fun onDisconnected(device: CameraDevice) { device.close(); problem() }
                override fun onError(device: CameraDevice, error: Int) { device.close(); problem() }
            }, handler)
        } catch (_: Exception) { problem() }
    }

    private fun problem() {
        if (closed) return
        close()
        onState("unavailable")
    }

    fun close() {
        if (closed) return
        closed = true
        opening = false
        orientationListener.disable()
        canDraw = false
        handler.removeCallbacks(timeout)
        runCatching { session?.stopRepeating() }
        runCatching { session?.close() }
        runCatching { camera?.close() }
        session = null
        camera = null
        // The RootEncoder filter owns its Surface/SurfaceTexture. GL disposes them.
    }
}
