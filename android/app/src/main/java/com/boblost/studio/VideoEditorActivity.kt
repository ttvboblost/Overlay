package com.boblost.studio

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.util.UnstableApi
import kotlin.math.roundToInt

// Matches the premium Deck + Chat palette in public/studio-premium.css.
private val StudioAccent=Color(0xFFA8B8A6)
private val StudioPanel=Color(0xFF181D26)

@Composable
internal fun NleButton(icon:String,label:String=icon,enabled:Boolean=true,selected:Boolean=false,
                       stateLabel:String?=null,onClick:()->Unit){
    val shape=RoundedCornerShape(9.dp)
    Box(Modifier.height(32.dp).widthIn(min=30.dp)
        .background(if(selected&&enabled)StudioAccent.copy(alpha=.12f) else StudioPanel,shape)
        .border(1.dp,if(selected&&enabled)StudioAccent.copy(alpha=.5f) else Color(0xFF343B43),shape)
        .clickable(enabled=enabled,role=Role.Button,onClick=onClick)
        .semantics{contentDescription=label;stateLabel?.let{stateDescription=it}}.padding(horizontal=5.dp),contentAlignment=Alignment.Center){
        Text(icon,color=if(!enabled)Color(0xFF8993A0) else if(selected)StudioAccent else Color(0xFFC5CBD2),
            fontSize=12.sp,maxLines=1,fontWeight=FontWeight.Medium)
    }
}

