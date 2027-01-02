package com.boblost.studio

import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.SystemClock
import android.graphics.Bitmap
import android.graphics.Rect
import android.app.UiAutomation
import android.view.MotionEvent
import android.view.InputDevice
import android.view.accessibility.AccessibilityNodeInfo
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import androidx.lifecycle.ViewModelProvider
import androidx.media3.common.util.UnstableApi
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.*
import org.junit.Test

@UnstableApi
class EditorExportTest {
    @Test fun extractAndMixIndependentAudioWithFades(){
        val instrumentation=InstrumentationRegistry.getInstrumentation()
        val context=instrumentation.targetContext
        context.getSharedPreferences("video_draft",0).edit().clear().commit()
        fun fixture(name:String)=File(context.cacheDir,"mix-$name").also{file->
            instrumentation.context.assets.open(name).use{src->file.outputStream().use{src.copyTo(it)}}
        }
        val red=fixture("editor-red.mp4")
        val blue=fixture("editor-blue.mp4")
        val output=File(context.cacheDir,"editor-mix.mp4").apply{delete()}
        ActivityScenario.launch(VideoEditorActivity::class.java).use{scenario->
            lateinit var model:CutModel
            fun waitUntil(label:String,test:()->Boolean){
                val until=SystemClock.elapsedRealtime()+90000L
                while(!test()&&SystemClock.elapsedRealtime()<until)SystemClock.sleep(100)
                assertTrue(label,test())
            }
            scenario.onActivity{activity->model=ViewModelProvider(activity)[CutModel::class.java];model.load(Uri.fromFile(red))}
            waitUntil("video import"){!model.state.value.busy&&model.state.value.clips.size==1}
            scenario.onActivity{
                model.trim(model.state.value.clips.first().id,0,2000)
                model.extractAudio()
                val p=model.state.value.project
                assertEquals(0,p.clips.first().volume)
                assertEquals(1,p.audio.size)
                assertEquals(0,p.audio.first().audioTrack)
                model.fades(500,500);model.seek(0);model.loadAudio(Uri.fromFile(blue))
            }
            waitUntil("second audio import"){!model.state.value.busy&&model.state.value.project.audio.size==2}
            scenario.onActivity{
                assertEquals(1,model.state.value.cut!!.audioTrack)
                model.volume(50);model.fades(500,500)
                model.export(Uri.fromFile(output))
            }
            waitUntil("audio mix export"){!model.state.value.busy}
            assertEquals("Vídeo salvo.",model.state.value.note)
        }
        val probe=MediaMetadataRetriever()
        try{probe.setDataSource(output.absolutePath)
            assertEquals("yes",probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
            assertTrue(probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong() in 1900..2150)
        }finally{probe.release()}
    }
    @Test fun importPhotoTransformAndExportProjectCaptions(){
        val instrumentation=InstrumentationRegistry.getInstrumentation()
        val context=instrumentation.targetContext
        context.getSharedPreferences("video_draft",0).edit().clear().commit()
        val photo=File(context.cacheDir,"editor-still.png")
        val bitmap=Bitmap.createBitmap(320,180,Bitmap.Config.ARGB_8888)
        val canvas=android.graphics.Canvas(bitmap)
        val paint=android.graphics.Paint().apply{color=android.graphics.Color.RED}
        canvas.drawRect(0f,0f,160f,180f,paint)
        paint.color=android.graphics.Color.BLUE
        canvas.drawRect(160f,0f,320f,180f,paint)
        photo.outputStream().use{bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
        bitmap.recycle()
        val video=File(context.cacheDir,"editor-photo-video.mp4")
        instrumentation.context.assets.open("editor-input.mp4").use{input->video.outputStream().use{input.copyTo(it)}}
        val srt=File(context.cacheDir,"editor-photo.srt").apply{
            writeText(SubtitleTrack.write(listOf(Subtitle(500,1000,"Legenda manual"))))
        }
        val output=File(context.cacheDir,"editor-photo-output.mp4").apply{delete()}
        val projectSrt=File(context.cacheDir,"editor-project.srt").apply{delete()}
        ActivityScenario.launch(VideoEditorActivity::class.java).use{scenario->
            lateinit var model:CutModel
            fun waitUntil(label:String,test:()->Boolean){
                val until=SystemClock.elapsedRealtime()+90000L
                while(!test()&&SystemClock.elapsedRealtime()<until)SystemClock.sleep(100)
                assertTrue(label,test())
            }
            scenario.onActivity{activity->
                model=ViewModelProvider(activity)[CutModel::class.java];model.loadImage(Uri.fromFile(photo))
            }
            waitUntil("photo import"){!model.state.value.busy&&model.state.value.clips.size==1}
            scenario.onActivity{
                assertTrue(model.state.value.clips.first().isImage)
                model.imageDuration(2000L)
                model.visual(NleVisual(flipX=true))
            }
            waitUntil("photo preview"){model.state.value.previewReady}
            scenario.onActivity{model.load(Uri.fromFile(video))}
            waitUntil("video import"){!model.state.value.busy&&model.state.value.clips.size==2}
            scenario.onActivity{
                model.trim(model.state.value.clips.last().id,0L,2000L)
                model.importSubtitles(Uri.fromFile(srt))
            }
            waitUntil("SRT read"){!model.state.value.busy}
            scenario.onActivity{
                val p=model.state.value.project
                assertEquals(4000L,p.total)
                val cues=SubtitleTrack.project(p)
                assertEquals(listOf(Subtitle(2500,3000,"Legenda manual")),cues)
                model.saveSrt(Uri.fromFile(projectSrt),SubtitleTrack.write(cues))
            }
            waitUntil("SRT saved"){!model.state.value.busy}
            assertEquals(listOf(Subtitle(2500,3000,"Legenda manual")),SubtitleTrack.read(projectSrt.readText(),0))
            scenario.onActivity{model.seek(500);model.export(Uri.fromFile(output))}
            waitUntil("photo and video export"){!model.state.value.busy}
            assertEquals("Vídeo salvo.",model.state.value.note)
        }
        val probe=MediaMetadataRetriever()
        try{
            probe.setDataSource(output.absolutePath)
            assertTrue(probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong() in 3850..4200)
            assertEquals("yes",probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
            val frame=probe.getFrameAtTime(500000L,MediaMetadataRetriever.OPTION_CLOSEST)!!
            try{
                val left=frame.getPixel(frame.width/4,frame.height/2)
                val right=frame.getPixel(frame.width*3/4,frame.height/2)
                assertTrue("mirrored photo blue on left",android.graphics.Color.blue(left)>150&&android.graphics.Color.red(left)<50)
                assertTrue("mirrored photo red on right",android.graphics.Color.red(right)>150&&android.graphics.Color.blue(right)<50)
            }finally{frame.recycle()}
            assertNotNull(probe.getFrameAtTime(3000000L,MediaMetadataRetriever.OPTION_CLOSEST))
        }finally{probe.release()}
    }
    @Test fun exportRealTransitions(){
        val instrumentation=InstrumentationRegistry.getInstrumentation()
        val context=instrumentation.targetContext
        context.getSharedPreferences("video_draft",0).edit().clear().commit()
        fun fixture(name:String):File=File(context.cacheDir,name).also{file->
            instrumentation.context.assets.open(name).use{input->file.outputStream().use{input.copyTo(it)}}
        }
        val red=fixture("editor-red.mp4")
        val blue=fixture("editor-blue.mp4")
        val output=File(context.cacheDir,"editor-transition.mp4").apply{delete()}
        ActivityScenario.launch(VideoEditorActivity::class.java).use{scenario->
            lateinit var model:CutModel
            fun waitUntil(label:String,test:()->Boolean){
                val until=SystemClock.elapsedRealtime()+90000L
                while(!test()&&SystemClock.elapsedRealtime()<until)SystemClock.sleep(100)
                assertTrue(label,test())
            }
            scenario.onActivity{activity->model=ViewModelProvider(activity)[CutModel::class.java];model.load(Uri.fromFile(red))}
            waitUntil("red import"){!model.state.value.busy&&model.state.value.clips.size==1}
            scenario.onActivity{model.load(Uri.fromFile(blue))}
            waitUntil("blue import"){!model.state.value.busy&&model.state.value.clips.size==2}
            scenario.onActivity{
                // MP4/AAC containers can report trailing encoder padding
                // beyond the two seconds of video. Trim both actual imported
                // sources to the exact test interval instead of assuming the
                // container's reported duration is exactly 2000 ms.
                val clips=model.state.value.clips
                assertEquals(2,clips.size)
                clips.forEach { clip ->
                    assertTrue("fixture too short: ${clip.duration}",clip.duration>=2000L)
                    model.trim(clip.id,0L,2000L)
                }
                assertEquals(4000L,model.state.value.total)
                val id=clips.first().id
                model.transition(id,NleTransitionKind.DISSOLVE,800)
                assertEquals(3200L,model.state.value.total)
                model.seek(1600)
            }
            waitUntil("Transition monitor first frame"){model.state.value.previewReady}
            scenario.onActivity{model.export(Uri.fromFile(output))}
            waitUntil("Transition export completes"){!model.state.value.busy}
            assertEquals("Vídeo salvo.",model.state.value.note)
            assertTrue(output.length()>0)
        }
        val probe=MediaMetadataRetriever()
        try{
            probe.setDataSource(output.absolutePath)
            val duration=probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong()
            assertTrue("duration $duration",duration in 3050..3350)
            fun sample(us:Long):Int{
                val frame=probe.getFrameAtTime(us,MediaMetadataRetriever.OPTION_CLOSEST)!!
                return try{frame.getPixel(frame.width/2,frame.height/2)}finally{frame.recycle()}
            }
            val first=sample(500000);val blend=sample(1600000);val last=sample(2700000)
            assertTrue("red first",android.graphics.Color.red(first)>150&&android.graphics.Color.blue(first)<50)
            assertTrue("dissolve contains BOTH real source colors",android.graphics.Color.red(blend)>55&&android.graphics.Color.blue(blend)>55)
            assertTrue("blue after transition",android.graphics.Color.blue(last)>150&&android.graphics.Color.red(last)<50)
            assertEquals("yes",probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
        }finally{probe.release()}
    }
    @Test fun exportTrimmedSequence() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        context.getSharedPreferences("video_draft",0).edit().clear().commit()
        val input = File(context.cacheDir, "editor-input.mp4")
        val output = File(context.cacheDir, "editor-output.mp4")
        instrumentation.context.assets.open("editor-input.mp4").use { src ->
            input.outputStream().use { dst -> src.copyTo(dst) }
        }
        assertTrue(input.length() > 0)
        // Verify the same frame-relative renderer used by both monitor and
        // export does not exceed the composition's safe frame.
        val title=SubtitleOverlay(listOf(Subtitle(0L,2000L,"Bob Lost Studio QA")),0.62f)
        title.configure(androidx.media3.common.util.Size(320,180))
        val titleFrame=title.getBitmap(500000)
        assertTrue("Title clipped horizontally",titleFrame.width<=320*.9)
        assertTrue("Title exceeds safe height",titleFrame.height<=180*.3)
        val probe = MediaMetadataRetriever()
        try {
            probe.setDataSource(input.absolutePath)
            assertEquals("yes", probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO))
        } finally { probe.release() }
        assertFalse(output.exists())
        ActivityScenario.launch(VideoEditorActivity::class.java).use { scenario ->
            lateinit var model: CutModel
            scenario.onActivity { activity ->
                activity.requestedOrientation=ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                model = ViewModelProvider(activity)[CutModel::class.java]
                assertTrue(model.state.value.clips.isEmpty())
                model.load(Uri.fromFile(input))
            }
            fun waitForIdle() {
                val until = SystemClock.elapsedRealtime() + 90000L
                while (model.state.value.busy && SystemClock.elapsedRealtime() < until) {
                    SystemClock.sleep(100)
                }
                assertFalse(model.state.value.note, model.state.value.busy)
            }
            waitForIdle()
            assertEquals(model.state.value.note, 1, model.state.value.clips.size)
            fun waitUntil(label: String, test: () -> Boolean) {
                val until = SystemClock.elapsedRealtime() + 30000L
                while (!test() && SystemClock.elapsedRealtime() < until) SystemClock.sleep(100)
                assertTrue(label, test())
            }
            // Real Activity monitor, not just a thumbnail.
            waitUntil("Monitor did not render first video frame") { model.state.value.previewReady }
            val transport=instrumentation.uiAutomation
            tap(transport,"Reproduzir ou pausar")
            waitUntil("Play button did not advance beyond 00:00") { model.state.value.playhead >= 500 }
            tap(transport,"Reproduzir ou pausar")
            waitUntil("Pause button did not stop playback") { !model.state.value.playing }
            val paused=model.state.value.playhead
            assertTrue("Pause must occur before natural end",paused<model.state.value.total-150)
            SystemClock.sleep(350)
            assertEquals("Paused cursor must stay still",paused,model.state.value.playhead)
            tap(transport,"Reproduzir ou pausar")
            waitUntil("Play button did not resume from paused position") {
                model.state.value.playhead >= paused+150
            }
            scenario.onActivity { model.setPlaying(false); model.seek(2700) }
            waitUntil("Scrub did not preserve global target") { model.state.value.playhead == 2700L }
            scenario.onActivity {
                model.edit("trim", 1000L, 4000L)
                model.edit("split", 1500L)
                assertEquals(2, model.state.value.clips.size)
                assertEquals(3000L, model.state.value.total)
                model.undo()
                assertEquals(1, model.state.value.clips.size)
                model.redo()
                assertEquals(2, model.state.value.clips.size)
                model.export(Uri.fromFile(output))
            }
            waitForIdle()
            assertEquals("Vídeo salvo.", model.state.value.note)
            assertTrue(output.length() > 0)
            val reader = MediaMetadataRetriever()
            try {
                reader.setDataSource(output.absolutePath)
                assertEquals("yes", reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
                assertEquals("yes", reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO))
                val duration = requireNotNull(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
                assertTrue("Duration $duration ms", duration in 2750L..3250L)
                assertNotNull(reader.getFrameAtTime(2000000L, MediaMetadataRetriever.OPTION_CLOSEST))
            } finally { reader.release() }
            val multitrack = File(context.cacheDir, "editor-multitrack.mp4")
            scenario.onActivity {
                model.select(0)
                model.speed(200)
                model.volume(50)
                model.seek(0)
                model.export(Uri.fromFile(File(context.cacheDir,"editor-speed.mp4")))
            }
            waitForIdle()
            assertEquals("Vídeo salvo.",model.state.value.note)
            assertTrue(File(context.cacheDir,"editor-speed.mp4").length()>0)
            scenario.onActivity{model.seek(0);model.loadAudio(Uri.fromFile(input))}
            waitForIdle()
            assertEquals(1, model.state.value.project.audio.size)
            scenario.onActivity {
                model.seek(0)
                model.addTitle("Bob Lost Studio QA")
                assertEquals(1, model.state.value.project.titles.size)
                assertEquals(2250L, model.state.value.total)
            }
            waitUntil("Composition monitor (audio + title) did not render") { model.state.value.previewReady }
            fun capture(name:String){
                val ui=instrumentation.uiAutomation
                val monitor=bounds(ui,"Monitor de prévia")
                val timeline=bounds(ui,"Linha do tempo")
                val export=bounds(ui,"Exportar MP4")
                val density=context.resources.displayMetrics.density
                // Approved layout: every contextual tool is inside one lower
                // bar, not a floating button or an overlapped preview.
                val tools=listOf("Cortar","Áudio","Texto","Imagem","Efeitos","Mais").map{bounds(ui,"Ferramenta $it")}
                for(tool in tools){
                    assertTrue("Tools must be below timeline",tool.top>=timeline.bottom)
                    assertTrue("Tools must not overlap the monitor",!Rect.intersects(tool,monitor))
                    assertTrue("Tool touch target too narrow",tool.width()/density>=36)
                }
                tools.zipWithNext().forEach{(a,b)->assertTrue("Tool cards overlap",a.right<=b.left)}
                assertTrue("Timeline four tracks must have usable height: ${timeline.height()/density}dp in $name",timeline.height()/density>=95)
                assertTrue("Export must remain visible",export.width()/density>=30&&export.height()/density>=28)
                val until=SystemClock.elapsedRealtime()+15000
                var hasColor=false
                do{
                    val bitmap=ui.takeScreenshot()
                    assertNotNull("Screenshot",bitmap)
                    try {
                        val image=bitmap!!
                        var colorful=0;var count=0
                        for(y in monitor.top+monitor.height()/5 until monitor.bottom-monitor.height()/5 step 12){
                            for(x in monitor.left+monitor.width()/5 until monitor.right-monitor.width()/5 step 12){
                                val pixel=image.getPixel(x,y);val r=android.graphics.Color.red(pixel);val g=android.graphics.Color.green(pixel);val b=android.graphics.Color.blue(pixel)
                                if(maxOf(r,g,b)-minOf(r,g,b)>45)colorful++
                                count++
                            }
                        }
                        hasColor=count>0&&colorful>count*.12
                        if(hasColor)File(context.cacheDir,name).outputStream().use{image.compress(Bitmap.CompressFormat.PNG,100,it)}
                    }finally{bitmap?.recycle()}
                    if(!hasColor)SystemClock.sleep(300)
                }while(!hasColor&&SystemClock.elapsedRealtime()<until)
                assertTrue("Actual screenshot must contain the nonblack synthetic monitor: $name",hasColor)
            }
            scenario.onActivity{model.select(0);model.seek(500)}
            SystemClock.sleep(1000)
            capture("editor-nle-portrait.png")
            val originalTimeline=bounds(transport,"Linha do tempo").height()
            tap(transport,"Ferramenta Cortar")
            waitUntil("Collapsing contextual panel must expand the real timeline"){bounds(transport,"Linha do tempo").height()>originalTimeline}
            tap(transport,"Ferramenta Áudio")
            bounds(transport,"Importar áudio")
            tap(transport,"Ferramenta Texto")
            bounds(transport,"Adicionar texto")
            tap(transport,"Ferramenta Imagem")
            bounds(transport,"Importar foto")
            tap(transport,"Ferramenta Cortar")
            bounds(transport,"Dividir no cursor")
            // Request Play with a new seek still pending on the composition graph.
            scenario.onActivity { model.seek(400); model.setPlaying(true) }
            waitUntil("Composition playback did not advance after pending seek") {
                model.state.value.playhead in 850L..model.state.value.total
            }
            scenario.onActivity { model.setPlaying(false); model.export(Uri.fromFile(multitrack)) }
            waitForIdle()
            assertEquals("Vídeo salvo.", model.state.value.note)
            assertTrue(multitrack.length() > 0)
            val mixed = MediaMetadataRetriever()
            try {
                mixed.setDataSource(multitrack.absolutePath)
                assertEquals("yes", mixed.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
                assertEquals("yes", mixed.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO))
                val ms=requireNotNull(mixed.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
                assertTrue("Mixed duration $ms ms",ms in 2000L..2550L)
                assertNotNull(mixed.getFrameAtTime(1000000L,MediaMetadataRetriever.OPTION_CLOSEST))
            } finally { mixed.release() }
            scenario.onActivity { it.requestedOrientation=ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
            var landscape=false
            waitUntil("Editor rotates to landscape safely") {
                scenario.onActivity { landscape=it.resources.configuration.orientation==Configuration.ORIENTATION_LANDSCAPE }
                landscape
            }
            scenario.onActivity{model=ViewModelProvider(it)[CutModel::class.java];model.seek(500)}
            waitUntil("Monitor restores after rotation") { model.state.value.previewReady }
            SystemClock.sleep(2200)
            capture("editor-nle-landscape.png")
            // Compact landscape opens contextual tools on demand instead of shrinking the tracks.
            tap(transport,"Ferramenta Áudio")
            bounds(transport,"Importar áudio")
        }
    }
    // Find the real Compose accessibility node, then inject pointer events
    // through Android's input system (not direct model calls).
    private fun bounds(ui:UiAutomation,description:String):Rect {
        fun find(node:AccessibilityNodeInfo?):Rect? {
            if(node==null)return null
            if(node.contentDescription?.toString()?.startsWith(description)==true&&node.isVisibleToUser){
                val r=Rect();node.getBoundsInScreen(r)
                if(!r.isEmpty)return r
            }
            for(i in 0 until node.childCount){val found=find(node.getChild(i));if(found!=null)return found}
            return null
        }
        val until=SystemClock.elapsedRealtime()+10000
        do{find(ui.rootInActiveWindow)?.let{return it};SystemClock.sleep(100)}while(SystemClock.elapsedRealtime()<until)
        error("Controle acessível não encontrado: $description")
    }
    private fun gesture(ui:UiAutomation,r:Rect,from:Float,to:Float,y:Float,pinch:Boolean=false){
        val down=SystemClock.uptimeMillis()
        fun event(action:Int,points:List<Pair<Float,Float>>){
            val ids=Array(points.size){i->MotionEvent.PointerProperties().apply{id=i;toolType=MotionEvent.TOOL_TYPE_FINGER}}
            val coords=Array(points.size){i->MotionEvent.PointerCoords().apply{this.x=points[i].first;this.y=points[i].second;this.pressure=1f;this.size=.1f}}
            val e=MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,points.size,ids,coords,0,0,1f,1f,0,0,InputDevice.SOURCE_TOUCHSCREEN,0)
            try{assertTrue("Android rejected touch: $action",ui.injectInputEvent(e,true))}finally{e.recycle()}
            SystemClock.sleep(20)
        }
        val x1=r.left+r.width()*from;val x2=r.left+r.width()*to
        val yy=r.top+r.height()*y
        if(!pinch){
            event(MotionEvent.ACTION_DOWN,listOf(x1 to yy))
            for(i in 1..12)event(MotionEvent.ACTION_MOVE,listOf((x1+(x2-x1)*i/12f) to yy))
            event(MotionEvent.ACTION_UP,listOf(x2 to yy))
        }else{
            val center=(x1+x2)/2
            event(MotionEvent.ACTION_DOWN,listOf(x1 to yy))
            event(MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),listOf(x1 to yy,x2 to yy))
            var left=x1;var right=x2
            for(i in 1..12){
                val half=(x2-x1)/2*(1+i/12f)
                left=center-half;right=center+half
                event(MotionEvent.ACTION_MOVE,listOf(left to yy,right to yy))
            }
            event(MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),listOf(left to yy,right to yy))
            event(MotionEvent.ACTION_UP,listOf(left to yy))
        }
    }
    private fun tap(ui:UiAutomation,label:String){
        val r=bounds(ui,label)
        val down=SystemClock.uptimeMillis()
        for(action in listOf(MotionEvent.ACTION_DOWN,MotionEvent.ACTION_UP)){
            val event=MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,r.exactCenterX(),r.exactCenterY(),0)
            event.source=InputDevice.SOURCE_TOUCHSCREEN
            try{assertTrue("Android rejected tap: $label",ui.injectInputEvent(event,true))}finally{event.recycle()}
            SystemClock.sleep(40)
        }
    }
    @Test fun longRecordingScrubAndPlayback() {
        val instrumentation=InstrumentationRegistry.getInstrumentation()
        val context=instrumentation.targetContext
        context.getSharedPreferences("video_draft",0).edit().clear().commit()
        val input=File(context.cacheDir,"editor-long.mp4")
        instrumentation.context.assets.open("editor-long.mp4").use{src->input.outputStream().use{src.copyTo(it)}}
        ActivityScenario.launch(VideoEditorActivity::class.java).use{scenario->
            lateinit var model:CutModel
            scenario.onActivity{a->
                a.requestedOrientation=ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                model=ViewModelProvider(a)[CutModel::class.java];model.load(Uri.fromFile(input))
            }
            fun await(label:String,predicate:()->Boolean){
                val until=SystemClock.elapsedRealtime()+30000
                while(!predicate()&&SystemClock.elapsedRealtime()<until)SystemClock.sleep(100)
                assertTrue(label,predicate())
            }
            await("Long fixture imported"){!model.state.value.busy&&model.state.value.total>918000}
            await("Long preview first frame"){model.state.value.previewReady}
            val ui=instrumentation.uiAutomation
            val timeline=bounds(ui,"Linha do tempo")
            // Real scrub through the ruler, moving from 30% to 65.3%.
            gesture(ui,timeline,.30f,.653f,.035f)
            await("Finger scrub advanced the long timeline to roughly 10:00"){
                model.state.value.playhead in 595000L..605000L
            }
            // Pinch out centered, then scrub a fixed 30% of the new viewport.
            val originalDuration=model.state.value.total
            val originalRevision=model.state.value.revision
            gesture(ui,timeline,.30f,.70f,.035f,true)
            gesture(ui,timeline,.35f,.65f,.035f)
            val zoomedTarget=model.state.value.playhead
            assertTrue("Pinch must change the time mapped at 65%",zoomedTarget in 515000L..550000L)
            assertEquals("Scrub and pinch do not create history",originalRevision,model.state.value.revision)
            tap(ui,"Enquadrar timeline")
            // Rightward drag on V1's left trim handle, then undo via toolbar.
            // At full fit the four lane rows begin below the ruler.
            gesture(ui,bounds(ui,"Linha do tempo"),.008f,.21f,.30f)
            await("In handle updated source trim"){model.state.value.cut!!.start in 165000L..220000L}
            assertTrue(model.state.value.total<originalDuration)
            tap(ui,"Desfazer")
            await("One undo restores the entire handle drag"){model.state.value.total==originalDuration}
            gesture(ui,bounds(ui,"Linha do tempo"),.30f,.653f,.035f)
            tap(ui,"Dividir no cursor")
            await("UI Split creates two media segments"){model.state.value.clips.size==2}
            tap(ui,"Desfazer")
            await("One undo restores the unsplit clip"){model.state.value.clips.size==1}
            assertEquals(originalDuration,model.state.value.total)
            // Verify actual playback resumes from a known long-file target.
            // No sleep between seeking and pressing Play: this used to allow
            // the delayed seek to pause a newer playback request.
            scenario.onActivity{model.seek(600000);model.setPlaying(true)}
            await("Long preview scrub advances near ten-minute mark; not at 00:00"){
                model.state.value.playhead in 600100L..603000L
            }
            tap(ui,"Reproduzir ou pausar")
            await("Long recording paused"){!model.state.value.playing}
            val paused=model.state.value.playhead
            SystemClock.sleep(350)
            assertEquals("Paused long recording cursor moved",paused,model.state.value.playhead)
            // Jump to the end and replay without requiring a second press.
            scenario.onActivity{model.seek(model.state.value.total);model.setPlaying(true)}
            await("Play from project end must restart at zero"){
                model.state.value.playhead in 150L..3000L && model.state.value.playing
            }
            scenario.onActivity{model.setPlaying(false);model.edit("trim",195870L,model.state.value.cut!!.end)}
            assertTrue(model.state.value.total in 722000L..723000L)
            await("Long trimmed preview still decodes"){model.state.value.previewReady}
            scenario.onActivity{model.setPlaying(false)}
        }
    }

}
