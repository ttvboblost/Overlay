package com.boblost.studio.live

import java.net.URI

/** One configurable RTMPS destination, not restricted to a particular provider. */
internal fun isSecureLiveIngest(value: String): Boolean {
    if (value.length > 2048 || !value.startsWith("rtmps://")) return false
    val uri = runCatching { URI(value) }.getOrNull() ?: return false
    return uri.scheme == "rtmps" && !uri.host.isNullOrEmpty() &&
        (uri.port == -1 || uri.port in 1..65535) &&
        uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null &&
        !uri.rawPath.isNullOrEmpty() && uri.rawPath.length > 1
}
