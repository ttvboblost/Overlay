package com.boblost.studio.live;

import static org.junit.Assert.*;
import org.junit.Test;

public class RecordingTrackClockTest {
    @Test public void preservesGoodTimestampsAndFirstTrackOffset() {
        RecordingTrackClock video = new RecordingTrackClock();
        RecordingTrackClock audio = new RecordingTrackClock();
        assertEquals(520_000L, video.presentationTimeUs(520_000L, 3_000_000L));
        assertEquals(491_000L, audio.presentationTimeUs(491_000L, 3_030_000L));
        for (int i = 1; i <= 300; i++) {
            long delta = 33_333L * i;
            assertEquals(520_000L + delta,
                video.presentationTimeUs(520_000L + delta, 3_000_000L + delta + (i % 4) * 5_000L));
        }
    }

    @Test public void boundDoesNotGrowDuringARecordingWithWrongEncoderRate() {
        for (int mode = 1; mode <= 3; mode++) {
            RecordingTrackClock track = new RecordingTrackClock();
            long last = track.presentationTimeUs(0, 20_000_000L);
            for (int i = 1; i <= 5400; i++) {
                long elapsed = 33_333L * i;
                long sample = track.presentationTimeUs(elapsed * mode / 2, 20_000_000L + elapsed);
                assertTrue("non-increasing PTS", sample > last);
                assertTrue("elapsed time error keeps growing", Math.abs(sample - elapsed) <= 150_000L);
                last = sample;
            }
        }
    }

    @Test public void handlesAnEncoderTimestampResetWithoutRewinding() {
        RecordingTrackClock clock = new RecordingTrackClock();
        long start = clock.presentationTimeUs(100_000L, 1_000_000L);
        long normal = clock.presentationTimeUs(700_000L, 1_600_000L);
        long reset = clock.presentationTimeUs(20_000L, 1_650_000L);
        assertTrue(start < normal && reset - normal >= 1_000L);
        assertTrue(Math.abs(750_000L - reset) <= 150_000L);
    }
}
