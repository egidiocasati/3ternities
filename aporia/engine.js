'use strict';
const $=id=>document.getElementById(id);
let canvas=$('scene');
const stage=$('stage'),first=$('firstFilm'),sectionFilm=$('sectionFilm'),firstLayer=$('firstLayer'),panImage=$('panImage'),depthImage=$('depthImage'),audio=$('ambience'),gate=$('gate'),bar=$('bar'),info=$('info');
const T0=34.125,Tfilm=10.041667,Tpan=15.5,Thold=19.5,Tend=38.0;
const D={w:1024,h:1536},P={x:278,y:1253,w:468,h:468*941/1672};
const M={x:P.x+915*P.w/1672,y:P.y+30*P.w/1672,w:710*P.w/1672,h:710*480/848*P.w/1672};
const clamp=(v,l=0,h=1)=>Math.max(l,Math.min(h,v)),mix=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
const ease=t=>t*t*(3-2*t);
const logMix=(a,b,t)=>Math.exp(mix(Math.log(a),Math.log(b),t));
const prefersReduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer,ready=false,started=false,paused=false,soundOn=false,elapsed=0,last=0;
let lastInteraction=0,lookX=0,lookY=0,targetX=0,targetY=0,attempt=0,pointerDown=false,keyDown=false;
let stageClock='first',firstPlayPending=false,sectionPlayPending=false,mediaError=false;
const V=`precision highp float;attribute vec2 aPos;varying vec2 vScreen;void main(){vScreen=vec2(.5+aPos.x*.5,.5-aPos.y*.5);gl_Position=vec4(aPos,0.,1.);}`;
const F=`precision highp float;
uniform sampler2D uDepth,uPan;
uniform vec4 uView,uPanRect;
uniform float uMatte,uTime;
varying vec2 vScreen;
void main(){
 vec2 world=uView.zw+vScreen*uView.xy;
 vec2 p=world/vec2(1024.,1536.);
 vec2 ground=clamp(p,vec2(.002),vec2(.998));
 // Extend only barren bedrock behind the camera during the portrait pullback.
 // The final camera uses a true portrait frame with a dark matte.
 if(p.y>1.)ground.y=.82-mod(p.y-1.,.11);
 if(p.y<0.)ground.y=.12+mod(-p.y,.11);
 if(p.x<0.||p.x>1.){
   float farX=max(-p.x,p.x-1.);
   float stretch=p.x<0.?0.72:0.87;
   float t=1.-abs(mod(farX*stretch,2.)-1.);
   ground.x=clamp(p.x<0.?t:1.-t,.002,.998);
   float strata=smoothstep(.075,.20,ground.y)*(1.-smoothstep(.80,.99,ground.y));
   ground.y=clamp(ground.y+.055*sin(farX*4.7+(p.x<0.?0.:1.8))*smoothstep(0.,.20,farX)*strata,.002,.998);
 }
 // The photographed wide circuit is embedded into the deep cross-section.
 // Sample adjacent stone in place of the depth plate's separately drawn loop:
 // the same circuit remains at the same world location throughout the pullback.
 vec3 rock=texture2D(uDepth,ground).rgb;
 float re=smoothstep(.845,.890,ground.y);
 vec3 stone=texture2D(uDepth,vec2(ground.x,ground.y-.155)).rgb;
 rock=mix(rock,stone,re);
 vec2 uv=(world-uPanRect.xy)/uPanRect.zw;
 if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.)))){
   float edge=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
   float a=smoothstep(0.,.043,edge);
   vec3 wide=texture2D(uPan,uv).rgb;
   rock=mix(rock,wide,a);
 }
 // Very small living movement in the grass, not deformation of the rock or people.
 if(p.y>.033&&p.y<.065){
   float m=smoothstep(.033,.039,p.y)*(1.-smoothstep(.059,.065,p.y));
   vec2 g=ground+vec2(.00065*sin(p.x*125.+uTime*1.1)*m,0.);
   rock=mix(rock,texture2D(uDepth,g).rgb,m*.55);
 }
 bool outside=p.y<0.||p.y>1.;
 if(outside){
   float dist=max(-p.y,p.y-1.);
   rock=mix(rock,vec3(.021,.021,.018),max(uMatte,smoothstep(.12,.62,dist)*.75));
 }
 gl_FragColor=vec4(rock,1.);
}`;
function webgl(){
 const gl=canvas.getContext('webgl',{alpha:false,antialias:false,premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
 if(!gl)throw Error('WebGL unavailable');
 const compile=(source,type)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
 const program=gl.createProgram();gl.attachShader(program,compile(V,gl.VERTEX_SHADER));gl.attachShader(program,compile(F,gl.FRAGMENT_SHADER));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);
 const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
 const pos=gl.getAttribLocation(program,'aPos');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
 const tex=(img,unit,name)=>{gl.activeTexture(gl.TEXTURE0+unit);const tx=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tx);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);gl.uniform1i(gl.getUniformLocation(program,name),unit);return tx};
 tex(depthImage,0,'uDepth');tex(panImage,1,'uPan');
 const view=gl.getUniformLocation(program,'uView'),patch=gl.getUniformLocation(program,'uPanRect'),matte=gl.getUniformLocation(program,'uMatte'),time=gl.getUniformLocation(program,'uTime');
 gl.uniform4f(patch,P.x,P.y,P.w,P.h);
 return {render(v,r,t){gl.viewport(0,0,canvas.width,canvas.height);gl.uniform4f(view,v.w,v.h,v.x,v.y);gl.uniform1f(matte,smooth(Thold+9,Tend,r));gl.uniform1f(time,t);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}};
}
function fallback(){
 const old=canvas;canvas=old.cloneNode();old.replaceWith(canvas);
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas unavailable');
 // A literal photographic fallback for devices without WebGL.
 return {render(v,r){const sx=canvas.width/v.w,sy=canvas.height/v.h;const dr=(im,x,y,w,h)=>ctx.drawImage(im,(x-v.x)*sx,(y-v.y)*sy,w*sx,h*sy);
 ctx.fillStyle='#080807';ctx.fillRect(0,0,canvas.width,canvas.height);
 dr(depthImage,0,0,D.w,D.h);ctx.drawImage(depthImage,0,1090,1024,236,(-v.x)*sx,(1300-v.y)*sy,D.w*sx,236*sy);
 dr(panImage,P.x,P.y,P.w,P.h);
 }};
}
function camera(r,W=innerWidth,H=innerHeight){
 const centerM={x:M.x+M.w/2,y:M.y+M.h/2},centerP={x:P.x+P.w/2,y:P.y+P.h/2};
 const sm=Math.max(W/M.w,H/M.h)*1.01,sp=Math.min(W/P.w,H/P.h)*.94,sd=Math.min(H/D.h*.96,sp*.92);
 let scale,cx,cy;
 if(r<5.4){scale=sm*(1+.025*(1-smooth(0,5.4,r)));cx=centerM.x;cy=centerM.y}
 else if(r<Tpan){const u=smooth(5.4,Tpan,r);scale=logMix(sm,sp,u);cx=mix(centerM.x,centerP.x,u);cy=mix(centerM.y,centerP.y,u)}
 else if(r<Thold){scale=sp;cx=centerP.x;cy=centerP.y}
 else{
  // Zoom about a point that gradually descends on the screen. The exact same
  // photographic circuit remains at its location in the rock, not a new still.
  const u=smooth(Thold,Tend,r);
  scale=logMix(sp,sd,u);
  const hv=H/scale,old=H/sp,end=H/sd;
  const expansion=clamp((hv-old)/(end-old||1));
  cx=mix(centerP.x,D.w/2,expansion);cy=mix(centerP.y,D.h/2,expansion);
 }
 return {scale,x:cx-W/(2*scale),y:cy-H/(2*scale),w:W/scale,h:H/scale};
}
function place(el,rect,v){
 el.style.left=(rect.x-v.x)*v.scale+'px';el.style.top=(rect.y-v.y)*v.scale+'px';
 el.style.width=rect.w*v.scale+'px';el.style.height=rect.h*v.scale+'px';
}
function cropFirst(t){
 const W=innerWidth,H=innerHeight,base=Math.max(W/720,H/544);
 const limit=Math.max(1,W/(base*720*.365));
 const retreat=smooth(T0-.85,T0+.2,t),m=prefersReduced?.3:1;
 const breath=m*(.0028*Math.sin(t*1.26)+.0016*Math.sin(t*2.37));
 const push=1.30+.13*smooth(0,T0-1.6,t);
 const zoom=Math.max(1,Math.min(limit,(push+breath+.014*attempt*m)*(1-.18*retreat)));
 const w=720*base*zoom,h=544*base*zoom,cx=.395+.010*lookX*m,cy=.707+.006*lookY*m+breath;
 first.style.width=w+'px';first.style.height=h+'px';first.style.left=clamp(W/2-w*cx,W-w,0)+'px';first.style.top=clamp(H/2-h*cy,H-h,0)+'px';
 firstLayer.style.setProperty('--vignette',String(.68+.10*smooth(0,T0-1,t)));
}
function render(){
 if(!ready)return;
 const t=elapsed,r=t-T0;
 const a=smooth(0,.62,r);
 if(r<.62){firstLayer.style.visibility='visible';firstLayer.style.opacity=String(1-a);cropFirst(t)}
 else firstLayer.style.visibility='hidden';
 if(r>=0){
  const v=camera(r);
  renderer.render(v,r,stageClock==='reveal'&&!paused?Math.max(t,performance.now()/1000):t);
  const op=1-smooth(9.0,12.9,r);
  sectionFilm.style.visibility=op>.0001?'visible':'hidden';
  sectionFilm.style.opacity=String(op);
  sectionFilm.style.setProperty('--feather',(7.5*smooth(5.4,8.2,r))+'%');
  place(sectionFilm,M,v);
 }else sectionFilm.style.visibility='hidden';
 $('progress').style.width=(100*clamp(t/(T0+Tend)))+'%';
 if(started&&t>T0+Tend)bar.classList.toggle('dim',performance.now()-lastInteraction>3500&&!paused);
 else bar.classList.remove('dim');
}
function waitVideo(v){
 // Do not block the entry screen forever on mobile browsers that restrict
 // media preloading before the user taps Enter. The play gesture loads it.
 return new Promise((ok,no)=>{
  if(v.readyState>=1){ok();return}
  let timer;
  const done=()=>{clearTimeout(timer);ok()};
  v.addEventListener('loadedmetadata',done,{once:true});
  v.addEventListener('error',()=>{clearTimeout(timer);no(Error('Video could not be loaded'))},{once:true});
  timer=setTimeout(done,2800);
  v.load();
 });
}
function play(v){
 if(!v.paused)return;
 if(v===first?firstPlayPending:sectionPlayPending)return;
 if(v===first)firstPlayPending=true;else sectionPlayPending=true;
 v.play().catch(e=>{if(e.name==='AbortError')return;info.hidden=false;info.textContent='Video playback is unavailable. Try opening the file in a current desktop browser.';mediaError=true;setPaused(true)})
 .finally(()=>{if(v===first)firstPlayPending=false;else sectionPlayPending=false});
}
function syncMedia(){
 const active=started&&!paused&&!document.hidden&&!mediaError;
 if(active&&stageClock==='first')play(first);else if(!first.paused)first.pause();
 if(active&&stageClock==='section')play(sectionFilm);else if(!sectionFilm.paused)sectionFilm.pause();
}
function updateAudio(){
 const active=soundOn&&started&&!paused&&!document.hidden&&elapsed<T0+Tend;
 if(active){
  const vol=.76*(1-smooth(T0-1.5,T0+Tpan,elapsed));
  audio.volume=clamp(vol);
  if(vol>.005&&audio.paused){
   try{if(Number.isFinite(audio.duration)&&audio.duration>0)audio.currentTime=elapsed%audio.duration;audio.play().catch(e=>{if(e.name!=='AbortError'){soundOn=false;syncSound()}})}catch{}
  }else if(vol<=.005&&!audio.paused)audio.pause();
 }else if(!audio.paused)audio.pause();
}
function syncSound(){$('sound').textContent=soundOn?'Sound on':'Sound off';$('sound').setAttribute('aria-pressed',String(soundOn))}
function setPaused(v){paused=v;$('pause').textContent=v?'Resume':'Pause';$('pause').setAttribute('aria-pressed',String(v));last=0;lastInteraction=performance.now();syncMedia();updateAudio();render()}
function seek(v,t){try{v.currentTime=Math.max(0,Math.min(t,v.duration||t))}catch{}}
function enter(preview=false){
 if(!ready)return;
 first.pause();sectionFilm.pause();audio.pause();seek(first,preview?T0-.06:0);seek(sectionFilm,0);
 elapsed=preview?T0:0;stageClock=preview?'section':'first';started=true;mediaError=false;attempt=lookX=lookY=targetX=targetY=0;pointerDown=keyDown=false;
 gate.hidden=true;bar.hidden=false;info.hidden=true;setPaused(false);
}
function leave(){
 started=false;paused=false;elapsed=0;stageClock='first';first.pause();sectionFilm.pause();audio.pause();seek(first,0);seek(sectionFilm,0);gate.hidden=false;bar.hidden=true;last=0;render();
}
function frame(now){
 const dt=last?Math.min(.10,Math.max(0,(now-last)/1000)):0;last=now;
 if(started&&!paused&&!document.hidden){
  if(stageClock==='first'){
   if(first.ended||first.currentTime>=T0-.037){
    elapsed=T0;stageClock='section';seek(sectionFilm,0);first.pause();syncMedia();
   }else elapsed=Math.max(elapsed,first.currentTime);
  }else if(stageClock==='section'){
   if(sectionFilm.ended||sectionFilm.currentTime>=Tfilm-.045){
    elapsed=T0+Tfilm;stageClock='reveal';sectionFilm.pause();
   }else elapsed=Math.max(elapsed,T0+sectionFilm.currentTime);
  }else elapsed=Math.min(elapsed+dt,T0+Tend+1);
  const active=elapsed<T0;attempt=mix(attempt,active&&(pointerDown||keyDown)?1:0,1-Math.exp(-dt*5));
  lookX=mix(lookX,active?targetX:0,1-Math.exp(-dt*3));lookY=mix(lookY,active?targetY:0,1-Math.exp(-dt*3));
  updateAudio();render();
 }
 requestAnimationFrame(frame);
}
function resize(){const d=Math.min(devicePixelRatio||1,2),w=Math.max(1,Math.round(innerWidth*d)),h=Math.max(1,Math.round(innerHeight*d));if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}if(ready)render()}
function pointer(e){lastInteraction=performance.now();targetX=clamp((e.clientX/innerWidth-.5)*2,-1,1);targetY=clamp((e.clientY/innerHeight-.5)*2,-1,1)}
stage.addEventListener('pointermove',pointer);stage.addEventListener('pointerdown',e=>{pointer(e);if(started&&!paused&&elapsed<T0)pointerDown=true});
window.addEventListener('pointerup',()=>pointerDown=false);window.addEventListener('pointercancel',()=>pointerDown=false);
window.addEventListener('keydown',e=>{if(!started)return;lastInteraction=performance.now();if(e.key==='Escape'){e.preventDefault();setPaused(true)}else if(e.key.toLowerCase()==='w'||e.key==='ArrowUp'){e.preventDefault();keyDown=true}else if(e.code==='Space'&&document.activeElement?.tagName!=='BUTTON'){e.preventDefault();setPaused(!paused)}});
window.addEventListener('keyup',e=>{if(e.key.toLowerCase()==='w'||e.key==='ArrowUp')keyDown=false});
window.addEventListener('blur',()=>{pointerDown=keyDown=false});
document.addEventListener('visibilitychange',()=>{last=0;syncMedia();updateAudio()});
$('begin').onclick=()=>{soundOn=$('startSound').checked;syncSound();enter()};
$('pause').onclick=()=>setPaused(!paused);$('sound').onclick=()=>{soundOn=!soundOn;syncSound();updateAudio()};
$('restart').onclick=()=>enter(false);$('exit').onclick=leave;
window.addEventListener('resize',resize);
async function boot(){
 try{
  
  await Promise.all([panImage.decode(),depthImage.decode(),waitVideo(first),waitVideo(sectionFilm)]);
  resize();
  try{renderer=webgl()}catch(e){console.warn(e);renderer=fallback();resize();}
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();setPaused(true);info.hidden=false;info.textContent='WebGL context lost — reload to continue.'});
  ready=true;$('begin').disabled=false;$('loading').hidden=true;render();requestAnimationFrame(frame);
 }catch(e){console.error(e);$('loading').textContent='The experience could not load. Please open it in a current desktop browser.'}
}
boot();
