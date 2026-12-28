attribute vec2 aPos; varying vec2 uv;
    void main(){gl_Position=vec4(aPos,0.,1.);uv=aPos*.5+.5;}