@UnstableApi
class VideoEditorActivity:ComponentActivity(){
    private val model by viewModels<CutModel>()
    override fun onStop(){model.setPlaying(false);model.persist();super.onStop()}
    @OptIn(ExperimentalMaterial3Api::class)
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        model.previewFrame(false)
        enableEdgeToEdge()
        androidx.core.view.WindowCompat.getInsetsController(window,window.decorView).apply{
            isAppearanceLightStatusBars=false;isAppearanceLightNavigationBars=false
        }
        setContent{
            val s by model.state.collectAsStateWithLifecycle()
            val video=rememberLauncherForActivityResult(OpenDocument()){it?.let(model::load)}
            val photo=rememberLauncherForActivityResult(OpenDocument()){it?.let(model::loadImage)}
            val audio=rememberLauncherForActivityResult(OpenDocument()){it?.let(model::loadAudio)}
            val subtitle=rememberLauncherForActivityResult(OpenDocument()){it?.let(model::importSubtitles)}
            val save=rememberLauncherForActivityResult(CreateDocument("video/mp4")){it?.let(model::export)}
            val saveSrt=rememberLauncherForActivityResult(CreateDocument("application/x-subrip")){uri->
                val c=model.state.value.cut
                if(uri!=null&&c!=null&&c.srt.isNotBlank())model.saveSrt(uri,SubtitleTrack.write(
                    SubtitleTrack.window(SubtitleTrack.read(c.srt,c.origin),c.start,c.end,0)))
            }
            val saveProjectSrt=rememberLauncherForActivityResult(CreateDocument("application/x-subrip")){uri->
                if(uri!=null){
                    val cues=SubtitleTrack.project(model.state.value.project)
                    if(cues.isNotEmpty())model.saveSrt(uri,SubtitleTrack.write(cues))
                }
            }
            val viewport=remember{NleViewport()}
            val cache=remember{NleMediaCache(applicationContext)}
            var mediaMenu by remember{mutableStateOf(false)}
            var outputDialog by remember{mutableStateOf(false)}
            var titleDialog by remember{mutableStateOf(false)}
            var transitionLeft by remember{mutableStateOf<String?>(null)}
            var editTitle by remember{mutableStateOf(false)}
            var title by remember{mutableStateOf("")}
            BackHandler(enabled=s.busy){}
            fun pause(){model.setPlaying(false)}
            fun titleEntry(edit:Boolean){
                pause();editTitle=edit;title=if(edit)s.cut?.text.orEmpty() else "";titleDialog=true
            }

            MaterialTheme(colorScheme=darkColorScheme(primary=StudioAccent,background=Color(0xFF0B0D10),
                surface=StudioPanel,onSurface=Color(0xFFF1F3F5),surfaceVariant=Color(0xFF202733),
                onPrimary=Color(0xFF12161C),onSurfaceVariant=Color(0xFFC5CBD2),
                outline=Color(0xFF343B43),secondary=Color(0xFF8EB69A),
                error=Color(0xFFC98282),onError=Color(0xFF12161C))){
                Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background){
                    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().padding(5.dp)){
                        // Root cannot scroll: toolbar, monitor, timeline and inspector
                        // each occupy their own space. Only the inspector/options scroll.
                        val wide=maxWidth>maxHeight && maxWidth>=560.dp
                        val wideInspectorHeight=(maxHeight*.39f).coerceIn(100.dp,155.dp)
                        val compact=maxHeight<500.dp
                        val monitorHeight=if(compact)(maxHeight*0.32f).coerceIn(95.dp,170.dp)
                            else (maxHeight*0.34f).coerceIn(160.dp,280.dp)
                        val inspectorHeight=if(compact)(maxHeight*0.31f).coerceIn(84.dp,140.dp)
                            else (maxHeight*0.25f).coerceIn(140.dp,198.dp)
                        Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(4.dp)){
                            Row(Modifier.fillMaxWidth().height(36.dp),verticalAlignment=Alignment.CenterVertically,
                                horizontalArrangement=Arrangement.spacedBy(3.dp)){
                                NleButton("‹","Voltar",!s.busy){pause();finish()}
                                NleButton("↶","Desfazer",s.canUndo&&!s.busy){pause();model.undo()}
                                NleButton("↷","Refazer",s.canRedo&&!s.busy){pause();model.redo()}
                                Box {
                                    NleButton("+ Mídia","Adicionar mídia",!s.busy,onClick={pause();mediaMenu=true})
                                    DropdownMenu(expanded=mediaMenu,onDismissRequest={mediaMenu=false}){
                                        DropdownMenuItem(text={Text("Importar vídeo")},onClick={mediaMenu=false;video.launch(arrayOf("video/*"))})
                                        DropdownMenuItem(text={Text("Importar foto")},onClick={mediaMenu=false;photo.launch(arrayOf("image/jpeg","image/png","image/webp"))})
                                        DropdownMenuItem(text={Text("Importar áudio • A2")},enabled=s.total>0,onClick={mediaMenu=false;audio.launch(arrayOf("audio/*"))})
                                        DropdownMenuItem(text={Text("Adicionar texto • T1")},enabled=s.total>0,onClick={mediaMenu=false;titleEntry(false)})
                                        DropdownMenuItem(text={Text("Importar SRT neste vídeo")},enabled=s.cut?.lane==NleLane.VIDEO,onClick={mediaMenu=false;subtitle.launch(arrayOf("application/x-subrip","text/*","application/octet-stream"))})
                                        DropdownMenuItem(text={Text("Salvar SRT do projeto inteiro")},enabled=s.project.hasTitles()&&SubtitleTrack.project(s.project).isNotEmpty(),onClick={
                                            mediaMenu=false;pause();saveProjectSrt.launch("BLS-projeto.srt")})
                                    }
                                }
                                Spacer(Modifier.weight(1f))
                                val o=s.project.output
                                NleButton((if(o.shape=="Original")"Orig." else "${o.size}p")+"·"+(if(o.fps==0)"Auto" else "${o.fps}"),"Resolução, FPS e saída",!s.busy){pause();outputDialog=true}
                                NleButton(if(s.exporting)"..." else "Exportar","Exportar MP4",!s.busy&&s.total>0,selected=true){pause();save.launch("BLS-${System.currentTimeMillis()}.mp4")}
                            }
                            // Portrait keeps the monitor above the tracks. On a short
                            // landscape display, placing it beside the tracks avoids
                            // reducing four lanes to an unusable one-pixel strip.
                            val monitor: @Composable (Modifier)->Unit = { m ->
                                NleMonitor(s,model,cache,m,
                                zoomLabel=if(viewport.zoom<10)"${"%.1f".format(viewport.zoom)}×" else "${viewport.zoom.roundToInt()}×",
                                zoomOut={viewport.zoomBy(0.5,0.5,s.total)},zoomIn={viewport.zoomBy(2.0,0.5,s.total)},fit=viewport::fit)
                            }
                            val trackHeader: @Composable ()->Unit = {
                            Row(Modifier.fillMaxWidth().height(19.dp),verticalAlignment=Alignment.CenterVertically){
                                Text("TIMELINE  ·  ${s.clips.size} vídeo(s)",fontSize=10.sp,color=Color(0xFF8993A0),fontWeight=FontWeight.Bold)
                                Spacer(Modifier.weight(1f))
                                Text("SNAP • ${if(s.project.output.fps>0)s.project.output.fps else 30} fps",fontSize=10.sp,color=StudioAccent)
                            }
                            }
                            val openTransition:(String)->Unit = { id -> pause();transitionLeft=id }
                            val inspector: @Composable (Modifier)->Unit = { m ->
                                NleInspector(s,model,m,compact=wide,onEditTitle={titleEntry(true)},
                                onImportSrt={pause();subtitle.launch(arrayOf("application/x-subrip","text/*","application/octet-stream"))},
                                onSaveSrt={pause();saveSrt.launch("BLS-legenda.srt")},onTransition=openTransition)
                            }
                            if(wide){
                                Row(Modifier.weight(1f).fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(5.dp)){
                                    monitor(Modifier.weight(.42f).fillMaxHeight())
                                    Column(Modifier.weight(.58f).fillMaxHeight(),verticalArrangement=Arrangement.spacedBy(3.dp)){
                                        trackHeader()
                                        NleTimeline(s,model,viewport,cache,Modifier.weight(1f).fillMaxWidth(),onTransition=openTransition)
                                        inspector(Modifier.height(wideInspectorHeight).fillMaxWidth())
                                    }
                                }
                            } else {
                                monitor(Modifier.height(monitorHeight).fillMaxWidth())
                                trackHeader()
                                NleTimeline(s,model,viewport,cache,Modifier.weight(1f).fillMaxWidth(),onTransition=openTransition)
                                inspector(Modifier.height(inspectorHeight).fillMaxWidth())
                            }
                            if(s.note.isNotBlank()||s.busy){
                                Row(Modifier.fillMaxWidth().height(if(s.busy)30.dp else 19.dp),verticalAlignment=Alignment.CenterVertically){
                                    Text(s.note.ifBlank{"Processando…"},modifier=Modifier.weight(1f),fontSize=10.sp,maxLines=1,overflow=TextOverflow.Ellipsis,color=Color(0xFFC5CBD2))
                                    if(s.exporting)NleButton("Cancelar","Cancelar exportação",onClick=model::cancelExport)
                                }
                                if(s.busy){
                                    val progress=s.progress
                                    if(progress==null)LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
                                    else LinearProgressIndicator(progress={progress/100f},modifier=Modifier.fillMaxWidth().height(2.dp))
                                }
                            }
                        }
                    }
                }
                transitionLeft?.let { id ->
                    val index=s.project.clips.indexOfFirst{it.id==id}
                    val next=s.project.clips.getOrNull(index+1)
                    if(index>=0&&next!=null) {
                        val existing=s.project.transitions.firstOrNull{it.leftId==id&&it.rightId==next.id}
                        var kind by remember(id,next.id){mutableStateOf(existing?.kind?:NleTransitionKind.DISSOLVE)}
                        var duration by remember(id,next.id){mutableLongStateOf(existing?.duration?:500L)}
                        var all by remember(id,next.id){mutableStateOf(false)}
                        val maxDuration=minOf(TransitionTimeline.MAX_MS,s.project.clips[index].length/2,next.length/2)
                        AlertDialog(onDismissRequest={transitionLeft=null},title={Text("Transição entre clipes")},
                            text={Column(Modifier.fillMaxWidth().heightIn(max=350.dp).verticalScroll(rememberScrollState())){
                                Text("${s.project.clips[index].name} → ${next.name}",maxLines=2,overflow=TextOverflow.Ellipsis)
                                NleTransitionKind.entries.forEach{item->
                                    Row(Modifier.fillMaxWidth().clickable{kind=item},verticalAlignment=Alignment.CenterVertically){
                                        RadioButton(selected=kind==item,onClick={kind=item})
                                        Text(item.label)
                                    }
                                }
                                if(kind!=NleTransitionKind.NONE&&maxDuration>=TransitionTimeline.MIN_MS){
                                    Text("Duração: ${duration.coerceAtMost(maxDuration)} ms")
                                    val min=TransitionTimeline.MIN_MS.toFloat();val max=maxDuration.toFloat()
                                    if(max>min)Slider(value=duration.toFloat().coerceIn(min,max),valueRange=min..max,
                                        onValueChange={duration=it.roundToInt().toLong()})
                                    Text("Clipes se sobrepõem; duração total será ajustada.",fontSize=11.sp)
                                }else if(kind!=NleTransitionKind.NONE)Text("Clipes curtos demais para sobreposição.")
                                Row(verticalAlignment=Alignment.CenterVertically){
                                    Checkbox(checked=all,onCheckedChange={all=it});Text("Aplicar a todos os cortes")
                                }
                            }},confirmButton={TextButton(enabled=kind==NleTransitionKind.NONE||maxDuration>=TransitionTimeline.MIN_MS,
                                onClick={model.transition(id,kind,duration,all);transitionLeft=null}){Text("Aplicar")}},
                            dismissButton={TextButton(onClick={transitionLeft=null}){Text("Cancelar")}})
                    }
                }
                if(outputDialog)AlertDialog(onDismissRequest={outputDialog=false},title={Text("Saída e cor")},
                    text={Column(Modifier.fillMaxWidth().heightIn(max=460.dp).verticalScroll(rememberScrollState())){
                        OutputPanel(s.project.output,!s.busy,model::configure)
                    }},confirmButton={TextButton(onClick={outputDialog=false}){Text("Concluir")}})
                if(titleDialog)AlertDialog(onDismissRequest={titleDialog=false},title={Text(if(editTitle)"Editar texto" else "Adicionar texto")},
                    text={OutlinedTextField(value=title,onValueChange={title=it.take(200)},label={Text("Texto")},maxLines=3)},
                    confirmButton={TextButton(enabled=title.isNotBlank(),onClick={if(editTitle)model.updateTitle(title)else model.addTitle(title);titleDialog=false}){Text("Aplicar")}},
                    dismissButton={TextButton(onClick={titleDialog=false}){Text("Cancelar")}})
            }
        }
    }
}

