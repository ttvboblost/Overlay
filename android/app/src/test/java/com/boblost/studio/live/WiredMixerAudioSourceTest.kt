package com.boblost.studio.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WiredMixerAudioSourceTest {
    @Test fun separateV8ModesOnlyAskForProjectionWhenCapturingGame() {
        assertTrue(LiveConfig.isWiredMixer(LiveConfig.AUDIO_V8))
        assertTrue(LiveConfig.isWiredMixer(LiveConfig.AUDIO_V8_MIX))
        assertFalse(LiveConfig.isWiredMixer(LiveConfig.AUDIO_MIX))
        assertFalse(LiveConfig.needsPlayback(LiveConfig.AUDIO_V8))
        assertTrue(LiveConfig.needsPlayback(LiveConfig.AUDIO_V8_MIX))
        assertTrue(LiveConfig.needsPlayback(LiveConfig.AUDIO_MIX))
    }

    @Test fun mixedPcmSaturatesWithoutWrappingAndPreservesGameWhenMicIsMuted() {
        assertEquals(32767, WiredMixerAudioSource.mixSample(30000, 30000))
        assertEquals(-32768, WiredMixerAudioSource.mixSample(-30000, -30000))
        assertEquals(-6000, WiredMixerAudioSource.mixSample(0, -6000))
        assertEquals(1000, WiredMixerAudioSource.mixSample(3000, -2000))
    }
}
