package com.boblost.studio.live

import android.media.AudioDeviceInfo

internal object AudioInputPolicy {
    data class Candidate(val id: Int, val priority: Int)

    data class Kind(val connection: String, val priority: Int, val fallbackLabel: String) {
        fun label(productName: String?) = productName?.takeIf { it.isNotBlank() }
            ?.let { "$it ($connection)" } ?: fallbackLabel
    }

    /** Only real input devices exposed by Android, independent of manufacturer/model. */
    fun kind(type: Int, isSource: Boolean): Kind? {
        if (!isSource) return null
        return when (type) {
            AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY ->
                Kind("USB", 0, "Interface de áudio (USB)")
            AudioDeviceInfo.TYPE_WIRED_HEADSET -> Kind("P2", 1, "Entrada de áudio / headset (P2)")
            AudioDeviceInfo.TYPE_LINE_ANALOG -> Kind("Linha analógica", 1, "Entrada de linha analógica")
            AudioDeviceInfo.TYPE_LINE_DIGITAL -> Kind("Linha digital", 1, "Entrada de linha digital")
            AudioDeviceInfo.TYPE_DOCK, AudioDeviceInfo.TYPE_DOCK_ANALOG -> Kind("Dock", 1, "Interface de áudio (dock)")
            AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLUETOOTH_SCO ->
                Kind("Bluetooth", 2, "Entrada de áudio (Bluetooth)")
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> Kind("Interno", INTERNAL, "Microfone interno")
            else -> null // No outputs, calls, virtual/submix or tuner inputs.
        }
    }

    /** Candidates are sorted USB, wired line/headset/dock, Bluetooth, internal. */
    fun isExternal(priority: Int): Boolean = priority in 0..2

    const val INTERNAL = 3

    fun choose(candidates: List<Candidate>, requested: Int?, prefer: Boolean, legacy: Boolean, confirmedInternal: Int? = null): Int? {
        // Only a native, explicit confirmation can select a detected internal mic.
        if (!legacy && confirmedInternal != null && candidates.any { it.id == confirmedInternal && it.priority == INTERNAL })
            return confirmedInternal
        // External auto selection and hot-plug must never select the internal microphone.
        val explicit = candidates.firstOrNull { it.id == requested && isExternal(it.priority) }
        val wired = candidates.firstOrNull { it.priority in 0..1 }
        return when {
            legacy -> if (prefer) wired?.id else explicit?.takeIf { it.priority <= 1 }?.id
            prefer -> wired?.id ?: explicit?.id
            else -> explicit?.id
        }
    }

    /** A clip can keep recording silence until hot-plug. A live must not start silently by surprise. */
    fun blockStart(recording: Boolean, usesMic: Boolean, available: Boolean): Boolean =
        !recording && usesMic && !available

    fun routeMatches(expected: Int?, before: Int?, after: Int?, current: Int?): Boolean =
        expected != null && before == expected && after == expected && current == expected

    fun mix(a: Int, b: Int): Int = (a + b).coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
}
