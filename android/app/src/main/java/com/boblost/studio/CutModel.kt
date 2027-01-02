package com.boblost.studio

import android.app.Application
import android.content.Intent
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Composition
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.ProgressHolder
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

@UnstableApi
class CutModel(private val app:Application):AndroidViewModel(app) {
    private val prefs=app.getSharedPreferences("video_draft",0)
    private val history=NleHistory(restore())
    private val mutable=MutableStateFlow(history.state)
    val state=mutable.asStateFlow()
    val output get()=state.value.project.output
    val exporting get()=state.value.exporting
    private var transformer:Transformer?=null
    private var temp:File?=null
    private var exportProgress:Job?=null
    private var exportGeneration=0L

    private fun restore():EditState=runCatching {
        val out=OutputOptions(shape=prefs.getString("shape",null)?:"Original",
            size=prefs.getInt("size",1080).coerceIn(2,1080),crop=prefs.getBoolean("crop",false),
            fps=prefs.getInt("fps",0).coerceIn(0,60),mbps=prefs.getInt("mbps",0),silent=prefs.getBoolean("silent",false),
            brightness=prefs.getInt("brightness",0),contrast=prefs.getInt("contrast",0),saturation=prefs.getInt("saturation",0))
        fun read(key:String,lane:NleLane):List<NleClip>{
            val a=JSONArray(prefs.getString(key,"[]")?:"[]")
            return List(a.length()){i->
                val o=a.getJSONObject(i)
                NleClip(id=o.optString("id").ifBlank{UUID.randomUUID().toString()},lane=lane,
                    uri=o.optString("uri"),name=o.optString("name").ifBlank{if(lane==NleLane.VIDEO)"Vídeo ${i+1}" else lane.name},
                    duration=o.getLong("duration"),start=o.getLong("start"),end=o.getLong("end"),
                    at=o.optLong("at"),speed=o.optInt("speed",100),volume=o.optInt("volume",100).coerceIn(0,100),
                    hasAudio=o.optBoolean("hasAudio",true),srt=o.optString("srt"),origin=o.optLong("origin"),
                    showText=o.optBoolean("showText",true),text=o.optString("text"),
                    imageMime=o.optString("imageMime"),
                    visual=NleVisual(rotation=o.optInt("rotation").takeIf{it in listOf(0,90,180,270)}?:0,
                        flipX=o.optBoolean("flipX"),flipY=o.optBoolean("flipY"),
                        brightness=o.optInt("clipBrightness").coerceIn(-100,100),
                        contrast=o.optInt("clipContrast").coerceIn(-100,100),
                        saturation=o.optInt("clipSaturation").coerceIn(-100,100)),
                    audioTrack=o.optInt("audioTrack").coerceIn(0,2),
                    fadeIn=o.optLong("fadeIn").coerceIn(0,30_000),fadeOut=o.optLong("fadeOut").coerceIn(0,30_000))
            }
        }
        val transitions=runCatching {
            val a=JSONArray(prefs.getString("transitions","[]")?:"[]")
            List(a.length()){i->val o=a.getJSONObject(i)
                NleTransition(o.getString("left"),o.getString("right"),
                    NleTransitionKind.valueOf(o.getString("kind")),o.getLong("duration"))}
        }.getOrDefault(emptyList())
        val p=NleEdit.normalize(NleProject(read("clips",NleLane.VIDEO),read("audio",NleLane.AUDIO),read("titles",NleLane.TEXT),out,transitions))
        val selected=prefs.getString("selectedId",null)?:p.clips.getOrNull(prefs.getInt("index",0))?.id
        EditState(project=p,selectedId=selected,playhead=prefs.getLong("playhead",0))
    }.getOrElse{EditState(note="O rascunho antigo não pôde ser lido. Os arquivos originais continuam intactos.")}

