package com.boblost.studio;

import static org.junit.Assert.*;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.MediaStore;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class StudioLocalMp4Test {
    @Test public void recordsAndPublishesDecodableLocalMp4() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.boblost.studio.recordingqa", app.getPackageName());
        ContentResolver resolver = app.getContentResolver();
        Uri file = null;
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            await(scenario, "Pronto para gravar", 30_000);
            js(scenario, "document.querySelector('#start').click()");
            await(scenario, "Gravando.", 35_000);
            long startMs=SystemClock.elapsedRealtime();
            SystemClock.sleep(25_000);
            long actualMs=SystemClock.elapsedRealtime()-startMs;
            js(scenario, "document.querySelector('#stop').click()");
            await(scenario, "Gravação salva", 15_000);
            Uri table = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            try (Cursor found = resolver.query(table, new String[]{"_id", "is_pending", "_size", "mime_type"},
                "relative_path=? AND _display_name LIKE ?", new String[]{"Movies/Bob Lost Studio/", "Bob-Lost-%.mp4"}, "_id DESC")) {
                assertNotNull(found);
                assertTrue("MP4 absent from the app's Gallery collection", found.moveToFirst());
                file = ContentUris.withAppendedId(table, found.getLong(0));
                assertEquals("file still pending", 0, found.getInt(1));
                assertTrue("file is empty", found.getLong(2) > 4096);
                assertEquals("video/mp4", found.getString(3));
            }
            try (android.os.ParcelFileDescriptor fd = resolver.openFileDescriptor(file, "r")) {
                assertNotNull(fd);
                MediaExtractor extractor = new MediaExtractor();
                try {
                    extractor.setDataSource(fd.getFileDescriptor());
                    long audioDurationUs = 0L, videoDurationUs = 0L;
                    for (int i=0;i<extractor.getTrackCount();i++) {
                        String mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
                        if ("audio/mp4a-latm".equals(mime) || "video/avc".equals(mime)) {
                            extractor.selectTrack(i);
                            extractor.seekTo(0, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
                            assertTrue("track without packets: "+mime, extractor.getSampleSize() > 0);
                            long first = extractor.getSampleTime(), last = first;
                            while (extractor.advance()) {
                                long pts = extractor.getSampleTime();
                                assertTrue("track time moved backwards: "+mime, pts > last);
                                last = pts;
                            }
                            extractor.unselectTrack(i);
                            if ("audio/mp4a-latm".equals(mime)) audioDurationUs = last - first;
                            else videoDurationUs = last - first;
                        }
                    }
                    assertTrue("expected H.264 and AAC tracks", audioDurationUs > 0L && videoDurationUs > 0L);
                    assertTrue("tracks diverged: video="+videoDurationUs+" audio="+audioDurationUs,
                        Math.abs(audioDurationUs - videoDurationUs) < 800_000L);
                    long expectedUs=actualMs*1000L;
                    assertTrue("video not real time: "+videoDurationUs+" expected "+expectedUs,
                        Math.abs(videoDurationUs - expectedUs) < 1_500_000L);
                    assertTrue("audio not real time: "+audioDurationUs+" expected "+expectedUs,
                        Math.abs(audioDurationUs - expectedUs) < 1_500_000L);
                } finally { extractor.release(); }
            }
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(app, file);
                long duration = Long.parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                assertTrue("unexpected MP4 duration: " + duration, duration >= 23_000 && duration < 29_000);
                Bitmap frame = retriever.getFrameAtTime(2_000_000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                assertNotNull("video frame could not decode", frame);
                try {
                    int marked = 0;
                    for(int y=0;y<frame.getHeight();y+=4) for(int x=0;x<frame.getWidth();x+=4) {
                        int px=frame.getPixel(x,y);
                        int red=Color.red(px),green=Color.green(px),blue=Color.blue(px);
                        if(red>=30 && red<=66 && green>=30 && green<=66 && blue>=96 && blue<=145 &&
                           Math.abs(red-green)<=10 && blue-red>45) marked++;
                    }
                    assertTrue("synthetic purple overlay was not composited", marked>=16);
                } finally { frame.recycle(); }
            } finally { retriever.release(); }
        } finally {
            if(file!=null) resolver.delete(file,null,null);
        }
    }

    private void await(ActivityScenario<MainActivity> scenario, String expected, long max) throws Exception {
        long deadline=SystemClock.elapsedRealtime()+max;
        String latest="";
        do {
            latest=js(scenario,"document.querySelector('#status')?.textContent ?? ''");
            if(latest.contains(expected))return;
            SystemClock.sleep(320);
        }while(SystemClock.elapsedRealtime()<deadline);
        fail("Waiting for " + expected + "; last status: " + latest);
    }

    private String js(ActivityScenario<MainActivity> scenario, String command) throws Exception {
        CountDownLatch done=new CountDownLatch(1);
        AtomicReference<String> result=new AtomicReference<>("");
        scenario.onActivity(a->a.getBridge().getWebView().evaluateJavascript(command, value->{result.set(value);done.countDown();}));
        assertTrue("WebView callback timed out",done.await(5,TimeUnit.SECONDS));
        return result.get();
    }
}
