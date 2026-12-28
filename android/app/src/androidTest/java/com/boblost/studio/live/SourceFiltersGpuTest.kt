package com.boblost.studio.live

import android.graphics.Color
import android.opengl.EGL14
import android.opengl.GLES20.*
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer

/** EGL pbuffer + actual RootEncoder filter classes. A synthetic Surface is
 * the producer; never opens a physical camera, network or user's content. */
@RunWith(AndroidJUnit4::class)
class SourceFiltersGpuTest {
    @Test fun actualNativeSurfaceAndScreenFiltersStayIndependent() {
        val ctx=InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals("com.boblost.studio.recordingqa",ctx.packageName)
        val display=EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        assertTrue(display!=EGL14.EGL_NO_DISPLAY)
        val versions=IntArray(2)
        assertTrue(EGL14.eglInitialize(display,versions,0,versions,1))
        val attribs=intArrayOf(EGL14.EGL_SURFACE_TYPE,EGL14.EGL_PBUFFER_BIT,EGL14.EGL_RENDERABLE_TYPE,EGL14.EGL_OPENGL_ES2_BIT,
            EGL14.EGL_RED_SIZE,8,EGL14.EGL_GREEN_SIZE,8,EGL14.EGL_BLUE_SIZE,8,EGL14.EGL_ALPHA_SIZE,8,EGL14.EGL_NONE)
        val configs=arrayOfNulls<android.opengl.EGLConfig>(1);val count=IntArray(1)
        assertTrue(EGL14.eglChooseConfig(display,attribs,0,configs,0,1,count,0));assertTrue(count[0]>0)
        val config=requireNotNull(configs[0])
        val context=EGL14.eglCreateContext(display,config,EGL14.EGL_NO_CONTEXT,intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION,2,EGL14.EGL_NONE),0)
        val pbuffer=EGL14.eglCreatePbufferSurface(display,config,intArrayOf(EGL14.EGL_WIDTH,64,EGL14.EGL_HEIGHT,64,EGL14.EGL_NONE),0)
        assertTrue(EGL14.eglMakeCurrent(display,pbuffer,pbuffer,context))
        val readFbo=IntArray(1);val screenTex=IntArray(1)
        glGenFramebuffers(1,readFbo,0);glGenTextures(1,screenTex,0)
        glBindTexture(GL_TEXTURE_2D,screenTex[0])
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST)
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_CLAMP_TO_EDGE);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_CLAMP_TO_EDGE)
        val screenPixels=ByteBuffer.allocateDirect(64*64*4)
        repeat(64*64){screenPixels.put(0);screenPixels.put(240.toByte());screenPixels.put(0);screenPixels.put((-1).toByte())}
        screenPixels.position(0)
        glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA,64,64,0,GL_RGBA,GL_UNSIGNED_BYTE,screenPixels)
        val placement=NativeScreenPlacementFilter(ScreenPlacement.FULLSCREEN)
        val camera=SourceFilteredCameraRender({})
        fun px(tex:Int,x:Int,y:Int):List<Int>{
            glBindFramebuffer(GL_FRAMEBUFFER,readFbo[0])
            glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex,0)
            assertEquals(GL_FRAMEBUFFER_COMPLETE,glCheckFramebufferStatus(GL_FRAMEBUFFER))
            val b=ByteBuffer.allocateDirect(4)
            glReadPixels(x,y,1,1,GL_RGBA,GL_UNSIGNED_BYTE,b)
            return (0..3).map{b.get(it).toInt() and 255}
        }
        fun assertDominant(pixel:List<Int>,channel:Int){
            assertTrue("expected channel "+channel+" in "+pixel,pixel[channel]>180)
            assertTrue("unexpected other channels "+pixel,(0..2).filter{it!=channel}.all{pixel[it]<45})
        }
        fun render(): Pair<List<Int>,List<Int>>{
            placement.draw()
            camera.setPreviousTexId(placement.texId)
            camera.draw()
            assertEquals(GL_NO_ERROR,glGetError())
            return px(camera.texId,4,4) to px(camera.texId,32,32)
        }
        try {
            placement.initGl(64,64,ctx,64,64);placement.initFBOLink();placement.setPreviousTexId(screenTex[0])
            camera.initGl(64,64,ctx,64,64);camera.initFBOLink();camera.sourceSize=64 to 64
            camera.setScale(50f,50f);camera.setPosition(25f,25f);camera.alpha=1f
            val surface=requireNotNull(camera.surface)
            val canvas=surface.lockCanvas(null)
            try{canvas.drawColor(Color.rgb(240,0,0))}finally{surface.unlockCanvasAndPost(canvas)}
            val deadline=SystemClock.elapsedRealtime()+3000
            var initial=render()
            while(initial.second[0]<180&&SystemClock.elapsedRealtime()<deadline){SystemClock.sleep(40);initial=render()}
            assertDominant(initial.first,1);assertDominant(initial.second,0)
            val shift=SourceVideoFilterConfig.parse(JSONArray("""[{"type":"color","params":{"hue":120}}]"""))
            assertEquals(1,shift.size)
            placement.update(ScreenPlacement.FULLSCREEN,shift)
            val screenOnly=render()
            assertDominant(screenOnly.first,2);assertEquals(initial.second,screenOnly.second)
            camera.filters=shift
            val both=render()
            assertEquals(screenOnly.first,both.first);assertDominant(both.second,1)
            placement.update(ScreenPlacement.FULLSCREEN,emptyList())
            val cameraOnly=render()
            assertEquals(initial.first,cameraOnly.first);assertEquals(both.second,cameraOnly.second)
            camera.filters=emptyList()
            val reset=render()
            assertEquals(initial,reset)
        } finally {
            camera.releaseFilter();placement.releaseFilter()
            glDeleteTextures(1,screenTex,0);glDeleteFramebuffers(1,readFbo,0)
            EGL14.eglMakeCurrent(display,EGL14.EGL_NO_SURFACE,EGL14.EGL_NO_SURFACE,EGL14.EGL_NO_CONTEXT)
            EGL14.eglDestroySurface(display,pbuffer);EGL14.eglDestroyContext(display,context);EGL14.eglTerminate(display)
        }
    }
}
