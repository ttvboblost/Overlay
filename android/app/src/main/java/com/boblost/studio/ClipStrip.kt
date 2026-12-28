package com.boblost.studio

import android.content.Context
import android.graphics.Bitmap
import androidx.core.graphics.scale
import android.media.MediaMetadataRetriever
import android.os.Build
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private class Thumbnails {
    private val gate = Mutex()
    private val cache = object : LruCache<Pair<String, Long>, Bitmap>(4 * 1024 * 1024) {
        override fun sizeOf(key: Pair<String, Long>, value: Bitmap) = value.allocationByteCount
    }

    suspend fun frame(context: Context, clip: Cut, time: Long): Bitmap? = withContext(Dispatchers.IO) {
        gate.withLock {
            val key = clip.uri.toString() to time
            cache.get(key)?.let { return@withLock it }
            val reader = MediaMetadataRetriever()
            try {
                reader.setDataSource(context, clip.uri)
                val option = MediaMetadataRetriever.OPTION_CLOSEST_SYNC
                val frame = if (Build.VERSION.SDK_INT >= 27) {
                    reader.getScaledFrameAtTime(time * 1000, option, 180, 108)
                } else {
                    reader.getFrameAtTime(time * 1000, option)?.let { full ->
                        val factor = minOf(180f / full.width, 108f / full.height, 1f)
                        val small = full.scale((full.width * factor).toInt().coerceAtLeast(1),
                            (full.height * factor).toInt().coerceAtLeast(1), true)
                        if (small !== full) full.recycle()
                        small
                    }
                }
                frame?.also { cache.put(key, it) }
            } catch (_: RuntimeException) {
                null
            } catch (_: java.io.IOException) {
                null
            } finally { runCatching { reader.release() } }
        }
    }
}

@Composable
internal fun ClipStrip(state: EditState, select: (Int) -> Unit) {
    val context = LocalContext.current.applicationContext
    val cache = remember { Thumbnails() }
    val list = rememberLazyListState()
    var zoom by rememberSaveable { mutableIntStateOf(2) }
    LaunchedEffect(state.index, zoom, state.clips.size) {
        if (state.clips.isNotEmpty()) list.scrollToItem(state.index)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        TextButton(onClick = { zoom-- }, enabled = zoom > 1) { Text("−") }
        Text("Zoom  ${zoom}×", Modifier.padding(top = 13.dp))
        TextButton(onClick = { zoom++ }, enabled = zoom < 4) { Text("+") }
    }
    LazyRow(state = list, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        itemsIndexed(state.clips) { i, clip ->
            FilterChip(selected = state.index == i, enabled = !state.busy,
                onClick = { select(i) }, label = {
                    Column(Modifier.padding(vertical = 6.dp)) {
                        Row {
                            repeat(zoom) { n ->
                                val time = clip.start + (clip.end - clip.start) * (2L * n + 1) / (2L * zoom)
                                key(clip.uri, time) {
                                    val bitmap by produceState<Bitmap?>(null) {
                                        delay(90)
                                        value = cache.frame(context, clip, time)
                                    }
                                    Box(Modifier.size(78.dp, 48.dp)) {
                                        bitmap?.let {
                                            Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                                        }
                                    }
                                }
                            }
                        }
                        Text("%02d   %.2f s".format(i + 1, (clip.end - clip.start) / 1000.0))
                    }
                })
        }
    }
}

@Composable
internal fun FineTrim(cut: Cut, enabled: Boolean, trim: (Long, Long) -> Unit) {
    var step by rememberSaveable { mutableLongStateOf(100L) }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        listOf(10L, 100L, 1000L).forEach { ms ->
            FilterChip(selected = step == ms, onClick = { step = ms }, label = { Text("$ms ms") })
        }
    }
    Row(Modifier.horizontalScroll(rememberScrollState())) {
        TextButton(enabled = enabled && cut.start > 0,
            onClick = { trim(maxOf(0L, cut.start - step), cut.end) }) { Text("− Entrada") }
        TextButton(enabled = enabled && cut.start + step < cut.end,
            onClick = { trim(cut.start + step, cut.end) }) { Text("Entrada +") }
        TextButton(enabled = enabled && cut.end - step > cut.start,
            onClick = { trim(cut.start, cut.end - step) }) { Text("− Saída") }
        TextButton(enabled = enabled && cut.end < cut.duration,
            onClick = { trim(cut.start, minOf(cut.duration, cut.end + step)) }) { Text("Saída +") }
    }
}
