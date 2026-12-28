package com.boblost.studio

import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.SystemClock
import android.graphics.Bitmap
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
            scenario.onActivity { model.setPlaying(true) }
            waitUntil("Preview playhead did not advance beyond 00:00") { model.state.value.playhead >= 500 }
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
                model.loadAudio(Uri.fromFile(input))
            }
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
                val bitmap=instrumentation.uiAutomation.takeScreenshot()
                assertNotNull("Screenshot",bitmap)
                try { File(context.cacheDir,name).outputStream().use{bitmap!!.compress(Bitmap.CompressFormat.PNG,100,it)} }
                finally { bitmap?.recycle() }
            }
            SystemClock.sleep(350)
            capture("editor-nle-portrait.png")
            scenario.onActivity { model.setPlaying(true) }
            waitUntil("Composition playback did not advance") { model.state.value.playhead >= 350 }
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
            waitUntil("Monitor restores after rotation") { model.state.value.previewReady }
            SystemClock.sleep(350)
            capture("editor-nle-landscape.png")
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
            scenario.onActivity{a->model=ViewModelProvider(a)[CutModel::class.java];model.load(Uri.fromFile(input))}
            fun await(label:String,predicate:()->Boolean){
                val until=SystemClock.elapsedRealtime()+30000
                while(!predicate()&&SystemClock.elapsedRealtime()<until)SystemClock.sleep(100)
                assertTrue(label,predicate())
            }
            await("Long fixture imported"){!model.state.value.busy&&model.state.value.total>918000}
            await("Long preview first frame"){model.state.value.previewReady}
            scenario.onActivity{model.seek(600000)}
            SystemClock.sleep(800)
            scenario.onActivity{model.setPlaying(true)}
            await("Long preview scrub advances near ten-minute mark; not at 00:00"){
                model.state.value.playhead in 600100L..603000L
            }
            scenario.onActivity{model.setPlaying(false);model.edit("trim",195870L,model.state.value.cut!!.end)}
            assertTrue(model.state.value.total in 722000L..723000L)
            await("Long trimmed preview still decodes"){model.state.value.previewReady}
            scenario.onActivity{model.setPlaying(false)}
        }
    }

}
