package com.boblost.studio.live;

import java.util.function.Supplier;

/** Retransmits only an already completed local stop, never a start or a media operation. */
final class StopSignalRetry {
    enum Result { ACKNOWLEDGED, RETRY, REJECTED }

    @FunctionalInterface
    interface Delay { void sleep(long milliseconds) throws InterruptedException; }

    private static final long[] BACKOFF_MS = {1_000, 3_000};

    static boolean send(Supplier<Result> request) {
        return send(request, Thread::sleep);
    }

    static boolean send(Supplier<Result> request, Delay delay) {
        for (int i = 0; i <= BACKOFF_MS.length; i++) {
            if (Thread.currentThread().isInterrupted()) return false;
            Result result = request.get();
            if (result != Result.RETRY) return result == Result.ACKNOWLEDGED;
            if (i < BACKOFF_MS.length) {
                try {
                    delay.sleep(BACKOFF_MS[i]);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return false;
                }
            }
        }
        return false;
    }

    static boolean isTransientHttp(int status) {
        return status == 408 || status == 425 || status == 429 || (status >= 500 && status <= 599);
    }

    private StopSignalRetry() {}
}
