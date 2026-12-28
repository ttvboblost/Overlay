package com.boblost.studio.live

import android.content.Context
import android.opengl.GLES20.*
import com.boblost.studio.R
import com.pedro.encoder.utils.gl.GlUtil
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.ceil
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * GPU-local filter graph for a single 2D texture. The owner must call this
 * before compositing any other source. No frame readback or CPU pixel loops.
 * UI changes are immutable snapshots and the GL thread never touches JSON.
 */
internal data class FilterPass(
    val type: Int, val p0: List<Float>, val p1: List<Float> = listOf(0f, 0f, 0f, 0f),
    val lut: FilterLut? = null,
) {
    val uniform0 = p0.toFloatArray()
    val uniform1 = p1.toFloatArray()
}
internal data class FilterLut(val size: Int, val min: List<Float>, val max: List<Float>, val values: List<Float>)

internal class SourceVideoFilterGpu(private val context: Context) {
    private var program = 0
    private val tex = IntArray(2)
    private val fbo = IntArray(2)
    private val lutTex = IntArray(1)
    private var width = 0
    private var height = 0
    private var lutCache: FilterLut? = null
    private val quad = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
        put(floatArrayOf(-1f,-1f,1f,-1f,-1f,1f,1f,1f)).position(0)
    }
    private val loc = mutableMapOf<String, Int>()
    private var pos = -1

    private fun init() {
        if (program != 0) return
        program = GlUtil.createProgram(GlUtil.getStringFromRaw(context, R.raw.source_filter_vertex),
            GlUtil.getStringFromRaw(context, R.raw.source_filter_fragment))
        check(program!=0) { "Could not link source-filter program" }
        pos = glGetAttribLocation(program, "aPos")
        for (name in listOf("uInput","uLut","uType","uPixel","p0","p1","uDomainMin","uDomainMax","uLutSize","uLutTiles")) {
            loc[name] = glGetUniformLocation(program,name)
        }
        glGenTextures(2,tex,0); glGenFramebuffers(2,fbo,0)
        glGenTextures(1,lutTex,0)
        glActiveTexture(GL_TEXTURE1)
        configureTexture(lutTex[0])
        val blank = ByteBuffer.allocateDirect(4).apply { put(byteArrayOf(0,0,0,-1));position(0) }
        glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA,1,1,0,GL_RGBA,GL_UNSIGNED_BYTE,blank)
        glUseProgram(program)
        glUniform1i(loc.getValue("uInput"),0);glUniform1i(loc.getValue("uLut"),1)
    }

    private fun configureTexture(id: Int) {
        glBindTexture(GL_TEXTURE_2D,id)
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_CLAMP_TO_EDGE)
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_CLAMP_TO_EDGE)
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR)
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_LINEAR)
    }

    private fun resize(w: Int,h: Int) {
        if (width == w && height == h) return
        glActiveTexture(GL_TEXTURE0)
        for (i in 0..1) {
            configureTexture(tex[i])
            glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA,w,h,0,GL_RGBA,GL_UNSIGNED_BYTE,null)
            glBindFramebuffer(GL_FRAMEBUFFER,fbo[i])
            glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex[i],0)
            check(glCheckFramebufferStatus(GL_FRAMEBUFFER)==GL_FRAMEBUFFER_COMPLETE) { "Source filter framebuffer incomplete" }
        }
        width=w;height=h
    }

    private fun uploadLut(lut: FilterLut) {
        if(lutCache == lut) return
        val n = lut.size
        val tiles = ceil(sqrt(n.toDouble())).toInt()
        val side = tiles*n
        val data = ByteBuffer.allocateDirect(side*side*4)
        for (b in 0 until n) for (g in 0 until n) for (r in 0 until n) {
            val i=3*(r+g*n+b*n*n);val j=4*((b/tiles*n+g)*side+b%tiles*n+r)
            for (c in 0..2) data.put(j+c,(lut.values[i+c]*255f).roundToInt().toByte())
            data.put(j+3,-1)
        }
        data.position(0)
        glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA,side,side,0,GL_RGBA,GL_UNSIGNED_BYTE,data)
        glUniform1f(loc.getValue("uLutSize"),n.toFloat());glUniform1f(loc.getValue("uLutTiles"),tiles.toFloat())
        glUniform3fv(loc.getValue("uDomainMin"),1,lut.min.toFloatArray(),0)
        glUniform3fv(loc.getValue("uDomainMax"),1,lut.max.toFloatArray(),0)
        lutCache=lut
    }

    // Restore owning framebuffer and viewport even on errors. The owner binds
    // its own program/attributes next, as RootEncoder BaseFilterRender expects.
    fun apply(input: Int,w: Int,h: Int,passes: List<FilterPass>): Int {
        if(passes.isEmpty())return input
        require(input>0&&w>0&&h>0&&passes.size<=8)
        val previous = IntArray(1)
        val viewport = IntArray(4)
        glGetIntegerv(GL_FRAMEBUFFER_BINDING,previous,0)
        glGetIntegerv(GL_VIEWPORT,viewport,0)
        try {
            init();resize(w,h)
            glUseProgram(program)
            glViewport(0,0,w,h)
            glBindBuffer(GL_ARRAY_BUFFER,0)
            quad.position(0)
            glVertexAttribPointer(pos,2,GL_FLOAT,false,0,quad)
            glEnableVertexAttribArray(pos)
            var source = input
            passes.forEachIndexed { i, pass ->
                val index=i%2
                glBindFramebuffer(GL_FRAMEBUFFER,fbo[index])
                glActiveTexture(GL_TEXTURE0);glBindTexture(GL_TEXTURE_2D,source)
                glUniform1i(loc.getValue("uType"),pass.type);glUniform2f(loc.getValue("uPixel"),1f/w,1f/h)
                glUniform4fv(loc.getValue("p0"),1,pass.uniform0,0)
                glUniform4fv(loc.getValue("p1"),1,pass.uniform1,0)
                pass.lut?.let { lut ->
                    glActiveTexture(GL_TEXTURE1);glBindTexture(GL_TEXTURE_2D,lutTex[0]);uploadLut(lut)
                }
                glDrawArrays(GL_TRIANGLE_STRIP,0,4)
                source=tex[index]
            }
            check(glGetError()==GL_NO_ERROR) { "Source filter GPU error" }
            return source
        }finally{
            if(pos>=0)glDisableVertexAttribArray(pos)
            glBindFramebuffer(GL_FRAMEBUFFER,previous[0]);glViewport(viewport[0],viewport[1],viewport[2],viewport[3])
            glActiveTexture(GL_TEXTURE0)
        }
    }

    fun release(){
        if(program==0)return
        glDeleteProgram(program)
        glDeleteTextures(2,tex,0);glDeleteFramebuffers(2,fbo,0);glDeleteTextures(1,lutTex,0)
        program=0;width=0;height=0;lutCache=null
    }
}