    fun persist(){
        val s=history.state;val p=s.project;val o=p.output
        fun encode(items:List<NleClip>):String=JSONArray().apply{
            items.forEach{c->put(JSONObject().put("id",c.id).put("uri",c.uri).put("name",c.name)
                .put("duration",c.duration).put("start",c.start).put("end",c.end).put("at",c.at)
                .put("speed",c.speed).put("volume",c.volume).put("hasAudio",c.hasAudio)
                .put("srt",c.srt).put("origin",c.origin).put("showText",c.showText).put("text",c.text)
                .put("imageMime",c.imageMime).put("rotation",c.visual.rotation)
                .put("flipX",c.visual.flipX).put("flipY",c.visual.flipY)
                .put("clipBrightness",c.visual.brightness).put("clipContrast",c.visual.contrast)
                .put("clipSaturation",c.visual.saturation)
                .put("audioTrack",c.audioTrack).put("fadeIn",c.fadeIn).put("fadeOut",c.fadeOut))}
        }.toString()
        val transitions=JSONArray().apply { p.transitions.forEach { t->
            put(JSONObject().put("left",t.leftId).put("right",t.rightId)
                .put("kind",t.kind.name).put("duration",t.duration))
        }}.toString()
        prefs.edit().putString("transitions",transitions).putString("clips",encode(p.clips)).putString("audio",encode(p.audio)).putString("titles",encode(p.titles))
            .putString("selectedId",s.selectedId).putLong("playhead",s.playhead).putInt("index",s.index)
            .putString("shape",o.shape).putInt("size",o.size).putBoolean("crop",o.crop).putInt("fps",o.fps)
            .putInt("mbps",o.mbps).putBoolean("silent",o.silent).putInt("brightness",o.brightness)
            .putInt("contrast",o.contrast).putInt("saturation",o.saturation).apply()
    }
    private fun transient(f:(EditState)->EditState){mutable.value=history.transient(f)}
    private fun commit(p:NleProject,id:String?=state.value.selectedId,at:Long=state.value.playhead){
        val old=history.state
        mutable.value=history.commit(p,id,at)
        if(history.state.project!=old.project)persist()
    }
    // Publish the new project and the idle state atomically. Other observers
    // must never see busy=false while the imported clip is still absent.
    private fun completeImport(p:NleProject,id:String?=state.value.selectedId,at:Long=state.value.playhead,message:String=""){
        val old=history.state.project
        history.transient{it.copy(busy=false,note="")}
        history.commit(p,id,at)
        val ready=history.transient{it.copy(note=message)}
        if(ready.project!=old)persist()
        mutable.value=ready
    }
    fun configure(options:OutputOptions)=commit(state.value.project.copy(output=options.copy(size=options.size.coerceIn(2,1080),fps=options.fps.coerceIn(0,60))))
    fun transition(leftId:String,kind:NleTransitionKind,duration:Long,all:Boolean=false){
        val s=state.value
        if(s.busy)return
        val p=NleEdit.transition(s.project,leftId,kind,duration,all)
        if(p==s.project&&kind!=NleTransitionKind.NONE){note("Selecione dois clipes com duração suficiente.");return}
        val window=TransitionTimeline.windows(p).firstOrNull{it.transition.leftId==leftId}
        commit(p,leftId,window?.from?:s.playhead)
    }
    fun visual(options:NleVisual,all:Boolean=false){
        val s=state.value
        val c=s.cut?:return
        if(s.busy||c.lane!=NleLane.VIDEO)return
        val p=if(all)s.project.copy(clips=s.project.clips.map{it.copy(visual=options)})
            else NleEdit.update(s.project,c.copy(visual=options))
        commit(p,c.id)
    }
    fun imageDuration(duration:Long){
        val s=state.value;val c=s.cut?:return
        if(s.busy||!c.isImage)return
        commit(NleEdit.imageDuration(s.project,c.id,duration),c.id)
    }
    fun undo(){mutable.value=history.undo();persist()}
    fun redo(){mutable.value=history.redo();persist()}
    fun select(index:Int){state.value.clips.getOrNull(index)?.let{selectId(it.id)}}
    fun selectId(id:String){if(!state.value.busy&&state.value.project.segment(id)!=null)transient{it.copy(selectedId=id)}}
    fun seek(ms:Long){if(!state.value.busy)transient{it.copy(playhead=ms,playing=false,trimFrame=null,seekRevision=it.seekRevision+1)}}
    fun previewTrim(id:String,sourceMs:Long,timelineMs:Long){
        val c=state.value.project.segment(id)?.clip?:return
        if(state.value.busy||c.lane!=NleLane.VIDEO){seek(timelineMs);return}
        transient{it.copy(playhead=timelineMs,playing=false,
            trimFrame=TrimFrame(id,sourceMs.coerceIn(0,c.duration-1)),seekRevision=it.seekRevision+1)}
    }
    fun cancelTrim(){if(state.value.trimFrame!=null)transient{it.copy(trimFrame=null,seekRevision=it.seekRevision+1)}}
    fun playbackTick(ms:Long){if(state.value.playing&&!state.value.busy)transient{it.copy(playhead=ms)}}
    fun setPlaying(playing:Boolean){transient{
        val start=playing&&!it.busy&&it.total>0L
        val restart=start&&it.playhead>=it.total
        val leaveTrim=start&&it.trimFrame!=null
        it.copy(playing=start,playhead=if(restart)0L else it.playhead,
            trimFrame=if(start)null else it.trimFrame,
            seekRevision=if(restart||leaveTrim)it.seekRevision+1 else it.seekRevision)
    }}
    fun previewFrame(ready:Boolean){if(state.value.previewReady!=ready)transient{it.copy(previewReady=ready)}}
    fun note(message:String){transient{it.copy(note=message)}}
    fun splitAtPlayhead(){
        val s=state.value;val id=s.selectedId?:return
        val (p,next)=NleEdit.split(s.project,id,s.playhead,UUID.randomUUID().toString())
        commit(p,next)
    }
    fun trim(id:String,start:Long,end:Long){
        val s=state.value;val p=NleEdit.trim(s.project,id,start,end)
        val pos=p.segment(id)?.from?:s.playhead
        commit(p,id,s.playhead.coerceIn(pos,(p.segment(id)?.until?:p.total).coerceAtLeast(pos)))
    }
    fun move(id:String,target:Long,tolerance:Long){
        val p=NleEdit.move(state.value.project,id,target,tolerance)
        commit(p,id,p.segment(id)?.from?:state.value.playhead)
    }
    fun speed(percent:Int){val s=state.value;val id=s.selectedId?:return;commit(NleEdit.speed(s.project,id,percent))}
    fun volume(percent:Int){val s=state.value;val id=s.selectedId?:return;commit(NleEdit.volume(s.project,id,percent))}
    fun fades(fadeIn:Long,fadeOut:Long){
        val s=state.value;val id=s.selectedId?:return
        commit(NleEdit.fades(s.project,id,fadeIn,fadeOut))
    }
    fun audioTrack(track:Int){
        val s=state.value;val c=s.cut?:return
        val p=NleEdit.audioTrack(s.project,c.id,track)
        if(p==s.project&&c.audioTrack!=track){note("Esta faixa já tem áudio nesse intervalo.");return}
        commit(p,c.id)
    }
    fun extractAudio(){
        val s=state.value;val c=s.cut?:return
        if(s.busy)return
        val (p,id)=NleEdit.extractAudio(s.project,c.id,UUID.randomUUID().toString())
        if(p==s.project){note("Não há áudio disponível ou as três faixas estão ocupadas.");return}
        commit(p,id,p.segment(id)?.from?:s.playhead)
        note("Áudio extraído; original silenciado. Desfazer restaura.")
    }
    fun edit(action:String,position:Long=0,end:Long=0){
        val s=state.value;val c=s.cut?:return
        when(action){
            "trim"->trim(c.id,position,end)
            "split"->{ val seg=s.project.segment(c.id)?:return
                val (p,id)=NleEdit.split(s.project,c.id,seg.from+position,UUID.randomUUID().toString())
                commit(p,id,seg.from+position)}
            "captions"->commit(NleEdit.update(s.project,c.copy(showText=!c.showText)))
            "duplicate"->{val(p,id)=NleEdit.duplicate(s.project,c.id,UUID.randomUUID().toString());commit(p,id)}
            "remove"->commit(NleEdit.remove(s.project,c.id))
            "left","right"->{
                val seg=s.project.segment(c.id)?:return
                if(c.lane==NleLane.VIDEO){
                    val i=s.clips.indexOf(c);val j=i+(if(action=="left")-1 else 1)
                    if(j !in s.clips.indices)return
                    val list=s.clips.toMutableList();list.add(j,list.removeAt(i));commit(s.project.copy(clips=list),c.id)
                }else move(c.id,seg.from+(if(action=="left")-1000 else 1000),0)
            }
        }
    }
    fun addTitle(text:String){
        val s=state.value
        if(s.busy||text.isBlank()||s.total<=0)return
        val at=s.playhead.coerceAtMost((s.total-1).coerceAtLeast(0))
        val duration=minOf(3000L,s.total-at)
        val clip=NleClip(lane=NleLane.TEXT,name=text.trim().take(50),duration=duration,at=at,hasAudio=false,text=text.trim().take(200))
        val p=NleEdit.add(s.project,clip)
        if(p.segment(clip.id)==null){note("Sem espaço na trilha de texto.");return}
        commit(p,clip.id,at)
    }
    fun updateTitle(text:String){
        val c=state.value.cut?:return
        if(c.lane==NleLane.TEXT&&text.isNotBlank())commit(NleEdit.update(state.value.project,c.copy(text=text.trim().take(200),name=text.trim().take(50))))
    }

