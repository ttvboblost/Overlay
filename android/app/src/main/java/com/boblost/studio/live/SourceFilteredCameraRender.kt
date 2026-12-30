package com.boblost.studio.live

import android.content.Context
import android.graphics.SurfaceTexture
import android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES
import android.opengl.GLES20.*
import android.os.Handler
import android.os.Looper
import android.view.Surface
import com.boblost.studio.R
import com.pedro.encoder.input.gl.render.filters.`object`.BaseObjectFilterRender
import com.pedro.encoder.utils.gl.GlUtil
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * One camera producer, an optional GPU-only per-source filter graph, then
 * the existing RootEncoder sprite composite. The previous screen texture
 * is only sampled by the final compositor; it never enters the graph.
 */
internal open class SourceFilteredCameraRender(
    private val ready: (SurfaceTexture) -> Unit,
    private val onGpuError: (() -> Unit)?=null
) : BaseObjectFilterRender() {
    var surfaceTexture: SurfaceTexture? = null
        private set
    var surface: Surface? = null
        private set
    @Volatile var filters: List<FilterPass> = emptyList()
    @Volatile var sourceSize: Pair<Int,Int> = 640 to 480
    @Volatile var cameraRotation = 0
    @Volatile var cameraMirror = false
    private lateinit var gpu: SourceVideoFilterGpu
    private val fbo = IntArray(1)
    private val rgba = IntArray(1)
    private var oesProgram = 0
    private var rgbaWidth=0
    private var rgbaHeight=0
    private var failed=false
    private val quad=ByteBuffer.allocateDirect(8*4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply{
        put(floatArrayOf(-1f,-1f,1f,-1f,-1f,1f,1f,1f)).position(0)
    }

    override fun initGlFilter(context: Context) {
        fragment=R.raw.source_filtered_object_fragment
        super.initGlFilter(context)
        gpu=SourceVideoFilterGpu(context)
        GlUtil.createExternalTextures(streamObjectTextureId.size,streamObjectTextureId,0)
        val texture=SurfaceTexture(streamObjectTextureId[0])
        texture.setDefaultBufferSize(width,height)
        surfaceTexture=texture;surface=Surface(texture)
        Handler(Looper.getMainLooper()).post { ready(texture) }
    }

    private fun toRgba(w:Int,h:Int):Int {
        val oldFbo=IntArray(1);val viewport=IntArray(4)
        glGetIntegerv(GL_FRAMEBUFFER_BINDING,oldFbo,0);glGetIntegerv(GL_VIEWPORT,viewport,0)
        try {
            if(oesProgram==0){
                oesProgram=GlUtil.createProgram(
                    "attribute vec2 aPos; varying vec2 uv; void main(){gl_Position=vec4(aPos,0.,1.);uv=aPos*.5+.5;}",
                    "#extension GL_OES_EGL_image_external : require\nprecision mediump float;uniform samplerExternalOES uCamera;varying vec2 uv;void main(){gl_FragColor=texture2D(uCamera,uv);}")
                check(oesProgram!=0) { "Could not link camera conversion shader" }
                glGenTextures(1,rgba,0);glGenFramebuffers(1,fbo,0)
            }
            glActiveTexture(GL_TEXTURE0);glBindTexture(GL_TEXTURE_2D,rgba[0])
            if(w!=rgbaWidth||h!=rgbaHeight){
                glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_CLAMP_TO_EDGE);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_CLAMP_TO_EDGE)
                glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_LINEAR)
                glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA,w,h,0,GL_RGBA,GL_UNSIGNED_BYTE,null)
                glBindFramebuffer(GL_FRAMEBUFFER,fbo[0]);glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,rgba[0],0)
                check(glCheckFramebufferStatus(GL_FRAMEBUFFER)==GL_FRAMEBUFFER_COMPLETE)
                rgbaWidth=w;rgbaHeight=h
            }else glBindFramebuffer(GL_FRAMEBUFFER,fbo[0])
            glViewport(0,0,w,h);glUseProgram(oesProgram);glBindBuffer(GL_ARRAY_BUFFER,0)
            val position=glGetAttribLocation(oesProgram,"aPos")
            quad.position(0);glVertexAttribPointer(position,2,GL_FLOAT,false,0,quad);glEnableVertexAttribArray(position)
            glBindTexture(GL_TEXTURE_EXTERNAL_OES,streamObjectTextureId[0]);glUniform1i(glGetUniformLocation(oesProgram,"uCamera"),0)
            glDrawArrays(GL_TRIANGLE_STRIP,0,4);glDisableVertexAttribArray(position)
            check(glGetError()==GL_NO_ERROR) { "Camera source conversion GPU error" }
            return rgba[0]
        }finally{
            glBindFramebuffer(GL_FRAMEBUFFER,oldFbo[0]);glViewport(viewport[0],viewport[1],viewport[2],viewport[3])
        }
    }

    override fun drawFilter(){
        surfaceTexture?.updateTexImage()
        val passes=filters
        val (w,h)=sourceSize
        val processed=if(!failed&&passes.isNotEmpty()&&alpha>0f&&streamObjectTextureId[0]>0)
            try{gpu.apply(toRgba(w,h),w,h,passes)}catch(_:Throwable){
                failed=true;onGpuError?.invoke();0
            } else 0
        super.drawFilter()
        glBindTexture(GL_TEXTURE_EXTERNAL_OES,streamObjectTextureId[0])
        glUniform1f(uAlphaHandle,if(streamObjectTextureId[0]==-1||failed)0f else alpha)
        // BaseObjectFilterRender intentionally owns its private program.
        // It has just selected that program and bound both samplers.
        val active=IntArray(1);glGetIntegerv(GL_CURRENT_PROGRAM,active,0)
        glUniform1i(glGetUniformLocation(active[0],"uEffects"),if(processed>0)1 else 0)
        glUniform1i(glGetUniformLocation(active[0],"uRotation"),cameraRotation)
        glUniform1i(glGetUniformLocation(active[0],"uMirror"),if(cameraMirror)1 else 0)
        glActiveTexture(GL_TEXTURE2);glBindTexture(GL_TEXTURE_2D,processed)
        glUniform1i(glGetUniformLocation(active[0],"uProcessed"),2)
    }

    override fun release(){
        super.release()
        surfaceTexture?.release();surface?.release();surfaceTexture=null;surface=null
        if(::gpu.isInitialized)gpu.release()
        if(oesProgram!=0){glDeleteProgram(oesProgram);glDeleteTextures(1,rgba,0);glDeleteFramebuffers(1,fbo,0);oesProgram=0}
    }
}
