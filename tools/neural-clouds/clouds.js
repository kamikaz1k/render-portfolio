/* Neural clouds: the Cumulus renderer with its bounced light made three ways.
   mode 0  by hand     the tuned exp() terms from renders/cumulus
   mode 1  network     60 readings per cell -> 32 -> 32 -> 7, run once per lighting change
   mode 2  path traced the truth the network was trained on
   Shape, single scattering, camera and film are the same in all three. */
window.NeuralClouds = function (canvas, opts = {}) {

const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
if (!gl) throw new Error('This sketch needs WebGL 2.');
if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This sketch needs float render targets.');

/* ------------------------------------------------------------------ */
/* World: kilometres, Y up. One box holds the cloud volume.            */
/* ------------------------------------------------------------------ */
const SPAN = [10, 6.4, 10], ORIGIN = [0, 3.2, 0], LOW_BASE = 0.55;
const NARROW = opts.small;
const DIM_FORM = [96, 62, 96];                      // scaffold distance field
const DIM_FIELD = NARROW ? [112, 72, 112] : [144, 92, 144];   // eroded distance + density
const DIM_LIGHT = NARROW ? [56, 36, 56] : [72, 46, 72];       // sun depth, sky openness, lit mass
const NOISE = 64, MAX_LOBES = 640;
const PIXELS = opts.pixels || (NARROW ? 150e3 : 380e3);              // ray-march budget per frame

const LIGHTS = {
  day:  { bearing: 78, elev: 40, sun: [1.42, 1.33, 1.2], zenith: [0.045, 0.17, 0.56], horizon: [0.50, 0.68, 0.90], ground: [0.20, 0.29, 0.40], amb: [0.30, 0.42, 0.66], bounce: [0.15, 0.16, 0.17], exposure: 0.9, haze: 1.0, halo: 1.0 },
  gold: { bearing: 62, elev: 9, sun: [2.0, 1.05, 0.44], zenith: [0.08, 0.16, 0.42], horizon: [0.92, 0.58, 0.32], ground: [0.26, 0.20, 0.22], amb: [0.24, 0.27, 0.44], bounce: [0.18, 0.12, 0.09], exposure: 0.95, haze: 1.1, halo: 1.0 },
  dusk: { bearing: 18, elev: 3, sun: [2.6, 0.82, 0.36], zenith: [0.06, 0.08, 0.24], horizon: [0.86, 0.38, 0.30], ground: [0.16, 0.12, 0.17], amb: [0.15, 0.15, 0.30], bounce: [0.10, 0.06, 0.07], exposure: 1.05, haze: 1.25, halo: 1.1 },
  dawn: { bearing: -42, elev: 5, sun: [2.1, 0.98, 0.72], zenith: [0.13, 0.17, 0.40], horizon: [0.94, 0.56, 0.54], ground: [0.24, 0.20, 0.30], amb: [0.27, 0.26, 0.46], bounce: [0.16, 0.11, 0.13], exposure: 0.95, haze: 1.5, halo: 0.9 },
  noon: { bearing: 112, elev: 66, sun: [1.14, 1.12, 1.07], zenith: [0.025, 0.12, 0.50], horizon: [0.36, 0.58, 0.88], ground: [0.16, 0.25, 0.34], amb: [0.26, 0.40, 0.68], bounce: [0.18, 0.19, 0.19], exposure: 0.86, haze: 0.7, halo: 0.8 },
  haze: { bearing: 8, elev: 22, sun: [1.75, 1.48, 1.08], zenith: [0.30, 0.38, 0.48], horizon: [0.80, 0.74, 0.62], ground: [0.36, 0.34, 0.32], amb: [0.36, 0.38, 0.42], bounce: [0.18, 0.16, 0.13], exposure: 0.82, haze: 3.2, halo: 1.5 },
  storm: { bearing: -82, elev: 17, sun: [1.42, 1.14, 0.80], zenith: [0.028, 0.045, 0.075], horizon: [0.13, 0.18, 0.23], ground: [0.045, 0.06, 0.075], amb: [0.10, 0.14, 0.21], bounce: [0.06, 0.07, 0.07], exposure: 1.0, haze: 1.3, halo: 0.4 },
  moon: { bearing: 120, elev: 38, sun: [0.50, 0.60, 0.86], zenith: [0.005, 0.01, 0.034], horizon: [0.028, 0.045, 0.095], ground: [0.01, 0.016, 0.03], amb: [0.04, 0.055, 0.11], bounce: [0.015, 0.02, 0.035], exposure: 1.35, haze: 0.9, halo: 0.6 },
};
// Shapes follow the cloud atlas. tile: repeats sideways. rough: how lumpy. fray: how much fine detail eats the
// edges. calm: heights over which the lumps fade into smooth ice or smooth wind.
const FORMS = {
  cumulus:  { latin: 'Cumulus mediocris', tile: 0, rough: 1, fray: 1, tear: 0.8, cam: { yaw: 0.35, pitch: -0.05, dist: 10.5, focus: [0, 1.7, 0] } },
  tower:    { latin: 'Cumulus congestus', tile: 0, rough: 1, fray: 1, tear: 0.6, cam: { yaw: -0.3, pitch: -0.1, dist: 13.5, focus: [0, 2.9, 0] } },
  anvil:    { latin: 'Cumulonimbus incus', tile: 0, rough: 1, fray: 1, tear: 0.4, calm: [3.3, 4.2, -91, -90], cam: { yaw: 0.3, pitch: -0.12, dist: 14, focus: [0, 2.75, 0] } },
  lens:     { latin: 'Altocumulus lenticularis', tile: 0, rough: 0.12, fray: 0.3, cam: { yaw: -0.25, pitch: -0.14, dist: 11.5, focus: [0, 2.7, 0] } },
  mackerel: { latin: 'Altocumulus floccus', tile: 1, rough: 0.5, fray: 0.9, cam: { yaw: 0.45, pitch: -0.36, dist: 7, focus: [0, 2.9, 0] } },
  thunder:  { latin: 'Cumulonimbus calvus', tile: 0, rough: 1, fray: 1, tear: 0.2, calm: [5.2, 6.4, 1.7, 2.05], base: 1.55, rain: 1, cam: { yaw: -0.2, pitch: -0.04, dist: 14.5, focus: [0, 2.75, 0] } },
  field:    { latin: 'Cumulus humilis', tile: 1, rough: 0.6, fray: 1, tear: 0.2, cam: { yaw: 0.5, pitch: -0.17, dist: 9.5, focus: [0, 1.95, 0] } },
  streets:  { latin: 'Cumulus radiatus', tile: 1, rough: 0.5, fray: 1, tear: 0.3, cam: { yaw: 0.35, pitch: 0.3, dist: 9, focus: [0, 1.0, 0] } },
};

const S = {
  form: 'cumulus', light: 'day', seed: 18, view: 0, mode: 1, gain: 0.65, fill: 0.7,
  bearing: 78, elev: 40, density: 1, erosion: 1, wind: 1,
  yaw: 0.35, pitch: -0.09, dist: 10.8, focus: [0, 2.3, 0],
  paused: false, time: 0,
};

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */
const VS = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2D;
`;

// One tileable tile. R: smooth value noise, four octaves. GBA: inverted Worley at three scales.
const FS_NOISE = HEAD + `
uniform float uZ; uniform float uN; out vec4 o;
vec3 rnd(ivec3 c,int period,uint salt){
  c=((c%period)+period)%period;
  uvec3 v=uvec3(c)+salt;
  v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  return vec3(v>>8u)/16777215.;
}
float value(vec3 p,int n,uint salt){
  p*=float(n); vec3 i=floor(p),f=p-i; f=f*f*(3.-2.*f); ivec3 c=ivec3(i);
  float a=mix(rnd(c,n,salt).x,rnd(c+ivec3(1,0,0),n,salt).x,f.x);
  float b=mix(rnd(c+ivec3(0,1,0),n,salt).x,rnd(c+ivec3(1,1,0),n,salt).x,f.x);
  float e=mix(rnd(c+ivec3(0,0,1),n,salt).x,rnd(c+ivec3(1,0,1),n,salt).x,f.x);
  float g=mix(rnd(c+ivec3(0,1,1),n,salt).x,rnd(c+ivec3(1,1,1),n,salt).x,f.x);
  return mix(mix(a,b,f.y),mix(e,g,f.y),f.z);
}
float worley(vec3 p,int n,uint salt){
  p*=float(n); ivec3 c=ivec3(floor(p)); float m=1.;
  for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    ivec3 q=c+ivec3(x,y,z); vec3 d=vec3(q)+rnd(q,n,salt)-p; m=min(m,dot(d,d));
  }
  return 1.-sqrt(m);
}
void main(){
  vec3 p=vec3(gl_FragCoord.xy,uZ+.5)/uN;
  float v=.56*value(p,4,11u)+.25*value(p,8,23u)+.13*value(p,16,37u)+.06*value(p,32,51u);
  o=vec4(v,worley(p,6,101u),worley(p,12,211u),worley(p,24,307u));
}`;

// Stage 1. Seeded ellipsoids, merged with a smooth maximum into a coarse signed distance.
const FS_FORM = HEAD + `
uniform sampler2D uLobes; uniform int uCount; uniform vec3 uDim,uSpan,uOrigin; uniform float uZ; uniform float uTile;
out vec4 o;
void main(){
  vec3 p=(vec3(gl_FragCoord.xy,uZ+.5)/uDim-.5)*uSpan+uOrigin;
  float d=-1.;
  for(int i=0;i<uCount;i++){
    vec4 a=texelFetch(uLobes,ivec2(i,0),0), b=texelFetch(uLobes,ivec2(i,1),0);
    vec3 e=p-a.xyz;
    if(uTile>.5) e.xz-=uSpan.xz*floor(e.xz/uSpan.xz+.5);
    float k0=length(e/b.xyz), v;
    if(k0<1.) v=(1.-k0)*min(b.x,min(b.y,b.z));
    else v=k0*(1.-k0)/max(length(e/(b.xyz*b.xyz)),1e-4);
    float h=max(a.w-abs(d-v),0.);
    d=max(d,v)+.25*h*h/a.w;
  }
  o=vec4(clamp(d/1.2+.5,0.,1.));
}`;

const COMMON = `
uniform sampler3D uNoise,uForm,uField,uLight;
uniform vec3 uSpan,uOrigin,uSeedOff;
uniform float uSigma,uErosion,uBase,uTile,uRough,uTear; uniform vec4 uCalm; uniform vec3 uIce;
vec4 N(vec3 p){return textureLod(uNoise,p,0.);}
vec3 toUV(vec3 p){return (p-uOrigin)/uSpan+.5;}
// Rounded billows with sharp creases between them, the cauliflower look of a growing cloud.
float cell(vec4 n){vec3 w=1.-n.gba;return .78-dot(w*w,vec3(.6,.28,.12))-.56;}
float mask(float d){return smoothstep(-.01,.13,d);}
// How lumpy the surface is at this height: lumps fade where cloud turns to ice above, and in smooth inflow below.
float lumps(float y){return mix(1.,.2,max(smoothstep(uCalm.x,uCalm.y,y),smoothstep(uCalm.w,uCalm.z,y)));}
// An anvil is falling ice. Its fibres fan out downwind from a point behind the updraught (uIce: x, direction, strength).
float comb(vec3 p,float fine){
  vec2 s=vec2((p.x-uIce.x)*uIce.y,p.z);
  vec3 u=vec3(atan(s.y,max(s.x,.05))*fine,length(s)*.045,p.y*.22)+uSeedOff*.13;
  return .4*N(u).r+.6*N(u*vec3(2.7,1.6,1.8)).r-.5;
}
float iceAt(vec3 p){return uIce.z*smoothstep(3.55,4.05,p.y);}
`;

// Stage 2. Warp the lookup, then add noise to the distance so edges fray and the core stays solid.
const FS_FIELD = HEAD + COMMON + `
uniform vec3 uDim; uniform float uZ; out vec4 o;
float macro(vec3 p){return (textureLod(uForm,toUV(p),0.).r-.5)*1.2;}
void main(){
  vec3 uv=vec3(gl_FragCoord.xy,uZ+.5)/uDim, p=(uv-.5)*uSpan+uOrigin, s=p+uSeedOff;
  vec4 m=N(s*.1);
  vec4 a=N(s*.2+.11*(m.gbr-.5));
  vec4 b=N(s*.5+.07*(a.brg-.5));
  // Where a cloud turns to ice or lies in smooth wind (uCalm, a height range) the lumps fade out.
  float r=uRough*lumps(p.y);
  vec3 q=p+r*(.24*(a.rgb-vec3(.5,.56,.56))+.18*(m.gbr-vec3(.56,.56,.5)));
  float d=macro(q);
  d+=r*(.14*(m.r-.5)+.34*cell(a));
  d+=uErosion*r*(.30*cell(b)+.05*(b.r-.5))-.01;
  // Dry air tears some stretches of the outline into scraps and leaves others whole. The core is out of its reach.
  float torn=uTear*uErosion*lumps(p.y)*smoothstep(.40,.60,m.b)*smoothstep(.36,.08,abs(d));
  d+=torn*(2.1*(N(s*.8+.16*(b.rgb-.5)).r-.5)-.09);
  float ice=iceAt(p);
  if(ice>0.){
    float far=smoothstep(5.2,9.4,length(vec2(p.x-uIce.x,p.z*1.9)));
    d+=ice*(comb(p,6.5)*(.10+.55*far)-.015*far);
  }
  d=min(d,(p.y-uBase)*.9+.10*(m.g-.56)+.07*cell(b));
  vec3 e=abs(uv-.5);
  float wall=uTile>.5?e.y:max(e.x,max(e.y,e.z));
  d=mix(d,-.6,smoothstep(.45,.495,wall));
  o=vec4(clamp(d/1.2+.5,0.,1.),mask(d),0.,1.);
}`;

// Stage 3. What the sun and sky can reach, stored once per lighting change.
const FS_LIGHT = HEAD + COMMON + `
uniform vec3 uDim,uSunDir; uniform float uZ; out vec4 o;
float dens(vec3 uv,float lod){return textureLod(uField,uv,lod).g;}
void main(){
  vec3 uv=vec3(gl_FragCoord.xy,uZ+.5)/uDim, dir=uSunDir/uSpan, u=uv;
  float tau=0., s=.07;
  for(int i=0;i<16;i++){
    tau+=s*dens(u+dir*(s*.5),max(0.,float(i)*.3-.6));
    if(tau*uSigma>60.)break;
    u+=dir*s; s*=1.3;
  }
  tau*=uSigma;
  vec3 up=vec3(0.,1./uSpan.y,0.);
  float cover=.3*dens(uv+up*.12,1.)+.3*dens(uv+up*.35,2.)+.24*dens(uv+up*.8,3.)+.16*dens(uv+up*1.6,4.);
  float mass=dens(uv,1.)*(.65*exp(-.22*tau)+.35*exp(-.05*tau));
  float lower=.5*dens(uv-up*.15,1.)+.5*dens(uv-up*.4,2.);
  o=vec4(1./(1.+.25*tau),exp(-3.5*cover),mass,exp(-4.*lower));
}`;

// Stage 4. The camera ray: jittered steps, Beer-Lambert, light from the cache.
const FS_MARCH = HEAD + COMMON + `
uniform vec2 uRes,uSub; uniform vec3 uEye; uniform mat3 uCam; uniform float uTan;
uniform vec3 uSunDir,uSunCol,uZenith,uHorizon,uGround,uAmb,uBounce,uFocus;
uniform float uTime,uWind,uHaze,uHalo,uExposure,uSeq,uBlend;
uniform int uView; uniform sampler2D uHistory;
uniform sampler3D uMsA,uMsB; uniform int uMode,uLinear; uniform float uGain,uFill;
out vec4 o;

