precision mediump float;
    uniform sampler2D uInput, uLut;
    uniform int uType;
    uniform vec2 uPixel;
    uniform vec4 p0,p1;
    uniform vec3 uDomainMin,uDomainMax;
    uniform float uLutSize,uLutTiles;
    varying vec2 uv;
    vec4 inputAt(vec2 p){return texture2D(uInput,clamp(p,0.,1.));}
    vec3 rgb2ycc(vec3 c){return vec3(dot(c,vec3(.299,.587,.114)),dot(c,vec3(-.169,-.331,.5)),dot(c,vec3(.5,-.419,-.081)));}
    vec3 rotateHue(vec3 c,float a){
      float co=cos(a),si=sin(a);
      vec3 k=vec3(.577350269);
      return c*co+cross(k,c)*si+k*dot(k,c)*(1.-co);
    }
    vec3 lutSample(vec2 rg,float b){
      float n=uLutSize, tile=uLutTiles;
      vec2 cell=vec2(mod(b,tile),floor(b/tile));
      return texture2D(uLut,(cell*n + rg*(n-1.) + .5)/(tile*n)).rgb;
    }
    void main(){
      vec4 c=inputAt(uv);
      if(uType==1){
        vec3 v=rotateHue(c.rgb,p0.x);
        float gray=dot(v,vec3(.2126,.7152,.0722));
        v=mix(vec3(gray),v,p0.y);
        v=(v-.5)*p0.z+.5+p0.w;
        v=pow(clamp(v,0.,1.),vec3(p1.x));
        v+=vec3(p1.y,0.,-p1.y);
        c.rgb=clamp(v,0.,1.);
      }else if(uType==2 || uType==3){
        vec3 avg=(inputAt(uv+vec2(uPixel.x,0.)).rgb+inputAt(uv-vec2(uPixel.x,0.)).rgb+
                  inputAt(uv+vec2(0.,uPixel.y)).rgb+inputAt(uv-vec2(0.,uPixel.y)).rgb)*.25;
        c.rgb=clamp(uType==2?c.rgb+(c.rgb-avg)*p0.x:mix(c.rgb,avg,p0.x),0.,1.);
      }else if(uType==4 || uType==5){
        float d=uType==4?length(rgb2ycc(c.rgb).yz-rgb2ycc(p0.rgb).yz):distance(c.rgb,p0.rgb)/1.73205;
        c.a*=smoothstep(p0.w,p0.w+max(.001,p1.x),d);
      }else if(uType==6){
        if(uv.x<p0.x||uv.x>1.-p0.y||1.-uv.y<p0.z||1.-uv.y>1.-p0.w)c=vec4(0.);
      }else if(uType==7){
        vec2 a=abs(uv-.5);
        float r=p0.x;
        vec2 q=max(a-vec2(.5-r),vec2(0.));
        float d=length(q)-r;
        c.a*=1.-smoothstep(-max(.001,p0.y),.001,d);
      }else if(uType==8){
        vec3 v=clamp((c.rgb-uDomainMin)/(uDomainMax-uDomainMin),0.,1.);
        float z=v.b*(uLutSize-1.);
        vec3 mapped=mix(lutSample(v.rg,floor(z)),lutSample(v.rg,min(uLutSize-1.,floor(z)+1.)),fract(z));
        c.rgb=mix(c.rgb,mapped,p0.x);
      }
      gl_FragColor=c;
    }
