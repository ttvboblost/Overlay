package com.boblost.studio

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withTranslation
import androidx.core.graphics.withScale
import androidx.media3.common.OverlaySettings
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.StaticOverlaySettings
import kotlin.math.roundToInt

/** Frame-relative text size and wrapping, shared by preview and export.
 * The Media3 TextOverlay default 100px font can clip a low-resolution source. */
@UnstableApi
internal class SubtitleOverlay(private val cues: List<Subtitle>, anchorY: Float = 0f) : BitmapOverlay() {
    private val placement = StaticOverlaySettings.Builder().setBackgroundFrameAnchor(0f, anchorY).build()
    override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings = placement
    private var videoWidth = 1280
    private var videoHeight = 720
    private val blank = createBitmap(1, 1)
    private var previous: Subtitle? = null
    private var lastPhase = -1
    private var rendered: Bitmap = blank

    override fun configure(videoSize: Size) {
        videoWidth = videoSize.width.coerceAtLeast(1)
        videoHeight = videoSize.height.coerceAtLeast(1)
        previous = null
        lastPhase = -1
    }

    override fun getBitmap(presentationTimeUs: Long): Bitmap {
        val time = presentationTimeUs / 1000
        val cue = SubtitleTrack.at(cues, time) ?: return blank
        if (cue.text.isBlank()) return blank
        val phase = ((time - cue.from) / 30).coerceIn(0L, 5L).toInt()
        if (cue == previous && phase == lastPhase) return rendered
        previous = cue
        lastPhase = phase
        val paint = TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            typeface = Typeface.DEFAULT_BOLD
            textSize = (videoHeight * .055f * (.78f + phase * .04f)).coerceAtLeast(4f)
        }
        val width = (videoWidth * .88f).roundToInt().coerceAtLeast(1)
        val pad = (videoHeight * .012f).roundToInt().coerceAtLeast(1).coerceAtMost((width-1)/2)
        val layoutWidth = (width - 2*pad).coerceAtLeast(1)
        val maxHeight = (videoHeight * .30f).roundToInt().coerceAtLeast(1)
        fun layout() = StaticLayout.Builder.obtain(cue.text, 0, cue.text.length, paint, layoutWidth)
            .setAlignment(Layout.Alignment.ALIGN_CENTER).setIncludePad(false).build()
        var textLayout = layout()
        // Even long words wrap inside the frame; reduce size if the whole
        // subtitle needs more than its safe-height band.
        while (textLayout.height+2*pad>maxHeight && paint.textSize>2f) {
            paint.textSize=(paint.textSize*.88f).coerceAtLeast(2f)
            textLayout=layout()
        }
        val wantedHeight=(textLayout.height+2*pad).coerceAtLeast(1)
        val height=minOf(wantedHeight,maxHeight)
        val scale=height.toFloat()/wantedHeight
        val bitmap=createBitmap(width,height)
        val canvas=Canvas(bitmap)
        canvas.drawColor(0xBB101522.toInt())
        canvas.withTranslation((width-width*scale)/2f+pad*scale,pad*scale) {
            withScale(scale,scale) { textLayout.draw(this) }
        }
        rendered=bitmap
        return bitmap
    }
}
