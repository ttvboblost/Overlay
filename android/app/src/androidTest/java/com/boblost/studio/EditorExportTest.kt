package com.boblost.studio

import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.SystemClock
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
        }
    }
}
