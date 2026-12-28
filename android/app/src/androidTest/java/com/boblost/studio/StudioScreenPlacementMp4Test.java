package com.boblost.studio;

import static org.junit.Assert.*;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.view.accessibility.AccessibilityNodeInfo;
import android.content.Intent;
import android.accessibilityservice.AccessibilityService;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Disposable emulator only: records its own synthetic UI, no Internet or account. */
@RunWith(AndroidJUnit4.class)
public class StudioScreenPlacementMp4Test {
    @Test public void recordsActualScreenWithAsymmetricRectangle() throws Exception {
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.boblost.studio.recordingqa",app.getPackageName());
        boolean filtered="1".equals(InstrumentationRegistry.getArguments().getString("sourceFilters","0"));
        ContentResolver resolver=app.getContentResolver();
        Uri file=null;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            await(scenario,"Pronto para gravar",30_000);
            // Recognizable real screen input; not part of the HTML overlay served to the encoder.
            js(scenario,"window.__sourceFilterQA="+filtered+";document.querySelector('#source').value='screen';document.querySelector('#start').click()");
            consentProjection();
            await(scenario,"Gravando.",40_000);
            // Actual handset display, not the overlay WebView or a synthetic GL input.
            // Keep it on-screen while the real MediaProjection encoder records.
            scenario.onActivity(a->a.startActivity(new Intent().setClassName(app.getPackageName(),"com.boblost.studio.QaGreenActivity")));
            boolean displayVerified=false;
            long displayDeadline=SystemClock.elapsedRealtime()+6000;
            try{
                while(SystemClock.elapsedRealtime()<displayDeadline){
                    Bitmap display=InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
                    if(display!=null)try{
                        int px=display.getPixel(display.getWidth()/2,display.getHeight()/2);
                        android.util.Log.i("BLSRecorderQA","Real display center RGB="+Color.red(px)+","+Color.green(px)+","+Color.blue(px));
                        if(Color.green(px)>130&&Color.green(px)-Color.red(px)>65&&Color.green(px)-Color.blue(px)>65){displayVerified=true;break;}
                    }finally{display.recycle();}
                    SystemClock.sleep(350);
                }
                if(displayVerified)SystemClock.sleep(13_000);
            }finally{
                InstrumentationRegistry.getInstrumentation().getUiAutomation().performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK);
                await(scenario,"Gravando.",15_000);
                js(scenario,"document.querySelector('#stop').click()");
            }
            await(scenario,"Gravação salva",25_000);
            Uri table=MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            try(Cursor c=resolver.query(table,new String[]{"_id","is_pending","_size"},
                "relative_path=? AND _display_name LIKE ?",new String[]{"Movies/Bob Lost Studio/","Bob-Lost-%.mp4"},"_id DESC")){
                assertNotNull(c);assertTrue("MP4 absent",c.moveToFirst());
                file=ContentUris.withAppendedId(table,c.getLong(0));
                assertEquals(0,c.getInt(1));assertTrue(c.getLong(2)>4096);
            }
            assertTrue("physical emulator display is not the green test source",displayVerified);
            MediaMetadataRetriever r=new MediaMetadataRetriever();
            try{
                r.setDataSource(app,file);
                for(long sampleTime : new long[]{9_000_000L,11_000_000L}){
                Bitmap frame=r.getFrameAtTime(sampleTime,MediaMetadataRetriever.OPTION_CLOSEST);
                assertNotNull("no decoded captured picture",frame);
                try{
                    // Fixture geometry is x=25%, y=70%, w=40%, h=35%.
                    // Inspect the actual MP4 pixels, not the editor or a GL mock.
                    int greenInside=0,greenOutside=0,greenOutsideRect=0,outsideDark=0,outside=0,bottomDark=0,bottom=0,purple=0,greenTotal=0,minGreenX=frame.getWidth(),maxGreenX=0,minGreenY=frame.getHeight(),maxGreenY=0;
                    for(int y=0;y<frame.getHeight();y+=4)for(int x=0;x<frame.getWidth();x+=4){
                        int color=frame.getPixel(x,y),red=Color.red(color),g=Color.green(color),blue=Color.blue(color);
                        boolean green=filtered?blue>130&&red<45&&g<45&&blue-red>65&&blue-g>65:g>130&&g-red>65&&g-blue>65;
                        if(green){greenTotal++;minGreenX=Math.min(minGreenX,x);maxGreenX=Math.max(maxGreenX,x);minGreenY=Math.min(minGreenY,y);maxGreenY=Math.max(maxGreenY,y);}
                        float u=x/(float)frame.getWidth(),v=y/(float)frame.getHeight();
                        if(u>.07&&u<.43&&v>.55&&v<.85&&green)greenInside++;
                        if(green&&(u<.04||u>.46||v<.515||v>.885))greenOutsideRect++;
                        if(u>.60&&v<.42){outside++;if(green)greenOutside++;if(red<30&&g<30&&blue<30)outsideDark++;}
                        if(u>.6&&v>.6){bottom++;if(red<30&&g<30&&blue<30)bottomDark++;}
                        if(red>=30&&red<=66&&g>=30&&g<=66&&blue>=96&&blue<=145&&Math.abs(red-g)<=10&&blue-red>45)purple++;
                    }
                    android.util.Log.i("BLSRecorderQA","Screen geometry pixels at "+sampleTime+" greenTotal="+greenTotal+" bbox="+minGreenX+","+minGreenY+"-"+maxGreenX+","+maxGreenY+" greenInside="+greenInside+" greenOutside="+greenOutside+" darkOutside="+outsideDark+"/"+outside+" bottomDark="+bottomDark+"/"+bottom+" overlay="+purple+" dimensions="+frame.getWidth()+"x"+frame.getHeight());
                    assertTrue("real source color missing inside the authored rectangle",greenInside>=20);
                    assertTrue("screen source escaped rectangle",greenOutside<=2&&greenOutsideRect<=2);
                    assertTrue("black margin missing",(float)outsideDark/outside>.9&&(float)bottomDark/bottom>.9);
                    assertTrue("overlay not composited over screen",purple>=16);
                }finally{frame.recycle();}
                }
            }finally{r.release();}
        }finally{if(file!=null)resolver.delete(file,null,null);}
    }
    private void consentProjection() throws Exception {
        long deadline=SystemClock.elapsedRealtime()+20_000;
        while(SystemClock.elapsedRealtime()<deadline){
            AccessibilityNodeInfo root=InstrumentationRegistry.getInstrumentation().getUiAutomation().getRootInActiveWindow();
            if(root!=null&&clickConsent(root))return;
            SystemClock.sleep(300);
        }
        fail("Android MediaProjection consent dialog did not expose a Start now control.");
    }
    private boolean clickConsent(AccessibilityNodeInfo node){
        if(node==null)return false;
        CharSequence t=node.getText();
        String text=t==null?"":t.toString().trim();
        if(node.isEnabled()&&node.isClickable()&&(text.equalsIgnoreCase("Start now")||text.equalsIgnoreCase("Start recording")||text.equalsIgnoreCase("Iniciar agora")))return node.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        for(int i=0;i<node.getChildCount();i++)if(clickConsent(node.getChild(i)))return true;
        return false;
    }
    private void await(ActivityScenario<MainActivity> scenario,String expected,long max)throws Exception{
        long deadline=SystemClock.elapsedRealtime()+max;String latest="";
        do{latest=js(scenario,"document.querySelector('#status')?.textContent ?? ''");if(latest.contains(expected))return;SystemClock.sleep(320);}while(SystemClock.elapsedRealtime()<deadline);
        fail("Waiting for "+expected+"; last status: "+latest);
    }
    private String js(ActivityScenario<MainActivity> scenario,String code)throws Exception{
        CountDownLatch latch=new CountDownLatch(1);AtomicReference<String> result=new AtomicReference<>("");
        scenario.onActivity(a->a.getBridge().getWebView().evaluateJavascript(code,x->{result.set(x);latch.countDown();}));
        assertTrue(latch.await(5,TimeUnit.SECONDS));return result.get();
    }
}
