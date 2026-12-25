package com.boblost.studio.live

import android.webkit.CookieManager
import org.json.JSONObject
import org.json.JSONArray
import java.io.InputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.SSLException

/**
 * Conversa com o Render usando o mesmo cookie de sessão (HttpOnly) da WebView do Studio.
 * A chave de transmissão vai do servidor direto para cá, sem passar pelo JavaScript.
 *
 * Contrato (ver server/live-routes.js):
 *  - Sucesso: HTTP 2xx, JSON.
 *  - Erro: HTTP 4xx/5xx, JSON { ok:false, error:"<codigo>", message:"<texto para o usuário>" }.
 *
 * Nunca registra URL RTMP, chave, cookie ou corpo de resposta em log.
 * Chamar sempre fora da thread principal.
 */
class LiveApi(baseUrl: String) {
    private val nativeTokens = java.util.concurrent.ConcurrentHashMap<String, String>()
    private val base = baseUrl.trimEnd('/')

    init { requireAllowed(base) }

    class ApiException(val status: Int, val code: String, message: String) : Exception(message) {
        /** Sem a mensagem: seguro para log. */
        override fun toString() = "ApiException($status, $code)"
    }

    data class StartResult(val sessionId: String, val ingests: Map<String, String>, val watchUrl: String?, val remotePreview: Boolean = false) {
        override fun toString() = "StartResult(sessionId=$sessionId, ingests=<ocultos>)"
    }

    fun start(destination: String, title: String, privacy: String, allowPlainRtmp: Boolean, presetId: String? = null, targets: List<String> = emptyList()): StartResult {
        val permitPlain = allowPlainRtmp && destination in setOf("kick", "custom", LiveConfig.FLEXIBLE_MULTISTREAM)
        val body = JSONObject().put("destination", destination).put("title", title).put("privacy", privacy)
        if (permitPlain) body.put("allowPlainRtmp", true)
        if (presetId != null) body.put("presetId", presetId)
        if (targets.isNotEmpty()) body.put("targets", JSONArray(targets))
        val o = post("/api/live/start", body, readMs = 90_000)
        val id = o.optString("sessionId")
        if (!SESSION_ID.matches(id)) throw ApiException(502, "bad_response", "Resposta inválida do servidor")
        val watch = o.optString("watchUrl").takeIf { it.startsWith("https://") }
        val token = o.optString("nativeToken")
        if (!SESSION_ID.matches(token)) throw ApiException(502, "bad_response", "Credencial de controle ausente")
        nativeTokens[id] = token
        val ingests = if (destination == LiveConfig.MULTISTREAM_DESTINATION) {
            val pair = o.optJSONObject("ingests")
            if (pair != null && pair.keys().asSequence().toSet() == setOf("youtube", "twitch")) {
                mapOf("youtube" to pair.optString("youtube"), "twitch" to pair.optString("twitch"))
            } else emptyMap()
        } else if (destination == LiveConfig.FLEXIBLE_MULTISTREAM) {
            val result = o.optJSONObject("ingests")
            if (result != null && result.keys().asSequence().toSet() == targets.toSet())
                targets.associateWith { result.optString(it) } else emptyMap()
        } else mapOf(destination to o.optString("rtmpUrl"))
        val validIngest = if (destination == LiveConfig.MULTISTREAM_DESTINATION) isValidDualLiveIngests(ingests)
            else if (destination == LiveConfig.FLEXIBLE_MULTISTREAM) isValidSelectedIngests(targets, ingests, permitPlain)
            else ingests.values.singleOrNull()?.let { isValidLiveIngest(it, permitPlain) } == true
        if (!validIngest) {
            runCatching { stop(id, "error") }
            nativeTokens.remove(id)
            throw ApiException(502, "invalid_ingest", "O servidor devolveu um endereço de transmissão inválido ou não autorizado.")
        }
        return StartResult(id, ingests, watch, o.optBoolean("remotePreview",false))
    }

    fun heartbeat(sessionId: String, state: String, bitrate: Long, thermal: Int, source: String,
                  muted: Boolean, ackId: String?, audioPeak: Int? = null, musicState:String? = null, callViaV8:Boolean = false, liveRecordingState:String? = null, recordRejected:String? = null, previewAvailable:Boolean = false, previewFrame:String? = null): JSONObject {
        val body = JSONObject().put("sessionId", sessionId).put("state", state)
            .put("nativeToken", nativeTokens[sessionId])
            .put("bitrate", bitrate.coerceIn(0, 100_000_000)).put("thermal", thermal.coerceIn(0, 6))
            .put("source", source).put("muted", muted)
        if (audioPeak != null) body.put("audioPeak", audioPeak.coerceIn(0, 100))
        if (ackId != null) body.put("ackId", ackId)
        musicState?.let { body.put("musicState", it).put("callViaV8",callViaV8) }
        liveRecordingState?.let { body.put("liveRecordingState", it) }
        recordRejected?.let { body.put("recordRejected", it) }
        if (previewAvailable) {
            body.put("previewAvailable",true)
            previewFrame?.let { body.put("previewFrame",it) }
        }
        return post("/api/live/heartbeat", body)
    }

