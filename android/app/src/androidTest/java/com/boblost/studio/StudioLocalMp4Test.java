package com.boblost.studio;

import static org.junit.Assert.*;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.MediaExtractor;
import android.media.MediaCodec;
import com.boblost.studio.live.LiveRecordingTap;
import java.nio.ByteBuffer;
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
        boolean sourceFilters="1".equals(InstrumentationRegistry.getArguments().getString("sourceFilters","0"));
        ContentResolver resolver = app.getContentResolver();
        Uri file = null;
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            await(scenario, "Pronto para gravar", 30_000);
            js(scenario, "window.__sourceFilterQA="+sourceFilters+";document.querySelector('#start').click()");
            await(scenario, "Gravando.", 35_000);
            long startMs=SystemClock.elapsedRealtime();
            while (SystemClock.elapsedRealtime()-startMs < 25_000) {
                SystemClock.sleep(500);
                String current=js(scenario,"document.querySelector('#status')?.textContent ?? ''");
                assertTrue("recording ended before the test asked it to stop: "+current,
                    current.contains("Gravando.") || !js(scenario, "document.querySelector('#stop').disabled").equals("true"));
            }
            long actualMs=SystemClock.elapsedRealtime()-startMs;
            js(scenario, "document.querySelector('#stop').click()");
            await(scenario, "Gravação salva", 15_000);
            android.content.SharedPreferences times=app.getSharedPreferences("isolated-recording-qa", 0);
            long captureStartMs=times.getLong("RECORDING", -1L);
            long captureStopMs=times.getLong("STOPPING", -1L);
            assertTrue("missing native capture marks", captureStartMs>0L && captureStopMs>captureStartMs);
            long nativeElapsedMs=captureStopMs-captureStartMs;
            assertTrue("capture stopped early", nativeElapsedMs>=24_000L);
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
                    int videoTrack = -1, audioTrack = -1;
                    for (int i=0;i<extractor.getTrackCount();i++) {
                        String mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
                        if ("video/avc".equals(mime)) videoTrack = i;
                        if ("audio/mp4a-latm".equals(mime)) audioTrack = i;
                    }
                    assertTrue("expected H.264 and AAC tracks", videoTrack >= 0 && audioTrack >= 0);
                    // Select both before reading. Re-selecting after end-of-stream can
                    // leave an extractor cursor at EOS, even when both tracks are present.
                    extractor.selectTrack(videoTrack);
                    extractor.selectTrack(audioTrack);
                    long[] first = {-1L, -1L}, last = {-1L, -1L};
                    int[] samples = {0, 0}, duplicates = {0, 0}, reversed = {0, 0};
                    for (int track=extractor.getSampleTrackIndex(); track >= 0; track=extractor.getSampleTrackIndex()) {
                        int slot = track == videoTrack ? 0 : 1;
                        long pts = extractor.getSampleTime();
                        assertTrue("empty packet on track "+track, extractor.getSampleSize() > 0);
                        if (samples[slot] > 0) {
                            if (pts == last[slot]) duplicates[slot]++;
                            else if (pts < last[slot]) reversed[slot]++;
                        }
                        if (samples[slot]++ == 0) first[slot] = pts;
                        last[slot] = pts;
                        if (!extractor.advance()) break;
                    }
                    long videoDurationUs=last[0]-first[0], audioDurationUs=last[1]-first[1];
                    android.util.Log.i("BLSRecorderQA", "PTS us: video="+videoDurationUs+" audio="+audioDurationUs+
                        " first="+first[0]+"/"+first[1]+" last="+last[0]+"/"+last[1]+
                        " packets="+samples[0]+"/"+samples[1]+" duplicates="+duplicates[0]+"/"+duplicates[1]+
                        " reversed="+reversed[0]+"/"+reversed[1]+" UI hold ms="+actualMs+" native ms="+nativeElapsedMs);
                    assertEquals("duplicate video PTS", 0, duplicates[0]);
                    assertEquals("duplicate audio PTS", 0, duplicates[1]);
                    assertEquals("reversed video PTS", 0, reversed[0]);
                    assertEquals("reversed audio PTS", 0, reversed[1]);
                    assertTrue("insufficient MP4 samples: video="+samples[0]+" audio="+samples[1],
                        samples[0] > 100 && samples[1] > 100);
                    assertTrue("tracks diverged: video="+videoDurationUs+" audio="+audioDurationUs,
                        Math.abs(audioDurationUs - videoDurationUs) < 800_000L);
                    long expectedUs=nativeElapsedMs*1000L;
                    assertTrue("video not real time: "+videoDurationUs+" expected "+expectedUs,
                        Math.abs(videoDurationUs - expectedUs) < 1_500_000L);
                    assertTrue("audio not real time: "+audioDurationUs+" expected "+expectedUs,
                        Math.abs(audioDurationUs - expectedUs) < 1_500_000L);
                } finally { extractor.release(); }
            }
            verifyRepeatedLiveMux(app, file);
            android.util.Log.i("BLSRecorderQA", "Live recording tap: two MP4s with decodable video and audio");
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(app, file);
                long duration = Long.parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                assertTrue("unexpected MP4 duration: " + duration, duration >= 23_000 && Math.abs(duration - nativeElapsedMs) < 3_000);
                Bitmap frame = retriever.getFrameAtTime(2_000_000, MediaMetadataRetriever.OPTION_CLOSEST);
                assertNotNull("video frame could not decode", frame);
                try {
                    int marked = 0, monochrome=0, backgroundPixels=0, bright=0;
                    for(int y=0;y<frame.getHeight();y+=4) for(int x=0;x<frame.getWidth();x+=4) {
                        int px=frame.getPixel(x,y);
                        int red=Color.red(px),green=Color.green(px),blue=Color.blue(px);
                        if(x>frame.getWidth()*.22 && y>frame.getHeight()*.2){
                            backgroundPixels++;
                            if(Math.max(red,Math.max(green,blue))-Math.min(red,Math.min(green,blue))<=8)monochrome++;
                            if(red+green+blue>90)bright++;
                        }
                        if(red>=30 && red<=66 && green>=30 && green<=66 && blue>=96 && blue<=145 &&
                           Math.abs(red-green)<=10 && blue-red>45) marked++;
                    }
                    android.util.Log.i("BLSRecorderQA", "Camera MP4 overlay marker at 2s="+marked+" dimensions="+frame.getWidth()+"x"+frame.getHeight());
                    if (marked<16) {
                        for (long time : new long[]{10_000_000L, 20_000_000L}) {
                            Bitmap diagnostic=retriever.getFrameAtTime(time,MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                            if(diagnostic==null)continue;
                            try {
                                int purple=0, nonBlack=0;
                                java.util.Map<Integer,Integer> colors=new java.util.HashMap<>();
                                for(int y=0;y<diagnostic.getHeight();y+=8)for(int x=0;x<diagnostic.getWidth();x+=8){
                                    int pixel=diagnostic.getPixel(x,y),r=Color.red(pixel),g=Color.green(pixel),b=Color.blue(pixel);
                                    if(r>=30&&r<=66&&g>=30&&g<=66&&b>=96&&b<=145&&Math.abs(r-g)<=10&&b-r>45)purple++;
                                    if(r+g+b>90)nonBlack++;
                                    int bucket=(r/16)*256+(g/16)*16+b/16;
                                    colors.put(bucket,colors.getOrDefault(bucket,0)+1);
                                }
                                android.util.Log.i("BLSRecorderQA","Diagnostic frame "+time+" purple="+purple+" nonBlack="+nonBlack+" commonRGB16="+colors.entrySet().stream().sorted((a,b)->Integer.compare(b.getValue(),a.getValue())).limit(6).collect(java.util.stream.Collectors.toList()));
                            } finally { diagnostic.recycle(); }
                        }
                    }
                    assertTrue("synthetic purple overlay was not composited", marked>=16);
                    if(sourceFilters){
                        android.util.Log.i("BLSRecorderQA","Camera-only filter gray="+monochrome+"/"+backgroundPixels+" nonBlack="+bright+" purple="+marked);
                        assertTrue("camera source missing",bright>backgroundPixels*.1);
                        assertTrue("camera source was not monochrome",monochrome>backgroundPixels*.95);
                    }
                } finally { frame.recycle(); }
            } finally { retriever.release(); }
        } finally {
            if(file!=null) resolver.delete(file,null,null);
        }
    }

    // Feed the exact compressed packets of the real Android recording through
    // the live tap, without a second encoder, network, credentials or destination.
    private void verifyRepeatedLiveMux(Context app, Uri input) throws Exception {
        ContentResolver resolver=app.getContentResolver();
        Uri table=MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        LiveRecordingTap tap=new LiveRecordingTap(app, () -> kotlin.Unit.INSTANCE);
        for(int pass=0;pass<2;pass++) {
            Uri output=null;
            MediaExtractor e=new MediaExtractor();
            try(android.os.ParcelFileDescriptor fd=resolver.openFileDescriptor(input,"r")) {
                assertNotNull(fd);
                e.setDataSource(fd.getFileDescriptor());
                int vi=-1,ai=-1;
                for(int idx=0;idx<e.getTrackCount();idx++) {
                    MediaFormat f=e.getTrackFormat(idx);
                    if("video/avc".equals(f.getString(MediaFormat.KEY_MIME))) { vi=idx; tap.setVideoFormat(f); }
                    if("audio/mp4a-latm".equals(f.getString(MediaFormat.KEY_MIME))) { ai=idx; tap.setAudioFormat(f); }
                }
                assertTrue(vi>=0&&ai>=0);
                e.selectTrack(vi); e.selectTrack(ai);
                assertTrue("could not start pass "+pass,tap.start());
                assertFalse("tap must not start or stop RootEncoder record mode",tap.isRecording());
                ByteBuffer bytes=ByteBuffer.allocateDirect(2*1024*1024);
                MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
                long origin=e.getSampleTime();
                while(e.getSampleTrackIndex()>=0 && e.getSampleTime()-origin<3_000_000) {
                    bytes.clear();
                    int size=e.readSampleData(bytes,0);
                    assertTrue(size>0);
                    boolean video=e.getSampleTrackIndex()==vi;
                    int flags=video&&(e.getSampleFlags()&MediaExtractor.SAMPLE_FLAG_SYNC)!=0
                        ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                    info.set(0,size,60_000_000L+e.getSampleTime(),flags);
                    if(video)tap.recordVideo(bytes,info); else tap.recordAudio(bytes,info);
                    e.advance();
                    SystemClock.sleep(12);
                }
                assertTrue(tap.finish());
                long deadline=SystemClock.elapsedRealtime()+10_000;
                while("saving".equals(tap.getState()) && SystemClock.elapsedRealtime()<deadline) SystemClock.sleep(80);
                assertEquals("saved",tap.getState());
                try(Cursor rows=resolver.query(table,new String[]{"_id","is_pending"},"relative_path=? AND _id<>?",
                    new String[]{"Movies/Bob Lost Studio/",input.getLastPathSegment()},"_id DESC")) {
                    assertNotNull(rows); assertTrue(rows.moveToFirst());
                    output=ContentUris.withAppendedId(table,rows.getLong(0));
                    assertEquals(0,rows.getInt(1));
                }
                MediaMetadataRetriever result=new MediaMetadataRetriever();
                try {
                    result.setDataSource(app,output);
                    assertEquals("yes",result.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
                    long duration=Long.parseLong(result.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                    assertTrue("nonrelative or wrong MP4 duration "+duration,duration>2_000&&duration<4_000);
                    Bitmap first=result.getFrameAtTime(0,MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    assertNotNull("no decodable first picture",first);
                    first.recycle();
                } finally { result.release(); }
            } finally {
                tap.finish();
                e.release();
                if(output!=null)resolver.delete(output,null,null);
            }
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
