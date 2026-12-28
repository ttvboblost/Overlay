package com.boblost.studio.live

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.pow

/**
 * Strict bounded decoder. These filters are visual parameters only. Unknown
 * types, oversized stacks and malformed LUTs fail closed to neutral.
 */
internal data class SourceFilterSnapshot(val revision:String,val screen:List<FilterPass>,val camera:List<FilterPass>,val placement:ScreenPlacement?)
internal object SourceVideoFilterConfig {
    private fun number(obj: JSONObject?, key: String, min: Float, max: Float, fallback: Float): Float {
        val raw = obj?.opt(key) as? Number ?: return fallback
        val v = raw.toFloat()
        return if(v.isFinite()) v.coerceIn(min,max) else fallback
    }
    private fun floats(a: JSONArray?, length: Int, min: Float, max: Float): List<Float>? {
        if(a==null||a.length()!=length)return null
        val out=ArrayList<Float>(length)
        for(i in 0 until length){
            val v=(a.opt(i) as? Number)?.toFloat() ?:return null
            if(!v.isFinite()||v<min||v>max)return null
            out.add(v)
        }
        return out
    }
    private fun lut(obj: JSONObject?): FilterLut? {
        val o=obj?:return null
        val raw=o.opt("size") as? Number ?:return null
        val size=raw.toInt()
        if(size !in 2..33||raw.toDouble()!=size.toDouble())return null
        val low=floats(o.optJSONArray("min"),3,-16f,16f)?:return null
        val high=floats(o.optJSONArray("max"),3,-16f,16f)?:return null
        if(low.indices.any{low[it]>=high[it]})return null
        val count=size*size*size*3
        val packed=o.opt("rgb8")
        val values=if(packed is String){
            if(size>17 || packed.length != ((count+2)/3)*4 || !packed.matches(Regex("[A-Za-z0-9+/]+={0,2}")))return null
            val bytes=runCatching{android.util.Base64.decode(packed,android.util.Base64.NO_WRAP)}.getOrNull()?:return null
            if(bytes.size!=count)return null
            bytes.map{(it.toInt() and 255)/255f}
        }else floats(o.optJSONArray("values"),count,0f,1f)?:return null
        return FilterLut(size,low,high,values)
    }
    fun parse(array: JSONArray?): List<FilterPass> {
        if(array==null)return emptyList()
        return (0 until minOf(array.length(),8)).mapNotNull{i->
            val f=array.optJSONObject(i)?:return@mapNotNull null
            if(f.opt("enabled")==false)return@mapNotNull null
            val p=f.optJSONObject("params")
            fun n(key:String,min:Float=-100f,max:Float=100f,default:Float=0f)=number(p,key,min,max,default)
            fun amt(key:String,default:Float=0f)=n(key,0f,100f,default)
            fun vec(a:Float=0f,b:Float=0f,c:Float=0f,d:Float=0f)=listOf(a,b,c,d)
            when(f.optString("type")){
                "color"->FilterPass(1,vec(n("hue",-180f,180f)*(PI.toFloat()/180f),1f+n("saturation")/100f,
                    1f+n("contrast")/100f,n("brightness")/200f),vec(2f.pow(-n("gamma")/100f),n("temperature")/500f))
                "sharpness"->FilterPass(2,vec(amt("amount")/50f))
                "denoise"->FilterPass(3,vec(amt("amount")/100f))
                "chroma","colorKey"->FilterPass(if(f.optString("type")=="chroma")4 else 5,vec(
                    n("red",0f,255f)/255f,n("green",0f,255f,255f)/255f,n("blue",0f,255f)/255f,
                    amt("similarity",20f)/100f),vec(amt("smoothness",10f)/100f))
                "crop"->{
                    val l=n("left",0f,98f);val t=n("top",0f,98f)
                    FilterPass(6,vec(l/100f,minOf(n("right",0f,98f),98f-l)/100f,t/100f,minOf(n("bottom",0f,98f),98f-t)/100f))
                }
                "mask"->FilterPass(7,vec(amt("radius")/200f,amt("feather")/500f))
                "lut"->lut(f.optJSONObject("lut"))?.let { FilterPass(8,vec(amt("strength",100f)/100f),lut=it) }
                else->null
            }
        }.filterNot { pass ->
            when(pass.type) {
                1 -> pass.p0==listOf(0f,1f,1f,0f) && pass.p1==listOf(1f,0f,0f,0f)
                2,3,8 -> pass.p0[0]==0f
                6 -> pass.p0.all{it==0f}
                7 -> pass.p0[0]==0f && pass.p0[1]==0f
                else -> false
            }
        }
    }
}
