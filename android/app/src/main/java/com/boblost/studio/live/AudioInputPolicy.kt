package com.boblost.studio.live

internal object AudioInputPolicy {
    data class Candidate(val id: Int, val priority: Int)

    /** Candidates are sorted USB, P2, Bluetooth, internal by the Android inventory. */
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
            legacy -> explicit?.takeIf { it.priority <= 1 && !prefer }?.id ?: wired?.id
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
