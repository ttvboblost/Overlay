package com.boblost.studio.live

/** Enhanced RTMP v2 audio body for Twitch's secondary AAC track. Not a transport by itself. */
internal object TwitchVodAacPacket {
    fun sequenceStart(audioSpecificConfig: ByteArray): ByteArray = payload(0, audioSpecificConfig)
    fun accessUnit(aac: ByteArray): ByteArray = payload(1, aac)

    private fun payload(packetType: Int, data: ByteArray): ByteArray {
        require(data.isNotEmpty() && data.size <= 0xff_ffff - 7)
        // ExHeader, Multitrack / OneTrack, AAC FourCC, track ID 1 (secondary track).
        return byteArrayOf(0x95.toByte(), packetType.toByte(), 0x6d, 0x70, 0x34, 0x61, 1) + data
    }
}
