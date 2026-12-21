package com.boblost.studio.live;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

public class StopSignalRetryTest {

    @Test public void temporaryFailureThenAcknowledgement() {
        AtomicInteger attempts = new AtomicInteger();
        List<Long> wait = new ArrayList<>();
        assertTrue(StopSignalRetry.send(() -> attempts.incrementAndGet() == 2
                ? StopSignalRetry.Result.ACKNOWLEDGED : StopSignalRetry.Result.RETRY, wait::add));
        assertEquals(2, attempts.get());
        assertEquals(Arrays.asList(1_000L), wait);
    }

    @Test public void totalFailureStopsAfterThreeAttempts() {
        AtomicInteger attempts = new AtomicInteger();
        List<Long> wait = new ArrayList<>();
        assertFalse(StopSignalRetry.send(() -> {
            attempts.incrementAndGet();
            return StopSignalRetry.Result.RETRY;
        }, wait::add));
        assertEquals(3, attempts.get());
        assertEquals(Arrays.asList(1_000L, 3_000L), wait);
    }

    @Test public void permanentRejectionIsNotRetried() {
        assertFalse(StopSignalRetry.send(() -> StopSignalRetry.Result.REJECTED,
                delay -> fail("permanent response must not retry")));
        for (int status : new int[]{400, 401, 403, 404, 409})
            assertFalse(StopSignalRetry.isTransientHttp(status));
        for (int status : new int[]{408, 425, 429, 500, 502, 503, 504})
            assertTrue(StopSignalRetry.isTransientHttp(status));
    }

    @Test public void interruptedThreadExitsAndRetainsInterrupt() {
        try {
            assertFalse(StopSignalRetry.send(() -> StopSignalRetry.Result.RETRY,
                    delay -> { throw new InterruptedException(); }));
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
    }
}
