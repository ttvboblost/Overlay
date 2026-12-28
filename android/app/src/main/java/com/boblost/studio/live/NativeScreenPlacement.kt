package com.boblost.studio.live

import android.content.Context
import android.opengl.GLES20
import com.pedro.encoder.input.gl.render.BaseRenderOffScreen
import com.pedro.encoder.input.gl.render.filters.BaseFilterRender
import com.pedro.encoder.utils.gl.GlUtil
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Percentages of the actual composition canvas, with a centered origin like
 * the editor. The GL input is already ScreenSource's one captured texture.
 * The private BLACK value is used during a source switch until geometry is
 * known; screen layers themselves are always visible.
 */
internal data class ScreenPlacement(val x: Float, val y: Float, val width: Float, val height: Float,
                                    val visible: Boolean = true) {
    val left get() = (x - width / 2f) / 100f
    val top get() = (y - height / 2f) / 100f
    val w get() = width / 100f
    val h get() = height / 100f

    // Reference mapping for tests: GL UV origin is bottom left, editor top left.
    internal fun inputUv(u: Float, v: Float): Pair<Float, Float>? {
        if (!visible) return null
        val a = (u - left) / w
        val b = ((1f - v) - top) / h
        return if (a in 0f..1f && b in 0f..1f) a to (1f - b) else null
    }

    companion object {
        val FULLSCREEN = ScreenPlacement(50f, 50f, 100f, 100f)
        val BLACK = FULLSCREEN.copy(visible = false)

        internal fun normalized(x: Float, y: Float, w: Float, h: Float): ScreenPlacement? {
            if (x !in 0f..100f || y !in 0f..100f || w !in .01f..1000f || h !in .01f..2000f) return null
            return ScreenPlacement(x, y, w, h)
        }

        fun from(json: JSONObject): ScreenPlacement? {
            if (json.opt("visible") != true) return null
            val x = (json.opt("x") as? Number)?.toFloat() ?: return null
            val y = (json.opt("y") as? Number)?.toFloat() ?: return null
            val w = (json.opt("width") as? Number)?.toFloat() ?: return null
            val h = (json.opt("height") as? Number)?.toFloat() ?: return null
            return normalized(x, y, w, h)
        }
    }
}

/**
 * One GPU transform of the existing ScreenSource texture (not a new capture).
 * Mounted at filter index 0, before the WebView and facecam filters. No CPU
 * framebuffer reads or extra MediaProjection. The rect is a single immutable
 * volatile value, so the GL thread cannot observe half a geometry update.
 */
internal class NativeScreenPlacementFilter(initial: ScreenPlacement, private val onGpuError: (() -> Unit)?=null) : BaseFilterRender() {
    private data class Input(val placement:ScreenPlacement,val filters:List<FilterPass>)
    @Volatile private var input = Input(initial,emptyList())
    var placement: ScreenPlacement
        get()=input.placement
        set(value){ input=input.copy(placement=value) }
    var filters: List<FilterPass>
        get()=input.filters
        set(value){ input=input.copy(filters=value) }
    fun update(placement:ScreenPlacement,filters:List<FilterPass>){input=Input(placement,filters)}
    private var failed=false
    private lateinit var gpu: SourceVideoFilterGpu
    private var program = -1
    private var positionHandle = -1
    private var uvHandle = -1
    private var samplerHandle = -1
    private var rectHandle = -1
    private var visibleHandle = -1
    private var effectsHandle = -1

    init {
        val vertices = floatArrayOf(
            -1f, -1f, 0f, 0f, 0f,
             1f, -1f, 0f, 1f, 0f,
            -1f,  1f, 0f, 0f, 1f,
             1f,  1f, 0f, 1f, 1f,
        )
        squareVertex = ByteBuffer.allocateDirect(vertices.size * BaseRenderOffScreen.FLOAT_SIZE_BYTES)
            .order(ByteOrder.nativeOrder()).asFloatBuffer()
        squareVertex.put(vertices).position(0)
    }

    override fun initGlFilter(context: Context) {
        gpu = SourceVideoFilterGpu(context)
        program = GlUtil.createProgram(
            """attribute vec4 aPosition;
                attribute vec2 aTextureCoord;
                varying vec2 uv;
                void main() { gl_Position = aPosition; uv = aTextureCoord; }""",
            """precision mediump float;
                uniform sampler2D uSampler;
                uniform vec4 uRect;
                uniform int uVisible;
                uniform int uEffects;
                varying vec2 uv;
                void main() {
                  vec2 p = vec2(uv.x, 1.0 - uv.y);
                  vec2 local = (p - uRect.xy) / uRect.zw;
                  if (uVisible == 0 || local.x < 0.0 || local.x > 1.0 || local.y < 0.0 || local.y > 1.0) {
                    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
                  } else {
                    vec4 source = texture2D(uSampler, vec2(local.x, 1.0 - local.y));
                    gl_FragColor = uEffects == 1 ? vec4(source.rgb * source.a, 1.0) : source;
                  }
                }"""
        )
        positionHandle = GLES20.glGetAttribLocation(program, "aPosition")
        uvHandle = GLES20.glGetAttribLocation(program, "aTextureCoord")
        samplerHandle = GLES20.glGetUniformLocation(program, "uSampler")
        rectHandle = GLES20.glGetUniformLocation(program, "uRect")
        visibleHandle = GLES20.glGetUniformLocation(program, "uVisible")
        effectsHandle = GLES20.glGetUniformLocation(program, "uEffects")
    }

    override fun drawFilter() {
        val next = input
        val p = next.placement
        val active = if(p.visible&&!failed)next.filters else emptyList()
        val source = try { gpu.apply(previousTexId, width, height, active) }
            catch (_:Throwable) {
                if(!failed){failed=true;onGpuError?.invoke()}
                previousTexId
            }
        GLES20.glUseProgram(program)
        squareVertex.position(BaseRenderOffScreen.SQUARE_VERTEX_DATA_POS_OFFSET)
        GLES20.glVertexAttribPointer(positionHandle, 3, GLES20.GL_FLOAT, false,
            BaseRenderOffScreen.SQUARE_VERTEX_DATA_STRIDE_BYTES, squareVertex)
        GLES20.glEnableVertexAttribArray(positionHandle)
        squareVertex.position(BaseRenderOffScreen.SQUARE_VERTEX_DATA_UV_OFFSET)
        GLES20.glVertexAttribPointer(uvHandle, 2, GLES20.GL_FLOAT, false,
            BaseRenderOffScreen.SQUARE_VERTEX_DATA_STRIDE_BYTES, squareVertex)
        GLES20.glEnableVertexAttribArray(uvHandle)
        GLES20.glUniform4f(rectHandle, p.left, p.top, p.w, p.h)
        GLES20.glUniform1i(visibleHandle, if (p.visible&&!failed) 1 else 0)
        GLES20.glUniform1i(samplerHandle, 0)
        GLES20.glUniform1i(effectsHandle, if (active.isNotEmpty()) 1 else 0)
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        if (active.isEmpty()) GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, previousTexId)
        else GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, source)
    }

    override fun disableResources() { GlUtil.disableResources(uvHandle, positionHandle) }
    override fun release() { if (::gpu.isInitialized) gpu.release(); GLES20.glDeleteProgram(program) }
}