vec3 skyColor(vec3 rd,float mu,out vec3 air){
  float y=rd.y;
  vec3 c=mix(uHorizon,uZenith,1.-exp(-3.4*max(y,0.)));
  c=mix(c,uGround,(1.-exp(-9.*max(-y,0.)))*.9);
  float a=max(0.,1.-mu);
  c+=uSunCol*uHalo*(.035*exp(-5.*a)+.11*exp(-34.*a));
  air=c;
  c+=uSunCol*uHalo*(.5*exp(-420.*a)+2.4*exp(-5200.*a));
  c+=uSunCol*26.*smoothstep(.99990,.99996,mu);
  return c;
}
// Motion is a moving lookup coordinate. The baked volume never changes.
vec3 warp(vec3 p){
  float h=clamp(p.y/5.,0.,1.), t=uTime*uWind;
  vec3 q=p;
  if(uTile>.5){ q.x-=t*.055; q.z-=t*.016; }
  else q.x-=.55*sin(t*.017)*h*h;
  q.x+=.13*sin(.9*p.y+t*.041)*h;
  q.y-=.15*sin(.7*p.x+.5*p.z+t*.047)*h+.07*sin(t*.031+1.3*p.z)*h;
  q.z+=.11*sin(.8*p.x-t*.037+2.)*h;
  return q;
}
// Fine erosion added at render time, scrolling so edges peel and re-form.
float detail(vec3 q,float d){
  vec3 sc=uTime*uWind*vec3(-.0042,-.0023,.0013);
  vec4 a=N(q*.8+sc);
  vec4 b=N(q*2.4+.05*(a.brg-.5)+sc*1.8);
  float r=(.4+.6*uRough)*lumps(q.y), ice=iceAt(q);
  if(ice>0.)d+=ice*.30*comb(q,15.);
  return d+uErosion*r*(.2*cell(a)+.06*(a.r-.5)+.085*cell(b));
}
float hg(float mu,float g){float d=1.+g*g-2.*g*mu;return (1.-g*g)/(d*sqrt(d));}
float sunDepth(vec3 q,float k){
  vec3 uv=toUV(q), dir=uSunDir/uSpan;
  vec3 n=q+.04*uSunDir;
  float d1=(textureLod(uField,toUV(n),0.).r-.5)*1.2;
  if(abs(d1)<.3)d1=detail(n,d1);
  float k2=textureLod(uField,uv+.14*dir,0.).g;
  float c=textureLod(uLight,uv+.22*dir,0.).r;
  return (.02*k+.07*mask(d1)+.13*k2)*uSigma+(1./max(.02,c)-1.)/.25;
}
vec3 gRay;
// Bounced light from the volume: an average, a direction it leans, and a lobe around the sun.
vec3 shadeVolume(vec3 uv,float tau,float mu,float phase){
  vec4 A=textureLod(uMsA,uv,0.), B=textureLod(uMsB,uv,0.);
  vec3 s=uSunDir, u=normalize(vec3(0.,1.,0.)-s*s.y), w=cross(s,u);
  float J=A.x+dot(A.yzw,vec3(dot(gRay,s),dot(gRay,u),dot(gRay,w)))+B.x*(1.5*mu*mu-.5);
  if(uView==1)return uGain*uSunCol*phase*exp(-tau);
  return uGain*(uSunCol*(phase*exp(-tau)+.705*max(J,0.))+uFill*(uAmb*B.y+uBounce*B.z));
}
vec3 shade(vec3 q,float k,float mu,float phase){
  vec3 uv=toUV(q);
  float tau=sunDepth(q,k);
  if(uMode>0)return shadeVolume(uv,tau,mu,phase);
  vec4 ap=textureLod(uLight,uv,0.);
  float h=clamp((q.y-uBase)/3.2,0.,1.);
  float beam=phase*exp(-tau);
  // Later scattering orders: weaker extinction, broader lobe.
  float multi=(.40+.10*mu)*exp(-.30*tau)+.22*exp(-.09*tau)+.07*exp(-.03*tau);
  float ind=textureLod(uLight,uv,2.).b*.22+textureLod(uLight,uv+vec3(0.,.04,0.),3.5).b*.30;
  vec3 fill=uAmb*(.06+.5*ap.g)*(.4+.6*h)+uBounce*(.5*(1.-h))*(.3+.7*ap.a);
  float sc=uView==1?0.:1.;
  return uSunCol*(beam+sc*(multi+ind))+sc*fill*step(.001,uFill);
}
vec2 hitBox(vec3 ro,vec3 rd){
  vec3 hs=.5*uSpan; if(uTile>.5)hs.xz=vec2(30.);
  vec3 sg=vec3(rd.x<0.?-1.:1.,rd.y<0.?-1.:1.,rd.z<0.?-1.:1.);
  vec3 inv=sg/max(abs(rd),vec3(1e-6));
  vec3 a=(uOrigin-hs-ro)*inv, b=(uOrigin+hs-ro)*inv;
  vec3 lo=min(a,b), hi=max(a,b);
  return vec2(max(0.,max(lo.x,max(lo.y,lo.z))),min(hi.x,min(hi.y,hi.z)));
}
vec3 film(vec3 x){
  x*=uExposure;
  x=x*(2.51*x+.03)/(x*(2.43*x+.59)+.14);
  return pow(clamp(x,0.,1.),vec3(.4545));
}
void main(){
  vec2 uv=(2.*(gl_FragCoord.xy+uSub)-uRes)/uRes.y;
  vec3 rd=normalize(uCam*vec3(uv*uTan,1.));
  gRay=rd;
  float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uSeq);
  float mu=clamp(dot(rd,uSunDir),-1.,1.);
  vec3 air; vec3 bg=skyColor(rd,mu,air);
  vec2 b=hitBox(uEye,rd);
  float phase=.20+.34*hg(mu,.6)+.045*hg(mu,.88)+.12*hg(mu,-.3);
  float T=1., first=0., t=b.x; vec3 sum=vec3(0.);
  bool cut=false;
  if(uView==2){
    vec3 f=uCam[2]; float den=dot(rd,f);
    float tp=dot(uFocus-uEye,f)/max(den,1e-4);
    if(tp>t){
      t=tp;
      vec3 q=warp(uEye+rd*tp);
      float d=(textureLod(uField,toUV(q),0.).r-.5)*1.2;
      if(d>-.3)d=detail(q,d);
      float k=mask(d);
      if(k>.03){
        float lit=exp(-.07*sunDepth(q,k));
        float line=smoothstep(.0,.1,abs(fract(d*8.)-.5));
        vec3 c=mix(vec3(.10,.2,.5),vec3(1.2,.86,.4),lit)*(.7+.3*line);
        c=mix(c,vec3(1.1),smoothstep(.1,.0,d)*.8);
        float al=smoothstep(.03,.3,k);
        sum=c*al; T=1.-al; first=al*tp; cut=true;
      }
    }
  }
  for(int i=0;i<220;i++){
    if(t>=b.y||T<.01)break;
    float ds=.045*(1.+.05*t);
    vec3 q=warp(uEye+rd*(t+jit*ds));
    vec3 u=toUV(q);
    if(textureLod(uField,u,3.).g<.004){ t+=ds*4.; continue; }
    float d=(textureLod(uField,u,0.).r-.5)*1.2;
    if(d<-.3){ t+=ds; continue; }
    d=detail(q,d);
    float k=mask(d);
    if(k>.001){
      vec3 L=shade(q,k,mu,phase);
      float w=T*(1.-exp(-k*uSigma*ds));
      sum+=w*L; first+=w*t; T-=w;
    }
    t+=ds;
  }
  T*=smoothstep(.01,.02,T);
  float farT=uTile>.5?30.:max(b.y,b.x);
  float travel=first+T*farT;
  float fog=1.-exp(-.011*uHaze*travel);
  if(uTile>.5)fog=1.-(1.-fog)*(1.-smoothstep(9.,27.,travel));
  if(cut)fog=0.;
  vec3 rad=mix(sum,air*(1.-T),fog)+T*bg;
  vec2 e=gl_FragCoord.xy/uRes-.5;
  vec3 col=film(rad*(1.-.42*dot(e,e)));
  vec4 old=textureLod(uHistory,gl_FragCoord.xy/uRes,0.);
  if(uLinear>0)col=rad;
  o=mix(vec4(col,T),old,uBlend)+vec4(vec3((jit-.5)/255.),0.);
}`;

// Stage 5. Upscale, bloom from mips, rays cast from the sun through the saved transmittance, grain.
const FS_LENS = HEAD + `
uniform sampler2D uImg; uniform vec2 uOut,uSunUV; uniform float uShaft,uAspect,uSeq; uniform vec3 uSunCol;
out vec4 o;
void main(){
  vec2 uv=gl_FragCoord.xy/uOut;
  vec4 c=textureLod(uImg,uv,0.);
  vec3 bloom=textureLod(uImg,uv,3.).rgb*.6+textureLod(uImg,uv,5.).rgb*.4;
  vec3 col=c.rgb+max(bloom-.62,0.)*.3*(1.-c.rgb);
  float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uSeq);
  if(uShaft>0.){
    vec2 ray=uSunUV-uv; float r=length(ray*vec2(uAspect,1.));
    float reach=min(1.,.55/max(r,.001)), acc=0.;
    for(int i=0;i<18;i++){
      float tt=(float(i)+n)/18.; vec2 p=uv+ray*tt*reach;
      acc+=max(0.,textureLod(uImg,p,2.).a-textureLod(uImg,p,6.).a-.04)*(.4+tt);
    }
    vec3 tint=uSunCol/max(uSunCol.r,max(uSunCol.g,uSunCol.b));
    col+=tint*uShaft*(acc/18.)*exp(-2.2*r)*(1.-col);
  }
  o=vec4(col+(n-.5)*.012,1.);
}`;

/* ------------------------------------------------------------------ */
/* Bounced light, three ways: by hand (above), path traced, or learned  */
/* ------------------------------------------------------------------ */
// Sun depth marched properly, plus how brightly lit each bit of cloud is. Both later passes read this.
const FS_AUX = HEAD + COMMON + `
uniform vec3 uDim,uSunDir; uniform float uZ; out vec4 o;
void main(){
  vec3 uv=vec3(gl_FragCoord.xy,uZ+.5)/uDim, dir=uSunDir/uSpan;
  float tau=0., s=.05, t=0.;
  for(int i=0;i<90;i++){
    vec3 q=uv+dir*(t+.5*s);
    if(q.y>1.||q.y<0.||tau*uSigma>90.)break;
    if(uTile<.5&&(q.x<0.||q.x>1.||q.z<0.||q.z>1.))break;
    tau+=s*textureLod(uField,q,0.).g; t+=s; s*=1.025;
  }
  tau*=uSigma;
  float k=textureLod(uField,uv,0.).g;
  o=vec4(tau,k*exp(-.15*tau),k*exp(-tau),k);
}`;

// Ground truth. From each cell, send paths out in random directions and let them bounce until they leave.
const PHASE = `
const vec4 PW=vec4(.20,.34,.045,.12)/.705; const vec4 PG=vec4(0.,.6,.88,-.3);
float hg1(float mu,float g){float d=1.+g*g-2.*g*mu;return (1.-g*g)/(d*sqrt(d));}
float phaseN(float mu){return PW.x+PW.y*hg1(mu,PG.y)+PW.z*hg1(mu,PG.z)+PW.w*hg1(mu,PG.w);}
`;
const FS_TRACE = HEAD + COMMON + PHASE + `
uniform sampler3D uAux; uniform vec3 uDim,uSunDir; uniform float uZ; uniform int uPaths; uniform uint uRun;
layout(location=0) out vec4 oA; layout(location=1) out vec4 oB;
uint st; float rnd(){st=st*747796405u+2891336453u;uint w=((st>>((st>>28u)+4u))^st)*277803737u;w=(w>>22u)^w;return float(w>>8u)/16777216.;}
vec3 ball(){float z=2.*rnd()-1.,a=6.2831853*rnd(),r=sqrt(max(0.,1.-z*z));return vec3(r*cos(a),r*sin(a),z);}
vec3 scatter(vec3 d){
  float r=rnd(),g=r<PW.x?0.:r<PW.x+PW.y?PG.y:r<PW.x+PW.y+PW.z?PG.z:PG.w;
  float c; if(abs(g)<.01)c=2.*rnd()-1.; else{float q=(1.-g*g)/(1.-g+2.*g*rnd());c=(1.+g*g-q*q)/(2.*g);}
  float a=6.2831853*rnd(),n=sqrt(max(0.,1.-c*c));
  vec3 e=abs(d.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.), x=normalize(cross(e,d)), y=cross(d,x);
  return normalize(d*c+n*(x*cos(a)+y*sin(a)));
}
void main(){
  vec3 uv0=vec3(gl_FragCoord.xy,uZ+.5)/uDim;
  oA=vec4(0.);oB=vec4(0.);
  if(textureLod(uField,uv0,1.5).g<.002)return;
  ivec3 c=ivec3(gl_FragCoord.xy,uZ);
  st=uint(c.x+97*c.y+9973*c.z)*2654435761u+uRun*40503u; rnd(); st^=st>>13u; rnd();
  vec3 s=uSunDir, u=normalize(vec3(0.,1.,0.)-s*s.y), w=cross(s,u);
  for(int n=0;n<uPaths;n++){
    vec3 p=uv0, d0=ball(), d=d0; float L=0.;
    for(int i=0;i<900;i++){
      bool empty=textureLod(uField,p,3.).g<.004;
      p+=d/uSpan*(empty?.18:-log(1.-rnd())/uSigma);
      if(p.y>1.||p.y<0.||(uTile<.5&&(p.x<0.||p.x>1.||p.z<0.||p.z>1.))||(uTile>.5&&max(abs(p.x-.5),abs(p.z-.5))>3.)){
        if(d.y>0.)oB.y+=1.; else oB.z+=1.; break;
      }
      if(empty||rnd()>textureLod(uField,p,0.).g)continue;
      L+=phaseN(dot(d,s))*exp(-textureLod(uAux,p,0.).r);
      d=scatter(d);
    }
    float m=dot(d0,s);
    oA+=vec4(L,3.*L*vec3(m,dot(d0,u),dot(d0,w)));
    oB.x+=5.*L*(1.5*m*m-.5);
  }
  // The phase function blurs direction: each band keeps only part of its strength.
  vec4 g2=PG*PG; float g1=dot(PW,PG), gg=dot(PW,g2);
  oA*=vec4(1.,vec3(g1))/float(uPaths); oB*=vec4(gg,1.,1.,1.)/float(uPaths);
}`;

// What the network looks at: 60 cheap readings around the cell, turned to face the sun.
const FEATURES = `
uniform sampler3D uAux; uniform vec3 uSunDir;
vec4 AX(vec3 p,float lod){return textureLod(uAux,p,lod);}
void features(vec3 uv,out vec4 f[15]){
  vec3 s=uSunDir, u=normalize(vec3(0.,1.,0.)-s*s.y), w=cross(s,u), up=vec3(0.,1.,0.);
  float sc=uSigma/14.;
  vec4 R=vec4(.14,.35,.8,1.8), M=vec4(.7,1.8,3.,4.2);
  for(int i=0;i<4;i++){
    float r=R[i],m=M[i]; vec3 a=r*s/uSpan,b=r*u/uSpan,c=r*w/uSpan,e=r*up/uSpan;
    vec4 p0=AX(uv+a,m),p1=AX(uv-a,m),p2=AX(uv+b,m),p3=AX(uv-b,m),p4=AX(uv+c,m),p5=AX(uv-c,m);
    f[i]=vec4(p0.a,p1.a,p2.a,p3.a)*sc;
    f[4+i/2][(i%2)*2]=p4.a*sc; f[4+i/2][(i%2)*2+1]=p5.a*sc;
    f[6+i/2][(i%2)*2]=AX(uv+e,m).a*sc; f[6+i/2][(i%2)*2+1]=AX(uv-e,m).a*sc;
    if(i==1){f[8]=vec4(p0.g,p1.g,p2.g,p3.g);f[10].xy=vec2(p4.g,p5.g);}
    if(i==2){f[9]=vec4(p0.g,p1.g,p2.g,p3.g);f[10].zw=vec2(p4.g,p5.g);}
  }
  vec4 c0=AX(uv,0.),c1=AX(uv,1.),c2=AX(uv,2.5),c3=AX(uv,4.),c4=AX(uv,5.);
  f[11]=vec4(c0.a,c2.a,c3.a,c4.a)*sc;
  f[12]=vec4(c1.g,c2.g,c3.g,c4.g);
  f[13]=vec4(exp(-c0.r),exp(-.3*c0.r),exp(-.08*c0.r),min(c0.r*.05,3.));
  f[14]=vec4(c1.b,c2.b,s.y,sc);
}`;
const FS_FEAT = HEAD + COMMON + FEATURES + `
uniform vec3 uDim; uniform float uZ; uniform int uPick; out vec4 o;
void main(){vec4 f[15];features(vec3(gl_FragCoord.xy,uZ+.5)/uDim,f);o=f[uPick];}`;

// The whole network: 60 numbers in, two layers of 32, 7 numbers out. Runs once per cell when the light changes.
const FS_NET = HEAD + COMMON + FEATURES + `
uniform vec3 uDim; uniform float uZ; uniform sampler2D uW;
layout(location=0) out vec4 oA; layout(location=1) out vec4 oB;
vec4 W(int i){return texelFetch(uW,ivec2(i,0),0);}
vec4 act(vec4 x){return x/(1.+exp(-clamp(x,-30.,30.)));}
void main(){
  vec3 uv=vec3(gl_FragCoord.xy,uZ+.5)/uDim; oA=vec4(0.);oB=vec4(0.);
  if(textureLod(uField,uv,1.5).g<.002)return;
  vec4 f[15],h[8],g[8]; features(uv,f); int k=0;
  for(int j=0;j<8;j++){vec4 v=W(k++);for(int i=0;i<15;i++){v+=mat4(W(k),W(k+1),W(k+2),W(k+3))*f[i];k+=4;}h[j]=act(v);}
  for(int j=0;j<8;j++){vec4 v=W(k++);for(int i=0;i<8;i++){v+=mat4(W(k),W(k+1),W(k+2),W(k+3))*h[i];k+=4;}g[j]=act(v);}
  vec4 y[2];
  for(int j=0;j<2;j++){vec4 v=W(k++);for(int i=0;i<8;i++){v+=mat4(W(k),W(k+1),W(k+2),W(k+3))*g[i];k+=4;}y[j]=v;}
  float a=max(y[0].x,0.); a*=a;
  oA=vec4(a,y[0].yzw*(a+.1)); oB=vec4(y[1].x*(a+.1),clamp(y[1].yz,0.,1.),0.);
}`;

/* ------------------------------------------------------------------ */
/* GL helpers                                                          */
/* ------------------------------------------------------------------ */
function program(fs, name) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(name + ': ' + gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(name + ': ' + gl.getProgramInfoLog(p));
  const loc = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(p, i); loc[u.name] = { l: gl.getUniformLocation(p, u.name), t: u.type }; }
  return { p, loc };
}
function use(prog, values) {
  gl.useProgram(prog.p);
  for (const k in values) {
    const u = prog.loc[k]; if (!u) continue;
    const v = values[k];
    switch (u.t) {
      case gl.FLOAT: gl.uniform1f(u.l, v); break;
      case gl.UNSIGNED_INT: gl.uniform1ui(u.l, v); break;
      case gl.INT: case gl.SAMPLER_2D: case gl.SAMPLER_3D: gl.uniform1i(u.l, v); break;
      case gl.FLOAT_VEC2: gl.uniform2fv(u.l, v); break;
      case gl.FLOAT_VEC3: gl.uniform3fv(u.l, v); break;
      case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.l, false, v); break;
    }
  }
}
function tex3(unit, internal, format, dim, mips, repeat) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_3D, t);
  const levels = mips ? Math.floor(Math.log2(Math.max(...dim))) + 1 : 1;
  gl.texStorage3D(gl.TEXTURE_3D, levels, internal, dim[0], dim[1], dim[2]);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, w);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, w);
  return { t, unit, dim, mips };
}
function setWrap(tex, tile) {
  gl.activeTexture(gl.TEXTURE0 + tex.unit); gl.bindTexture(gl.TEXTURE_3D, tex.t);
  const w = tile ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, w);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
const fbo = gl.createFramebuffer();
function bake(prog, tex, values, tex2, blend, z0 = 0, z1 = tex.dim[2]) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.viewport(0, 0, tex.dim[0], tex.dim[1]);
  use(prog, values);
  gl.uniform3fv(prog.loc.uDim ? prog.loc.uDim.l : null, tex.dim);
  if (tex2) gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  if (blend) { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, blend); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); }
  for (let z = z0; z < z1; z++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex.t, 0, z);
    if (tex2) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, tex2.t, 0, z);
    gl.uniform1f(prog.loc.uZ.l, z);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
  if (tex2) { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0]); }
  if (blend) gl.disable(gl.BLEND);
  if (tex.mips) { gl.activeTexture(gl.TEXTURE0 + tex.unit); gl.bindTexture(gl.TEXTURE_3D, tex.t); gl.generateMipmap(gl.TEXTURE_3D); }
}

let P, tNoise, tForm, tField, tLight, tLobes;
try {
  P = {
    noise: program(FS_NOISE, 'noise'), form: program(FS_FORM, 'scaffold'), field: program(FS_FIELD, 'erosion'),
    light: program(FS_LIGHT, 'light'), march: program(FS_MARCH, 'march'), aux: program(FS_AUX, 'aux'), net: program(FS_NET, 'net'), lens: program(FS_LENS, 'lens'),
  };
} catch (err) {
  throw err;
}
gl.bindVertexArray(gl.createVertexArray());
gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);

// Texture units: 0 noise, 1 scaffold, 2 field, 3 light, 4 history, 5 lobes.
tNoise = tex3(0, gl.RGBA8, gl.RGBA, [NOISE, NOISE, NOISE], false, true);
tForm = tex3(1, gl.R8, gl.RED, DIM_FORM, false, false);
tField = tex3(2, gl.RG8, gl.RG, DIM_FIELD, true, false);
tLight = tex3(3, gl.RGBA8, gl.RGBA, DIM_LIGHT, true, false);
const tAux = tex3(6, gl.RGBA16F, gl.RGBA, DIM_FIELD, true, false);
const tNet = [7, 8].map(u => tex3(u, gl.RGBA16F, gl.RGBA, DIM_LIGHT, false, false));
const tTrace = [9, 10].map(u => tex3(u, gl.RGBA16F, gl.RGBA, DIM_LIGHT, false, false));
const tW = gl.createTexture();
gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, tW);
gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 818, 1);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
tLobes = gl.createTexture();
gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, tLobes);
gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, MAX_LOBES, 2);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
bake(P.noise, tNoise, { uN: NOISE });

/* ------------------------------------------------------------------ */
/* Stage 1 on the CPU: the recipe that places the ellipsoids           */
/* ------------------------------------------------------------------ */
function rng(seed) {
  let n = seed >>> 0;
  return () => { n = (n + 0x6D2B79F5) >>> 0; let v = Math.imul(n ^ (n >>> 15), 1 | n); v ^= v + Math.imul(v ^ (v >>> 7), 61 | v); return ((v ^ (v >>> 14)) >>> 0) / 4294967296; };
}
let ice = [0, 1, 0]; // where an anvil streams from, which way, how strongly combed
function buildLobes(form, seed) {
  ice = [0, 1, 0];
  const BASE = FORMS[form].base || LOW_BASE;
  const R = rng(seed * 7919 + 13), J = a => (R() * 2 - 1) * a;
  const data = new Float32Array(MAX_LOBES * 8); let n = 0;
  const puff = (x, y, z, rx, ry, rz, k = 0.1) => {
    if (n >= MAX_LOBES) return;
    data.set([x, y, z, k], n * 4); data.set([rx, ry, rz, 0], (MAX_LOBES + n) * 4); n++;
  };
  // A dome covered in smaller domes, which carry smaller ones again. Every level bulges outward and the
  // creases between stay sharp. `squash` flattens it; nothing buds from underneath.
  const dome = (x, y, z, r, buds, twigs = 0, squash = 0.9) => {
    puff(x, y, z, r, r * squash, r * (0.9 + R() * 0.15), 0.09 * Math.min(1, r));
    const spin = R() * 6.2832;
    for (let i = 0; i < buds; i++) {
      const v = -0.25 + 1.2 * (i + 0.5) / buds, u = Math.sqrt(Math.max(0, 1 - v * v)), a = spin + i * 2.39996 + J(0.35);
      const s = r * (0.32 + R() * 0.2), d = r * (0.8 + R() * 0.12), bx = x + d * u * Math.cos(a), by = y + d * v * squash, bz = z + d * u * Math.sin(a);
      puff(bx, by, bz, s, s * 0.95, s, 0.05 * Math.min(1, r));
      for (let k = 0; k < twigs; k++) {
        const c = a + J(1.1), w = Math.max(-0.2, Math.min(0.98, v + J(0.6))), q = Math.sqrt(1 - w * w), t = s * (0.36 + R() * 0.2);
        puff(bx + s * 0.85 * q * Math.cos(c), by + s * 0.85 * w, bz + s * 0.85 * q * Math.sin(c), t, t, t, 0.03);
      }
    }
  };
  // Every convective cloud starts at one height, so its underside is one flat plane.
  const shelf = (cx, cz, w, d, h, n) => {
    puff(cx, BASE + h * 0.5, cz, w * 0.92, h, d * 0.92, 0.2 * h);
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.2832 + J(0.3), e = 0.72 + R() * 0.2, r = h * (0.7 + R() * 0.6);
      puff(cx + w * e * Math.cos(a), BASE + h * 0.45, cz + d * e * Math.sin(a), r * 1.5, r * 0.8, r * 1.2, 0.12 * h);
    }
  };
  // A heap: domes highest near the middle, lower and smaller to the sides.
  const heap = (cx, cz, w, d, h, n, buds, twigs, off = J(0.35)) => {
    shelf(cx, cz, w, d, 0.3 * Math.min(1, h), Math.round(5 + 5 * w / 2));
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? (i + 0.5) / n * 2 - 1 + J(0.12) : 0, env = Math.max(0.25, 1 - ((u - off) / (1.15 + 0.3 * Math.abs(off))) ** 2);
      const top = h * env * (0.78 + R() * 0.3), r = Math.min(top * 0.62, w * (0.3 + R() * 0.12)), z = cz + J(0.4) * d;
      dome(cx + u * w * 0.72, BASE + top - r * 0.9, z, r, buds, twigs);
      if (top > r * 1.7) dome(cx + u * w * 0.76 + J(0.1), BASE + (top - r) * 0.45, z + J(0.2) * d, r * 1.1, Math.round(buds * 0.7), 0);
    }
  };
  // A thermal: a stack of bulges that wanders as it climbs and ends in a cauliflower head.
  const turret = (x, z, h, r, taper = 0.25, head = 11) => {
    for (let y = BASE + r * 0.5; y < h; y += r * 0.62) {
      const f = (y - BASE) / (h - BASE);
      dome(x, y, z, r * (1 - taper * f) * (0.84 + R() * 0.32), 5, 0); x += J(0.2) * r; z += J(0.2) * r;
    }
    dome(x, h, z, r * (0.8 - taper * 0.4), head, 1);
  };
  // Scraps torn off the flanks: short broken strings of thin puffs, clear of the body.
  const scraps = (cx, cz, w, d, h, n) => {
    for (let i = 0; i < n; i++) {
      const a = R() * 6.2832, e = 0.98 + R() * 0.3; let x = cx + w * e * Math.cos(a), z = cz + d * e * Math.sin(a), y = BASE + 0.15 + R() * R() * h, b = a + J(1.2);
      for (let k = 2 + Math.floor(R() * 4); k--;) {
        const r = 0.12 + R() * R() * 0.2; puff(x, y, z, r * 1.6, r * 0.7, r * 1.2, 0.1);
        b += J(0.8); x += Math.cos(b) * r * 2; z += Math.sin(b) * r * 2; y += J(0.12);
      }
    }
  };
  if (form === 'cumulus') {
    // Mediocris: a low heap with a few thermals of unequal height pushing out of it.
    heap(0, 0, 3.2, 2.0, 1.7, 4, 9, 2);
    const main = J(1.1), dir = main > 0 ? -1 : 1;
    turret(main, J(0.3), 2.75 + J(0.2), 1.05, 0.2, 14);
    turret(main + dir * (1.35 + R() * 0.4), J(0.6), 1.95 + J(0.3), 0.8, 0.2, 12);
    turret(main - dir * (1.1 + R() * 0.3), J(0.6), 1.55 + J(0.25), 0.7, 0.2, 10);
    turret(main + dir * (2.5 + R() * 0.3), J(0.5), 1.25 + J(0.2), 0.55, 0.2, 9);
    scraps(0, 0, 2.95, 1.9, 1.5, 16);
  }
  else if (form === 'tower') {
    // Congestus: broad shoulders, then a turret that swells at the top instead of tapering.
    heap(0, 0, 3.1, 2.1, 2.3, 5, 8, 1, J(0.5));
    const lean = J(0.12), x0 = J(0.5); let y = BASE + 1.3, r = 1.35;
    while (y < 3.7) { dome(x0 + lean * y + J(0.2), y, J(0.2), r * (0.92 + R() * 0.16), 9, 1); y += r * 0.7; r *= 0.92 + R() * 0.06; }
    dome(x0 + lean * y, y, 0, 1.3, 15, 4);
    const side = R() < 0.5 ? -1 : 1; let sy = BASE + 1.2, sr = 0.95; const st = 2.4 + R() * 0.7;
    while (sy < st) { dome(x0 + side * (1.55 + 0.05 * sy), sy, J(0.5), sr, 9, 1); sy += sr * 0.75; sr *= 0.95; }
  } else if (form === 'thunder') {
    // Calvus: the storm before its anvil. Tall thermals crowd round the updraught, a line of younger towers
    // steps down behind them, and cold outflow lifts a smooth shelf along the leading edge.
    const side = R() < 0.5 ? 1 : -1, cx = -side * 1.0;
    shelf(side * 0.25, 0, 3.3, 1.7, 0.5, 12);
    puff(cx, 3.0, 0, 1.45, 1.7, 1.3, 0.2);
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + J(0.5), e = i ? 0.55 + R() * 0.65 : 0.1;
      turret(cx + e * 1.15 * Math.cos(a), e * Math.sin(a), i ? 5.1 - e * 1.5 + J(0.35) : 5.35, i ? 0.72 + R() * 0.2 : 0.95, 0.12, i < 3 ? 13 : 9);
    }
    const sway = R() * 6.2832;
    for (let i = 0; i < 5; i++) turret(cx + side * (1.75 + i * 0.72 + J(0.15)), 0.45 * Math.sin(sway + i) + J(0.3), Math.max(BASE + 0.45, 4.1 - i * 0.52 + J(0.25)), 0.66 - 0.06 * i, 0.2, 9);
    for (let a = -1.25; a <= 1.25; a += 0.13) { // arcus, in two smooth lips
      const end = 1 - (Math.abs(a) / 1.3) ** 2.4, r = 1.5 + 1.5 * end * (0.9 + 0.1 * Math.sin(a * 5 + sway));
      puff(cx - side * r * Math.cos(a), BASE + 0.13, r * 0.95 * Math.sin(a), 0.5, 0.13, 0.42, 0.12);
      puff(cx - side * (r - 0.42) * Math.cos(a), BASE + 0.4, (r - 0.42) * 0.95 * Math.sin(a), 0.5, 0.14, 0.42, 0.12);
    }
  } else if (form === 'anvil') {
    // Incus: the updraught hits a ceiling and streams away downwind as a long, thin sheet of ice, combed into
    // fibres at its rim. Only a little of it pushes back upwind.
    const wind = R() < 0.5 ? -1 : 1, top = 4.5, cx = -wind * 1.55;
    ice = [cx - wind * 3.4, wind, 0.9];
    shelf(cx, 0, 2.1, 1.7, 0.36, 9);
    puff(cx, 2.5, 0, 1.0, 1.7, 0.95, 0.2);
    for (let i = 0; i < 5; i++) { const a = i * 2.4 + J(0.4), e = i ? 0.5 + R() * 0.35 : 0; turret(cx + e * Math.cos(a), e * Math.sin(a), 4.0 - e * 1.6 + J(0.2), 0.78 + R() * 0.12, 0.1, 7); }
    for (let i = 0; i < 7; i++) { const a = i / 7 * 6.2832 + J(0.3), h = 0.7 + R() * 0.9; dome(cx + 1.45 * Math.cos(a), BASE + h * 0.6, 1.15 * Math.sin(a), 0.42 + 0.26 * h, 8, 1); }
    for (let i = 0; i < 11; i++) { // the flare: the tower opens like a funnel, further downwind than up
      const t = i / 10, w = 1.0 + 1.55 * t ** 1.9;
      puff(cx + wind * 1.35 * t ** 1.7, 2.9 + (top - 3.0) * (1 - (1 - t) ** 1.4), 0, w, 0.5 - 0.27 * t, w * 0.9, 0.35);
    }
    puff(cx + wind * 2.3, top + 0.02, 0, 3.6, 0.27, 2.4, 0.25);   // the sheet, thinner the further it has drifted
    puff(cx + wind * 1.6, top - 0.06, 0, 2.7, 0.26, 2.0, 0.3);
    puff(cx - wind * 0.75, top - 0.02, 0, 1.5, 0.2, 1.5, 0.3);      // a little of it pushes back upwind
    for (let i = 0; i < 34; i++) {
      const t = R(), l = 0.8 + R() * 0.8, x = cx + wind * (-0.6 + 6.1 * t);
      puff(wind > 0 ? Math.min(x, 4.35 - l) : Math.max(x, l - 4.35), top + J(0.05), J(1) * (1.3 + 0.9 * Math.sqrt(t)), l, 0.17 - 0.05 * t, 0.3 + R() * 0.3, 0.2);
    }
    dome(cx + wind * 0.15, top + 0.18, 0, 0.62, 8, 0, 0.7);        // overshooting top
    for (let i = 0; i < 4; i++) turret(cx - wind * (1.35 + i * 0.5), J(0.5), BASE + 1.75 - i * 0.4 + J(0.15), 0.5 - 0.06 * i, 0.2, 8); // young towers on the inflow side
  } else if (form === 'lens') {
    // Lenticularis: air rising over a hill condenses into an almond, long and smooth, full near its leading edge and
    // tapering behind. Often two or three hang one above the other.
    const lens = (x, y, k) => {
      const r = k * (3.0 + R() * 0.5), t = k * (0.34 + R() * 0.14), lead = (R() < 0.5 ? -1 : 1) * (0.1 + R() * 0.12), deep = 0.5 + R() * 0.18;
      for (let j = 0; j < 5; j++) {
        const f = j / 4, w = 1 - 0.62 * Math.abs(f - 0.34) ** 1.3 + J(0.03);
        puff(x + lead * r * (1 - f), y + t * (1.5 * f - 0.6), J(0.05) * r, r * w * 0.84, t * (0.42 + R() * 0.1), r * w * deep * 0.9, 0.2);
      }
      puff(x, y, 0, r * 1.22, t * 0.36, r * deep * 1.12, 0.3);       // the thin rim it tapers to
      puff(x + lead * r * 1.2, y + 0.1 * t, 0, r * 0.6, t * 0.66, r * deep * 0.6, 0.25);
      return t;
    };
    const n = [1, 2, 2, 2, 3][Math.floor(R() * 5)]; let y = n > 2 ? 2.0 : 2.3, x = J(0.35);
    for (let i = 0; i < n; i++) { const t = lens(x, y, i ? 0.62 + R() * 0.25 : 1); y += t * 1.1 + 0.5 + R() * 0.25; x = Math.max(-0.9, Math.min(0.9, x + J(0.9))); }
  } else if (form === 'mackerel') {
    // Floccus: a high sheet broken into small tufts, in rows, with patches of clear sky.
    const m = 13, ph = R() * 6.2832, ph2 = R() * 6.2832;
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) {
      const x = (i + 0.5 + (j % 2) * 0.5) / m * 10 - 5 + J(0.16), z = (j + 0.5) / m * 10 - 5 + J(0.12);
      const patch = Math.sin(x * 0.6283 + ph) * 0.5 + Math.sin(z * 0.6283 + x * 0.6283 + ph2) * 0.5, r = 0.37 + 0.09 * patch + J(0.05);
      if (r < 0.27) continue;
      puff(x, 3.3 + J(0.04), z, r * 1.3, r * 0.5, r * 0.85, 0.06);
      puff(x + J(0.1), 3.3 + r * 0.4, z + J(0.08), r * 0.7, r * 0.55, r * 0.6, 0.05);
    }
  } else if (form === 'streets') {
    // Radiatus: the wind combs small cumulus into parallel lines, with open lanes between.
    const lanes = 4, ph = R() * 6.2832;
    for (let i = 0; i < lanes; i++) for (let j = 0; j < 15; j++) {
      const z = (j + 0.5 + J(0.3)) / 15 * 10 - 5, x = (i + 0.5) / lanes * 10 - 5 + 0.22 * Math.sin(z * 0.6283 + ph) + J(0.16);
      if (R() < 0.1) continue;
      const r = 0.3 + R() * R() * 0.34;
      puff(x, BASE + 0.1, z, r * 1.25, 0.2, r * 1.5, 0.1);
      dome(x + J(0.08), BASE + r * 0.5, z + J(0.1), r, 5, 0, 0.75);
    }
  } else {
    // Humilis: wider than tall, clear of the box walls so the volume tiles.
    const spots = [];
    for (let tries = 0; spots.length < 10 && tries < 900; tries++) {
      const w = 0.5 + R() * R() * 0.95, x = J(4.7 - w), z = J(4.5 - w * 0.7);
      if (spots.every(s => Math.hypot(s[0] - x, (s[1] - z) * 1.3) > (s[2] + w) * 1.02)) spots.push([x, z, w]);
    }
    for (const [x, z, w] of spots) heap(x, z, w, w * 0.75, 0.34 + w * 0.3, 4, 7, 0, J(0.25));
  }
  gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, tLobes);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAX_LOBES, 2, gl.RGBA, gl.FLOAT, data);
  return n;
}

/* ------------------------------------------------------------------ */
/* Bakes                                                               */
/* ------------------------------------------------------------------ */
const sunDir = () => { const b = S.bearing * Math.PI / 180, e = S.elev * Math.PI / 180; return [Math.sin(b) * Math.cos(e), Math.sin(e), Math.cos(b) * Math.cos(e)]; };
const sigma = () => 14 * S.density;
const shared = () => {
  const r = rng(S.seed + 101);
  return { uNoise: 0, uForm: 1, uField: 2, uLight: 3, uSpan: SPAN, uOrigin: ORIGIN, uBase: FORMS[S.form].base || LOW_BASE, uSigma: sigma(), uErosion: S.erosion * FORMS[S.form].fray, uTile: FORMS[S.form].tile, uRough: FORMS[S.form].rough, uCalm: FORMS[S.form].calm || [90, 91, -91, -90], uTear: FORMS[S.form].tear || 0, uIce: ice, uSeedOff: [Math.floor(r() * 10), Math.floor(r() * 10), Math.floor(r() * 10)] };
};
let traced = 0, traceZ = 0, hasNet = false, run = 1;
let lobeCount = 0, dirty = { form: true, field: true, light: true }, acc = 0;
// Add `slices` slices of path tracing (paths per cell each time). Returns finished passes over the volume.
function trace(paths, slices) {
  if (!P.trace) P.trace = program(FS_TRACE, 'trace');
  rebake();
  while (slices > 0) {
    const z1 = Math.min(DIM_LIGHT[2], traceZ + slices);
    bake(P.trace, tTrace[0], Object.assign(shared(), { uSunDir: sunDir(), uAux: 6, uPaths: paths, uRun: run }), tTrace[1], 1 / (traced + 1), traceZ, z1);
    slices -= z1 - traceZ; traceZ = z1;
    if (traceZ >= DIM_LIGHT[2]) { traceZ = 0; traced++; run++; if (S.mode === 2) acc = Math.min(acc, 2); }
  }
  return traced;
}
function setWeights(f32) {
  gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, tW);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 818, 1, gl.RGBA, gl.FLOAT, f32);
  hasNet = true; dirty.net = true;
}
function rebake() {
  const tile = FORMS[S.form].tile;
  if (dirty.form) {
    lobeCount = buildLobes(S.form, S.seed);
    for (const t of [tForm, tField, tLight]) setWrap(t, tile);
    for (const t of [tAux, ...tNet, ...tTrace]) setWrap(t, tile);
    bake(P.form, tForm, { uLobes: 5, uCount: lobeCount, uSpan: SPAN, uOrigin: ORIGIN, uTile: tile });
    dirty.field = true;
  }
  if (dirty.field) { bake(P.field, tField, shared()); dirty.light = true; }
  if (dirty.light) {
    bake(P.light, tLight, Object.assign(shared(), { uSunDir: sunDir() }));
    bake(P.aux, tAux, Object.assign(shared(), { uSunDir: sunDir() }));
    dirty.net = true; traced = 0; traceZ = 0;
  }
  if (dirty.light || dirty.net) acc = 0;
  if (dirty.net && hasNet) bake(P.net, tNet[0], Object.assign(shared(), { uSunDir: sunDir(), uAux: 6, uW: 11 }), tNet[1]);
  dirty = { form: false, field: false, light: false, net: false };
}

/* ------------------------------------------------------------------ */
/* Frame targets                                                       */
/* ------------------------------------------------------------------ */
let scale = 1, W = 0, H = 0, targets = [], cur = 0, fixed = false;
function target(w, h) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  return { t, f };
}
function resize(force) {
  if (!fixed) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(2, Math.round(canvas.clientWidth * dpr)), ch = Math.max(2, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; force = true; }
  }
  if (!force) return;
  const fit = Math.min(1, Math.sqrt(PIXELS / (canvas.width * canvas.height))) * scale;
  const w = Math.max(16, Math.round(canvas.width * fit)), h = Math.max(16, Math.round(canvas.height * fit));
  if (w === W && h === H) return;
  for (const t of targets) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
  W = w; H = h; targets = [target(W, H), target(W, H)]; acc = 0;
}

/* ------------------------------------------------------------------ */
/* Frame                                                               */
/* ------------------------------------------------------------------ */
const norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
let frameNo = 0;
function draw(maxHistory) {
  rebake();
  const L = LIGHTS[S.light], sd = sunDir();
  const cp = Math.cos(S.pitch), front = [Math.sin(S.yaw) * cp, -Math.sin(S.pitch), Math.cos(S.yaw) * cp];
  // On a tall screen the camera backs away so the cloud still fits across.
  const aspect = W / H, back = S.dist * Math.max(1, 0.95 / aspect);
  const eye = [S.focus[0] - front[0] * back, Math.max(0.06, S.focus[1] - front[1] * back), S.focus[2] - front[2] * back];
  const right = norm(cross([0, 1, 0], front)), up = cross(front, right);
  const tan = Math.tan(20 * Math.PI / 180);
  const src = targets[cur], dst = targets[1 - cur];
  frameNo++;
  // Sun strength follows its height a little so a low sun does not blow out the slider range.
  const sunCol = L.sun;
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, W, H);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, src.t);
  use(P.march, Object.assign(shared(), {
    uHistory: 4, uRes: [W, H], uSub: [halton(acc % 64 + 1, 2) - 0.5, halton(acc % 64 + 1, 3) - 0.5],
    uEye: eye, uCam: [...right, ...up, ...front],
    uTan: tan, uSunDir: sd, uSunCol: sunCol, uZenith: L.zenith, uHorizon: L.horizon, uGround: L.ground, uAmb: L.amb, uBounce: L.bounce,
    uFocus: S.focus, uTime: S.time, uWind: S.wind, uHaze: L.haze, uHalo: L.halo, uExposure: L.exposure,
    uMsA: S.mode === 2 ? 9 : 7, uMsB: S.mode === 2 ? 10 : 8, uMode: S.mode, uGain: S.gain, uFill: S.fill, uLinear: 0,
    uSeq: (frameNo * 0.61803398875) % 1, uBlend: Math.min(maxHistory, acc / (acc + 1)), uView: S.view,
  }));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindTexture(gl.TEXTURE_2D, dst.t); gl.generateMipmap(gl.TEXTURE_2D);
  const z = dot(sd, front);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
  use(P.lens, {
    uImg: 4, uOut: [canvas.width, canvas.height], uAspect: aspect, uSeq: (frameNo * 0.754877666) % 1, uSunCol: sunCol,
    uSunUV: z > 0.05 ? [dot(sd, right) / z / tan / aspect * 0.5 + 0.5, dot(sd, up) / z / tan * 0.5 + 0.5] : [0.5, 0.5],
    uShaft: z > 0.05 && S.view === 0 ? 0.9 * Math.min(1, (z - 0.05) * 4) * L.halo : 0,
  });
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  cur = 1 - cur; acc++;
}


/* ------------------------------------------------------------------ */
/* Outside handle                                                      */
/* ------------------------------------------------------------------ */
function setForm(k) { S.form = k; Object.assign(S, JSON.parse(JSON.stringify(FORMS[k].cam))); dirty.form = true; }
function setLight(k) { S.light = k; S.bearing = LIGHTS[k].bearing; S.elev = LIGHTS[k].elev; dirty.light = true; }
function readSlices(tex, each) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  const [w, h, d] = tex.dim, buf = new Float32Array(w * h * 4);
  for (let z = 0; z < d; z++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex.t, 0, z);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, buf); each(z, buf);
  }
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
}
return {
  gl, state: S, dirty: k => { dirty[k] = true; }, setForm, setLight, setWeights, trace, rebake, draw, resize,
  touch: () => { acc = Math.min(acc, 1); }, get frames() { return acc; }, get traced() { return traced; }, get size() { return [W, H]; },
  shrink() { scale *= 0.82; resize(true); }, get scale() { return scale; },
  /* training only */
  lab: { bake, program, readSlices, shared, sunDir, tNet, tTrace, tex3, DIM_LIGHT, FS_FEAT },
  shot(n, w, h, internal) {
    fixed = true; canvas.width = w; canvas.height = h;
    for (const t of targets) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
    W = internal ? internal[0] : w; H = internal ? internal[1] : h; targets = [target(W, H), target(W, H)]; acc = 0;
    for (let i = 0; i < n; i++) draw(1);
  },
};
};
