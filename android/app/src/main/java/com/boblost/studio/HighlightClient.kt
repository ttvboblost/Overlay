package com.boblost.studio

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.webkit.CookieManager
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

data class Highlight(val cut: Cut, val title: String, val reason: String, val score: Int, val srt: String)
class EditorNotice(val notice: String) : Exception(notice)

internal object HighlightClient {
    private const val endpoint = "https://bob-lost-studio.onrender.com/api/video-editor/analyze"
    private const val maxBytes = 48L * 1024 * 1024

    private suspend fun audio(context: Context, cut: Cut, output: File): Long {
        val source = MediaExtractor()
        try {
            source.setDataSource(context, cut.uri, null)
            val index = (0 until source.trackCount).firstOrNull {
                source.getTrackFormat(it).getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_AAC
            } ?: throw EditorNotice("Este vídeo precisa de uma faixa de áudio AAC.")
            source.selectTrack(index)
            source.seekTo(cut.start * 1000, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val mux = MediaMuxer(output.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            try {
                val track = mux.addTrack(source.getTrackFormat(index))
                mux.start()
                val buffer = ByteBuffer.allocateDirect(256 * 1024)
                val info = MediaCodec.BufferInfo()
                var first = -1L
                var bytes = 0L
                while (source.sampleTime >= 0 && source.sampleTime < cut.end * 1000) {
                    currentCoroutineContext().ensureActive()
                    val ts = source.sampleTime
                    if (ts >= cut.start * 1000) {
                        buffer.clear()
                        val count = source.readSampleData(buffer, 0)
                        if (count < 0) break
                        if (first < 0) first = ts
                        bytes += count
                        if (bytes > maxBytes) throw EditorNotice("Áudio acima de 48 MB. Reduza o trecho.")
                        info.set(0, count, ts - first, MediaCodec.BUFFER_FLAG_KEY_FRAME)
                        mux.writeSampleData(track, buffer, info)
                    }
                    if (!source.advance()) break
                }
                if (first < 0) throw EditorNotice("Nenhum áudio neste intervalo.")
                mux.stop()
                return first / 1000
            } finally { mux.release() }
        } finally { source.release() }
    }

    private fun checkAvailability(mode: String, cookie: String) {
        val probe = URL("$endpoint?mode=$mode").openConnection() as HttpURLConnection
        try {
            probe.instanceFollowRedirects = false
            probe.connectTimeout = 15000
            probe.readTimeout = 20000
            probe.requestMethod = "POST"
            probe.doOutput = true
            probe.setFixedLengthStreamingMode(0)
            probe.setRequestProperty("Cookie", cookie)
            probe.setRequestProperty("X-BLS-Consent", "audio-ai-v1")
            probe.setRequestProperty("X-BLS-Check", "1")
            probe.setRequestProperty("Content-Type", "audio/mp4")
            probe.outputStream.close()
            when (probe.responseCode) {
                204 -> Unit
                401 -> throw EditorNotice("Entre novamente na conta do Studio.")
                429 -> throw EditorNotice("Limite de análises atingido. Tente mais tarde.")
                else -> throw EditorNotice("IA indisponível. Nenhum áudio enviado. Importe um SRT para usar cortes offline.")
            }
        } finally { probe.disconnect() }
    }

    suspend fun request(context: Context, cut: Cut, vertical: Boolean): List<Highlight> {
        val min = if (vertical) 30000L else 300000L
        val max = if (vertical) 60000L else 900000L
        if (cut.end - cut.start !in min..1800000L)
            throw EditorNotice("Selecione entre ${min / 1000} segundos e 30 minutos.")
        val cookie = CookieManager.getInstance().getCookie(endpoint)
        if (cookie.isNullOrBlank()) throw EditorNotice("Entre na sua conta do Studio.")
        val mode = if (vertical) "vertical" else "horizontal"
        checkAvailability(mode, cookie)
        currentCoroutineContext().ensureActive()
        val file = File.createTempFile("bls-ai-", ".m4a", context.cacheDir)
        try {
            val offset = audio(context, cut, file)
            if (file.length() > maxBytes) throw EditorNotice("Reduza o trecho para menos de 48 MB de áudio.")
            val connection = URL("$endpoint?mode=$mode").openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 20000
                connection.readTimeout = 500000
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(file.length())
                connection.setRequestProperty("Cookie", cookie)
                connection.setRequestProperty("Content-Type", "audio/mp4")
                connection.setRequestProperty("X-BLS-Consent", "audio-ai-v1")
                connection.outputStream.use { out -> file.inputStream().use { it.copyTo(out) } }
                when (connection.responseCode) {
                    200 -> Unit
                    401 -> throw EditorNotice("Entre novamente na conta do Studio.")
                    429 -> throw EditorNotice("Limite de análises atingido. Tente mais tarde.")
                    404, 503 -> throw EditorNotice("O serviço de IA ainda não está disponível.")
                    else -> throw EditorNotice("A análise falhou. Tente um trecho menor.")
                }
                val rows = JSONObject(connection.inputStream.bufferedReader().use { it.readText() }).getJSONArray("clips")
                return (0 until minOf(rows.length(), 5)).mapNotNull { i ->
                    val row = rows.getJSONObject(i)
                    val start = row.getLong("start_ms") + offset
                    val end = minOf(cut.end, row.getLong("end_ms") + offset)
                    if (start < cut.start || start >= end || end - start !in min..max) null
                    else Highlight(cut.copy(start = start, end = end), row.getString("title"),
                        row.getString("rationale"), row.getInt("score"), row.getString("srt"))
                }
            } finally { connection.disconnect() }
        } finally { file.delete() }
    }
}
