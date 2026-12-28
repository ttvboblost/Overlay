package com.boblost.studio

import android.graphics.Bitmap
import androidx.core.graphics.createBitmap
import android.view.LayoutInflater
import android.view.SurfaceView
import android.view.PixelCopy
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.Player
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.ExperimentalApi
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.transformer.CompositionPlayer
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.*

@UnstableApi
@OptIn(markerClass=[ExperimentalApi::class])
@Composable
internal fun NleMonitor(
    s:EditState, model:CutModel, cache:NleMediaCache, modifier:Modifier=Modifier,
    zoomLabel:String, zoomOut:()->Unit, zoomIn:()->Unit, fit:()->Unit
) {
    val context=LocalContext.current
    val owner=LocalLifecycleOwner.current
    val current by rememberUpdatedState(s)
    var player by remember{mutableStateOf<Player?>(null)}
    var view by remember{mutableStateOf<PlayerView?>(null)}
    var rendered by remember{mutableStateOf(false)}
    var loading by remember{mutableStateOf(false)}
    var seeking by remember{mutableStateOf(false)}
    var retry by remember{mutableIntStateOf(0)}
    var error by remember{mutableStateOf("")}
    var lastFrame by remember{mutableStateOf<Bitmap?>(null)}
    var sourceFallback by remember{mutableStateOf(false)}
    var lastSeek by remember{mutableLongStateOf(-1)}
    var copyPending by remember{mutableStateOf(false)}
    val copyHandler=remember{Handler(Looper.getMainLooper())}
    val fps=if(s.project.output.fps>0)s.project.output.fps else 30

    fun position(p:Player,project:NleProject):Long {
        if(p is CompositionPlayer)return p.currentPosition.coerceIn(0,project.total)
        val index=p.currentMediaItemIndex.coerceIn(0,project.clips.lastIndex.coerceAtLeast(0))
        return (project.clips.take(index).sumOf{it.length}+p.currentPosition).coerceIn(0,project.total)
    }
    fun seek(p:Player,project:NleProject,at:Long){
        val target=at.coerceIn(0,project.total)
        if(p is CompositionPlayer)p.seekTo(target)
        else {
            val segment=project.videoAt(target)?:return
            val index=project.clips.indexOfFirst{it.id==segment.clip.id}.coerceAtLeast(0)
            p.seekTo(index,(target-segment.from).coerceIn(0,segment.clip.length))
        }
    }
    fun retainFrame(){
        if(!rendered||seeking||copyPending)return
        val active=player?:return
        val surface=view?.videoSurfaceView as? SurfaceView ?:return
        if(!surface.holder.surface.isValid||surface.width<=0||surface.height<=0)return
        val revision=current.revision
        val seekRevision=current.seekRevision
        val factor=minOf(640f/surface.width,480f/surface.height,1f)
        val bitmap=createBitmap((surface.width*factor).toInt().coerceAtLeast(1),
            (surface.height*factor).toInt().coerceAtLeast(1),Bitmap.Config.ARGB_8888)
        copyPending=true
        try {
            PixelCopy.request(surface,bitmap,{ result->
                copyPending=false
                if(result==PixelCopy.SUCCESS&&player===active&&current.revision==revision&&
                    current.seekRevision==seekRevision&&!seeking){
                    lastFrame=bitmap;sourceFallback=false
                }else bitmap.recycle()
            },copyHandler)
        }catch(_:IllegalArgumentException){copyPending=false;bitmap.recycle()}
    }

    // Only committed media edits restart/replace the graph. Selection, time
    // and pointer motion do not recreate the decoder or reset the timeline.
    LaunchedEffect(s.revision,s.exporting,retry){
        if(s.project.clips.isEmpty()||s.exporting){player=null;rendered=false;loading=false;error="";if(s.project.clips.isEmpty())lastFrame=null;return@LaunchedEffect}
        rendered=false;loading=true;error="";seeking=false;lastSeek=-1;model.previewFrame(false)
        delay(140)
        val project=current.project;val at=current.playhead
        var p:Player?=null
        try{
            val created:Player=if(project.fastPreview())ExoPlayer.Builder(context.applicationContext).build()
            else CompositionPlayer.Builder(context.applicationContext).build()
            p=created
            created.addListener(object:Player.Listener{
                override fun onRenderedFirstFrame(){
                    if(player!==created)return
                    rendered=true;loading=false;seeking=false;error="";model.previewFrame(true);retainFrame()
                }
                override fun onPlaybackStateChanged(playbackState:Int){
                    if(player!==created)return
                    loading=playbackState==Player.STATE_BUFFERING||playbackState==Player.STATE_IDLE
                    if(playbackState==Player.STATE_ENDED){model.playbackTick(current.total);model.setPlaying(false)}
                }
                override fun onPlayerError(exception:PlaybackException){
                    if(player!==created)return
                    error="Prévia não abriu: ${exception.errorCodeName}"
                    loading=false;seeking=false;rendered=false;model.previewFrame(false);model.setPlaying(false)
                }
            })
            player=created
            if(created is CompositionPlayer){
                created.setComposition(NleComposition.build(project),at.coerceAtMost((project.total-1).coerceAtLeast(0)))
            }else if(created is ExoPlayer){
                // Neutral, single-video path deliberately does not enable an
                // unnecessary GL video-effect pipeline on low-memory phones.
                created.setMediaItems(project.clips.map(NleComposition::media))
                seek(created,project,at)
                created.volume=if(project.output.silent)0f else 1f
            }
            created.prepare();lastSeek=current.seekRevision
            var askedAt=SystemClockCompat.now()
            var lastRetained=0L
            while(isActive){
                delay(40)
                if(created.isPlaying){
                    model.playbackTick(position(created,current.project))
                    val now=SystemClockCompat.now()
                    if(now-lastRetained>=1600){retainFrame();lastRetained=now}
                    askedAt=now
                }else if(!rendered && error.isEmpty() && SystemClockCompat.now()-askedAt>6500){
                    error="Sem quadro decodificado. Tente novamente ou confira o formato."
                    loading=false;model.setPlaying(false)
                }
            }
        }catch(e:Exception){
            if(e is CancellationException)throw e
            error="Prévia indisponível. Confira o arquivo ou tente novamente."
            loading=false;rendered=false;model.setPlaying(false)
        }finally{
            retainFrame()
            if(view?.player===p)view?.player=null
            if(player===p)player=null
            p?.release()
        }
    }
    LaunchedEffect(s.seekRevision,player){
        val p=player?:return@LaunchedEffect
        if(lastSeek==s.seekRevision)return@LaunchedEffect
        if(s.trimFrame!=null){p.pause();seeking=true;return@LaunchedEffect}
        retainFrame();seeking=true
        p.pause()
        // Cancel pending seeks as the finger moves; only the newest cursor
        // position reaches the player and async fallback decoder.
        delay(65)
        if(player!==p)return@LaunchedEffect
        seek(p,current.project,current.playhead)
        lastSeek=current.seekRevision
        delay(450)
        if(player===p && p.playbackState==Player.STATE_READY && error.isEmpty()){
            // PlayerView keeps the previous genuine frame until a new frame
            // is emitted. The last decoded fallback remains available.
            seeking=false
        }
    }
    LaunchedEffect(s.playing,player,s.busy){
        val p=player?:return@LaunchedEffect
        if(s.playing&&!s.busy&&error.isEmpty()){
            if(s.playhead>=s.total){seek(p,s.project,0)}
            p.play()
        }else{
            p.pause();retainFrame()
        }
    }
    LaunchedEffect(s.revision,s.seekRevision,rendered,seeking,s.exporting){
        if(s.exporting||rendered&&!seeking&&s.trimFrame==null)return@LaunchedEffect
        val trim=s.trimFrame
        val seg=if(trim==null)s.project.videoAt(s.playhead)else s.project.segment(trim.id)
        if(seg==null)return@LaunchedEffect
        delay(85)
        val sourceTime=trim?.sourceMs?:seg.clip.sourceAt(s.playhead-seg.from)
        val frame=cache.frame(seg.clip,sourceTime,true)
        if(frame!=null){lastFrame=frame;sourceFallback=true}
    }
    DisposableEffect(owner,player){
        val obs=LifecycleEventObserver{_,event->if(event==Lifecycle.Event.ON_STOP){player?.pause();model.setPlaying(false)}}
        owner.lifecycle.addObserver(obs)
        onDispose{owner.lifecycle.removeObserver(obs)}
    }

    Column(modifier.background(Color(0xFF0A0D12))){
        Box(Modifier.weight(1f).fillMaxWidth().background(Color(0xFF121823)).testTag("nle-monitor").semantics{contentDescription="Monitor de prévia"}){
            AndroidView(factory={ctx->
                (LayoutInflater.from(ctx).inflate(R.layout.editor_monitor,android.widget.FrameLayout(ctx),false) as PlayerView).also{view=it}
            },update={v->if(v.player!==player)v.player=player},modifier=Modifier.fillMaxSize())
            if(!rendered||seeking||s.trimFrame!=null||error.isNotEmpty()){
                if(lastFrame!=null)Image(lastFrame!!.asImageBitmap(), "Último quadro disponível",Modifier.fillMaxSize(),contentScale=ContentScale.Fit)
                else Box(Modifier.fillMaxSize().background(Color(0xFF171E28)),contentAlignment=Alignment.Center){
                    Text(if(s.total==0L)"Adicione um vídeo" else if(s.exporting)"Exportando…" else "Carregando imagem…",color=Color(0xFFCAD3D8))
                }
            }
            if(s.total>0L&&(!rendered||seeking||s.trimFrame!=null||error.isNotEmpty())){
                Surface(color=Color(0xDC141D28),modifier=Modifier.align(Alignment.BottomCenter).padding(5.dp)){
                    Row(Modifier.padding(horizontal=8.dp,vertical=3.dp),verticalAlignment=Alignment.CenterVertically){
                        Text(when{
                            error.isNotEmpty()->error
                            s.exporting->"Exportando"
                            s.trimFrame!=null->"Quadro de corte · fonte"
                            seeking->"Buscando quadro"
                            sourceFallback->"Quadro de apoio · preparando prévia"
                            loading->"Bufferizando"
                            else->"Preparando monitor"
                        },style=MaterialTheme.typography.labelSmall)
                        if(error.isNotEmpty())TextButton(onClick={retry++},contentPadding=PaddingValues(horizontal=5.dp),modifier=Modifier.height(28.dp)){Text("Tentar")}
                    }
                }
            }
            Text(NleTime.timecode(s.playhead,fps),color=Color.White,style=MaterialTheme.typography.labelMedium,
                modifier=Modifier.align(Alignment.TopStart).padding(5.dp).background(Color(0xD9000000)).padding(horizontal=7.dp,vertical=3.dp).testTag("nle-timecode"))
        }
        Row(Modifier.fillMaxWidth().height(36.dp).padding(horizontal=4.dp),verticalAlignment=Alignment.CenterVertically){
            NleButton(icon="|◀",label="Ir ao início",enabled=s.total>0&&!s.busy){model.seek(0)}
            NleButton(icon=if(s.playing)"Ⅱ" else "▶",label=if(s.playing)"Pausar" else "Reproduzir",
                enabled=player!=null&&!s.busy&&error.isEmpty(),selected=s.playing){model.setPlaying(!s.playing)}
            NleButton(icon="▶|",label="Ir ao fim",enabled=s.total>0&&!s.busy){model.seek(s.total)}
            Text(NleTime.timecode(s.total,fps),style=MaterialTheme.typography.labelSmall,color=Color(0xFF9BAAB5))
            Spacer(Modifier.weight(1f))
            NleButton(icon="−",label="Reduzir zoom",enabled=s.total>0,onClick=zoomOut)
            Text(zoomLabel,style=MaterialTheme.typography.labelSmall)
            NleButton(icon="+",label="Ampliar zoom",enabled=s.total>0,onClick=zoomIn)
            NleButton(icon="Fit",label="Enquadrar timeline",enabled=s.total>0,onClick=fit)
        }
    }
}
private object SystemClockCompat{fun now()=android.os.SystemClock.elapsedRealtime()}