    fun load(uri:Uri)=importMedia(uri,NleLane.VIDEO)
    fun loadAudio(uri:Uri)=importMedia(uri,NleLane.AUDIO)
    fun loadImage(uri:Uri){
        val s=state.value
        if(s.busy)return
        transient{it.copy(busy=true,playing=false,note="Lendo foto…")}
        viewModelScope.launch {
            try{
                val meta=withContext(Dispatchers.IO){
                    val options=BitmapFactory.Options().apply{inJustDecodeBounds=true}
                    requireNotNull(app.contentResolver.openInputStream(uri)).use{
                        BitmapFactory.decodeStream(it,null,options)
                    }
                    val mime=requireNotNull(options.outMimeType)
                    require(mime in listOf("image/jpeg","image/png","image/webp")&&options.outWidth>0&&options.outHeight>0)
                    val name=if(uri.scheme=="file")File(requireNotNull(uri.path)).name else
                        app.contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use{
                            if(it.moveToFirst())it.getString(0)else null
                        }?:"Foto"
                    mime to name
                }
                val persistent=uri.scheme=="file"||runCatching{
                    app.contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }.isSuccess
                val c=NleClip(uri=uri.toString(),name=meta.second,duration=3000L,hasAudio=false,imageMime=meta.first)
                val p=NleEdit.add(s.project,c)
                if(p.segment(c.id)==null){transient{it.copy(busy=false,note="Sem espaço na timeline.")};return@launch}
                completeImport(p,c.id,p.segment(c.id)?.from?:0L,
                    if(!persistent)"Esta foto pode exigir nova autorização ao reabrir." else "")
            }catch(e:Exception){
                if(e is CancellationException)throw e
                transient{it.copy(busy=false,note="Não foi possível ler a foto. Use JPEG, PNG ou WebP.")}
            }
        }
    }
    private fun importMedia(uri:Uri,lane:NleLane){
        val s=state.value
        if(s.busy||lane==NleLane.AUDIO&&s.total==0L)return
        transient{it.copy(busy=true,playing=false,note="Lendo mídia…")}
        viewModelScope.launch {
            try{
                val meta=withContext(Dispatchers.IO){
                    val r=MediaMetadataRetriever()
                    try{
                        if(uri.scheme=="file")r.setDataSource(requireNotNull(uri.path)) else r.setDataSource(app,uri)
                        val video=r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO)=="yes"
                        val audio=r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO)=="yes"
                        require(if(lane==NleLane.VIDEO)video else audio)
                        val duration=requireNotNull(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
                        require(duration in 1..NleTime.MAX)
                        val name=if(uri.scheme=="file")File(requireNotNull(uri.path)).name else runCatching{
                            app.contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use{
                                if(it.moveToFirst())it.getString(0) else null
                            }
                        }.getOrNull()?:if(lane==NleLane.VIDEO)"Vídeo" else "Áudio"
                        Triple(duration,audio,name)
                    }finally{r.release()}
                }
                val persistent=uri.scheme=="file"||runCatching{
                    app.contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }.isSuccess
                val at=if(lane==NleLane.VIDEO)0L else s.playhead.coerceAtMost((s.total-1).coerceAtLeast(0))
                val c=NleClip(lane=lane,uri=uri.toString(),name=meta.third,duration=meta.first,hasAudio=meta.second,at=at)
                val track=if(lane==NleLane.AUDIO)NleEdit.availableAudioTrack(s.project,c)else 0
                if(track==null){transient{it.copy(busy=false,note="As três faixas de áudio estão ocupadas nesse ponto.")};return@launch}
                val p=NleEdit.add(s.project,c.copy(audioTrack=track))
                if(p.segment(c.id)==null){transient{it.copy(busy=false,note="Sem espaço na timeline ou limite de duração atingido.")};return@launch}
                completeImport(p,c.id,p.segment(c.id)?.from?:0L,
                    if(!persistent)"Este arquivo pode exigir nova autorização ao reabrir." else "")
            }catch(e:Exception){
                if(e is CancellationException)throw e
                transient{it.copy(busy=false,note="Não foi possível ler esta mídia. Confira o formato e a permissão.")}
            }
        }
    }
    fun importSubtitles(uri:Uri){
        val s=state.value;val c=s.cut?:return
        if(s.busy||c.lane!=NleLane.VIDEO)return
        transient{it.copy(busy=true,playing=false,note="Lendo legendas…")}
        viewModelScope.launch{
            try{
                val content=withContext(Dispatchers.IO){
                    requireNotNull(app.contentResolver.openInputStream(uri)).bufferedReader().use{
                        val chars=CharArray(256001);var used=0
                        while(used<chars.size){val n=it.read(chars,used,chars.size-used);if(n<0)break;used+=n}
                        require(used<chars.size)
                        val cues=SubtitleTrack.read(String(chars,0,used),0)
                        val visible=SubtitleTrack.window(cues,0,c.end-c.start,0)
                        require(visible.isNotEmpty());SubtitleTrack.write(visible)
                    }
                }
                completeImport(NleEdit.update(s.project,c.copy(srt=content,origin=c.start,showText=true)))
            }catch(e:Exception){if(e is CancellationException)throw e;transient{it.copy(busy=false,note="Confira o SRT e o tempo das legendas.")}}
        }
    }
    fun saveSrt(destination:Uri,text:String){
        if(state.value.busy||state.value.project.all.any{it.uri==destination.toString()})return
        transient{it.copy(busy=true,playing=false)}
        viewModelScope.launch{
            val msg=try{
                withContext(Dispatchers.IO){requireNotNull(app.contentResolver.openOutputStream(destination,"wt")).bufferedWriter(Charsets.UTF_8).use{it.write(text)}}
                "Legendas salvas."
            }catch(e:Exception){if(e is CancellationException)throw e;"Não foi possível salvar as legendas."}
            transient{it.copy(busy=false,note=msg)}
        }
    }

    fun cancelExport(){
        if(!state.value.exporting)return
        ++exportGeneration;transformer?.cancel();finishExport(false,"Exportação cancelada.")
    }
    private fun finishExport(ok:Boolean,message:String?=null){
        exportProgress?.cancel();exportProgress=null
        temp?.delete();temp=null;transformer=null
        transient{it.copy(busy=false,exporting=false,progress=null,note=message?:if(ok)"Vídeo salvo." else "Falha na exportação. Confira o espaço e o formato do vídeo.")}
    }
    fun export(destination:Uri){
        val p=state.value.project
        if(state.value.busy||p.clips.isEmpty()||p.all.any{it.uri==destination.toString()})return
        transient{it.copy(busy=true,playing=false,exporting=true,progress=0,note="Exportando… Mantenha o editor aberto.")}
        val generation=++exportGeneration
        // The monitor releases its decoder before a second Media3 engine starts.
        viewModelScope.launch{
            delay(220)
            if(generation!=exportGeneration)return@launch
            try{
                val file=File.createTempFile("bls-",".mp4",app.cacheDir);temp=file
                val engine=p.output.transformer(app).addListener(object:Transformer.Listener{
                    override fun onError(composition:Composition,result:ExportResult,exception:ExportException){
                        if(generation==exportGeneration)finishExport(false)
                    }
                    override fun onCompleted(composition:Composition,result:ExportResult){
                        if(generation!=exportGeneration)return
                        transformer=null;exportProgress?.cancel();exportProgress=null
                        transient{it.copy(progress=100,exporting=false,note="Salvando MP4…")}
                        viewModelScope.launch{
                            try{
                                withContext(Dispatchers.IO){
                                    requireNotNull(app.contentResolver.openOutputStream(destination,"wt")).use{out->file.inputStream().use{it.copyTo(out)}}
                                }
                                if(generation==exportGeneration)finishExport(true)
                            }catch(e:Exception){if(e is CancellationException)throw e;if(generation==exportGeneration)finishExport(false)}
                        }
                    }
                }).build()
                transformer=engine
                engine.start(NleComposition.build(p),file.absolutePath)
                exportProgress=viewModelScope.launch{
                    val holder=ProgressHolder()
                    while(isActive&&transformer===engine){
                        if(engine.getProgress(holder)==Transformer.PROGRESS_STATE_AVAILABLE)transient{it.copy(progress=holder.progress)}
                        delay(350)
                    }
                }
            }catch(e:Exception){if(e is CancellationException)throw e;finishExport(false)}
        }
    }
    override fun onCleared(){super.onCleared();++exportGeneration;transformer?.cancel();exportProgress?.cancel();temp?.delete()}
}