@androidx.annotation.OptIn(markerClass=[androidx.media3.common.util.UnstableApi::class])
@Composable
internal fun NleInspector(s:EditState,model:CutModel,modifier:Modifier=Modifier,compact:Boolean=false,
                         onEditTitle:()->Unit,onImportSrt:()->Unit,onSaveSrt:()->Unit,onTransition:(String)->Unit){
    val c=s.cut
    val seg=s.project.segment(s.selectedId)
    var tab by rememberSaveable{mutableStateOf("Trim / Split")}
    var step by rememberSaveable{mutableLongStateOf(100L)}
    val enabled=!s.busy&&c!=null
    val fps=if(s.project.output.fps>0)s.project.output.fps else 30
    Column(modifier.background(StudioPanel,RoundedCornerShape(9.dp)).border(1.dp,Color(0xFF343B43),RoundedCornerShape(9.dp)).padding(5.dp)){
        Row(Modifier.fillMaxWidth().height(21.dp),verticalAlignment=Alignment.CenterVertically){
            Text(if(c==null)"INSPECTOR" else "INSPECTOR · ${c.name}",fontSize=11.sp,fontWeight=FontWeight.SemiBold,
                modifier=Modifier.weight(1f),maxLines=1,overflow=TextOverflow.Ellipsis,color=StudioAccent)
            if(c!=null)Text(NleTime.timecode(c.length,fps),fontSize=10.sp,color=Color(0xFFC5CBD2))
        }
        if(c==null||seg==null){
            Box(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){Text("Selecione uma mídia na timeline",color=Color(0xFF8993A0),fontSize=12.sp)}
            return
        }
        val tabs=buildList{add("Trim / Split");if(c.lane!=NleLane.TEXT&&!c.isImage)add("Velocidade");if(c.isImage)add("Duração");if(c.lane==NleLane.VIDEO)add("Imagem");if(c.lane!=NleLane.TEXT&&c.hasAudio)add("Volume");add("Ações");if(c.lane==NleLane.VIDEO&&s.index<s.clips.lastIndex)add("Transição");if(c.lane!=NleLane.AUDIO)add("Texto")}
        if(tab !in tabs)tab=tabs.first()
        Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
            for(t in tabs)NleButton(t,t,selected=tab==t,enabled=true){tab=t}
        }
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(top=4.dp),
            verticalArrangement=Arrangement.spacedBy(4.dp)){
            when(tab){
                "Duração"->{
                    Text("Duração da foto: ${c.length/1000f} s",fontSize=12.sp)
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        for(seconds in listOf(1,2,3,5,10,15,30))
                            NleButton("${seconds}s","Duração da foto de $seconds segundos",enabled,c.length==seconds*1000L){model.imageDuration(seconds*1000L)}
                    }
                }
                "Imagem"->{
                    val v=c.visual
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        NleButton("↶ 90°","Girar imagem 90 graus",enabled){model.visual(v.copy(rotation=(v.rotation+90)%360))}
                        NleButton("Espelhar H","Espelhar horizontal",enabled,v.flipX){model.visual(v.copy(flipX=!v.flipX))}
                        NleButton("Espelhar V","Espelhar vertical",enabled,v.flipY){model.visual(v.copy(flipY=!v.flipY))}
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        NleButton("Natural","Redefinir cor do clipe",enabled){model.visual(v.copy(brightness=0,contrast=0,saturation=0))}
                        NleButton("Vibrante","Filtro vibrante",enabled){model.visual(v.copy(brightness=0,contrast=10,saturation=25))}
                        NleButton("P&B","Filtro preto e branco",enabled){model.visual(v.copy(brightness=0,contrast=15,saturation=-100))}
                    }
                    ClipColorSlider("Brilho",v.brightness,enabled){model.visual(v.copy(brightness=it))}
                    ClipColorSlider("Contraste",v.contrast,enabled){model.visual(v.copy(contrast=it))}
                    ClipColorSlider("Saturação",v.saturation,enabled){model.visual(v.copy(saturation=it))}
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        NleButton("Aplicar a todos","Aplicar ajuste de imagem a todos os clipes",enabled){model.visual(v,true)}
                        NleButton("Redefinir","Redefinir ajustes de imagem",enabled){model.visual(NleVisual())}
                    }
                }
                "Transição"->{
                    val effect=s.project.transitions.firstOrNull{it.leftId==c.id}
                    Text(effect?.let{"${it.kind.label} · ${it.duration} ms"}?:"Corte direto",fontSize=12.sp)
                    NleButton("Editar transição","Editar transição após o clipe",enabled){onTransition(c.id)}
                }
                "Trim / Split"->{
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                        Text("IN ${NleTime.timecode(c.start,fps)}",fontSize=11.sp,modifier=Modifier.weight(1f))
                        Text("OUT ${NleTime.timecode(c.end,fps)}",fontSize=11.sp)
                    }
                    val stepButtons: @Composable ()->Unit = {
                        listOf(10L,100L,1000L).forEach{ms->NleButton("$ms ms","Passo $ms milissegundos",selected=ms==step){step=ms}}
                        val source=c.sourceAt(s.playhead-seg.from)
                        NleButton("✂ Split","Dividir no cursor",enabled&&s.playhead>seg.from&&s.playhead<seg.until&&source>c.start&&source<c.end){model.splitAtPlayhead()}
                    }
                    val trimButtons: @Composable ()->Unit = {
                        NleButton("IN −","Diminuir entrada",enabled&&c.start>0){model.trim(c.id,maxOf(0,c.start-step),c.end)}
                        NleButton("IN +","Aumentar entrada",enabled&&c.start+step<c.end){model.trim(c.id,c.start+step,c.end)}
                        NleButton("OUT −","Diminuir saída",enabled&&c.end-step>c.start){model.trim(c.id,c.start,c.end-step)}
                        NleButton("OUT +","Aumentar saída",enabled&&c.end<c.duration){model.trim(c.id,c.start,minOf(c.duration,c.end+step))}
                    }
                    if(compact)Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(3.dp)){
                        stepButtons();trimButtons()
                    }else{
                        Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(3.dp)){stepButtons()}
                        Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(3.dp)){trimButtons()}
                    }

                }
                "Velocidade"->{
                    Text("${c.speed/100f}× • áudio acompanha a velocidade",fontSize=11.sp)
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        listOf(25,50,75,100,125,150,200,300,400).forEach{v->
                            NleButton("${v/100f}×","Velocidade ${v/100f} vezes",enabled,c.speed==v){model.speed(v)}
                        }
                    }
                }
                "Volume"->{
                    var volume by remember(c.id,c.volume){mutableFloatStateOf(c.volume.toFloat())}
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                        Text("${volume.roundToInt()}%",fontSize=12.sp,color=StudioAccent)
                        Slider(value=volume,valueRange=0f..100f,onValueChange={volume=it},
                            onValueChangeFinished={model.volume(volume.roundToInt())},enabled=enabled,modifier=Modifier.weight(1f))
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        NleButton("Mudo","Silenciar clipe",enabled){model.volume(0)}
                        NleButton("50%","Meio volume",enabled){model.volume(50)}
                        NleButton("100%","Volume original",enabled){model.volume(100)}
                        if(c.lane==NleLane.VIDEO)NleButton("Extrair áudio","Extrair áudio para faixa independente",enabled&&c.volume>0){model.extractAudio()}
                    }
                    if(c.lane==NleLane.AUDIO){
                        Text("Faixa de áudio",fontSize=11.sp)
                        Row(horizontalArrangement=Arrangement.spacedBy(4.dp)){
                            (0..2).forEach{track->NleButton("A${track+2}","Mover para faixa A${track+2}",enabled,c.audioTrack==track){model.audioTrack(track)}}
                        }
                    }
                    Text("Fade in: ${c.fadeIn/1000f}s  ·  Fade out: ${c.fadeOut/1000f}s",fontSize=11.sp)
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        listOf(0L,250L,500L,1000L,2000L).forEach{ms->
                            NleButton("IN ${ms/1000f}s","Fade in ${ms/1000f} segundos",enabled,c.fadeIn==ms){model.fades(ms,c.fadeOut)}
                        }
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        listOf(0L,250L,500L,1000L,2000L).forEach{ms->
                            NleButton("OUT ${ms/1000f}s","Fade out ${ms/1000f} segundos",enabled,c.fadeOut==ms){model.fades(c.fadeIn,ms)}
                        }
                    }
                }
                "Ações"->Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                    NleButton("← Mover","Mover para esquerda",enabled&&(c.lane!=NleLane.VIDEO||s.index>0)){model.edit("left")}
                    NleButton("Duplicar","Duplicar clipe",enabled&&NleEdit.canDuplicate(s.project,c.id)){model.edit("duplicate")}
                    NleButton("Excluir","Excluir da timeline",enabled){model.edit("remove")}
                    NleButton("Mover →","Mover para direita",enabled&&(c.lane!=NleLane.VIDEO||s.index<s.clips.lastIndex)){model.edit("right")}
                }
                "Texto"->{
                    if(c.lane==NleLane.TEXT){
                        Text(c.text,fontSize=12.sp,maxLines=3,overflow=TextOverflow.Ellipsis)
                        NleButton("Editar","Editar texto",enabled,onClick=onEditTitle)
                    }else{
                        Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                            NleButton("Importar SRT","Importar legendas",enabled,onClick=onImportSrt)
                            NleButton(if(c.showText)"Ocultar" else "Mostrar","Alternar legenda",enabled&&c.srt.isNotBlank()){model.edit("captions")}
                            NleButton("Salvar SRT","Salvar legendas",enabled&&c.srt.isNotBlank(),onClick=onSaveSrt)
                        }
                    }
                }
            }
        }
    }
}


@Composable
private fun ClipColorSlider(label:String,value:Int,enabled:Boolean,change:(Int)->Unit){
    var local by remember(value){mutableFloatStateOf(value.toFloat())}
    Text("$label: ${local.roundToInt()}%",fontSize=11.sp)
    Slider(value=local,valueRange=-100f..100f,enabled=enabled,onValueChange={local=it},
        onValueChangeFinished={change(local.roundToInt())})
}
