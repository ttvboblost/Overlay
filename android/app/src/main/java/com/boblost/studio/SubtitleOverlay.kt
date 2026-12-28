package com.boblost.studio

import android.graphics.Typeface
import android.text.SpannableString
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.TextOverlay
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.common.OverlaySettings

@UnstableApi
internal class SubtitleOverlay(private val cues: List<Subtitle>, anchorY: Float = 0f) : TextOverlay() {
    private val placement = StaticOverlaySettings.Builder().setBackgroundFrameAnchor(0f, anchorY).build()
    override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings = placement
    private val blank = SpannableString(" ")
    private var previous: Subtitle? = null
    private var lastPhase = -1
    private var rendered = blank

    override fun getText(presentationTimeUs: Long): SpannableString {
        val time = presentationTimeUs / 1000
        val cue = SubtitleTrack.at(cues, time) ?: return blank
        val phase = ((time - cue.from) / 30).coerceIn(0L, 5L).toInt()
        if (cue == previous && phase == lastPhase) return rendered
        previous = cue
        lastPhase = phase
        val lines = cue.text.split(' ').chunked(4).joinToString("\n") { it.joinToString(" ") }
        rendered = SpannableString(lines).apply {
            val flags = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            setSpan(StyleSpan(Typeface.BOLD), 0, length, flags)
            setSpan(ForegroundColorSpan(0xFFFFFFFF.toInt()), 0, length, flags)
            setSpan(BackgroundColorSpan(0xBB101522.toInt()), 0, length, flags)
            setSpan(RelativeSizeSpan(0.78f + phase * 0.04f), 0, length, flags)
        }
        return rendered
    }
}
