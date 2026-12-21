package com.boblost.studio.live

import java.net.URI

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
