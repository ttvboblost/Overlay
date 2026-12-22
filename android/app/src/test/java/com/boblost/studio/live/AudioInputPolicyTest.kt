package com.boblost.studio.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioInputPolicyTest {
    @Test fun separateV8ModesOnlyAskForProjectionWhenCapturingGame() {
        assertTrue(LiveConfig.isWiredMixer(LiveConfig.AUDIO_V8))
        assertTrue(LiveConfig.isWiredMixer(LiveConfig.AUDIO_V8_MIX))
        assertFalse(LiveConfig.isWiredMixer(LiveConfig.AUDIO_MIX))
        assertFalse(LiveConfig.needsPlayback(LiveConfig.AUDIO_V8))
        assertTrue(LiveConfig.needsPlayback(LiveConfig.AUDIO_V8_MIX))
        assertTrue(LiveConfig.needsPlayback(LiveConfig.AUDIO_MIX))
    }

    @Test fun mixedPcmSaturatesWithoutWrappingAndPreservesGameWhenMicIsMuted() {
        assertEquals(32767, AudioInputPolicy.mix(30000, 30000))
        assertEquals(-32768, AudioInputPolicy.mix(-30000, -30000))
        assertEquals(-6000, AudioInputPolicy.mix(0, -6000))
        assertEquals(1000, AudioInputPolicy.mix(3000, -2000))
    }

    private val devices = (0..3).map { AudioInputPolicy.Candidate(it + 10, it) }

    @Test fun externalPrioritySelectsUsbThenP2AndNeverInternalOrSco() {
        fun choose(entries: List<AudioInputPolicy.Candidate>) = AudioInputPolicy.choose(entries, null, true, false)
        assertEquals(10, choose(devices))
        assertEquals(11, choose(devices.drop(1)))
        assertEquals(null, choose(devices.drop(2)))
    }

    @Test fun bluetoothRequiresExplicitSelectionAndRemovalDoesNotEnableInternal() {
        assertEquals(12, AudioInputPolicy.choose(devices, 12, false, false))
        assertEquals(null, AudioInputPolicy.choose(devices.takeLast(1), 12, false, false))
        assertEquals(null, AudioInputPolicy.choose(devices, 13, false, false))
        assertEquals(null, AudioInputPolicy.choose(devices, null, false, false))
    }

    @Test fun onlyNativeConfirmationMaySelectInternalAndLegacyP2IsUnaffected() {
        assertEquals(13, AudioInputPolicy.choose(devices, null, true, false, confirmedInternal = 13))
        assertEquals(11, AudioInputPolicy.choose(devices.drop(1), null, true, true, confirmedInternal = 13))
        assertEquals(10, AudioInputPolicy.choose(devices.dropLast(1), null, true, false, confirmedInternal = 13))
        assertEquals(null, AudioInputPolicy.choose(devices.takeLast(1), 13, true, false))
        assertEquals(null, AudioInputPolicy.choose(devices.takeLast(1), null, false, false))
        assertEquals(10, AudioInputPolicy.choose(devices, null, true, false, confirmedInternal = 10))
    }

    @Test fun changedOrUnconfirmedRoutesAreRejected() {
        assertTrue(AudioInputPolicy.routeMatches(1, 1, 1, 1))
        assertFalse(AudioInputPolicy.routeMatches(1, null, 1, 1))
        assertFalse(AudioInputPolicy.routeMatches(1, 1, 2, 1))
        assertFalse(AudioInputPolicy.routeMatches(1, 1, 1, 2))
        assertFalse(AudioInputPolicy.routeMatches(null, null, null, null))
    }
    @Test fun missingExternalDoesNotBlockRecordingButIsExplicitBeforeLive() {
        assertFalse(AudioInputPolicy.blockStart(recording = true, usesMic = true, available = false))
        assertTrue(AudioInputPolicy.blockStart(recording = false, usesMic = true, available = false))
        assertFalse(AudioInputPolicy.blockStart(recording = false, usesMic = true, available = true))
        assertFalse(AudioInputPolicy.blockStart(recording = false, usesMic = false, available = false))
    }
}
