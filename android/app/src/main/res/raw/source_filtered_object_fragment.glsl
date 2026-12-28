#extension GL_OES_EGL_image_external : require
precision mediump float;
uniform samplerExternalOES uObject;
uniform sampler2D uSampler;
uniform sampler2D uProcessed;
uniform int uEffects;
uniform float uAlpha;
varying vec2 vTextureCoord;
varying vec2 vTextureObjectCoord;
void main() {
  vec4 background = texture2D(uSampler, vTextureCoord);
  vec2 p = vTextureObjectCoord;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) {
    gl_FragColor = background;
  } else {
    vec4 camera = uEffects == 1 ? texture2D(uProcessed,p) : texture2D(uObject,p);
    gl_FragColor = mix(background,camera,camera.a*uAlpha);
  }
}