    fun stop(sessionId: String, reason: String): Boolean {
        val token = nativeTokens[sessionId] ?: return false
        val body = JSONObject().put("sessionId", sessionId).put("nativeToken", token)
            .put("reason", reason.take(LiveLimits.REASON_MAX))
        return try {
            StopSignalRetry.send {
                try {
                    val result = post("/api/live/stop", body, connectMs = 5_000, readMs = 10_000)
                    if (result.optBoolean("ok")) StopSignalRetry.Result.ACKNOWLEDGED else StopSignalRetry.Result.RETRY
                } catch (error: ApiException) {
                    if (StopSignalRetry.isTransientHttp(error.status)) StopSignalRetry.Result.RETRY else StopSignalRetry.Result.REJECTED
                } catch (_: SSLException) {
                    StopSignalRetry.Result.REJECTED // Don't retry TLS failures or switch to another transport.
                } catch (_: IOException) {
                    StopSignalRetry.Result.RETRY
                }
            }
        } finally {
            nativeTokens.remove(sessionId)
        }
    }

    fun registerRecording(id: String, deck: Boolean = true, a01: Boolean = false): String {
        val body = JSONObject().put("id", id).put("deck", deck)
        if (a01) body.put("facecamSource", "a01")
        val token = post("/api/live/recording/start", body, 2_000, 2_500).optString("nativeToken")
        require(SESSION_ID.matches(token)) { "Credencial do gravador ausente" }
        return token
    }

    fun recordingHeartbeat(id: String, token: String, frame: String? = null, result: String? = null, facecamOff: Boolean = false): JSONObject {
        val payload = JSONObject().put("id", id).put("nativeToken", token)
        if (frame != null) payload.put("frame", frame)
        if (result != null) payload.put("result", result)
        if (facecamOff) payload.put("facecamOff", true)
        return post("/api/live/recording/heartbeat", payload, 2_000, 2_500)
    }

    fun answerRecordingFacecam(id: String, token: String, reply: JSONObject): Boolean {
        val body = JSONObject().put("id", id).put("nativeToken", token)
            .put("epoch", reply.getString("epoch")).put("publisherId", reply.getString("publisherId"))
            .put("answer", reply.getJSONObject("answer"))
        return post("/api/live/recording/facecam/receiver", body, 2_000, 2_500).optBoolean("ok")
    }

    fun finishRecording(id: String, token: String, saved: Boolean): Boolean =
        StopSignalRetry.send {
            try {
                val result = recordingHeartbeat(id, token, result = if (saved) "saved" else "failed")
                if (result.optBoolean("ok")) StopSignalRetry.Result.ACKNOWLEDGED else StopSignalRetry.Result.RETRY
            } catch (error: ApiException) {
                if (StopSignalRetry.isTransientHttp(error.status)) StopSignalRetry.Result.RETRY else StopSignalRetry.Result.REJECTED
            } catch (_: SSLException) {
                StopSignalRetry.Result.REJECTED
            } catch (_: IOException) {
                StopSignalRetry.Result.RETRY
            }
        }

    private fun post(path: String, body: JSONObject, connectMs: Int = 20_000, readMs: Int = 45_000): JSONObject {
        val conn = (URL(base + path).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = connectMs
            readTimeout = readMs // defaults cover Render waking up on the free plan
            doOutput = true
            useCaches = false
            instanceFollowRedirects = false // cookie de sessão nunca vai para outro host
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("X-BLS-Native", "1")
            CookieManager.getInstance().getCookie(base)?.let { setRequestProperty("Cookie", it) }
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = conn.responseCode
            val text = (if (status in 200..299) conn.inputStream else conn.errorStream)?.use { readCapped(it) }.orEmpty()
            val json = runCatching { JSONObject(text) }.getOrDefault(JSONObject())
            if (status !in 200..299) {
                val code = json.optString("error").ifEmpty { "http_$status" }.take(64)
                val msg = json.optString("message").ifEmpty { "HTTP $status" }.take(300)
                throw ApiException(status, code, msg)
            }
            return json
        } finally {
            conn.disconnect()
        }
    }

    /** Resposta maior que 64 KB não é deste contrato: corta (protege a RAM em aparelho de 1 GB). */
    private fun readCapped(input: InputStream): String {
        val buf = ByteArray(8 * 1024)
        val out = java.io.ByteArrayOutputStream()
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            if (out.size() + n > MAX_RESPONSE_BYTES) throw ApiException(502, "bad_response", "Resposta grande demais do servidor")
            out.write(buf, 0, n)
        }
        return out.toString("UTF-8")
    }

    companion object {
        const val STUDIO_HOST = "bob-lost-studio.onrender.com"
        private const val MAX_RESPONSE_BYTES = 64 * 1024
        private val SESSION_ID = Regex("^[A-Za-z0-9_-]{8,64}$")

        fun requireAllowed(url: String) {
            val u = runCatching { URL(url) }.getOrNull() ?: throw IllegalArgumentException("URL inválida")
            require(u.protocol == "https" && u.host == STUDIO_HOST && (u.port == -1 || u.port == 443) &&
                u.userInfo == null && u.query == null && u.ref == null && (u.path.isEmpty() || u.path == "/")) {
                "Servidor da live não permitido"
            }
        }
    }
}
