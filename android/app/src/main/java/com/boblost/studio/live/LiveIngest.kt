package com.boblost.studio.live

import java.net.URI

internal const val MAX_LIVE_OUTPUTS = 20 // All 16 saved profiles and the four built-in destinations.
private val savedTarget = Regex("rtmp:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}",RegexOption.IGNORE_CASE)
internal fun validOutputTargets(targets: List<String>): Boolean =
    targets.size in 2..MAX_LIVE_OUTPUTS && targets.distinct().size == targets.size &&
        targets.all { it in setOf("youtube","twitch","kick","custom") || (it.startsWith("rtmp:") && savedTarget.matches(it)) }

internal fun isValidSelectedIngests(targets: List<String>, values: Map<String,String>, allowPlain: Boolean): Boolean =
    validOutputTargets(targets) && values.keys == targets.toSet() && values.values.distinct().size == values.size &&
        values.all { (id, url) -> isValidLiveIngest(url, allowPlain && id != "youtube" && id != "twitch") }

/** Opt in only for the existing, known direct Twitch endpoints. A relay always receives clean AAC. */
internal fun isDirectTwitchVodIngest(value: String): Boolean {
    if (!isValidLiveIngest(value)) return false
    val uri = URI(value)
    return uri.host.lowercase(java.util.Locale.ROOT) in setOf("live.twitch.tv","ingest.global-contribute.live-video.net") &&
        uri.port in setOf(-1,443) && uri.rawPath.startsWith("/app/")
}

/** RTMPS by default; cleartext only for an explicitly confirmed manual destination. */
internal fun isValidLiveIngest(value: String, allowPlainRtmp: Boolean = false): Boolean {
    if (value.length > 2048) return false
    val uri = runCatching { URI(value) }.getOrNull() ?: return false
    return (uri.scheme == "rtmps" && value.startsWith("rtmps://") ||
        allowPlainRtmp && uri.scheme == "rtmp" && value.startsWith("rtmp://")) && !uri.host.isNullOrEmpty() &&
        (uri.port == -1 || uri.port in 1..65535) &&
        uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null &&
        !uri.rawPath.isNullOrEmpty() && uri.rawPath.length > 1
}

internal fun isValidDualLiveIngests(values: Map<String, String>): Boolean =
    values.keys == setOf("youtube", "twitch") && values.values.all { isValidLiveIngest(it) }
