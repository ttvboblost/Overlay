package com.boblost.studio

import android.content.Context
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.media3.common.Effect
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.GlMatrixTransformation
import androidx.media3.common.util.Size
import android.opengl.Matrix
import androidx.media3.effect.Presentation
import androidx.media3.effect.Brightness
import androidx.media3.effect.Contrast
import androidx.media3.effect.HslAdjustment
import androidx.media3.transformer.*

@UnstableApi
fun OutputOptions.effects(): List<Effect> = buildList {
        if (brightness != 0) add(Brightness(brightness / 100f))
        if (contrast != 0) add(Contrast(contrast / 100f))
        if (saturation != 0) add(HslAdjustment.Builder().adjustSaturation(saturation.toFloat()).build())
        dimensions()?.let { (w, h) ->
            add(Presentation.createForWidthAndHeight(w, h, if (crop)
                Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP else Presentation.LAYOUT_SCALE_TO_FIT))
        } ?: add(OriginalResolutionLimit())
        if (fps > 0) add(FrameDropEffect.createDefaultFrameDropEffect(fps.coerceAtMost(60).toFloat()))
    }

@UnstableApi
fun OutputOptions.transformer(context: Context): Transformer.Builder {
        val builder = Transformer.Builder(context)
        if (mbps > 0) {
            val settings = VideoEncoderSettings.Builder().setBitrate(mbps * 1_000_000).build()
            val factory = DefaultEncoderFactory.Builder(context)
                .setRequestedVideoEncoderSettings(settings).build()
            builder.setEncoderFactory(factory).setVideoMimeType(MimeTypes.VIDEO_H264)
        }
        return builder
    }

@UnstableApi
private class OriginalResolutionLimit:GlMatrixTransformation{
    private val identity=FloatArray(16).also{Matrix.setIdentityM(it,0)}
    override fun configure(inputWidth:Int,inputHeight:Int):Size{
        val (w,h)=limitEditorDimensions(inputWidth,inputHeight)
        return Size(w,h)
    }
    override fun getGlMatrixArray(presentationTimeUs:Long)=identity
    override fun isNoOp(inputWidth:Int,inputHeight:Int):Boolean =
        limitEditorDimensions(inputWidth,inputHeight)==(inputWidth to inputHeight)
}

@Composable
private fun <T> Choices(label: String, options: List<T>, selected: T, enabled: Boolean,
                        format: (T) -> String, onChange: (T) -> Unit) {
    Text(label, style = MaterialTheme.typography.labelLarge)
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { value ->
            FilterChip(selected = selected == value, enabled = enabled,
                onClick = { onChange(value) }, label = { Text(format(value)) })
        }
    }
}

@Composable
internal fun OutputPanel(value: OutputOptions, enabled: Boolean, change: (OutputOptions) -> Unit) {
    Text("Saída MP4 • até 1080p", style = MaterialTheme.typography.titleMedium)
    Choices("Proporção", listOf("Original", "16:9", "9:16", "1:1", "4:5"), value.shape, enabled,
        { it }) { change(value.copy(shape = it)) }
    value.dimensions()?.let { (width, height) ->
        Choices("Resolução  •  $width × $height", listOf(480, 720, 1080), value.size, enabled,
            { "${it}p" }) { change(value.copy(size = it)) }
        Choices("Enquadramento", listOf(false, true), value.crop, enabled,
            { if (it) "Cortar no centro" else "Manter tudo" }) { change(value.copy(crop = it)) }
    }
    Choices("Limite de quadros", listOf(0, 24, 30, 60), value.fps, enabled,
        { if (it == 0) "Original" else "$it fps" }) { change(value.copy(fps = it)) }
    Choices("Taxa de vídeo solicitada", listOf(0, 4, 8, 12, 20), value.mbps, enabled,
        { if (it == 0) "Automática" else "$it Mbps" }) { change(value.copy(mbps = it)) }
    Choices("Som", listOf(false, true), value.silent, enabled,
        { if (it) "Sem áudio" else "Manter áudio" }) { change(value.copy(silent = it)) }
    Text("Cor e luz • todos os clipes", style = MaterialTheme.typography.titleMedium)
    Row(Modifier.horizontalScroll(rememberScrollState())) {
        TextButton(enabled = enabled, onClick = { change(value.copy(brightness = 0, contrast = 0, saturation = 0)) }) { Text("Natural") }
        TextButton(enabled = enabled, onClick = { change(value.copy(brightness = 0, contrast = 10, saturation = 25)) }) { Text("Vibrante") }
        TextButton(enabled = enabled, onClick = { change(value.copy(brightness = 0, contrast = 15, saturation = -100)) }) { Text("Preto e branco") }
    }
    Choices("Brilho", listOf(-20, -10, 0, 10, 20), value.brightness, enabled,
        { "$it%" }) { change(value.copy(brightness = it)) }
    Choices("Contraste", listOf(-20, -10, 0, 10, 15, 20), value.contrast, enabled,
        { "$it%" }) { change(value.copy(contrast = it)) }
    Choices("Saturação", listOf(-100, -50, -25, 0, 25, 50), value.saturation, enabled,
        { "$it%" }) { change(value.copy(saturation = it)) }

}
