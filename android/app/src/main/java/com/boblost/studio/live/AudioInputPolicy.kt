package com.boblost.studio.live

internal object AudioInputPolicy {
    data class Candidate(val id: Int, val priority: Int)

    /** Candidates are sorted USB, P2, Bluetooth, internal by the Android inventory. */
    fun choose(candidates: List<Candidate>, requested: Int?, prefer: Boolean, externalOnly: Boolean, legacy: Boolean): Int? {
        val explicit = candidates.firstOrNull { it.id == requested }
        val wired = candidates.firstOrNull { it.priority <= 1 }
        return when {
            legacy -> explicit?.takeIf { it.priority <= 1 && !prefer }?.id ?: wired?.id
            prefer -> wired?.id ?: explicit?.takeIf { it.priority < 3 }?.id
            explicit != null -> explicit.id
            externalOnly -> wired?.id
            else -> candidates.firstOrNull { it.priority == 3 }?.id
        }
    }

    /** A clip can keep recording silence until hot-plug. A live must not start silently by surprise. */
    fun blockStart(recording: Boolean, usesMic: Boolean, available: Boolean): Boolean =
        !recording && usesMic && !available

    fun routeMatches(expected: Int?, before: Int?, after: Int?, current: Int?): Boolean =
        expected != null && before == expected && after == expected && current == expected

    fun mix(a: Int, b: Int): Int = (a + b).coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
}
