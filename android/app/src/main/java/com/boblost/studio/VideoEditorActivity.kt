package com.boblost.studio

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.activity.viewModels
import androidx.compose.foundation.Canvas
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.draw.clip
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
internal val EditorAccent=Color(0xFFB9E577)
private val StudioAccent=EditorAccent
internal val EditorPanel=Color(0xFF151A20)
private val StudioPanel=EditorPanel
internal val EditorBorder=Color(0xFF252D35)
internal val EditorMuted=Color(0xFF8C98A3)

@Composable
internal fun NleButton(icon:String,label:String=icon,enabled:Boolean=true,selected:Boolean=false,
                       stateLabel:String?=null,primary:Boolean=false,onClick:()->Unit){
    val shape=RoundedCornerShape(9.dp)
    Box(Modifier.height(36.dp).widthIn(min=34.dp)
        .clip(shape).background(if(primary&&enabled)StudioAccent else if(selected&&enabled)StudioAccent.copy(alpha=.12f) else StudioPanel,shape)
        .border(1.dp,if(selected&&enabled)StudioAccent.copy(alpha=.5f) else EditorBorder,shape)
        .clickable(enabled=enabled,role=Role.Button,onClick=onClick)
        .semantics{contentDescription=label;stateLabel?.let{stateDescription=it}}.padding(horizontal=5.dp),contentAlignment=Alignment.Center){
        Text(icon,color=if(!enabled)EditorMuted else if(primary)Color(0xFF17250D) else if(selected)StudioAccent else Color(0xFFEDF0F1),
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
            var exportingFromDialog by remember{mutableStateOf(false)}
            var expandedPreview by rememberSaveable{mutableStateOf(false)}
            var toolsExpanded by rememberSaveable{mutableStateOf(true)}
            var titleDialog by remember{mutableStateOf(false)}
            var transitionLeft by remember{mutableStateOf<String?>(null)}
            var editTitle by remember{mutableStateOf(false)}
            var title by remember{mutableStateOf("")}
            BackHandler(enabled=s.busy){}
            BackHandler(enabled=expandedPreview&&!s.busy){expandedPreview=false}
            fun pause(){model.setPlaying(false)}
            fun titleEntry(edit:Boolean){
                pause();editTitle=edit;title=if(edit)s.cut?.text.orEmpty() else "";titleDialog=true
            }

            MaterialTheme(colorScheme=darkColorScheme(primary=StudioAccent,background=Color(0xFF0D1014),
                surface=StudioPanel,onSurface=Color(0xFFF1F3F5),surfaceVariant=Color(0xFF202733),
                onPrimary=Color(0xFF12161C),onSurfaceVariant=Color(0xFFC5CBD2),
                outline=EditorBorder,secondary=Color(0xFF8EB69A),
                error=Color(0xFFC98282),onError=Color(0xFF12161C))){
                Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background){
                    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal=8.dp,vertical=4.dp)){
                        val wide=maxWidth>maxHeight && maxWidth>=540.dp
                        val compact=maxHeight<650.dp
                        // Short landscape displays preserve the full timeline. Contextual controls open on demand.
                        val compactSheet=if(wide)maxHeight<480.dp else maxHeight<510.dp
                        val monitorHeight=if(compact)(maxHeight*.29f).coerceIn(115.dp,195.dp)
                            else (maxHeight*.35f).coerceIn(195.dp,300.dp)
                        val inspectorHeight=if(wide)(maxHeight*.29f).coerceIn(72.dp,110.dp)
                            else if(compact)94.dp else 136.dp
                        val openOutput:()->Unit={pause();exportingFromDialog=false;outputDialog=true}
                        Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(5.dp)){
                            Row(Modifier.fillMaxWidth().height(if(compactSheet)40.dp else 46.dp),verticalAlignment=Alignment.CenterVertically,
                                horizontalArrangement=Arrangement.spacedBy(4.dp)){
                                NleButton("‹","Voltar",!s.busy){pause();finish()}
                                Column(Modifier.weight(1f)){
                                    Text("Editor de vídeos",fontWeight=FontWeight.Bold,fontSize=15.sp,maxLines=1,overflow=TextOverflow.Ellipsis)
                                    Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(3.dp)){
                                        EditorGlyph("crown",EditorAccent,Modifier.size(12.dp))
                                        Text("BOB LOST STUDIO",fontSize=8.sp,color=EditorMuted,maxLines=1,overflow=TextOverflow.Ellipsis)
                                    }
                                }
                                NleButton("↶","Desfazer",s.canUndo&&!s.busy){pause();model.undo()}
                                NleButton("↷","Refazer",s.canRedo&&!s.busy){pause();model.redo()}
                                NleButton(if(s.exporting)"..." else "Exportar","Exportar MP4",!s.busy&&s.total>0,
                                    primary=true){pause();exportingFromDialog=true;outputDialog=true}
                            }
                            val monitor: @Composable (Modifier)->Unit={m->
                                Column(m,verticalArrangement=Arrangement.spacedBy(3.dp)){
                                    Row(Modifier.fillMaxWidth().height(29.dp),verticalAlignment=Alignment.CenterVertically){
                                        Text("Meu projeto",fontSize=12.sp,fontWeight=FontWeight.SemiBold,modifier=Modifier.weight(1f))
                                        val o=s.project.output
                                        NleButton(if(o.shape=="Original")"Original · até 1080p" else "${o.shape} · ${o.size}p",
                                            "Resolução, FPS e saída",!s.busy,onClick=openOutput)
                                        NleButton(if(expandedPreview)"↙" else "⛶",if(expandedPreview)"Reduzir prévia" else "Ampliar prévia",
                                            enabled=!s.busy){expandedPreview=!expandedPreview}
                                    }
                                    NleMonitor(s,model,cache,Modifier.weight(1f).fillMaxWidth())
                                }
                            }
                            val trackHeader: @Composable ()->Unit={
                                Row(Modifier.fillMaxWidth().height(36.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(3.dp)){
                                    Text("Timeline",fontSize=13.sp,fontWeight=FontWeight.Bold,modifier=Modifier.weight(1f))
                                    NleButton("−","Reduzir zoom",s.total>0&&!s.busy){viewport.zoomBy(.5,.5,s.total)}
                                    NleButton("+","Ampliar zoom",s.total>0&&!s.busy){viewport.zoomBy(2.0,.5,s.total)}
                                    NleButton("Fit","Enquadrar timeline",s.total>0&&!s.busy,onClick=viewport::fit)
                                    Box{
                                        NleButton("+ Mídia","Adicionar mídia",!s.busy){pause();mediaMenu=true}
                                        DropdownMenu(expanded=mediaMenu,onDismissRequest={mediaMenu=false}){
                                            DropdownMenuItem(text={Text("Importar vídeo")},onClick={mediaMenu=false;video.launch(arrayOf("video/*"))})
                                            DropdownMenuItem(text={Text("Importar foto")},onClick={mediaMenu=false;photo.launch(arrayOf("image/jpeg","image/png","image/webp"))})
                                            DropdownMenuItem(text={Text("Importar áudio")},enabled=s.total>0,onClick={mediaMenu=false;audio.launch(arrayOf("audio/*"))})
                                            DropdownMenuItem(text={Text("Adicionar texto")},enabled=s.total>0,onClick={mediaMenu=false;titleEntry(false)})
                                            DropdownMenuItem(text={Text("Importar SRT neste vídeo")},enabled=s.cut?.lane==NleLane.VIDEO,onClick={mediaMenu=false;subtitle.launch(arrayOf("application/x-subrip","text/*","application/octet-stream"))})
                                            DropdownMenuItem(text={Text("Salvar SRT do projeto inteiro")},enabled=s.project.hasTitles()&&SubtitleTrack.project(s.project).isNotEmpty(),onClick={
                                                mediaMenu=false;pause();saveProjectSrt.launch("BLS-projeto.srt")})
                                        }
                                    }
                                }
                            }
                            val openTransition:(String)->Unit={id->pause();transitionLeft=id}
                            val editing: @Composable (Modifier)->Unit={m->
                                Column(m,verticalArrangement=Arrangement.spacedBy(4.dp)){
                                    trackHeader()
                                    NleTimeline(s,model,viewport,cache,Modifier.weight(1f).fillMaxWidth(),onTransition=openTransition)
                                    NleInspector(s,model,Modifier.fillMaxWidth().height((if(toolsExpanded&&!compactSheet)inspectorHeight else 0.dp)+(if(wide)44.dp else 52.dp)),
                                        compact=wide,compactSheet=compactSheet,expanded=toolsExpanded,onExpanded={toolsExpanded=it},onEditTitle={titleEntry(true)},
                                        onAddTitle={titleEntry(false)},
                                        onAddAudio={pause();audio.launch(arrayOf("audio/*"))},
                                        onAddPhoto={pause();photo.launch(arrayOf("image/jpeg","image/png","image/webp"))},
                                        onOutput=openOutput,
                                        onImportSrt={pause();subtitle.launch(arrayOf("application/x-subrip","text/*","application/octet-stream"))},
                                        onSaveSrt={pause();saveSrt.launch("BLS-legenda.srt")},
                                        onSaveProjectSrt={pause();saveProjectSrt.launch("BLS-projeto.srt")},onTransition=openTransition)
                                }
                            }
                            if(expandedPreview){
                                monitor(Modifier.weight(1f).fillMaxWidth())
                            }else if(wide){
                                Row(Modifier.weight(1f).fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){
                                    monitor(Modifier.weight(.42f).fillMaxHeight())
                                    editing(Modifier.weight(.58f).fillMaxHeight())
                                }
                            }else{
                                monitor(Modifier.height(monitorHeight).fillMaxWidth())
                                editing(Modifier.weight(1f).fillMaxWidth())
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
                if(outputDialog)AlertDialog(onDismissRequest={outputDialog=false},title={Text(if(exportingFromDialog)"Exportar vídeo" else "Formato e qualidade")},
                    text={Column(Modifier.fillMaxWidth().heightIn(max=460.dp).verticalScroll(rememberScrollState())){
                        OutputPanel(s.project.output,!s.busy,model::configure)
                    }},confirmButton={TextButton(enabled=!s.busy&&(!exportingFromDialog||s.total>0),onClick={
                        outputDialog=false
                        if(exportingFromDialog)save.launch("BLS-${System.currentTimeMillis()}.mp4")
                    }){Text(if(exportingFromDialog)"Exportar MP4" else "Concluir")}},
                    dismissButton={TextButton(onClick={outputDialog=false}){Text("Fechar")}})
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
internal fun NleInspector(s:EditState,model:CutModel,modifier:Modifier=Modifier,compact:Boolean=false,compactSheet:Boolean=false,expanded:Boolean=true,onExpanded:(Boolean)->Unit,
                         onEditTitle:()->Unit,onAddTitle:()->Unit,onAddAudio:()->Unit,onAddPhoto:()->Unit,onOutput:()->Unit,
                         onImportSrt:()->Unit,onSaveSrt:()->Unit,onSaveProjectSrt:()->Unit,onTransition:(String)->Unit){
    val c=s.cut
    val seg=s.project.segment(s.selectedId)
    var group by rememberSaveable{mutableStateOf("Cortar")}
    var step by rememberSaveable{mutableLongStateOf(100L)}
    val enabled=!s.busy&&c!=null
    val fps=if(s.project.output.fps>0)s.project.output.fps else 30
    val groups=listOf("Cortar","Áudio","Texto","Imagem","Efeitos","Mais")
    val tabs=when(group){
        "Cortar"->listOf("Trim / Split","Ações")
        "Áudio"->listOf("Volume")
        "Texto"->listOf("Texto")
        "Imagem"->listOf("Imagem","Duração")
        "Efeitos"->listOf("Transição","Imagem")
        else->listOf("Velocidade","Ações")
    }.filter{t->when(t){
        "Volume"->c?.hasAudio==true&&c.lane!=NleLane.TEXT
        "Texto"->c!=null&&c.lane!=NleLane.AUDIO
        "Imagem"->c?.lane==NleLane.VIDEO
        "Duração"->c?.isImage==true
        "Transição"->c?.lane==NleLane.VIDEO&&s.index<s.clips.lastIndex
        "Velocidade"->c!=null&&c.lane!=NleLane.TEXT&&!c.isImage
        else->c!=null
    }}
    var tabChoice by rememberSaveable(group){mutableStateOf("")}
    var sheetOpen by rememberSaveable{mutableStateOf(false)}
    LaunchedEffect(compactSheet){if(!compactSheet)sheetOpen=false}
    val tab=tabChoice.takeIf{it in tabs}?:tabs.firstOrNull()
    val panel: @Composable (Modifier)->Unit={panelModifier->
        Column(panelModifier.fillMaxWidth().background(EditorPanel,RoundedCornerShape(12.dp))
            .border(1.dp,EditorBorder,RoundedCornerShape(12.dp)).padding(horizontal=8.dp,vertical=4.dp)){
            Row(Modifier.fillMaxWidth().height(19.dp),verticalAlignment=Alignment.CenterVertically){
                Text(when(group){"Cortar"->"Cortar clipe";"Áudio"->"Mixagem";"Texto"->"Texto e legendas";
                    "Imagem"->"Ajustar imagem";"Efeitos"->"Efeitos e transições";else->"Ferramentas"},
                    fontSize=12.sp,fontWeight=FontWeight.Bold,modifier=Modifier.weight(1f),maxLines=1,
                    overflow=TextOverflow.Ellipsis,color=Color(0xFFEDF0F1))
                if(c!=null)Text("${c.name} · ${"%.1f".format(c.length/1000.0)} s",fontSize=10.sp,
                    color=EditorMuted,maxLines=1,overflow=TextOverflow.Ellipsis,modifier=Modifier.weight(1f,false))
            }
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(top=3.dp),
                verticalArrangement=Arrangement.spacedBy(3.dp)){
                if(group=="Áudio"||group=="Texto"||group=="Imagem"||group=="Mais"){
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        when(group){
                            "Áudio"->NleButton("+ Áudio","Importar áudio",!s.busy&&s.total>0,onClick={sheetOpen=false;onAddAudio()})
                            "Texto"->{
                                NleButton("+ Texto","Adicionar texto",!s.busy&&s.total>0,onClick={sheetOpen=false;onAddTitle()})
                                NleButton("SRT projeto","Salvar SRT do projeto inteiro",!s.busy&&SubtitleTrack.project(s.project).isNotEmpty(),onClick={sheetOpen=false;onSaveProjectSrt()})
                            }
                            "Imagem"->{
                                NleButton("+ Foto","Importar foto",!s.busy,onClick={sheetOpen=false;onAddPhoto()})
                                NleButton("Formato","Proporção do projeto",!s.busy,onClick={sheetOpen=false;onOutput()})
                            }
                            "Mais"->NleButton("Saída","Formato e qualidade",!s.busy,onClick={sheetOpen=false;onOutput()})
                        }
                        if(group!="Cortar"&&tabs.size>1)tabs.forEach{t->NleButton(t,t,selected=tab==t){tabChoice=t}}
                    }
                }
                if(group=="Efeitos"&&tabs.size>1){
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        tabs.forEach{t->NleButton(if(t=="Imagem")"Filtros" else t,t,selected=tab==t){tabChoice=t}}
                    }
                }
                if(c==null||seg==null||tab==null){
                    Text(if(c==null)"Adicione mídia ou selecione um clipe." else "Selecione um clipe compatível.",
                        color=EditorMuted,fontSize=11.sp)
                }else{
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
                    NleButton("Editar transição","Editar transição após o clipe",enabled){sheetOpen=false;onTransition(c.id)}
                }
                "Trim / Split"->{
                    val source=c.sourceAt(s.playhead-seg.from)
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                        NleButton("Dividir","Dividir no cursor",enabled&&s.playhead>seg.from&&s.playhead<seg.until&&source>c.start&&source<c.end,selected=true){model.splitAtPlayhead()}
                        NleButton("Duplicar","Duplicar clipe",enabled&&NleEdit.canDuplicate(s.project,c.id)){model.edit("duplicate")}
                        NleButton("Excluir","Excluir da timeline",enabled){model.edit("remove")}
                        NleButton("←","Mover para esquerda",enabled&&(c.lane!=NleLane.VIDEO||s.index>0)){model.edit("left")}
                        NleButton("→","Mover para direita",enabled&&(c.lane!=NleLane.VIDEO||s.index<s.clips.lastIndex)){model.edit("right")}
                    }
                    Text("Aparar · IN ${NleTime.timecode(c.start,fps)}  OUT ${NleTime.timecode(c.end,fps)}",fontSize=10.sp,color=EditorMuted)
                    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(3.dp)){
                        listOf(10L,100L,1000L).forEach{ms->NleButton("$ms ms","Passo $ms milissegundos",selected=ms==step){step=ms}}
                        NleButton("IN −","Diminuir entrada",enabled&&c.start>0){model.trim(c.id,maxOf(0,c.start-step),c.end)}
                        NleButton("IN +","Aumentar entrada",enabled&&c.start+step<c.end){model.trim(c.id,c.start+step,c.end)}
                        NleButton("OUT −","Diminuir saída",enabled&&c.end-step>c.start){model.trim(c.id,c.start,c.end-step)}
                        NleButton("OUT +","Aumentar saída",enabled&&c.end<c.duration){model.trim(c.id,c.start,minOf(c.duration,c.end+step))}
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
                        NleButton("Editar","Editar texto",enabled,onClick={sheetOpen=false;onEditTitle()})
                    }else{
                        Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){
                            NleButton("Importar SRT","Importar legendas",enabled,onClick={sheetOpen=false;onImportSrt()})
                            NleButton(if(c.showText)"Ocultar" else "Mostrar","Alternar legenda",enabled&&c.srt.isNotBlank()){model.edit("captions")}
                            NleButton("Salvar SRT","Salvar legendas",enabled&&c.srt.isNotBlank(),onClick={sheetOpen=false;onSaveSrt()})
                        }
                    }
                }
            }
                }
            }
        }
    }
    Column(modifier,verticalArrangement=Arrangement.spacedBy(4.dp)){
        if(expanded&&!compactSheet)panel(Modifier.weight(1f).fillMaxWidth())
        Row(Modifier.fillMaxWidth().height(if(compact)40.dp else 48.dp)
            .background(EditorPanel,RoundedCornerShape(12.dp)).padding(2.dp),horizontalArrangement=Arrangement.spacedBy(2.dp)){
            groups.forEach{g->
                val selected=group==g
                val tint=if(selected)EditorAccent else EditorMuted
                Column(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(8.dp))
                    .background(if(selected)Color(0xFF232C22) else EditorPanel)
                    .clickable(role=Role.Tab){
                        if(compactSheet){group=g;tabChoice="";sheetOpen=true}
                        else if(group==g)onExpanded(!expanded)else{group=g;tabChoice="";onExpanded(true)}
                    }
                    .semantics{contentDescription="Ferramenta $g";stateDescription=if(selected&&(expanded&&!compactSheet||sheetOpen))"Selecionada" else if(selected)"Recolhida" else "Não selecionada"},
                    verticalArrangement=Arrangement.Center,horizontalAlignment=Alignment.CenterHorizontally){
                    EditorGlyph(g,tint,Modifier.size(if(compact)16.dp else 21.dp))
                    Spacer(Modifier.height(2.dp))
                    Text(g,color=tint,fontSize=10.sp,maxLines=1)
                }
            }
        }
    }
    if(compactSheet&&sheetOpen)AlertDialog(onDismissRequest={sheetOpen=false},title={Text(group)},
        text={panel(Modifier.fillMaxWidth().height(145.dp))},
        confirmButton={TextButton(onClick={sheetOpen=false}){Text("Concluir")}})
}

