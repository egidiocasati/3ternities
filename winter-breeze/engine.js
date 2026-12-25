(() => {
'use strict';
const canvas=document.getElementById('scene'), photo=document.getElementById('photo'), art=document.getElementById('art');
const controls=document.getElementById('controls'), settings=document.getElementById('settings'), play=document.getElementById('play'), full=document.getElementById('full');
const wind=document.getElementById('wind'),sun=document.getElementById('sun'),sunValue=document.getElementById('sunValue'),replay=document.getElementById('replay'),notice=document.getElementById('notice');
const W=1200,H=1600;
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches, ready=false, lost=false, t=0,last=0;
let gl,program,locations,photoTex,edgeTex,solarTex,frame=0,ctx=null,backup=null,backingScale=1;
let solarProgress=0,solarAuto=true,maskProgress=-10,maskRevision=0,gpuMaskRevision=-1,cpuMaskRevision=-1;
const solarDuration=45;
const MW=600,MH=800,MS=.5;
let maskCanvas,maskCtx,rawCanvas,rawCtx,referenceCanvas,transmissionCanvas,toneCanvas,shadedPhoto,shadedCtx;
function makeCanvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}

const vertex=`
attribute vec2 a_position;
varying vec2 v_uv;
void main(){
  gl_Position=vec4(a_position,0.,1.);
  v_uv=vec2(a_position.x*.5+.5,.5-a_position.y*.5);
}
`;
const fragment=`
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_photo;
uniform sampler2D u_edge;
uniform float u_time;
uniform float u_wind;
uniform sampler2D u_solarMask;
const vec2 res=vec2(1200.,1600.);
vec3 photoAt(vec2 p){
 vec2 uv=clamp(p/res,vec2(.00042,.00032),vec2(.99958,.99968));
 vec3 base=texture2D(u_photo,uv).rgb;
 vec4 mask=texture2D(u_solarMask,uv);
 return base*mix(vec3(1.),mask.rgb,mask.a);
}
float edgeAt(float y){
 vec2 e=texture2D(u_edge,vec2(.5,clamp(y/1600.,.00032,.99968))).rg;
 return (e.r*255.*256.+e.g*255.)/64.;
}
float luminance(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float rectMask(vec2 p,vec2 lo,vec2 hi,float b){
 vec2 a=smoothstep(lo-b,lo+b,p);
 vec2 z=1.-smoothstep(hi-b,hi+b,p);
 return a.x*a.y*z.x*z.y;
}
void main(){
 vec2 p=v_uv*res;
 float y=p.y/1600.;
 float edge=edgeAt(p.y);
 float d=p.x-edge;
 float q=clamp(d/700.,0.,1.);
 float t=u_time;
 // Long, asynchronous oscillations, delayed down the cloth: no rigid translation.
 float anchor=pow(smoothstep(0.,.99,y),1.25);
 float gust=.69+.31*sin(t*.27+1.4)+.14*sin(t*.51+.1);
 float sway=anchor*gust*(17.*sin(t*.72-y*2.7+.8)+9.*sin(t*.39-y*3.1-1.4)+4.*sin(t*1.25-y*5.0));
 float fold=anchor*gust*(7.5*sin(q*13.4-y*3.1+t*.81)+4.0*sin(q*24.0+y*5.0-t*.53)+2.0*sin(q*37.0-y*7.0+t*.92));
 float inside=smoothstep(0.,100.,d);
 vec3 original=photoAt(p);
 float transparency=smoothstep(.35,.76,luminance(original));
 // The brighter, translucent panels move less than the dense embroidered folds.
 float film=mix(1.,.50,transparency);
 float rightHold=1.-(1.-smoothstep(.48,.78,y))*smoothstep(1110.,1187.,p.x);
 float edgeSway=sway*(1.-.53*inside);
 float dx=u_wind*rightHold*(edgeSway+fold*inside)*mix(1.,film,inside);
 float dy=u_wind*rightHold*anchor*inside*film*(2.5*sin(t*.77+q*7.-y*4.)+1.5*sin(t*.43+q*15.0+y*3.));
 vec2 src=p-vec2(dx,dy);
 float sourceEdge=edgeAt(src.y);
 float cloth=smoothstep(-1.25,1.25,src.x-sourceEdge);
 // When the edge retreats, extend only the immediately adjacent static background.
 // All pixels outside the new and original silhouette retain their exact position.
 vec2 bg=p;
 bg.x=min(p.x,edge-2.0-max(0.,d)*.65);
 vec3 back=photoAt(bg);
 back=mix(original,back,smoothstep(-2.,.5,d));
 vec3 fabric=photoAt(src);
 float motion=clamp(abs(dx)*.055+abs(dy)*.06,0.,1.);
 float localShade=sin(q*16.-y*5.+t*.73)*.014*anchor*inside*gust*u_wind;
 fabric*=1.+localShade*motion;
 vec3 col=mix(back,fabric,cloth);
 gl_FragColor=vec4(col,1.);
}
`;
function compile(kind,source){
 const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
 if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const e=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(e);}
 return s;
}
// Hand-traced original silhouette, in image pixels, at 50-pixel intervals.
const points=[411.5,418.5,425.5,432.8,442.7,449.6,456.5,463.4,469.5,474.6,481.3,488,499.4,508.7,517.6,527.8,536.7,552.5,563.5,575.1,586.3,597.0,608.7,623.4,640.7,659.3,676.4,692.6,708.7,726.3,745.5,768.8,795];
function contour(i){
   i=Math.max(0,Math.min(1599,i));
   let k=Math.min(points.length-2,Math.floor(i/50)), f=i/50-k;
   const a=points[Math.max(0,k-1)], b=points[k], c=points[k+1], d=points[Math.min(points.length-1,k+2)];
   return .5*((2*b)+(-a+c)*f+(2*a-5*b+4*c-d)*f*f+(-a+3*b-3*c+d)*f*f*f);
}
function makeEdges(){
 const data=new Uint8Array(H*4);
 for(let i=0;i<H;i++){
   const v=Math.round(contour(i)*64);data[i*4]=(v>>8)&255;data[i*4+1]=v&255;data[i*4+3]=255;
 }
 return data;
}
function texture(unit){
 const tex=gl.createTexture();gl.activeTexture(unit);gl.bindTexture(gl.TEXTURE_2D,tex);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 return tex;
}
function init(){
 try{
  gl=canvas.getContext('webgl',{alpha:false,antialias:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
  if(!gl)throw Error('WebGL non disponibile');
  const vs=compile(gl.VERTEX_SHADER,vertex),fs=compile(gl.FRAGMENT_SHADER,fragment);
  program=gl.createProgram();gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  const a=gl.getAttribLocation(program,'a_position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
  locations={time:gl.getUniformLocation(program,'u_time'),wind:gl.getUniformLocation(program,'u_wind'),solar:gl.getUniformLocation(program,'u_solarMask')};
  photoTex=texture(gl.TEXTURE0);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,photo);
  gl.uniform1i(gl.getUniformLocation(program,'u_photo'),0);
  edgeTex=texture(gl.TEXTURE1);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,H,0,gl.RGBA,gl.UNSIGNED_BYTE,makeEdges());
  gl.uniform1i(gl.getUniformLocation(program,'u_edge'),1);
  prepareSolar();
  solarTex=texture(gl.TEXTURE2);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,maskCanvas);
  gl.uniform1i(locations.solar,2);gpuMaskRevision=maskRevision;
  ctx=null;if(backup)backup.style.display='none';ready=true;lost=false;notice.style.display='none';resize();draw();art.classList.add('ready');last=0;
  if(!paused)start();
 }catch(error){startFallback(error);}
}
function startFallback(error){
 console.warn('Using Canvas 2D animation fallback:',String(error));
 try{
  if(!backup){backup=document.createElement('canvas');backup.setAttribute('aria-label','Fotografia animata');art.appendChild(backup);}
  ctx=backup.getContext('2d',{alpha:false});
  prepareSolar();
  if(!ctx)throw Error('Canvas 2D non disponibile');
  backup.style.display='block';ready=true;lost=false;resize();draw();art.classList.add('ready');notice.style.display='none';last=0;
  if(!paused)start();
 }catch(e){showFallback(e);}
}
function smooth(a,b,n){const z=Math.max(0,Math.min(1,(n-a)/(b-a)));return z*z*(3-2*z);}
function movement(x,y,e,windAmount){
 const v=y/1600,anchor=Math.pow(smooth(0,.99,v),1.25);
 const gust=.69+.31*Math.sin(t*.27+1.4)+.14*Math.sin(t*.51+.1);
 const sway=anchor*gust*(17*Math.sin(t*.72-v*2.7+.8)+9*Math.sin(t*.39-v*3.1-1.4)+4*Math.sin(t*1.25-v*5.0));
 const q=Math.max(0,Math.min(1,(x-e)/700)),inside=smooth(0,100,x-e);
 const fold=anchor*gust*(7.5*Math.sin(q*13.4-v*3.1+t*.81)+4*Math.sin(q*24+v*5-t*.53)+2*Math.sin(q*37-v*7+t*.92));
 const rightHold=(1-(1-smooth(.48,.78,v))*smooth(1110,1187,x))*(1-smooth(1120,1200,x));
 return windAmount*rightHold*(sway*(1-.53*inside)+fold*inside*.7);
}
// A single projected-shadow map drives WebGL and the compatible Canvas renderer.
// The points are traced in photograph coordinates. The caster is a horizontal
// sill segment, extruded along a changing projected solar ray on the façade.
function pathFill(c,points){
 c.beginPath();c.moveTo(points[0][0],points[0][1]);
 for(let i=1;i<points.length;i++)c.lineTo(points[i][0],points[i][1]);
 c.closePath();c.fill();
}
function ledgeProjection(c,baseY,anchorX,angle,depth,receiverBottom,receiverLeft,receiverRight){
 // Intersection between a cast quadrilateral and its receiving wall.
 // A larger incidence angle changes the projected diagonal from the anchored tip.
 c.save();c.beginPath();c.rect(receiverLeft,baseY,receiverRight-receiverLeft,receiverBottom-baseY);c.clip();
 const left=receiverLeft-120,dx=anchorX-left+180;
 pathFill(c,[[left,baseY],[anchorX,baseY],[anchorX,baseY+depth],
   [anchorX-dx,baseY+depth+angle*dx],[left-dx,baseY+depth+angle*dx],[left,baseY+depth]]);
 c.restore();
}
function paintGeometry(c,p,includeCorner){
 c.setTransform(MS,0,0,MS,0,0);c.clearRect(0,0,W,H);c.fillStyle='#fff';
 const q=smooth(0,.8,p);
 // The photographed sill shadow meets the light at y = 1206 - .467*x.
 // Its tip stays attached to the actual right edge of the projecting sill.
 ledgeProjection(c,995.7,450.3,.467+1.00*q,34*q,1255,230,466);
 // The upper architectural lip follows the same changing solar incidence.
 // Existing shadow is approximately y = 526 - .30*x in this projection.
 ledgeProjection(c,386,470,.30+.75*q,29*q,529,230,535);
 // The lower cornice and the vertical shutter jamb are additional occluders.
 ledgeProjection(c,1338,540,.115+.47*q,15*q,1448,230,545);
 if(p>0){
   const jamb=6+34*q;
   const band= smooth(0,.24,p)*jamb;
   // Vertical frame casts a narrow quadrilateral onto the shutter, not a fade.
   pathFill(c,[[466,532],[469,975],[469-band,975+band*.35],[466-band,532+band*.35]]);
 }
 if(includeCorner&&p>.27){
   // As the sun crosses behind the exterior building its right corner occludes
   // direct rays. This terminator sweeps physically across the façade.
   const k=smooth(.27,1,p),x=1210-1118*k;
   const tilt=.07-.035*k;
   const top=x-800*tilt,bottom=x+800*tilt;
   pathFill(c,[[top,0],[W+40,0],[W+40,H],[bottom,H]]);
 }
}
function prepareSolar(){
 if(maskCanvas)return;
 maskCanvas=makeCanvas(MW,MH);maskCtx=maskCanvas.getContext('2d');
 rawCanvas=makeCanvas(MW,MH);rawCtx=rawCanvas.getContext('2d');
 referenceCanvas=makeCanvas(MW,MH);const rc=referenceCanvas.getContext('2d');
 transmissionCanvas=makeCanvas(MW,MH);const tc=transmissionCanvas.getContext('2d');
 toneCanvas=makeCanvas(MW,MH);const tone=toneCanvas.getContext('2d');
 shadedPhoto=makeCanvas(W,H);shadedCtx=shadedPhoto.getContext('2d',{alpha:false});
 paintGeometry(rawCtx,0,false);
 rc.filter='blur(1px)';rc.drawImage(rawCanvas,0,0);rc.filter='none';
 // Matte: glass openings remain fixed, including fine window-frame boundaries.
 // Where the curtain covers them, only the light seen through its translucent
 // weave responds to the exterior shadow, not the opaque embroidered folds.
 const image=makeCanvas(MW,MH),im=image.getContext('2d',{willReadFrequently:true});
 im.drawImage(photo,0,0,MW,MH);
 const pixels=im.getImageData(0,0,MW,MH).data;
 const matte=tc.createImageData(MW,MH),colors=tone.createImageData(MW,MH);
 for(let j=0;j<MH;j++){
   const y=(j+.5)/MS,edge=contour(y),left=253-12*smooth(261,1444,y);
   for(let i=0;i<MW;i++){
     const x=(i+.5)/MS,k=(j*MW+i)*4;
     const l=smooth(left-1.6,left+1.6,x)*(1-smooth(533,536,x))*smooth(259,263,y)*(1-smooth(1443,1447,y));
     const r=smooth(647,651,x)*(1-smooth(1146,1150,x))*smooth(252,256,y)*(1-smooth(1444,1448,y));
     let a=Math.max(l,r);
     if(a>0){
       const lum=(pixels[k]*.2126+pixels[k+1]*.7152+pixels[k+2]*.0722)/255;
       const through=smooth(.24,.76,lum)*.72;
       a*=1+(through-1)*smooth(edge-1,edge+3,x);
       // The bright diagonal line in the foreground is not painted onto the distant wall.
       if(y>297&&y<492&&x>251&&x<481){
          const line=300+.79*(x-253);
          a*=smooth(3.2,8.5,Math.abs(y-line));
       }
     }
     matte.data[k]=matte.data[k+1]=matte.data[k+2]=255;matte.data[k+3]=Math.round(255*a);
     // Shadow colors are calibrated from the existing sun/shade on the actual photograph.
     // Gray plaster needs a slightly different ambient/direct ratio from ochre plaster.
     let R=215,G=203,B=220;
     if(y>995&&y<1255&&x<425){R=209;G=194;B=191;}
     else if(y>=445&&y<532&&x<422){R=208;G=194;B=192;}
     else if(y>=532&&y<985&&x<472){R=204;G=205;B=215;}
     else if(x>648){R=205;G=198;B=198;}
     colors.data[k]=R;colors.data[k+1]=G;colors.data[k+2]=B;colors.data[k+3]=255;
   }
 }
 tc.putImageData(matte,0,0);tone.putImageData(colors,0,0);
 rebuildShadow(true);
}
function rebuildShadow(force=false){
 if(!maskCanvas)return;
 if(!force&&Math.abs(solarProgress-maskProgress)<.0017&&!(solarProgress===1&&maskProgress!==1))return;
 maskProgress=solarProgress;maskRevision++;
 maskCtx.setTransform(1,0,0,1,0,0);maskCtx.globalCompositeOperation='source-over';maskCtx.clearRect(0,0,MW,MH);
 if(solarProgress<=.00001)return;
 paintGeometry(rawCtx,solarProgress,true);
 // Soft penumbra, not broad luminance fading. Remove the already baked-in original shadow,
 // so the new edge joins the original without applying a second layer of shade.
 maskCtx.filter='blur(1px)';maskCtx.drawImage(rawCanvas,0,0);maskCtx.filter='none';
 maskCtx.globalCompositeOperation='destination-out';maskCtx.drawImage(referenceCanvas,0,0);
 maskCtx.globalCompositeOperation='destination-in';maskCtx.drawImage(transmissionCanvas,0,0);
 maskCtx.globalCompositeOperation='source-in';maskCtx.drawImage(toneCanvas,0,0);
 maskCtx.globalCompositeOperation='source-over';
}
function getShadedPhoto(){
 if(cpuMaskRevision!==maskRevision){
  shadedCtx.globalCompositeOperation='source-over';shadedCtx.drawImage(photo,0,0,W,H);
  shadedCtx.globalCompositeOperation='multiply';shadedCtx.drawImage(maskCanvas,0,0,W,H);
  shadedCtx.globalCompositeOperation='source-over';cpuMaskRevision=maskRevision;
 }
 return shadedPhoto;
}
function draw2d(){
 const wa=Number(wind.value),c=ctx,source=getShadedPhoto();
 c.setTransform(backingScale,0,0,backingScale,0,0);
 c.globalCompositeOperation='source-over';c.globalAlpha=1;
 c.drawImage(source,0,0,W,H);
 const row=8;
 if(wa>0.001){
  for(let y=0;y<H;y+=row){
   const h=Math.min(row,H-y),mid=y+h/2,e=contour(mid),dx=movement(e,mid,e,wa),dest=e+dx;
   if(dx>0.01)c.drawImage(source,e-Math.max(3,dx*.65)-2,y,Math.max(3,dx*.65),h,e-1,y,dx+2,h);
   const count=14;
   let prev=e,prevDest=dest;
   for(let j=1;j<=count;j++){
    const sx=e+(W-e)*j/count,tx=sx+movement(sx,mid,e,wa);
    c.drawImage(source,prev,y,sx-prev,h,prevDest,y,tx-prevDest+.25,h);
    prev=sx;prevDest=tx;
   }
  }
 }
}
function showFallback(error){
 console.error(error);ready=false;art.classList.remove('ready');
 notice.textContent='WebGL non disponibile su questo dispositivo. È visibile la fotografia originale.';notice.style.display='block';
}
function resize(){
 if(!ready)return;
 const box=art.getBoundingClientRect();
 if(ctx){
  backingScale=Math.min(1,Math.max(.5,Math.min(.83,box.width*(devicePixelRatio||1)/W)));
  const w=Math.round(W*backingScale),h=Math.round(H*backingScale);
  if(backup.width!==w||backup.height!==h){backup.width=w;backup.height=h;}
  draw();return;
 }
 if(!gl)return;const ratio=Math.min(devicePixelRatio||1,2,W/box.width,H/box.height);
 const w=Math.max(1,Math.round(box.width*ratio)),h=Math.max(1,Math.round(box.height*ratio));
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;gl.viewport(0,0,w,h);}
 draw();
}
function draw(){
 if(!ready||lost)return;
 rebuildShadow();
 if(ctx){draw2d();return;}
 if(gpuMaskRevision!==maskRevision){
   gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,solarTex);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,maskCanvas);gpuMaskRevision=maskRevision;
 }
 gl.uniform1f(locations.time,t);gl.uniform1f(locations.wind,Number(wind.value));
 gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
}
function tick(now){
 frame=0;
 if(paused||!ready||lost)return;
 if(last){
   const dt=Math.min(.25,(now-last)/1000);
   t+=Math.min(.1,dt);
   if(solarAuto&&solarProgress<1){
     solarProgress=Math.min(1,solarProgress+dt/solarDuration);
     updateSunUI();
   }
 }
 last=now;draw();start();
}
function start(){if(!frame&&!paused&&ready&&!lost)frame=requestAnimationFrame(tick);}
function updatePlay(){
 play.setAttribute('aria-label',paused?'Riproduci':'Pausa');
 play.title=paused?'Riproduci':'Pausa';
 play.innerHTML=paused?'<svg viewBox="0 0 24 24"><path d="m8 5 12 7-12 7z"/></svg>':'<svg viewBox="0 0 24 24"><path d="M9 5v14M15 5v14"/></svg>';
}
play.addEventListener('click',()=>{paused=!paused;last=0;updatePlay();if(paused&&frame){cancelAnimationFrame(frame);frame=0;}else start();});
settings.addEventListener('click',()=>{const open=controls.classList.toggle('open');settings.setAttribute('aria-expanded',String(open));});
document.addEventListener('pointerdown',e=>{if(!controls.contains(e.target)){controls.classList.remove('open');settings.setAttribute('aria-expanded','false');}});
wind.addEventListener('input',()=>{document.getElementById('windValue').value=+wind.value===0?'Calma':+wind.value<.8?'Lieve':+wind.value<=1.2?'Naturale':'Più intensa';draw();});
function updateSunUI(){
 sun.value=String(solarProgress);
 sunValue.value=solarProgress>=.999?'Ombra piena':Math.round(solarProgress*100)+'%';
}
sun.addEventListener('input',()=>{solarAuto=false;solarProgress=Number(sun.value);updateSunUI();rebuildShadow(true);draw();});
replay.addEventListener('click',()=>{solarProgress=0;solarAuto=true;updateSunUI();rebuildShadow(true);draw();if(paused){paused=false;last=0;updatePlay();start();}});

if(!document.documentElement.requestFullscreen||!document.exitFullscreen){full.hidden=true;full.style.display='none';}
full.addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch(e){console.warn(e);}});
document.addEventListener('fullscreenchange',()=>{const active=!!document.fullscreenElement;full.title=active?'Esci da schermo intero':'Schermo intero';full.setAttribute('aria-label',full.title);resize();});
document.addEventListener('visibilitychange',()=>{last=0;if(!document.hidden)start();});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;ready=false;if(frame){cancelAnimationFrame(frame);frame=0;}startFallback('contesto WebGL perso');});
canvas.addEventListener('webglcontextrestored',init);
new ResizeObserver(resize).observe(art);
updatePlay();
if(photo.complete&&photo.naturalWidth)init();else{photo.addEventListener('load',init,{once:true});photo.addEventListener('error',()=>showFallback(Error('Immagine non caricata')),{once:true});}
})();
