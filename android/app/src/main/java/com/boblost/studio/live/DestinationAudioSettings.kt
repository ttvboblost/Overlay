package com.boblost.studio.live

import android.net.Uri

/** Configuration is per process; an Android picker is the only writer of a music URI. */
internal object DestinationAudioSettings {
    @Volatile var mode: String = "legacy"
    @Volatile var music: Uri? = null
    @Volatile var isolatedAnalog: Boolean = false
}