@Composable
internal fun EditorGlyph(name:String,color:Color,modifier:Modifier=Modifier){
    Canvas(modifier){
        val k=size.minDimension/24f
        fun point(x:Float,y:Float)=Offset(x*k,y*k)
        fun line(x:Float,y:Float,a:Float,b:Float)=drawLine(color,point(x,y),point(a,b),1.7f*k,StrokeCap.Round)
        fun circle(x:Float,y:Float,r:Float)=drawCircle(color,r*k,point(x,y),style=Stroke(1.6f*k))
        when(name){
            "crown"->{line(3f,6f,8f,10f);line(8f,10f,12f,3f);line(12f,3f,16f,10f);line(16f,10f,21f,6f);line(21f,6f,19f,19f);line(19f,19f,5f,19f);line(5f,19f,3f,6f)}
            "Cortar"->{circle(6f,6f,3f);circle(6f,18f,3f);line(8f,8f,21f,21f);line(8f,16f,21f,3f)}
            "Áudio"->{line(9f,18f,9f,4f);line(9f,4f,21f,2f);line(21f,2f,21f,16f);circle(6f,18f,3f);circle(18f,16f,3f)}
            "Texto"->{line(4f,4f,20f,4f);line(4f,4f,4f,8f);line(20f,4f,20f,8f);line(12f,4f,12f,21f);line(8f,21f,16f,21f)}
            "Imagem"->{drawRoundRect(color,point(3f,3f),Size(18f*k,18f*k),CornerRadius(3f*k),style=Stroke(1.6f*k));circle(8f,8f,2f);line(3f,18f,9f,12f);line(9f,12f,13f,16f);line(13f,16f,16f,12f);line(16f,12f,21f,18f)}
            "Efeitos"->{for(y in listOf(6f,12f,18f))line(3f,y,21f,y);for((x,y) in listOf(9f to 6f,15f to 12f,10f to 18f)){drawCircle(EditorPanel,3f*k,point(x,y));circle(x,y,2.6f)}}
            else->{for(x in listOf(5f,12f,19f))drawCircle(color,1.6f*k,point(x,12f))}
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
