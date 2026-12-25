package com.boblost.studio.live;

/** Bounds a local MP4 track's timestamp drift without replacing ordinary encoder timestamps. */
final class RecordingTrackClock {
    // A little room for buffering, codec startup, and normal scheduling jitter.
    private static final long MAX_DRIFT_US = 150_000L;
    // One millisecond survives conversion to the MP4 video track's timescale.
    private static final long MIN_FRAME_STEP_US = 1_000L;
    private static final long UNSET = Long.MIN_VALUE;
    private long originPtsUs = UNSET;
    private long originClockUs;
    private long previousUs;

    long presentationTimeUs(long ptsUs, long nowUs) {
        if (originPtsUs == UNSET) {
            originPtsUs = ptsUs;
            originClockUs = nowUs;
            return previousUs = ptsUs;
        }
        long expected = originPtsUs + Math.max(0, nowUs - originClockUs);
        long bounded = Math.max(expected - MAX_DRIFT_US, Math.min(expected + MAX_DRIFT_US, ptsUs));
        return previousUs = Math.max(previousUs + MIN_FRAME_STEP_US, bounded);
    }
}
