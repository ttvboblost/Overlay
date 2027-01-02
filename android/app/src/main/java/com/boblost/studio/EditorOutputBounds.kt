package com.boblost.studio

/** Preserve source aspect ratio, never upscale, and bound both axes.
 * E.g. 3840x2160 -> 1920x1080, portrait -> 1080x1920. */
internal fun limitEditorDimensions(w:Int,h:Int): kotlin.Pair<Int,Int> {
    val short=minOf(w,h)
    val long=maxOf(w,h)
    val factor=minOf(1.0,1080.0/short,1920.0/long)
    fun even(v:Int)=((v*factor).toInt()/2*2).coerceAtLeast(2)
    return even(w) to even(h)
}

data class OutputOptions(
    val shape: String = "Original",
    val size: Int = 1080,
    val crop: Boolean = false,
    val fps: Int = 0,
    val mbps: Int = 0,
    val silent: Boolean = false,
    val brightness: Int = 0,
    val contrast: Int = 0,
    val saturation: Int = 0
) {
    fun dimensions(): Pair<Int, Int>? {
        val capped=(size.coerceIn(2,1080)/2)*2
        val long = ((capped * 16 / 9)/2)*2
        return when (shape) {
            "16:9" -> long to capped
            "9:16" -> capped to long
            "1:1" -> capped to capped
            "4:5" -> capped to ((capped*5/4)/2*2)
            else -> null
        }
    }
}
