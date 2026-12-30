package com.boblost.studio.live

import android.media.AudioDeviceInfo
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


    @Test fun classifiesExternalInterfacesWithoutBrandOrProductName() {
        val usbTypes = listOf(AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY)
        for (type in usbTypes) {
            val kind = checkNotNull(AudioInputPolicy.kind(type, true))
            assertEquals(0, kind.priority)
            assertEquals("V8 (USB)", kind.label("V8"))
            assertEquals("Scarlett 2i2 (USB)", kind.label("Scarlett 2i2"))
            assertEquals("Interface de áudio (USB)", kind.label(null))
        }
        for (type in listOf(AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_LINE_ANALOG,
                AudioDeviceInfo.TYPE_LINE_DIGITAL, AudioDeviceInfo.TYPE_DOCK, AudioDeviceInfo.TYPE_DOCK_ANALOG)) {
            val kind = checkNotNull(AudioInputPolicy.kind(type, true))
            assertEquals(1, kind.priority)
            assertFalse(kind.label(null).contains("V8"))
        }
        assertEquals(2, AudioInputPolicy.kind(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, true)?.priority)
        assertEquals(2, AudioInputPolicy.kind(AudioDeviceInfo.TYPE_BLE_HEADSET, true)?.priority)
        assertEquals(AudioInputPolicy.INTERNAL, AudioInputPolicy.kind(AudioDeviceInfo.TYPE_BUILTIN_MIC, true)?.priority)
        assertEquals(null, AudioInputPolicy.kind(AudioDeviceInfo.TYPE_USB_DEVICE, false))
        assertEquals(null, AudioInputPolicy.kind(AudioDeviceInfo.TYPE_REMOTE_SUBMIX, true))
        assertEquals(null, AudioInputPolicy.kind(AudioDeviceInfo.TYPE_TELEPHONY, true))
    }

    @Test fun manualSelectionWinsAndNeverFallsBackToAnotherInterface() {
        val entries = listOf(AudioInputPolicy.Candidate(10, 0), AudioInputPolicy.Candidate(20, 0),
            AudioInputPolicy.Candidate(30, 1), AudioInputPolicy.Candidate(40, 2), AudioInputPolicy.Candidate(50, 3))
        for (legacy in listOf(false, true)) {
            assertEquals(20, AudioInputPolicy.choose(entries, 20, false, legacy))
            assertEquals(30, AudioInputPolicy.choose(entries, 30, false, legacy))
            assertEquals(null, AudioInputPolicy.choose(entries.filterNot { it.id == 20 }, 20, false, legacy))
            assertEquals(10, AudioInputPolicy.choose(entries, null, true, legacy))
        }
        assertEquals(40, AudioInputPolicy.choose(entries, 40, false, false))
        assertEquals(null, AudioInputPolicy.choose(entries, 40, false, true))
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
