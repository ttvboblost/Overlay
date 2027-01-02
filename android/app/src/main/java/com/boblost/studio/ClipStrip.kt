package com.boblost.studio

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

internal class NleViewport {
    var zoom by mutableDoubleStateOf(1.0);private set
    var offset by mutableDoubleStateOf(0.0);private set
    fun visible(total:Long)=(total.coerceAtLeast(1000L)/zoom).coerceAtLeast(80.0)
    fun clamp(total:Long){offset=offset.coerceIn(0.0,(total-visible(total)).coerceAtLeast(0.0))}
    fun fit(){zoom=1.0;offset=0.0}
    fun zoomBy(factor:Double,anchor:Double,total:Long){
        val old=visible(total);val time=offset+old*anchor.coerceIn(0.0,1.0)
        zoom=(zoom*factor).coerceIn(1.0,8192.0)
        offset=time-visible(total)*anchor;clamp(total)
    }
    fun pan(deltaMs:Double,total:Long){offset+=deltaMs;clamp(total)}
    fun follow(at:Long,total:Long){
        val v=visible(total)
        if(at<offset || at>offset+v*0.90){offset=at-v*0.22;clamp(total)}
    }
}

private data class ThumbTile(val id:String,val from:Long,val until:Long,val bitmap:ImageBitmap)
private data class DragPreview(val id:String,val sourceIn:Long,val sourceOut:Long,val target:Long,val mode:Int)
private const val SCRUB=0
private const val MOVE=1
private const val TRIM_IN=2
private const val TRIM_OUT=3

@androidx.annotation.OptIn(markerClass=[androidx.media3.common.util.UnstableApi::class])
@Composable
internal fun NleTimeline(s:EditState,model:CutModel,viewport:NleViewport,cache:NleMediaCache,modifier:Modifier=Modifier,onTransition:(String)->Unit={}){
    val current by rememberUpdatedState(s)
    val project=s.project
    val rowCount=3+project.audioTrackCount
    val textRow=rowCount-1
    val segments=remember(project){project.segments()}
    val fps=if(project.output.fps>0)project.output.fps else 30
    var width by remember{mutableIntStateOf(0)}
    var drag by remember{mutableStateOf<DragPreview?>(null)}
    val visible=viewport.visible(project.total)
    val first=viewport.offset.roundToLong()
    val last=(viewport.offset+visible).roundToLong()
    val visibleSegs=remember(segments,first,last){segments.filter{it.until>first&&it.from<last}}
    LaunchedEffect(s.total){viewport.clamp(s.total)}
    LaunchedEffect(s.playhead,s.playing){if(s.playing)viewport.follow(s.playhead,s.total)}
    // Quantize window requests. Rendering only visible thumbnails keeps a
    // 15-minute video from allocating a 15-minute-long UI bitmap.
    val tileKey=(first/(visible/8).coerceAtLeast(1.0).toLong())
    val tiles by produceState<List<ThumbTile>>(emptyList(),s.revision,tileKey,viewport.zoom,width){
        if(width<=0){value=emptyList();return@produceState}
        delay(110)
        val out=mutableListOf<ThumbTile>()
        val span=(visible*110/width).roundToLong().coerceAtLeast(100)
        for(seg in visibleSegs.filter{it.clip.lane==NleLane.VIDEO}){
            var at=maxOf(seg.from,first)
            while(at<minOf(seg.until,last)&&out.size<24){
                val until=minOf(at+span,seg.until,last)
                val frame=cache.frame(seg.clip,seg.clip.sourceAt(((at+until)/2-seg.from).coerceAtLeast(0)))
                frame?.let{out+=ThumbTile(seg.clip.id,at,until,it.asImageBitmap());value=out.toList()}
                at=until
            }
        }
        value=out.toList()
    }
    val waveIds=visibleSegs.filter{it.clip.hasAudio&&it.clip.lane!=NleLane.TEXT}.map{it.clip.id}.distinct().take(5)
    val waves by produceState<Map<String,FloatArray>>(emptyMap(),waveIds,s.revision,s.playing){
        if(s.playing)return@produceState
        delay(250)
        val map=value.toMutableMap()
        for(seg in visibleSegs.filter{it.clip.id in waveIds}){
            if(map[seg.clip.uri]==null)cache.waveform(seg.clip)?.let{map[seg.clip.uri]=it;value=map.toMap()}
        }
    }
    Row(modifier.fillMaxWidth().clip(RoundedCornerShape(9.dp)).background(Color(0xFF12161C)).border(1.dp,Color(0xFF343B43),RoundedCornerShape(9.dp))){
        Column(Modifier.width(58.dp).fillMaxHeight().background(Color(0xFF181D26))){
            Box(Modifier.height(25.dp).fillMaxWidth(),contentAlignment=Alignment.Center){Text("TEMPO",style=MaterialTheme.typography.labelSmall,color=Color(0xFF8993A0))}
            (listOf("V1\nVídeo","A1\nOrig.")+
                List(project.audioTrackCount){i->"A${i+2}\nÁudio"}+"T1\nTexto").forEach{
                BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().background(Color(0xFF181D26)),contentAlignment=Alignment.Center){
                    val compact=maxHeight<39.dp
                    Text(if(compact)it.replace('\n',' ')else it,style=MaterialTheme.typography.labelSmall,
                        fontSize=if(compact)9.sp else MaterialTheme.typography.labelSmall.fontSize,
                        color=Color(0xFFC5CBD2),maxLines=if(compact)1 else 2,softWrap=!compact,
                        lineHeight=MaterialTheme.typography.labelSmall.lineHeight)
                }
                HorizontalRule()
            }
        }
        Canvas(Modifier.weight(1f).fillMaxHeight().onSizeChanged{width=it.width}
            .testTag("nle-timeline").semantics{contentDescription="Linha do tempo com vídeo, áudio original, áudio e texto; arraste a régua para navegar, a pinça para zoom"}
            .pointerInput(s.revision,s.busy){
                if(s.busy)return@pointerInput
                awaitEachGesture{
                    val down=awaitFirstDown(requireUnconsumed=false)
                    val p=current.project
                    if(p.total<=0){down.consume();return@awaitEachGesture}
                    val ruler=minOf(25.dp.toPx(),size.height*0.22f)
                    val row=(size.height-ruler)/rowCount
                    val startVisible=viewport.visible(p.total)
                    val startOffset=viewport.offset
                    fun time(x:Float)= (viewport.offset+x/size.width.coerceAtLeast(1)*viewport.visible(p.total)).roundToLong().coerceIn(0,p.total)
                    fun x(t:Long)=((t-startOffset)/startVisible*size.width).toFloat()
                    val lane=((down.position.y-ruler)/row).toInt()
                    val downTime=time(down.position.x)
                    val transitionHit=if(lane==0&&down.position.y>ruler+row*.62f) p.videoSegments.zipWithNext()
                        .minByOrNull{(a,b)->abs(x((a.until+b.from)/2)-down.position.x)}
                        ?.takeIf{(a,b)->abs(x((a.until+b.from)/2)-down.position.x)<=9.dp.toPx()}?.first?.clip?.id else null
                    val hit=if(down.position.y<ruler)null else p.segments().lastOrNull{seg->
                        val laneMatch=when(lane){0,1->seg.clip.lane==NleLane.VIDEO;textRow->seg.clip.lane==NleLane.TEXT
                            else->seg.clip.lane==NleLane.AUDIO&&seg.clip.audioTrack==lane-2}
                        laneMatch&&downTime in seg.from..seg.until
                    }
                    var mode=SCRUB
                    if(hit!=null){
                        model.selectId(hit.clip.id)
                        val handle=minOf(12.dp.toPx(),(x(hit.until)-x(hit.from))/3f).coerceAtLeast(2f)
                        mode=when{down.position.x<=x(hit.from)+handle&&x(hit.from)>=0->TRIM_IN
                            down.position.x>=x(hit.until)-handle&&x(hit.until)<=size.width->TRIM_OUT
                            else->MOVE}
                    }
                    var delta=0f;var moved=false;var pinched=false;var finalSeek=downTime
                    var preview:DragPreview?=null
                    if(hit==null)model.seek(downTime)
                    down.consume()
                    while(true){
                        val event=awaitPointerEvent()
                        val pressed=event.changes.count{it.pressed}
                        if(pressed==0)break
                        if(pressed>1){
                            pinched=true;drag=null;preview=null;model.cancelTrim()
                            val zoom=event.calculateZoom()
                            val centroid=event.calculateCentroid()
                            val pan=event.calculatePan()
                            if(zoom.isFinite()&&zoom>0)viewport.zoomBy(zoom.toDouble(),
                                (centroid.x/size.width.coerceAtLeast(1)).toDouble(),p.total)
                            viewport.pan(-pan.x/size.width.coerceAtLeast(1)*viewport.visible(p.total),p.total)
                            event.changes.forEach{it.consume()}
                            continue
                        }
                        if(pinched){event.changes.forEach{it.consume()};continue}
                        val change=event.changes.firstOrNull{it.id==down.id}?:break
                        delta+=change.positionChange().x
                        if(abs(delta)>viewConfiguration.touchSlop)moved=true
                        if(moved){
                            val dt=(delta/size.width.coerceAtLeast(1)*startVisible).roundToLong()
                            val tolerance=(startVisible*8.dp.toPx()/size.width.coerceAtLeast(1)).roundToLong()
                            if(mode==SCRUB||hit==null){
                                finalSeek=time(change.position.x);model.seek(finalSeek)
                            }else{
                                val c=hit.clip
                                when(mode){
                                    TRIM_IN->{
                                        val snapped=NleTime.magnetic(hit.from+dt,p.boundaries(c.id)+current.playhead,tolerance,fps)
                                        val source=(c.start+(snapped-hit.from)*c.speed/100L).coerceIn(0,c.end-1)
                                        preview=DragPreview(c.id,source,c.end,hit.from,mode)
                                        model.previewTrim(c.id,source,snapped)
                                    }
                                    TRIM_OUT->{
                                        val snapped=NleTime.magnetic(hit.until+dt,p.boundaries(c.id)+current.playhead,tolerance,fps)
                                        val source=(c.end+(snapped-hit.until)*c.speed/100L).coerceIn(c.start+1,c.duration)
                                        preview=DragPreview(c.id,c.start,source,hit.from,mode)
                                        model.previewTrim(c.id,source,snapped)
                                    }
                                    MOVE->{
                                        val target=NleTime.magnetic(hit.from+dt,p.boundaries(c.id)+current.playhead,tolerance,fps).coerceIn(0,p.total)
                                        preview=DragPreview(c.id,c.start,c.end,target,mode)
                                    }
                                }
                                drag=preview
                            }
                        }
                        change.consume()
                    }
                    if(!pinched){
                        val d=preview
                        if(d!=null&&moved){
                            if(d.mode==MOVE)model.move(d.id,d.target,(startVisible*8.dp.toPx()/size.width.coerceAtLeast(1)).roundToLong())
                            else model.trim(d.id,d.sourceIn,d.sourceOut)
                        }else if(!moved&&transitionHit!=null)onTransition(transitionHit)
                        else if(!moved&&hit!=null)model.seek(downTime)
                    }
                    drag=null;model.cancelTrim()
                }
            }){
            val bg=Color(0xFF12161C);val accent=Color(0xFFA8B8A6);val line=Color(0xFF343B43)
            val ruler=minOf(25.dp.toPx(),size.height*.22f);val row=(size.height-ruler)/rowCount
            val ms=viewport.visible(project.total)
            val offset=viewport.offset
            val sx=size.width/ms
            fun px(t:Long)=((t-offset)*sx).toFloat()
            val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply{textSize=10.dp.toPx();color=android.graphics.Color.rgb(197,203,210);typeface=Typeface.create("sans-serif",Typeface.NORMAL)}
            fun label(txt:String,x:Float,y:Float,color:Int=android.graphics.Color.rgb(241,243,245)){
                paint.color=color;drawContext.canvas.nativeCanvas.drawText(txt,x,y,paint)
            }
            drawRect(bg)
            drawRect(Color(0xFF202733),size=Size(size.width,ruler))
            val step=NleTime.stepFor(ms,size.width/density,fps)
            fun drawTick(tick:Long){
                val pos=px(tick);drawLine(line,Offset(pos,ruler*.62f),Offset(pos,size.height),strokeWidth=1f)
                val tc=NleTime.timecode(tick,fps)
                val caption=if(step<1000)tc.drop(3) else tc.dropLast(3)
                val lx=pos+3.dp.toPx()
                if(pos>=0&&lx+paint.measureText(caption)<=size.width)label(caption,lx,ruler*.55f)
            }
            if(step<250){
                val frameStep=(step*fps/1000.0).roundToLong().coerceAtLeast(1)
                var frame=(offset.toLong()*fps/1000/frameStep)*frameStep
                while(NleTime.frameTime(frame,fps)<offset+ms+step){
                    drawTick(NleTime.frameTime(frame,fps));frame+=frameStep
                }
            }else{
                var tick=(offset.toLong()/step)*step
                while(tick<offset+ms+step){drawTick(tick);tick+=step}
            }
            repeat(rowCount){i->drawLine(line,Offset(0f,ruler+i*row),Offset(size.width,ruler+i*row),1f)}
            clipRect(0f,ruler,size.width,size.height){
                fun drawClip(seg:NleSegment,lane:Int,color:Color,thumb:Boolean,wave:Boolean){
                    val c=seg.clip;val y=ruler+lane*row+2.dp.toPx()
                    val h=(row-4.dp.toPx()).coerceAtLeast(2f)
                    val d=drag?.takeIf{it.id==c.id}
                    var from=seg.from;var until=seg.until
                    if(d!=null){
                        if(d.mode==MOVE){from=d.target;until=from+c.length}
                        else if(d.mode==TRIM_IN){
                            until=seg.until
                            from=until-NleTime.duration(d.sourceOut-d.sourceIn,c.speed)
                        }else{
                            from=seg.from
                            until=from+NleTime.duration(d.sourceOut-d.sourceIn,c.speed)
                        }
                    }
                    val l=px(from);val r=px(until)
                    if(r<0||l>size.width)return
                    val left=l.coerceAtLeast(0f);val right=r.coerceAtMost(size.width)
                    val w=(right-left).coerceAtLeast(1f);val selected=c.id==s.selectedId
                    if(selected && c.lane!=NleLane.TEXT){
                        val fullL=px(from-NleTime.timelineAt(d?.sourceIn?:c.start,c.speed)).coerceAtLeast(0f)
                        val fullR=px(until+NleTime.timelineAt(c.duration-(d?.sourceOut?:c.end),c.speed)).coerceAtMost(size.width)
                        if(fullL<left)drawRect(Color(0x66343B43),Offset(fullL,y),Size(left-fullL,h))
                        if(fullR>right)drawRect(Color(0x66343B43),Offset(right,y),Size(fullR-right,h))
                    }
                    drawRoundRect(color,Offset(left,y),Size(w,h),CornerRadius(4.dp.toPx()))
                    clipRect(left,y,right.coerceAtLeast(left+1),y+h){
                        if(thumb&&d==null){
                            tiles.filter{it.id==c.id}.forEach{t->
                                val tx=px(t.from);val tw=(px(t.until)-tx).roundToInt().coerceAtLeast(1)
                                val th=(h*.64f).roundToInt().coerceAtLeast(1)
                                drawImage(t.bitmap,dstOffset=IntOffset(tx.roundToInt(),(y+h-th).roundToInt()),dstSize=IntSize(tw,th))
                            }
                        }
                        if(wave){
                            val peaks=waves[c.uri]
                            if(peaks!=null){
                                for(i in peaks.indices)if(peaks[i]>=0f){
                                    val source=c.duration*(i+.5)/peaks.size
                                    if(source>=c.start&&source<c.end){
                                        val t=from+((source-c.start)*100/c.speed).roundToLong();val xp=px(t)
                                        val amp=(peaks[i]*c.volume/100f*h*.43f)
                                        drawLine(Color(0xFFD3E0D1),Offset(xp,y+h/2-amp),Offset(xp,y+h/2+amp),2.dp.toPx())
                                    }
                                }
                            }else if(w>54.dp.toPx())label(if(c.hasAudio)"Lendo onda…" else "Sem áudio",left+4.dp.toPx(),y+h*.66f)
                        }else if(w>25.dp.toPx()){
                            if(thumb&&h<34.dp.toPx())drawRect(Color(0xD912161C),Offset(left,y),Size(w,minOf(h,12.dp.toPx())))
                            label(c.name.take(32),left+4.dp.toPx(),y+minOf(11.dp.toPx(),h*.70f))
                        }
                    }
                    if(selected){
                        drawRoundRect(accent,Offset(left,y),Size(w,h),CornerRadius(4.dp.toPx()),style=Stroke(2.dp.toPx()))
                        val hw=minOf(7.dp.toPx(),w*.25f)
                        if(l>=0)drawRect(accent,Offset(left,y),Size(hw,h))
                        if(r<=size.width)drawRect(accent,Offset(right-hw,y),Size(hw,h))
                    }
                }
                segments.filter{it.clip.lane==NleLane.VIDEO}.forEach{drawClip(it,0,Color(0xFF394D58),true,false);if(it.clip.hasAudio)drawClip(it,1,Color(0xFF355744),false,true)}
                if(row>=14.dp.toPx())project.videoSegments.zipWithNext().forEach{(a,b)->
                    val x=px((a.until+b.from)/2)
                    if(x>=0f&&x<=size.width){
                        val cy=ruler+row*.8f
                        val radius=minOf(8.dp.toPx(),row*.2f)
                        val active=project.transitions.any{it.leftId==a.clip.id&&it.rightId==b.clip.id}
                        drawCircle(if(active)accent else Color(0xFF343B43),radius,Offset(x,cy))
                        drawLine(if(active)bg else accent,Offset(x-radius*.35f,cy),Offset(x+radius*.35f,cy),2f)
                        drawLine(if(active)bg else accent,Offset(x,cy-radius*.35f),Offset(x,cy+radius*.35f),2f)
                    }
                }
                segments.filter{it.clip.lane==NleLane.AUDIO}.forEach{drawClip(it,2+it.clip.audioTrack,Color(0xFF34483E),false,true)}
                // Imported SRT is anchored to its video; independent titles
                // are movable clips on the text/overlay lane.
                for(seg in segments.filter{it.clip.lane==NleLane.VIDEO&&it.clip.showText&&it.clip.srt.isNotBlank()}){
                    val c=seg.clip
                    for(cue in SubtitleTrack.window(SubtitleTrack.read(c.srt,c.origin),c.start,c.end,0)){
                        val l=px(seg.from+NleTime.timelineAt(cue.from,c.speed)).coerceAtLeast(0f)
                        val r=px(seg.from+NleTime.timelineAt(cue.until,c.speed)).coerceAtMost(size.width)
                        if(r>l)drawRect(Color(0xFF796D91),Offset(l,ruler+(textRow+.65f)*row),Size(r-l,row*.27f))
                    }
                }
                segments.filter{it.clip.lane==NleLane.TEXT}.forEach{drawClip(it,textRow,Color(0xFF594B70),false,false)}
            }
            val cursor=px(s.playhead)
            if(cursor>=0&&cursor<=size.width){
                drawLine(Color(0xFFD7BC8F),Offset(cursor,0f),Offset(cursor,size.height),2.dp.toPx())
                drawCircle(Color(0xFFD7BC8F),4.dp.toPx(),Offset(cursor,4.dp.toPx()))
            }
        }
    }
}
@Composable private fun HorizontalRule(){Box(Modifier.height(1.dp).fillMaxWidth().background(Color(0xFF343B43)))}
