import * as THREE from 'three';
import {GLTFLoader} from './lib/GLTFLoader.js';
import {clone as skClone} from './utils/SkeletonUtils.js';

const V3=THREE.Vector3;
const clamp=(v,a,b)=>v<a?a:(v>b?b:v);
const lerp=(a,b,t)=>a+(b-a)*t;
const rnd=(a,b)=>a+Math.random()*(b-a);

/* ---------------- world ---------------- */
const WALLS=[];           // {x1,z1,x2,z2,h}
const scene=new THREE.Scene();
scene.fog=new THREE.FogExp2(0x0a0d10,0.022);
const canvas=document.getElementById('c');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.1;
const camera=new THREE.PerspectiveCamera(72,1,0.05,90);

const mat={
  wall:new THREE.MeshStandardMaterial({color:0x474e57,roughness:0.94,metalness:0.03}),
  wall2:new THREE.MeshStandardMaterial({color:0x3b434c,roughness:0.95,metalness:0.03}),
  floor:new THREE.MeshStandardMaterial({color:0x33383d,roughness:0.5,metalness:0.12}),
  ceil:new THREE.MeshStandardMaterial({color:0x23272b,roughness:0.98}),
  door:new THREE.MeshStandardMaterial({color:0x2e5a4b,roughness:0.4,metalness:0.6}),
  wood:new THREE.MeshStandardMaterial({color:0x3a2d24,roughness:0.82}),
  fabric:new THREE.MeshStandardMaterial({color:0x33383f,roughness:0.95}),
  metal:new THREE.MeshStandardMaterial({color:0x767d85,roughness:0.3,metalness:0.95}),
  brass:new THREE.MeshStandardMaterial({color:0xb08f45,roughness:0.28,metalness:0.96}),
  white:new THREE.MeshStandardMaterial({color:0xb9bcb6,roughness:0.7}),
};

/* ---------------- quality, PBR environment, lighting ---------------- */
const QP0=new URLSearchParams(location.search);
function guessQ(){ const c=navigator.hardwareConcurrency||4, m=navigator.deviceMemory||4; if(c<=4||m<=3) return 0; if(c>=8&&m>=6) return 2; return 1; }
let QL = QP0.get('q')==='low'?0:QP0.get('q')==='high'?2:QP0.get('q')==='med'?1:guessQ();
function makeEnvTex(){
  const pmrem=new THREE.PMREMGenerator(renderer);
  const s=new THREE.Scene();
  const g=new THREE.SphereGeometry(50,20,14);
  const cnt=g.attributes.position.count, col=new Float32Array(cnt*3);
  for(let i=0;i<cnt;i++){
    const y=Math.max(0,g.attributes.position.getY(i)/50);
    col[i*3]=0.055+0.20*y; col[i*3+1]=0.062+0.19*y; col[i*3+2]=0.075+0.17*y;
  }
  g.setAttribute('color',new THREE.BufferAttribute(col,3));
  s.add(new THREE.Mesh(g,new THREE.MeshBasicMaterial({side:THREE.BackSide,vertexColors:true})));
  const lp=new THREE.Mesh(new THREE.PlaneGeometry(7,3.4),new THREE.MeshBasicMaterial({color:0xffd7a4}));
  lp.position.set(0,13,-16); lp.lookAt(0,0,0); s.add(lp);
  const lp2=new THREE.Mesh(new THREE.PlaneGeometry(4,3),new THREE.MeshBasicMaterial({color:0x9fc0e6}));
  lp2.position.set(-13,7,6); lp2.lookAt(0,0,0); s.add(lp2);
  const t=pmrem.fromScene(s,0.05).texture; pmrem.dispose(); return t;
}
let ENVTEX=null;
function makeNormalTex(){
  const N=128, c=document.createElement('canvas'); c.width=c.height=N;
  const x=c.getContext('2d'), img=x.createImageData(N,N), d=img.data;
  for(let i=0;i<N*N;i++){
    d[i*4]=128+((Math.random()+Math.random()+Math.random())/3-0.5)*140;
    d[i*4+1]=128+((Math.random()+Math.random()+Math.random())/3-0.5)*140;
    d[i*4+2]=255; d[i*4+3]=255;
  }
  x.putImageData(img,0,0);
  const t=new THREE.CanvasTexture(c); t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(7,7);
  t.anisotropy=4; return t;
}
const NORMALTEX=makeNormalTex();
/* concrete/plaster micro-detail + environment reflection */
for(const k of ['wall','wall2','ceil']){ const m=mat[k]; m.normalMap=NORMALTEX; m.normalScale=new THREE.Vector2(0.55,0.55); m.envMapIntensity=0.55; }
mat.floor.normalMap=NORMALTEX; mat.floor.normalScale=new THREE.Vector2(0.22,0.22); mat.floor.envMapIntensity=0.95;
mat.metal.envMapIntensity=1.35; mat.brass.envMapIntensity=1.35; mat.door.envMapIntensity=1.0;
for(const k in mat){ if(mat[k].envMapIntensity===undefined) mat[k].envMapIntensity=0.7; mat[k].needsUpdate=true; }
function makeBlobTex(){
  const N=128,c=document.createElement('canvas');c.width=c.height=N;const x=c.getContext('2d');
  const g=x.createRadialGradient(N/2,N/2,2,N/2,N/2,N/2);
  g.addColorStop(0,'rgba(0,0,0,0.85)');g.addColorStop(0.55,'rgba(0,0,0,0.42)');g.addColorStop(1,'rgba(0,0,0,0)');
  x.fillStyle=g;x.fillRect(0,0,N,N);
  const t=new THREE.CanvasTexture(c);return t;
}
const BLOBTEX=makeBlobTex();
const BLOBMAT=new THREE.MeshBasicMaterial({map:BLOBTEX,transparent:true,depthWrite:false,color:0x000000,opacity:0.9});
function roundedBox(w,h,d,r,seg){
  const g=new THREE.BoxGeometry(w,h,d,seg||3,seg||3,seg||3);
  const p=g.attributes.position, hx=Math.max(0,w/2-r), hy=Math.max(0,h/2-r), hz=Math.max(0,d/2-r);
  const v=new THREE.Vector3();
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i);
    const cx=clamp(v.x,-hx,hx), cy=clamp(v.y,-hy,hy), cz=clamp(v.z,-hz,hz);
    const dx=v.x-cx, dy=v.y-cy, dz=v.z-cz, l=Math.hypot(dx,dy,dz)||1;
    p.setXYZ(i, cx+dx/l*r, cy+dy/l*r, cz+dz/l*r);
  }
  g.computeVertexNormals();
  return g;
}
/* one pass after the level is built: shadows, beveled props, env map */
function upgradeScene(){
  ENVTEX=makeEnvTex(); scene.environment=ENVTEX;
  const bevel=o=>{
    const g=o.geometry;
    if(!g||!g.parameters||g.type!=='BoxGeometry') return;
    const p=g.parameters, dims=[p.width,p.height,p.depth], mx=Math.max(...dims);
    if(mx>1.25||mx<0.03) return;
    const r=Math.min(Math.min(...dims)*0.26, 0.035);
    if(r<0.004) return;
    const ng=roundedBox(p.width,p.height,p.depth,r,2);
    o.geometry.dispose(); o.geometry=ng;
  };
  let beveled=0;
  scene.traverse(o=>{
    if(!o.isMesh) return;
    if(o.userData.noShadow) return;
    o.castShadow=true; o.receiveShadow=true;
    if(o.material===mat.wall||o.material===mat.wall2||o.material===mat.ceil||o.material===mat.floor) return;
    const before=o.geometry;
    bevel(o);
    if(o.geometry!==before) beveled++;
  });
  window.__pbr={beveled,env:!!scene.environment,shadows:renderer.shadowMap.enabled};
  return beveled;
}
const shLight=new THREE.DirectionalLight(0xa8bdd6,0.95);
shLight.position.set(3.5,9.5,2.5); shLight.castShadow=true;
shLight.shadow.camera.left=-9; shLight.shadow.camera.right=9;
shLight.shadow.camera.top=9; shLight.shadow.camera.bottom=-9;
shLight.shadow.camera.near=1; shLight.shadow.camera.far=24;
shLight.shadow.bias=-0.0016; shLight.shadow.radius=2.4;
scene.add(shLight);
function applyQuality(){
  const pr=Math.min(devicePixelRatio||1, QL===0?1:QL===1?1.4:2);
  renderer.setPixelRatio(pr);
  renderer.shadowMap.enabled = QL>=1;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  shLight.castShadow = QL>=1;
  if(QL>=1){ shLight.shadow.mapSize.set(QL===2?1024:512, QL===2?1024:512); if(shLight.shadow.map){ shLight.shadow.map.dispose(); shLight.shadow.map=null; } }
  if(ENVTEX){ scene.environment = ENVTEX; vmScene.environment = ENVTEX; }
  const ei = QL===0?0.2:QL===1?0.5:0.8;
  const ns = QL===0?0:QL===1?0.55:1;
  scene.traverse(o=>{
    if(!o.material) return;
    const list=Array.isArray(o.material)?o.material:[o.material];
    for(const m of list){
      if(m.envMapIntensity!==undefined) m.envMapIntensity=ei;
      if(m.userData.ns0===undefined&&m.normalScale) m.userData.ns0=[m.normalScale.x,m.normalScale.y];
      if(m.userData.ns0&&m.normalScale) m.normalScale.set(m.userData.ns0[0]*ns,m.userData.ns0[1]*ns);
      m.needsUpdate=true;
    }
  });
  vmScene.traverse(o=>{ if(!o.material) return; const l=Array.isArray(o.material)?o.material:[o.material]; for(const m of l){ if(m.envMapIntensity!==undefined){ m.envMapIntensity=ei; m.needsUpdate=true; } } });
  resize();
}

(function bindQuality(){
  const row=document.getElementById('qrow'); if(!row) return;
  const val=el=>el.dataset.q==='low'?0:el.dataset.q==='high'?2:1;
  const paint=()=>{ row.querySelectorAll('.qp').forEach(el=>el.classList.toggle('on',val(el)===QL)); };
  row.querySelectorAll('.qp').forEach(el=>{
    el.addEventListener('click',ev=>{ ev.stopPropagation(); QL=val(el); applyQuality(); paint(); });
    el.addEventListener('touchstart',ev=>{ ev.stopPropagation(); },{passive:true});
  });
  paint();
})();
const box=(w,h,d,m,x,y,z)=>{const q=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);q.position.set(x,y,z);scene.add(q);return q;};

function wallSeg(x1,z1,x2,z2,h=3,t=0.24,m=mat.wall){
  const w=Math.abs(x2-x1)||t, d=Math.abs(z2-z1)||t;
  const cx=(x1+x2)/2, cz=(z1+z2)/2;
  box(w,h,d,m,cx,h/2,cz);
  WALLS.push({x1:cx-w/2,z1:cz-d/2,x2:cx+w/2,z2:cz+d/2,h});
}

/* floor + ceilings */
function slab(x1,z1,x2,z2,y,m){
  const w=Math.abs(x2-x1), d=Math.abs(z2-z1);
  const p=new THREE.Mesh(new THREE.PlaneGeometry(w,d),m);
  p.rotation.x=-Math.PI/2; p.position.set((x1+x2)/2,y,(z1+z2)/2); scene.add(p); return p;
}
slab(-6.3,9.3,6.3,-8.3,0,mat.floor);
slab(-6.3,9.3,6.3,-8.3,3.0,mat.ceil);

/* landing (stairwell) */
wallSeg(-3,9,3,9,3,0.26,mat.wall2);            // back wall behind the player
wallSeg(-3,3,-3,9,3,0.26,mat.wall2);
wallSeg(3,3,3,9,3,0.26,mat.wall2);
/* flat front wall with door gap x -0.65..0.65 at z=3 */
wallSeg(-6,3,-0.65,3,3,0.26);
wallSeg(0.65,3,6,3,3,0.26);
/* outer walls of the flat */
wallSeg(-6,3,-6,-8,3,0.26);
wallSeg(6,3,6,-8,3,0.26);
wallSeg(-6,-8,6,-8,3,0.26);
/* hall walls x=+-1.2 with doorway gaps */
wallSeg(-1.2,3,-1.2,-0.6,3,0.2);
wallSeg(-1.2,-2.0,-1.2,-8,3,0.2);
wallSeg(1.2,3,1.2,-1.2,3,0.2);
wallSeg(1.2,-2.6,1.2,-5.1,3,0.2);
wallSeg(1.2,-6.5,1.2,-8,3,0.2);
/* bedroom / kitchen divider */
wallSeg(1.2,-4.5,6,-4.5,3,0.2);
/* door frame */
box(0.16,2.3,0.3,mat.wall2,-0.72,1.15,3); box(0.16,2.3,0.3,mat.wall2,0.72,1.15,3);
box(1.62,0.16,0.3,mat.wall2,0,2.32,3);

/* lintels over the interior openings */
function lintel(x,z1,z2){ const d=Math.abs(z2-z1); box(0.2,0.85,d,mat.wall,x,2.58,(z1+z2)/2); }
function lintelX(z,x1,x2){ const w=Math.abs(x2-x1); box(w,0.85,0.2,mat.wall,(x1+x2)/2,2.58,z); }
lintel(-1.2,-0.6,-2.0); lintel(1.2,-1.2,-2.6); lintel(1.2,-5.1,-6.5); lintelX(-4.5,1.2,6);
/* the door leaf (hinged) */
const doorPivot=new THREE.Group(); doorPivot.position.set(-0.66,0,3.02); scene.add(doorPivot);
const doorLeaf=new THREE.Mesh(new THREE.BoxGeometry(1.28,2.14,0.07),mat.door);
doorLeaf.position.set(0.64,1.08,0); doorPivot.add(doorLeaf);
const doorHandle=new THREE.Mesh(new THREE.BoxGeometry(0.09,0.03,0.05),mat.brass);
doorHandle.position.set(1.12,1.02,0.06); doorPivot.add(doorHandle);
const plate=new THREE.Mesh(new THREE.BoxGeometry(0.22,0.26,0.02),mat.brass);
plate.position.set(0.64,1.55,-0.05); doorPivot.add(plate);
const doorCol={x1:-0.66,z1:2.9,x2:0.66,z2:3.14,h:2.2,on:true};
WALLS.push(doorCol);

/* props */
function sofa(x,z,rot){const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rot;
  const b=new THREE.Mesh(new THREE.BoxGeometry(2.0,0.45,0.85),mat.fabric);b.position.y=0.32;g.add(b);
  const k=new THREE.Mesh(new THREE.BoxGeometry(2.0,0.5,0.2),mat.fabric);k.position.set(0,0.72,-0.32);g.add(k);
  const a1=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.42,0.85),mat.fabric);a1.position.set(-0.9,0.6,0);g.add(a1);
  const a2=a1.clone();a2.position.x=0.9;g.add(a2);scene.add(g);return g;}
sofa(-5.0,-1.2,0.2); sofa(4.6,-6.9,Math.PI);
box(1.3,0.06,0.8,mat.wood,-3.4,-0.0+0.44,-3.2); box(0.1,0.44,0.1,mat.wood,-3.9,0.22,-3.5);box(0.1,0.44,0.1,mat.wood,-2.9,0.22,-3.5);
box(1.9,0.55,0.6,mat.wood,4.9,0.28,0.6);                       // kitchen counter
box(0.9,1.9,0.6,mat.metal,5.4,0.95,2.2);                       // fridge
box(1.5,0.5,2.0,mat.fabric,4.8,0.25,-6.9);                     // bed
box(0.6,0.45,0.6,mat.wood,-5.4,0.22,1.4);                      // side table
box(2.2,0.03,1.6,new THREE.MeshStandardMaterial({color:0x4a3b34,roughness:0.95}),-3.6,0.012,-2.6); // rug
/* window on the back wall of the living room */
const winM=new THREE.MeshStandardMaterial({color:0x2b3d4a,emissive:new THREE.Color(0x24435c),emissiveIntensity:0.7,roughness:0.2,metalness:0.1});
box(2.4,1.3,0.06,winM,-4.2,1.75,-7.85);

/* lights */
scene.add(new THREE.HemisphereLight(0x3a4757,0x0d1013,0.72));
const bulbL=new THREE.PointLight(0xffe0b8,14,15,2); bulbL.position.set(0,2.7,6.4); scene.add(bulbL);
const hallL=new THREE.PointLight(0xffd0a0,9,11,2); hallL.position.set(0,2.55,0.4); scene.add(hallL);
const livL=new THREE.PointLight(0xffcf9a,20,15,2); livL.position.set(-3.6,2.6,-4.2); scene.add(livL);
const bedL=new THREE.PointLight(0xffc890,9,10,2); bedL.position.set(3.8,2.55,-6.2); scene.add(bedL);
const kitL=new THREE.PointLight(0xffd8b0,7,9,2); kitL.position.set(4.2,2.5,-1.6); scene.add(kitL);
const winL=new THREE.DirectionalLight(0x7fa8d8,0.7); winL.position.set(-6,3.2,-8); scene.add(winL);
const lampGlow=new THREE.Mesh(new THREE.SphereGeometry(0.1,10,8),new THREE.MeshBasicMaterial({color:0xffe0b0}));
lampGlow.position.copy(bulbL.position); scene.add(lampGlow);

/* ---------------- collision ---------------- */
const ROOM={x1:-6.05,x2:6.05,z1:-8.05,z2:9.05};
function clampRoom(p,m=0.45){
  p.x=clamp(p.x,ROOM.x1+m,ROOM.x2-m);
  p.z=clamp(p.z,ROOM.z1+m,ROOM.z2-m);
  return p;
}
function collide(p,r){
  for(const w of WALLS){
    if(w.on===false) continue;
    const cx=clamp(p.x,w.x1,w.x2), cz=clamp(p.z,w.z1,w.z2);
    let dx=p.x-cx, dz=p.z-cz, d2=dx*dx+dz*dz;
    if(d2<r*r){
      if(d2>1e-8){const d=Math.sqrt(d2); p.x=cx+dx/d*r; p.z=cz+dz/d*r;}
      else{
        const l=p.x-w.x1, rr=w.x2-p.x, t=p.z-w.z1, b=w.z2-p.z;
        const m=Math.min(l,rr,t,b);
        if(m===l)p.x=w.x1-r; else if(m===rr)p.x=w.x2+r; else if(m===t)p.z=w.z1-r; else p.z=w.z2+r;
      }
    }
  }
  return p;
}
/* segment vs wall AABBs (2D) for line of sight */
function los(ax,az,bx,bz){
  const dx=bx-ax, dz=bz-az;
  for(const w of WALLS){
    if(w.on===false||w.h<1.2) continue;
    let t0=0,t1=1;
    const p=[-dx,dx,-dz,dz];
    const q=[ax-w.x1,w.x2-ax,az-w.z1,w.z2-az];
    let hit=true;
    for(let i=0;i<4;i++){
      if(Math.abs(p[i])<1e-9){ if(q[i]<0){hit=false;break;} }
      else{ const r=q[i]/p[i];
        if(p[i]<0){ if(r>t1){hit=false;break;} if(r>t0)t0=r; }
        else{ if(r<t0){hit=false;break;} if(r<t1)t1=r; }
      }
    }
    if(hit&&t0<=t1&&t0>0.02&&t0<0.98) return false;
  }
  return true;
}

/* ---------------- player ---------------- */
const player={pos:new THREE.Vector3(0,0,6.6),yaw:Math.PI,pitch:-0.02,hp:100,mag:30,res:120,alive:true,speed:2.75,radius:0.33,
  vel:{x:0,z:0},spd:0,bob:0,bobAmp:0,kick:0,reload:0,ads:false,scope:false,adsT:0,scopeT:0,moveMul:1,wp:'rifle',gren:3,rof:0,draw:0,throwT:0};
const WPN={rifle:{mag:30,magSize:30,res:120,rof:0.105,reload:1.75,dmg:34},pistol:{mag:15,magSize:15,res:60,rof:0.16,reload:1.35,dmg:26},grenade:{mag:0,magSize:0,res:0,rof:0.6,reload:1,dmg:0}};
/* yaw=PI looks toward -Z? forward=(-sin,0,-cos): yaw=PI -> (0,0,1). we start facing the door (-Z) so yaw=0 */
player.yaw=0;
const input={fwd:0,side:0,look:{x:0,y:0},firing:false};

function playerForward(){return new V3(-Math.sin(player.yaw),0,-Math.cos(player.yaw));}
function playerRight(){return new V3(Math.cos(player.yaw),0,-Math.sin(player.yaw));}

function movePlayer(dt){
  if(!player.alive) return;
  const f=playerForward(), r=playerRight();
  let mx=input.side, mz=input.fwd;
  const len=Math.hypot(mx,mz);
  if(len>1){mx/=len;mz/=len;}
  const mag=Math.min(1,Math.hypot(mx,mz));
  const running=mag>0.93;
  const top=(running?4.25:2.55)*player.moveMul;
  const strafe=Math.abs(mz)>0.35?1:0.8;
  const wishX=(f.x*mz+r.x*mx)*top*strafe, wishZ=(f.z*mz+r.z*mx)*top*strafe;
  const accel=(mag>0.02)?15:12;
  player.vel.x+=clamp(wishX-player.vel.x,-accel*dt,accel*dt);
  player.vel.z+=clamp(wishZ-player.vel.z,-accel*dt,accel*dt);
  player.pos.x+=player.vel.x*dt; player.pos.z+=player.vel.z*dt;
  collide(player.pos,player.radius);
  player.spd=Math.hypot(player.vel.x,player.vel.z);
  const nx=player.pos.x, nz=player.pos.z;
  for(const c of allChars()){
    if(c===G.suspect&&c.down) continue;
    const dx=player.pos.x-c.pos.x, dz=player.pos.z-c.pos.z, d=Math.hypot(dx,dz);
    if(d<0.62&&d>0.001){ player.pos.x=c.pos.x+dx/d*0.62; player.pos.z=c.pos.z+dz/d*0.62; }
  }
  player.pos.x=clamp(player.pos.x,-5.7,5.7);
  player.pos.z=clamp(player.pos.z,-7.7,8.7);
  player.bob+=player.spd*dt*2.35;
  const ampTarget=player.spd>0.5?0.026*Math.min(1,player.spd/2.5):0;
  player.bobAmp=lerp(player.bobAmp,ampTarget,Math.min(1,dt*5));
  const bobY=Math.sin(player.bob*2)*player.bobAmp;
  const bobX=Math.cos(player.bob)*player.bobAmp*0.6;
  player.kick=lerp(player.kick,0,Math.min(1,dt*7));
  camera.position.set(player.pos.x+bobX*0.5,1.64+bobY,player.pos.z);
  const bt=performance.now()/1000, brAmt=player.scopeT*0.0024;
  camera.rotation.set(player.pitch+player.kick+Math.sin(bt*1.15)*brAmt,player.yaw+Math.cos(bt*0.73)*brAmt*1.5,Math.sin(player.bob)*player.bobAmp*0.35,'YXZ');
}


/* ---------------- impact fx: blood, dust, casings ---------------- */
const PMAX=240;
const pPos=new Float32Array(PMAX*3), pCol=new Float32Array(PMAX*3);
const pVel=new Float32Array(PMAX*3), pLife=new Float32Array(PMAX), pMaxL=new Float32Array(PMAX);
const pGeo=new THREE.BufferGeometry();
pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
pGeo.setAttribute('color',new THREE.BufferAttribute(pCol,3));
const pSys=new THREE.Points(pGeo,new THREE.PointsMaterial({size:0.05,vertexColors:true,transparent:true,opacity:0.95,depthWrite:false,sizeAttenuation:true}));
pSys.frustumCulled=false; scene.add(pSys);
for(let i=0;i<PMAX;i++){ pPos[i*3+1]=-99; }
let pHead=0;
function fx(x,y,z,vx,vy,vz,r,g,b,life){
  const i=pHead; pHead=(pHead+1)%PMAX;
  pPos[i*3]=x; pPos[i*3+1]=y; pPos[i*3+2]=z;
  pVel[i*3]=vx; pVel[i*3+1]=vy; pVel[i*3+2]=vz;
  pCol[i*3]=r; pCol[i*3+1]=g; pCol[i*3+2]=b;
  pLife[i]=life; pMaxL[i]=life;
}
function updateFx(dt){
  let dirty=false;
  for(let i=0;i<PMAX;i++){
    if(pLife[i]<=0) continue;
    dirty=true;
    pLife[i]-=dt;
    if(pLife[i]<=0){ pPos[i*3+1]=-99; continue; }
    pVel[i*3+1]-=6.2*dt;
    pPos[i*3]+=pVel[i*3]*dt; pPos[i*3+1]+=pVel[i*3+1]*dt; pPos[i*3+2]+=pVel[i*3+2]*dt;
    if(pPos[i*3+1]<0.02){ pPos[i*3+1]=0.02; pVel[i*3+1]*=-0.25; pVel[i*3]*=0.55; pVel[i*3+2]*=0.55; }
    const k=Math.max(0,pLife[i]/pMaxL[i]);
    pCol[i*3]*=0.985; pCol[i*3+1]*=0.985; pCol[i*3+2]*=0.985;
    if(k<0.35){ pCol[i*3]*=0.94; pCol[i*3+1]*=0.94; pCol[i*3+2]*=0.94; }
  }
  if(dirty){ pGeo.attributes.position.needsUpdate=true; pGeo.attributes.color.needsUpdate=true; }
}
function bloodHit(p,n,pow){
  const c=pow?[0.42,0.035,0.04]:[0.55,0.05,0.05];
  for(let i=0;i<n;i++){
    const a=Math.random()*Math.PI*2, s=(pow?1.1:0.55)+Math.random()*(pow?1.5:0.7);
    fx(p.x,p.y,p.z,Math.cos(a)*s,0.5+Math.random()*(pow?1.6:0.9),Math.sin(a)*s,c[0],c[1],c[2],0.5+Math.random()*0.45);
  }
}
function dustHit(p){
  for(let i=0;i<4;i++){
    const a=Math.random()*Math.PI*2, s=0.3+Math.random()*0.5;
    fx(p.x,p.y,p.z,Math.cos(a)*s,0.35+Math.random()*0.5,Math.sin(a)*s,0.42,0.40,0.36,0.28+Math.random()*0.2);
  }
}
const CMAX=24;
const cGeo=new THREE.CylinderGeometry(0.009,0.009,0.032,6);
const cMat=new THREE.MeshStandardMaterial({color:0x8d6c33,roughness:0.42,metalness:0.85,emissive:0x120d04});
const casings=new THREE.InstancedMesh(cGeo,cMat,CMAX);
casings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
casings.frustumCulled=false;
scene.add(casings);
const cState=[]; for(let i=0;i<CMAX;i++) cState.push({p:new THREE.Vector3(0,-99,0),v:new THREE.Vector3(),r:new THREE.Vector3(),rv:new THREE.Vector3(),life:0});
let cHead=0;
const _m4=new THREE.Matrix4(), _q=new THREE.Quaternion(), _e=new THREE.Euler(), _s=new THREE.Vector3(1,1,1), _up=new THREE.Vector3(0,1,0);
function ejectCasing(){
  const i=cHead; cHead=(cHead+1)%CMAX;
  const st=cState[i];
  const dir=new THREE.Vector3(); camera.getWorldDirection(dir);
  const right=new THREE.Vector3().crossVectors(dir,_up).normalize();
  st.p.set(player.pos.x,1.52,player.pos.z).addScaledVector(dir,0.58).addScaledVector(right,0.17);
  st.v.copy(right).multiplyScalar(0.55+Math.random()*0.45).addScaledVector(dir,0.1+Math.random()*0.25);
  st.v.y=1.5+Math.random()*0.55;
  st.r.set(Math.random()*6,Math.random()*6,Math.random()*6);
  st.rv.set((Math.random()-0.5)*16,(Math.random()-0.5)*16,(Math.random()-0.5)*16);
  st.life=2.6;
}
function updateCasings(dt){
  for(let i=0;i<CMAX;i++){
    const st=cState[i];
    if(st.life<=0){ _m4.makeScale(0,0,0); casings.setMatrixAt(i,_m4); continue; }
    st.life-=dt;
    st.v.y-=11*dt;
    st.p.addScaledVector(st.v,dt);
    if(st.p.y<0.018){ st.p.y=0.018; st.v.y*=-0.32; st.v.x*=0.55; st.v.z*=0.55; st.rv.multiplyScalar(0.5); }
    st.r.x+=st.rv.x*dt; st.r.y+=st.rv.y*dt; st.r.z+=st.rv.z*dt;
    _e.set(st.r.x,st.r.y,st.r.z); _q.setFromEuler(_e);
    const sc=st.life<0.3?Math.max(0,st.life/0.3):1;
    _s.set(sc,sc,sc);
    _m4.compose(st.p,_q,_s);
    casings.setMatrixAt(i,_m4);
  }
  casings.instanceMatrix.needsUpdate=true;
}
const bloodPools=[];
function bloodPool(x,z){
  if(bloodPools.length>6){ const old=bloodPools.shift(); scene.remove(old); old.geometry.dispose(); old.material.dispose(); }
  const m=new THREE.Mesh(new THREE.CircleGeometry(0.42,16),new THREE.MeshBasicMaterial({color:0x3d0507,transparent:true,opacity:0.72,depthWrite:false}));
  m.rotation.x=-Math.PI/2; m.position.set(x,0.012,z); m.scale.setScalar(0.6);
  scene.add(m); bloodPools.push(m);
  let t=0; const grow=()=>{ t+=0.06; m.scale.setScalar(0.6+Math.min(0.45,t)); if(t<0.45) requestAnimationFrame(grow); };
  requestAnimationFrame(grow);
}

/* ---------------- effects ---------------- */
const tracers=[];
function tracer(a,b,col=0xffd08a){
  const g=new THREE.BufferGeometry().setFromPoints([a.clone(),b.clone()]);
  const m=new THREE.LineBasicMaterial({color:col,transparent:true,opacity:0.9});
  const l=new THREE.Line(g,m); scene.add(l); tracers.push({l,t:0.09});
}
function updateTracers(dt){
  for(let i=tracers.length-1;i>=0;i--){const o=tracers[i];o.t-=dt;o.l.material.opacity=Math.max(0,o.t*9);
    if(o.t<=0){scene.remove(o.l);o.l.geometry.dispose();o.l.material.dispose();tracers.splice(i,1);}}
}
function hitMarker(x,y,z){
  const s=new THREE.Mesh(new THREE.SphereGeometry(0.05,6,5),new THREE.MeshBasicMaterial({color:0xffe0a0,transparent:true,opacity:0.9}));
  s.position.set(x,y,z); scene.add(s); tracers.push({l:s,t:0.12});
}

/* ---------------- rifle ---------------- */
const gunMat=new THREE.MeshStandardMaterial({color:0x1d2228,metalness:0.72,roughness:0.45});
const gunMat2=new THREE.MeshStandardMaterial({color:0x12161a,metalness:0.2,roughness:0.75});
function makeRifle(){
  const g=new THREE.Group();
  const b=(w,h,d,m,x,y,z,rx)=>{const q=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);q.position.set(x,y,z);if(rx)q.rotation.x=rx;g.add(q);};
  const c=(r,h,m,x,y,z,rx)=>{const q=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,12),m);q.position.set(x,y,z);q.rotation.x=rx||0;g.add(q);};
  b(0.135,0.165,0.50,gunMat,0,0,0);
  b(0.115,0.125,0.42,gunMat2,0,-0.005,0.45);
  c(0.032,0.40,gunMat,0,0.015,0.86,Math.PI/2);
  c(0.045,0.09,gunMat,0,0.015,1.06,Math.PI/2);
  b(0.10,0.29,0.14,gunMat2,0,-0.235,0.06,0.28);
  b(0.105,0.26,0.12,gunMat2,0,-0.20,-0.23,0.32);
  b(0.09,0.145,0.40,gunMat2,0,0,-0.44);
  b(0.10,0.20,0.045,gunMat2,0,-0.012,-0.63);
  b(0.115,0.075,0.045,gunMat,0,0.105,-0.04);
  c(0.058,0.22,gunMat,0,0.195,0.09,Math.PI/2);
  return g;
}
const gloveMat=new THREE.MeshStandardMaterial({color:0x2a3038,metalness:0.06,roughness:0.9});
function addGloves(g){
  const b=(w,h,d,m,x,y,z)=>{const q=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);q.position.set(x,y,z);g.add(q);};
  const c=(r,len,m,x,y,z,rx,rz)=>{const q=new THREE.Mesh(new THREE.CapsuleGeometry(r,len,4,8),m);q.position.set(x,y,z);q.rotation.set(rx||0,0,rz||0);g.add(q);};
  b(0.155,0.23,0.17,gloveMat,0,-0.195,-0.19);
  for(let i=0;i<4;i++) c(0.029,0.125,gloveMat,0,-0.295+i*0.047,-0.125+i*0.010,0,Math.PI/2);
  c(0.031,0.105,gloveMat,0.055,-0.085,-0.275,Math.PI/2,0);
  b(0.135,0.125,0.21,gloveMat,0,-0.105,0.42);
  for(let i=0;i<4;i++) c(0.027,0.175,gloveMat,0.078,-0.005,0.335+i*0.055,0,0);
  b(0.105,0.05,0.195,gloveMat,0.078,0.092,0.42);
  c(0.03,0.115,gloveMat,-0.03,0.075,0.315,0,Math.PI/2);
}

/* ---------------- rig helpers ---------------- */
const findBone=(r,re)=>{let f=null;r.traverse(n=>{if(!f&&n.isBone&&re.test(n.name))f=n;});return f;};
let _seed=7; const rndf=()=>{_seed=(_seed*1103515245+12345)&0x7fffffff;return _seed/0x7fffffff;};
function ikSolve(root,side,target,iters){
  const sh=findBone(root,new RegExp(side+'Arm$')),el=findBone(root,new RegExp(side+'ForeArm$')),hd=findBone(root,new RegExp(side+'Hand$'));
  if(!sh||!el||!hd) return 999;
  const v=new THREE.Vector3();
  const dist=()=>{root.updateMatrixWorld(true);hd.getWorldPosition(v);return v.distanceTo(target);};
  const ps=[{o:sh,a:'x'},{o:sh,a:'y'},{o:sh,a:'z'},{o:el,a:'x'},{o:el,a:'y'},{o:el,a:'z'}];
  let best=dist(),step=0.55;
  for(let i=0;i<iters;i++){
    const p=ps[(rndf()*ps.length)|0],old=p.o.rotation[p.a];
    p.o.rotation[p.a]=old+step; let d=dist();
    if(d<best-1e-6){best=d;}
    else{p.o.rotation[p.a]=old-step;d=dist();
      if(d<best-1e-6){best=d;}else{p.o.rotation[p.a]=old;dist();}}
    if(i%100===99)step*=0.78;
  }
  return best;
}
function attachGun(hand,gun,dirW,upW){
  const wq=new THREE.Quaternion();hand.getWorldQuaternion(wq);
  const zA=dirW.clone().normalize();
  const xA=new THREE.Vector3().crossVectors(upW,zA).normalize();
  const yA=new THREE.Vector3().crossVectors(zA,xA).normalize();
  const qW=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xA,yA,zA));
  const qL=wq.clone().invert().multiply(qW);
  const ws=new THREE.Vector3();hand.getWorldScale(ws);const k=ws.x||1;
  gun.scale.setScalar(0.88/k);
  const grip=new THREE.Vector3(0,-0.19,-0.20).multiplyScalar(0.88/k);
  gun.quaternion.copy(qL);
  gun.position.copy(grip.applyQuaternion(qL).negate());
  hand.add(gun);
  return {q:qL.clone(),p:gun.position.clone(),s:gun.scale.x};
}
const GRIP={quats:null,gun:null};
function bakeGrip(root){
  root.position.set(0,0,0); root.rotation.set(0,0,0); root.updateMatrixWorld(true);
  const fwd=new V3(0,0,-1),up=new V3(0,1,0);
  const sR=findBone(root,/RightArm$/),sL=findBone(root,/LeftArm$/);
  const pR=new V3(),pL=new V3(); sR.getWorldPosition(pR); sL.getWorldPosition(pL);
  const rgt=new V3().subVectors(pR,pL).normalize();
  const tgt=new V3().copy(pR).addScaledVector(fwd,0.46).addScaledVector(up,-0.62).addScaledVector(rgt,-0.06);
  ikSolve(root,'Right',tgt,1500);
  const hR=findBone(root,/RightHand$/);
  const gun=makeRifle(); addGloves(gun);
  const dirW=fwd.clone().addScaledVector(up,-0.42).normalize();
  const at=attachGun(hR,gun,dirW,up);
  root.updateMatrixWorld(true);
  const hg=gun.localToWorld(new V3(0,0.02,0.42));
  ikSolve(root,'Left',hg,1500);
  root.updateMatrixWorld(true);
  const names=[/Spine2$/,/RightArm$/,/RightForeArm$/,/RightHand$/,/LeftArm$/,/LeftForeArm$/,/LeftHand$/];
  const q={};
  for(const re of names){const b=findBone(root,re); if(b) q[re.source]=b.quaternion.clone();}
  GRIP.quats=q; GRIP.gun=at;
  gun.parent.remove(gun);
  root.traverse(n=>{if(n.isBone&&/Hand$/.test(n.name))n.scale.setScalar(0.5);});
  return GRIP;
}
function applyGrip(root,gun){
  if(!GRIP.quats) return;
  for(const k in GRIP.quats){const b=findBone(root,new RegExp(k)); if(b) b.quaternion.copy(GRIP.quats[k]);}
  root.traverse(n=>{if(n.isBone&&/Hand$/.test(n.name))n.scale.setScalar(0.5);});
  const hR=findBone(root,/RightHand$/);
  if(hR&&gun){gun.quaternion.copy(GRIP.gun.q);gun.position.copy(GRIP.gun.p);gun.scale.setScalar(GRIP.gun.s);hR.add(gun);}
}

/* ---------------- characters ---------------- */
const mates=[],civs=[];
const GLB={ready:false,scene:null,anims:null};
const loader=new GLTFLoader();
function tint(root,color,visorColor){
  root.traverse(n=>{
    if(!n.isMesh) return;
    const m=n.material;
    if(!m) return;
    if(/Visor/i.test(m.name||'')){
      n.material=new THREE.MeshStandardMaterial({color:visorColor||0x9fc4d2,roughness:0.14,metalness:0.5,emissive:new THREE.Color(0x1d4d5e),emissiveIntensity:0.4});
      return;
    }
    let mp=null;
    if(m.map&&m.map.image){
      const im=m.map.image,c=document.createElement('canvas');c.width=im.width;c.height=im.height;
      const cx=c.getContext('2d');cx.filter='grayscale(1) contrast(1.1) brightness(1.03)';cx.drawImage(im,0,0);
      mp=new THREE.CanvasTexture(c);mp.flipY=m.map.flipY;mp.colorSpace=THREE.SRGBColorSpace;
      if(m.map.repeat){mp.wrapS=mp.wrapT=THREE.RepeatWrapping;mp.repeat.copy(m.map.repeat);mp.offset.copy(m.map.offset);}
    }
    n.material=new THREE.MeshStandardMaterial({map:mp,color,roughness:0.86,metalness:0.16});
  });
}
function mkChar(kind,x,z,yaw,color,withGun){
  const root=skClone(GLB.scene);
  tint(root,color);
  root.position.set(x,0,z); root.rotation.y=yaw; scene.add(root);
  const blob=new THREE.Mesh(new THREE.PlaneGeometry(1.15,1.15),BLOBMAT);
  blob.rotation.x=-Math.PI/2; blob.position.y=0.018; blob.userData.noShadow=true; blob.renderOrder=2;
  root.add(blob);
  let gun=null;
  if(withGun){ gun=makeRifle(); addGloves(gun); applyGrip(root,gun); }
  const mx=new THREE.AnimationMixer(root);
  const A={};
  for(const pair of [['idle','Idle'],['walk','Walk'],['run','Run']]){
    const clip=THREE.AnimationClip.findByName(GLB.anims,pair[1]);
    if(clip){ const a=mx.clipAction(clip); a.play(); a.setEffectiveWeight(pair[0]==='idle'?1:0); A[pair[0]]=a; }
  }
  if(!A.idle){ const a=mx.clipAction(GLB.anims[0]); a.play(); A.idle=a; }
  const act=A.idle;
  const c={kind,root,mx,act,acts:A,spd:0,gun,pos:new THREE.Vector3(x,0,z),yaw,state:kind==='mate'?'follow':(kind==='hostage'?'kneel':'idle'),
    hp:100,t:0,fire:0,target:new V3(x,0,z),stun:0,alive:true,down:false};
  (kind==='mate'?mates:civs).push(c);
  return c;
}
function blendActs(c,speed){
  const A=c.acts; if(!A||!A.walk) return;
  const s=Math.min(speed,5.0);
  let wi=0,ww=0,wr=0;
  if(s<0.18){ wi=1; }
  else if(s<2.3){ const t=(s-0.18)/(2.3-0.18); wi=1-t; ww=t; }
  else { const t=Math.min(1,(s-2.3)/1.6); ww=1-t; wr=t; }
  if(A.idle) A.idle.setEffectiveWeight(wi);
  if(A.walk){ A.walk.setEffectiveWeight(ww); A.walk.setEffectiveTimeScale(clamp(s/1.55,0.65,1.6)); }
  if(A.run){ A.run.setEffectiveWeight(wr); A.run.setEffectiveTimeScale(clamp(s/3.5,0.75,1.45)); }
}
function faceTo(c,tx,tz,dt,rate=8){
  const want=Math.atan2(-(tx-c.pos.x),-(tz-c.pos.z));
  let d=want-c.yaw;
  while(d>Math.PI)d-=Math.PI*2; while(d<-Math.PI)d+=Math.PI*2;
  c.yaw+=d*Math.min(1,rate*dt);
  c.root.rotation.y=c.yaw;
}
function stepChar(c,tx,tz,dt,speed){
  const dx=tx-c.pos.x,dz=tz-c.pos.z,d=Math.hypot(dx,dz);
  let moved=0;
  if(d>0.06){
    const sp=Math.min(speed,d/dt*0.9);
    c.pos.x+=dx/d*sp*dt; c.pos.z+=dz/d*sp*dt;
    collide(c.pos,0.46); clampRoom(c.pos,0.46);
    faceTo(c,tx,tz,dt,7);
    moved=sp;
  }
  c.spd=lerp(c.spd,moved,Math.min(1,dt*9));
  c.root.position.set(c.pos.x,0,c.pos.z);
  return d;
}

/* ---------------- game state ---------------- */
const G={started:false,over:false,time:120,comp:100,hostages:0,arrested:false,suspectDown:false,
  breachT:-1,doorOpen:false,flash:0,msgt:0,suspect:null,freeCount:0};
const el=id=>document.getElementById(id);
function msg(t,dur=2.2){el('msg').textContent=t;el('msg').classList.add('show');G.msgt=dur;}

/* ---------------- orders ---------------- */
function orderStack(){
  if(!G.started||G.over)return;
  mates.forEach((m,i)=>{m.state='stack';m.target.set(-1.35,0,4.25+i*1.05);});
  msg('الفريق بيتجمع على الباب');
}
function orderBreach(){
  if(!G.started||G.over)return;
  if(G.doorOpen){mates.forEach(m=>m.state='enter');msg('ادخلوا');return;}
  const near=mates.every(m=>Math.hypot(m.pos.x+1.35,m.pos.z-4.6)<2.6);
  if(!near){orderStack();msg('لسه مش متجمعين — اتجمّع الأول');return;}
  mates.forEach(m=>m.state='breach');
  G.breachT=1.15;
  msg('الشحنة اتحطت — استعد');
}
function orderFlash(){
  if(!G.started||G.over)return;
  G.flash=1.0;
  const s=G.suspect;
  if(s&&s.state!=='down'){s.stun=4.0;}
  setTimeout(()=>msg('قنبلة صوتية جوه'),200);
}
function orderStop(){
  if(!G.started||G.over)return;
  const s=G.suspect;
  if(!s||s.state==='down'){msg('مفيش حد قدامك');return;}
  const dx=s.pos.x-player.pos.x,dz=s.pos.z-player.pos.z,d=Math.hypot(dx,dz);
  const f=playerForward();
  const dot=(dx*f.x+dz*f.z)/(d||1);
  if(d>7.5||dot<0.55||!los(player.pos.x,player.pos.z,s.pos.x,s.pos.z)){msg('قرّب منه ووجّه عليه');return;}
  if(s.state==='compliant'){msg('مستسلم — قرّب عشان تقبض عليه');return;}
  if(s.state==='arrested'){msg('مقبوض عليه خلاص');return;}
  if(Math.random()<0.66){
    s.state='compliant'; s.act.timeScale=0.35;
    msg('استسلم — قرّب عشان تقبض عليه');
  }else{
    s.state='hostile'; msg('مش مستسلم — خد بالك');
  }
}
function breachDoor(){
  G.doorOpen=true; doorCol.on=false;
  mates.forEach(m=>{ if(m.state==='breach'||m.state==='stack') m.state='enter'; });
  G.doorT=0;
  msg('الباب اتفتح — ادخل');
}


/* ---------------- audio ---------------- */
let AC=null,NOISE=null;
function initAudio(){
  if(AC) return;
  try{ AC=new (window.AudioContext||window.webkitAudioContext)(); }catch(e){ return; }
  const n=Math.floor(AC.sampleRate*0.4);
  NOISE=AC.createBuffer(1,n,AC.sampleRate);
  const d=NOISE.getChannelData(0);
  for(let i=0;i<n;i++) d[i]=Math.random()*2-1;
}
function sfxShot(){
  if(!AC) return; const t=AC.currentTime;
  const src=AC.createBufferSource(); src.buffer=NOISE;
  const lp=AC.createBiquadFilter(); lp.type='lowpass';
  lp.frequency.setValueAtTime(3400,t); lp.frequency.exponentialRampToValueAtTime(300,t+0.16);
  const g=AC.createGain(); g.gain.setValueAtTime(0.5,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.22);
  src.connect(lp); lp.connect(g); g.connect(AC.destination); src.start(t); src.stop(t+0.24);
  const o=AC.createOscillator(); o.type='sine';
  o.frequency.setValueAtTime(150,t); o.frequency.exponentialRampToValueAtTime(46,t+0.14);
  const og=AC.createGain(); og.gain.setValueAtTime(0.45,t); og.gain.exponentialRampToValueAtTime(0.001,t+0.2);
  o.connect(og); og.connect(AC.destination); o.start(t); o.stop(t+0.22);
}
function sfxBang(){
  if(!AC) return; const t=AC.currentTime;
  const src=AC.createBufferSource(); src.buffer=NOISE;
  const hp=AC.createBiquadFilter(); hp.type='highpass'; hp.frequency.value=520;
  const g=AC.createGain(); g.gain.setValueAtTime(0.85,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.55);
  src.connect(hp); hp.connect(g); g.connect(AC.destination); src.start(t); src.stop(t+0.6);
  const o=AC.createOscillator(); o.type='sine'; o.frequency.setValueAtTime(95,t); o.frequency.exponentialRampToValueAtTime(32,t+0.42);
  const og=AC.createGain(); og.gain.setValueAtTime(0.55,t); og.gain.exponentialRampToValueAtTime(0.001,t+0.5);
  o.connect(og); og.connect(AC.destination); o.start(t); o.stop(t+0.55);
  const r=AC.createOscillator(); r.type='sine'; r.frequency.setValueAtTime(4200,t+0.05);
  const rg=AC.createGain(); rg.gain.setValueAtTime(0.0001,t); rg.gain.setValueAtTime(0.09,t+0.06); rg.gain.exponentialRampToValueAtTime(0.0001,t+1.6);
  r.connect(rg); rg.connect(AC.destination); r.start(t); r.stop(t+1.7);
}
function sfxStep(vol){
  if(!AC) return; const t=AC.currentTime;
  const src=AC.createBufferSource(); src.buffer=NOISE; src.playbackRate.value=rnd(0.8,1.2);
  const lp=AC.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=rnd(300,520);
  const g=AC.createGain(); g.gain.setValueAtTime(vol||0.14,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.1);
  src.connect(lp); lp.connect(g); g.connect(AC.destination); src.start(t); src.stop(t+0.12);
}
function sfxClick(f,vol){
  if(!AC) return; const t=AC.currentTime;
  const o=AC.createOscillator(); o.type='square'; o.frequency.value=f;
  const g=AC.createGain(); g.gain.setValueAtTime(vol||0.08,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.06);
  o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t+0.07);
}

/* ---------------- shooting ---------------- */
function rayChar(origin,dir,maxD){
  let best=null,bd=maxD;
  for(const c of civs){
    if(!c.alive) continue;
    const p=new V3(c.pos.x,1.05,c.pos.z);
    const to=p.clone().sub(origin);
    const t=to.dot(dir);
    if(t<0.2||t>bd) continue;
    const perp=to.clone().addScaledVector(dir,-t).length();
    if(perp<0.36 && los(origin.x,origin.z,c.pos.x,c.pos.z)){bd=t;best=c;}
  }
  return best;
}
function wallDist(origin,dir,maxD){
  let best=maxD;
  for(const w of WALLS){
    if(w.on===false) continue;
    let t0=0,t1=best;
    const p=[-dir.x,dir.x,-dir.z,dir.z];
    const q=[origin.x-w.x1,w.x2-origin.x,origin.z-w.z1,w.z2-origin.z];
    let hit=true;
    for(let i=0;i<4;i++){
      if(Math.abs(p[i])<1e-9){if(q[i]<0){hit=false;break;}}
      else{const r=q[i]/p[i];
        if(p[i]<0){if(r>t1){hit=false;break;}if(r>t0)t0=r;}
        else{if(r<t0){hit=false;break;}if(r<t1)t1=r;}}
    }
    if(hit&&t0<=t1&&t0>0&&t0<best) best=t0;
  }
  return best;
}
function playerShoot(){
  if(!G.started||G.over||!player.alive) return;
  if(player.wp==='grenade'){ throwGrenade(); return; }
  if(player.reload>0||player.rof>0||player.draw>0) return;
  if(player.mag<=0){ startReload(); return; }
  const wpn=WPN[player.wp];
  player.rof=wpn.rof;
  player.mag--;
  player.rec=1; player.kick=Math.min(0.045,player.kick+(player.wp==='pistol'?0.016:0.021)); sfxShot(); ejectCasing();
  const o=new THREE.Vector3(player.pos.x,1.55,player.pos.z);
  const dir=new THREE.Vector3(); camera.getWorldDirection(dir);
  const spr=(player.scopeT>0.5)?0:(player.adsT>0.5?0.0018:0.011);
  if(spr>0){ dir.x+=(Math.random()-0.5)*spr*2; dir.y+=(Math.random()-0.5)*spr*2; dir.z+=(Math.random()-0.5)*spr*0.3; dir.normalize(); }
  const hw=wallDist(o,dir,40);
  const hc=rayChar(o,dir,Math.min(40,hw));
  const end=hc?new V3(hc.pos.x,1.05,hc.pos.z):o.clone().addScaledVector(dir,hw);
  if(!hc) dustHit(end);
  tracer(o.clone().addScaledVector(dir,0.5),end);
  if(player.mag<=0) startReload();
  if(hc){
    if(hc.kind==='hostage'){
      hc.alive=false; hc.state='dead'; hc.root.rotation.z=Math.PI/2; hc.root.position.y=0.2;
      bloodHit(new V3(hc.pos.x,0.7,hc.pos.z),16,true); bloodPool(hc.pos.x,hc.pos.z);
      G.comp=Math.max(0,G.comp-40); msg('رميت رهينة!');
    }else{
      if(hc.state==='compliant'||hc.state==='arrested'){G.comp=Math.max(0,G.comp-35);msg('رميت واحد مستسلم!');}
      hc.hp-=wpn.dmg;
      bloodHit(new V3(hc.pos.x,1.15,hc.pos.z),9,false);
      if(hc.hp<=0){
        hc.state='down';hc.down=true;hc.root.rotation.x=-Math.PI/2;hc.root.position.y=0.25;G.suspectDown=true;
        bloodHit(new V3(hc.pos.x,0.55,hc.pos.z),18,true); bloodPool(hc.pos.x,hc.pos.z);
        msg('المشتبه اتصاب — بس مفيش قبض');
      }
      else if(hc.state==='idle'){hc.state='hostile';}
    }
  }
  updateHUD();
}

/* ---------------- AI ---------------- */
function updateMates(dt){
  const s=G.suspect;
  mates.forEach((m,i)=>{
    m.t+=dt;
    let engaging=false;
    if(s&&s.state==='hostile'&&!s.down&&s.stun<=0){
      const d=Math.hypot(s.pos.x-m.pos.x,s.pos.z-m.pos.z);
      const fwd=new V3(-Math.sin(m.yaw),0,-Math.cos(m.yaw));
      const to=new V3(s.pos.x-m.pos.x,0,s.pos.z-m.pos.z).normalize();
      if(d<13&&fwd.dot(to)>0.25&&los(m.pos.x,m.pos.z,s.pos.x,s.pos.z)){
        engaging=true;
        m.fire-=dt;
        if(m.fire<=0){
          m.fire=rnd(0.75,1.4);
          tracer(new V3(m.pos.x,1.5,m.pos.z),new V3(s.pos.x,1.15,s.pos.z));
          if(Math.random()<0.5){
            s.hp-=24; bloodHit(new V3(s.pos.x,1.1,s.pos.z),7,false);
            if(s.hp<=0&&!s.down){s.state='down';s.down=true;s.root.rotation.x=-Math.PI/2;s.root.position.y=0.22;G.suspectDown=true;bloodHit(new V3(s.pos.x,0.5,s.pos.z),16,true);bloodPool(s.pos.x,s.pos.z);}
          }
        }
      }
    }
    if(engaging){ m.moving=false; return; }
    let tx,tz,sp=2.9;
    if(m.state==='follow'){
      const f=playerForward(),r=playerRight();
      tx=player.pos.x-f.x*2.5+r.x*(i?1.15:-1.15);
      tz=player.pos.z-f.z*2.5+r.z*(i?1.15:-1.15);
      sp=3.2;
    }else if(m.state==='stack'){ tx=m.target.x; tz=m.target.z; }
    else if(m.state==='breach'){ tx=-1.35; tz=4.25+i*1.05; }
    else if(m.state==='enter'){
      if(m.pos.z>2.2){ tx=0.0; tz=1.6; }
      else { tx=i?1.1:-2.0; tz=i?-3.4:-3.6; }
    }else{ tx=m.pos.x; tz=m.pos.z; }
    const d=stepChar(m,tx,tz,dt,sp);
    const pd=Math.hypot(m.pos.x-player.pos.x,m.pos.z-player.pos.z);
    if(pd<1.35&&pd>0.001){
      const ux=(m.pos.x-player.pos.x)/pd, uz=(m.pos.z-player.pos.z)/pd;
      m.pos.x=player.pos.x+ux*1.35; m.pos.z=player.pos.z+uz*1.35;
      collide(m.pos,0.46); clampRoom(m.pos,0.46); m.root.position.set(m.pos.x,0,m.pos.z);
    }
    m.moving=d>0.35;
    if(m.moving) faceTo(m,tx,tz,dt,7);
  });
}
function updateSuspect(dt){
  const s=G.suspect; if(!s||s.down) return;
  s.stun=Math.max(0,s.stun-dt);
  const dx=player.pos.x-s.pos.x,dz=player.pos.z-s.pos.z,d=Math.hypot(dx,dz);
  if(s.state==='idle'){
    faceTo(s,player.pos.x,player.pos.z,dt,2.5);
    if(G.doorOpen&&d<10) s.state='hostile';
  }else if(s.state==='compliant'){
    faceTo(s,player.pos.x,player.pos.z,dt,2);
    if(d<2.4&&!G.arrested){G.arrested=true;s.state='arrested';msg('تم القبض على المشتبه');}
  }else if(s.state==='hostile'&&s.stun<=0){
    faceTo(s,player.pos.x,player.pos.z,dt,5);
    s.fire-=dt;
    if(s.fire<=0&&d<16&&los(s.pos.x,s.pos.z,player.pos.x,player.pos.z)){
      s.fire=rnd(1.0,1.7);
      tracer(new V3(s.pos.x,1.45,s.pos.z),new V3(player.pos.x,1.5,player.pos.z),0xffb070);
      if(Math.random()<0.72){
        player.hp=Math.max(0,player.hp-rnd(7,13));
        if(player.hp<=0&&player.alive){player.alive=false;endGame('dead');}
      }
    }
  }
}
function updateCivs(dt){
  for(const c of civs){
    if(c.kind!=='hostage'||!c.alive||c.state==='freed') continue;
    const d=Math.hypot(player.pos.x-c.pos.x,player.pos.z-c.pos.z);
    if(d<1.75){
      c.state='freed'; G.freeCount++;
      msg('رهينة اتأمّنت ('+G.freeCount+'/3)');
    }
  }
}
function updateDoor(dt){
  if(G.breachT>0){ G.breachT-=dt; if(G.breachT<=0){breachDoor();} }
  if(G.doorOpen){ G.doorT=Math.min(1,(G.doorT||0)+dt*2.0); doorPivot.rotation.y=-1.95*(1-Math.pow(1-G.doorT,3)); }
}

/* ---------------- HUD ---------------- */
const tagEls=[];
function buildTags(){
  const wrap=el('tags');
  mates.forEach((m,i)=>{
    const d=document.createElement('div');
    d.className='tag'+(i===0?' sgt':'');
    d.innerHTML=(i===0?'<i class="lm"></i>':'')+'<s>'+(i===0?'الرقيب':'عريف')+'</s><b>'+(i===0?'سيد':'محمود')+'</b>';
    wrap.appendChild(d); tagEls.push(d);
  });
}
function updateHUD(){
  el('hpbar').style.width=Math.max(0,player.hp)+'%';
  el('hpnum').textContent=Math.round(Math.max(0,player.hp));
  if(player.wp==='grenade'){ el('mag').textContent=player.gren; el('res').textContent='—'; }
  else { el('mag').textContent=player.mag; el('res').textContent=player.res; }
  const gn=el('gnum'); if(gn) gn.textContent=player.gren;
  el('hostN').textContent=G.freeCount+'/3';
  el('compN').textContent=Math.round(G.comp);
  el('cComp').classList.toggle('bad',G.comp<55);
  const t=Math.max(0,Math.ceil(G.time));
  el('clock').textContent=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
  el('tbar').style.width=Math.max(0,(G.time/120*100))+'%';
  el('bBreach').classList.toggle('ready',!G.doorOpen);
}
const _v=new V3();
function updateTags(){
  mates.forEach((m,i)=>{
    const d=tagEls[i]; if(!d) return;
    _v.set(m.pos.x,2.16,m.pos.z).project(camera);
    const vis=_v.z<1&&Math.abs(_v.x)<1.15&&Math.abs(_v.y)<1.15;
    d.style.display=vis?'flex':'none';
    if(!vis) return;
    d.style.left=((_v.x*0.5+0.5)*844)+'px';
    d.style.top=((-_v.y*0.5+0.5)*390)+'px';
  });
}
function endGame(kind){
  if(G.over) return;
  G.over=true;
  const card=el('endCard'), title=el('endTitle'), body=el('endBody');
  if(kind==='win'){
    title.innerHTML='تم تأمين <span>الشقة</span>';
    body.innerHTML='المشتبه '+((G.arrested)?'مقبوض عليه':'مصاب')+' — الرهائن ٣/٣.<br>الالتزام '+Math.round(G.comp)+' · الوقت المتبقي '+Math.max(0,Math.ceil(G.time))+' ثانية';
  }else if(kind==='dead'){
    title.innerHTML='<span>اتصبت</span>';
    body.textContent='المشتبه كان أسرع منك. جرّب تاني.';
  }else if(kind==='time'){
    title.innerHTML='خلص <span>الوقت</span>';
    body.textContent='الشقة ما اتأمّنتش في الوقت.';
  }else{
    title.innerHTML='<span>الالتزام</span> خلص';
    body.textContent='ضربت حد مستسلم أو رهينة. العملية اتلغت.';
  }
  card.classList.remove('hide');
  const ws=document.getElementById('wstrip'); if(ws) ws.classList.add('hide');
}

/* ---------------- input ---------------- */
const keys={};
addEventListener('keydown',e=>{keys[e.key.toLowerCase()]=true;
  if(e.key===' ') {e.preventDefault(); playerShoot();}
  if(e.key.toLowerCase()==='f') orderFlash();
  if(e.key.toLowerCase()==='q') orderStop();
  if(e.key.toLowerCase()==='e') orderBreach();
  if(e.key.toLowerCase()==='c') orderStack();
});
addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false;});
let stickId=null,stickC=null;
const stickEl=el('stick'),knob=el('knob');
function stickStart(e){ stickId=e.pointerId; stickC=stickEl.getBoundingClientRect();
  stickEl.setPointerCapture(e.pointerId); stickMove(e); }
function stickMove(e){
  if(stickId!==e.pointerId||!stickC) return;
  let dx=e.clientX-(stickC.left+stickC.width/2), dy=e.clientY-(stickC.top+stickC.height/2);
  const max=stickC.width*0.34, d=Math.hypot(dx,dy);
  if(d>max){dx=dx/d*max;dy=dy/d*max;}
  knob.style.transform='translate('+dx+'px,'+dy+'px)';
  input.side=dx/max; input.fwd=-dy/max;
}
function stickEnd(e){ if(stickId!==e.pointerId) return; stickId=null; knob.style.transform='';
  input.side=0; input.fwd=0; }
stickEl.addEventListener('pointerdown',stickStart);
stickEl.addEventListener('pointermove',stickMove);
stickEl.addEventListener('pointerup',stickEnd);
stickEl.addEventListener('pointercancel',stickEnd);

let lookId=null,lx=0,ly=0;
canvas.addEventListener('pointerdown',e=>{ lookId=e.pointerId; lx=e.clientX; ly=e.clientY; });
canvas.addEventListener('pointermove',e=>{
  if(lookId!==e.pointerId) return;
  const dx=e.clientX-lx, dy=e.clientY-ly; lx=e.clientX; ly=e.clientY;
  player.yaw-=dx*0.0042; lookDelta=clamp(lookDelta+dx*0.06,-22,22);
  player.pitch=clamp(player.pitch-dy*0.0035,-1.15,1.05);
});
canvas.addEventListener('pointerup',e=>{ if(lookId===e.pointerId) lookId=null; });
canvas.addEventListener('pointercancel',()=>{ lookId=null; });

el('bStack').addEventListener('click',orderStack);
el('bBreach').addEventListener('click',orderBreach);
el('bFlash').addEventListener('click',orderFlash);
el('bStop').addEventListener('click',orderStop);
el('bFire').addEventListener('pointerdown',e=>{e.preventDefault();playerShoot();});
function bindAimButton(id,key){
  const b=el(id); if(!b) return; let t0=0, pendOff=false;
  b.addEventListener('pointerdown',e=>{e.preventDefault();
    t0=performance.now();
    if(player[key]){ pendOff=true; } else { player[key]=true; pendOff=false; }
  });
  const up=()=>{
    const held=performance.now()-t0;
    if(pendOff){ if(held<320) player[key]=false; pendOff=false; }
    else if(held>320){ player[key]=false; }
  };
  b.addEventListener('pointerup',e=>{e.preventDefault(); up();});
  b.addEventListener('pointercancel',()=>{player[key]=false;pendOff=false;});
  b.addEventListener('pointerleave',()=>{ if(t0&&performance.now()-t0>320){ player[key]=false; } });
}
bindAimButton('bAim','ads'); bindAimButton('bScope','scope');
document.querySelectorAll('.wsq[data-w]').forEach(s=>s.addEventListener('click',()=>switchWeapon(s.dataset.w)));
el('btnStart').addEventListener('click',()=>{ enterFS(); startGame(); });
el('btnAgain').addEventListener('click',()=>location.reload());

/* ---------------- keep the grip ---------------- */
function holdGrip(c){
  if(!GRIP.quats) return;
  if(!c._b){
    c._b={};
    for(const k in GRIP.quats){ const b=findBone(c.root,new RegExp(k)); if(b) c._b[k]=b; }
  }
  for(const k in c._b) c._b[k].quaternion.copy(GRIP.quats[k]);
}
function allChars(){ return mates.concat(civs); }


/* ---------------- reload + weapon rig ---------------- */
function startReload(){
  if(player.wp==='grenade') return;
  const wpn=WPN[player.wp];
  if(player.reload>0||player.res<=0||player.mag>=wpn.magSize) return;
  player.reload=wpn.reload;
  sfxClick(240,0.07); setTimeout(()=>sfxClick(180,0.08),260); setTimeout(()=>sfxClick(320,0.09),1180);
  msg('بيغيّر الخزنة');
}

/* ---------------- weapons: 3D viewmodels ---------------- */
scene.add(camera);
function makePistol(){
  const g=new THREE.Group();
  const steel=new THREE.MeshStandardMaterial({color:0x2a3036,roughness:0.8,metalness:0.25,emissive:0x0e1216,emissiveIntensity:1});
  const poly=new THREE.MeshStandardMaterial({color:0x191d21,roughness:0.85,metalness:0.15,emissive:0x090b0d,emissiveIntensity:1});
  const slide=new THREE.Mesh(new THREE.BoxGeometry(0.05,0.052,0.30),steel); slide.position.set(0,0.055,-0.10); g.add(slide);
  const frame=new THREE.Mesh(new THREE.BoxGeometry(0.044,0.044,0.23),poly); frame.position.set(0,0.008,-0.09); g.add(frame);
  const barrel=new THREE.Mesh(new THREE.CylinderGeometry(0.013,0.013,0.05,10),poly); barrel.rotation.x=Math.PI/2; barrel.position.set(0,0.052,-0.26); g.add(barrel);
  const grip=new THREE.Mesh(new THREE.BoxGeometry(0.042,0.155,0.078),poly); grip.position.set(0,-0.072,0.028); grip.rotation.x=-0.24; g.add(grip);
  const guard=new THREE.Mesh(new THREE.TorusGeometry(0.034,0.006,6,14,Math.PI),poly); guard.rotation.set(Math.PI/2,0,0); guard.position.set(0,-0.028,-0.035); g.add(guard);
  const s1=new THREE.Mesh(new THREE.BoxGeometry(0.009,0.013,0.009),steel); s1.position.set(0,0.088,-0.235); g.add(s1);
  const s2=new THREE.Mesh(new THREE.BoxGeometry(0.011,0.013,0.009),steel); s2.position.set(0,0.088,0.03); g.add(s2);
  const trig=new THREE.Mesh(new THREE.BoxGeometry(0.008,0.03,0.008),steel); trig.position.set(0,-0.02,-0.03); g.add(trig);
  g.position.set(-0.025,-0.20,-0.42); g.rotation.set(0.04,0.98,0.05); g.scale.setScalar(0.9);
  return g;
}
function makeGrenade(){
  const g=new THREE.Group();
  const bodyM=new THREE.MeshStandardMaterial({color:0x424a40,roughness:0.72,metalness:0.25,emissive:0x0d100c,emissiveIntensity:1});
  const metal=new THREE.MeshStandardMaterial({color:0x6d7379,roughness:0.4,metalness:0.85,emissive:0x0e1012,emissiveIntensity:1});
  const body=new THREE.Mesh(new THREE.CylinderGeometry(0.042,0.042,0.115,16),bodyM); g.add(body);
  const top=new THREE.Mesh(new THREE.CylinderGeometry(0.028,0.031,0.032,14),metal); top.position.y=0.072; g.add(top);
  const lever=new THREE.Mesh(new THREE.BoxGeometry(0.013,0.095,0.022),metal); lever.position.set(0.032,0.045,0); g.add(lever);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(0.019,0.0045,6,14),metal); ring.position.set(-0.032,0.088,0); ring.rotation.y=Math.PI/2; g.add(ring);
  g.position.set(0.03,-0.175,-0.40); g.rotation.set(0.12,0.35,0.16); g.scale.setScalar(0.72);
  return g;
}
/* ---- first-person overlay: weapon + hands, drawn on top of the world ---- */
const vmScene=new THREE.Scene();
const vmCam=new THREE.PerspectiveCamera(56,1,0.01,6);
vmScene.add(new THREE.HemisphereLight(0xd8e6f2,0x2c333a,2.1));
const vmKey=new THREE.DirectionalLight(0xfff2e2,3.0); vmKey.position.set(-1.0,1.4,1.2); vmScene.add(vmKey);
const vmFill=new THREE.PointLight(0xffd9b0,1.2,2.0); vmFill.position.set(0.35,0.25,0.15); vmScene.add(vmFill);
const vmRim=new THREE.DirectionalLight(0x9fc0e6,1.5); vmRim.position.set(1.3,0.5,-1.1); vmScene.add(vmRim);

const M_SKIN=new THREE.MeshStandardMaterial({color:0x6d4a33,roughness:0.82,metalness:0.02});
const M_GLOVE=new THREE.MeshStandardMaterial({color:0x474e56,roughness:0.66,metalness:0.14});
const M_KNUCK=new THREE.MeshStandardMaterial({color:0x7c848d,roughness:0.5,metalness:0.3});
const M_SLEEVE=new THREE.MeshStandardMaterial({color:0x1d2731,roughness:0.88,metalness:0.04});
const M_STEEL=new THREE.MeshStandardMaterial({color:0x3d444c,roughness:0.44,metalness:0.8});
const M_POLY=new THREE.MeshStandardMaterial({color:0x22262a,roughness:0.55,metalness:0.25});
const M_TAN=new THREE.MeshStandardMaterial({color:0x4a4034,roughness:0.78,metalness:0.08});
function limb(a,b,r1,r2,m){
  const A=new THREE.Vector3().fromArray(a), B=new THREE.Vector3().fromArray(b);
  const d=new THREE.Vector3().subVectors(B,A), len=d.length();
  const g=new THREE.Mesh(new THREE.CylinderGeometry(r2,r1,len,12,1),m);
  g.position.copy(A).addScaledVector(d,0.5);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());
  return g;
}
function hand(p,rx,ry,rz,scale=1){
  const h=new THREE.Group();
  const palm=new THREE.Mesh(roundedBox(0.052,0.082,0.07,0.016,2),M_GLOVE);
  h.add(palm);
  for(let i=0;i<4;i++){
    const f=new THREE.Mesh(roundedBox(0.014,0.03,0.058,0.008,2),M_GLOVE);
    f.position.set(-0.021+i*0.014,-0.028,-0.048); f.rotation.x=-0.5; h.add(f);
  }
  const th=new THREE.Mesh(roundedBox(0.017,0.026,0.05,0.008,2),M_GLOVE);
  th.position.set(0.028,0.006,-0.03); th.rotation.set(0.2,0.4,0); h.add(th);
  const cuff=new THREE.Mesh(roundedBox(0.062,0.05,0.055,0.014,2),M_GLOVE);
  cuff.position.set(0,0.052,0.012); h.add(cuff);
  const kn=new THREE.Mesh(roundedBox(0.05,0.016,0.03,0.006,2),M_KNUCK);
  kn.position.set(0,0.012,-0.032); h.add(kn);
  h.position.set(p[0],p[1],p[2]); h.rotation.set(rx,ry,rz); h.scale.setScalar(scale);
  return h;
}
function makeRifleVM(){
  const g=new THREE.Group();
  const add=(m,x,y,z,rx,ry,rz)=>{ m.position.set(x,y,z); if(rx||ry||rz) m.rotation.set(rx||0,ry||0,rz||0); g.add(m); return m; };
  add(new THREE.Mesh(roundedBox(0.072,0.082,0.30,0.014,2),M_STEEL),0,0,-0.03);
  add(new THREE.Mesh(roundedBox(0.058,0.058,0.20,0.016,2),M_POLY),0,0.002,-0.22);
  const bar=new THREE.Mesh(new THREE.CylinderGeometry(0.0115,0.0115,0.26,12),M_STEEL); bar.rotation.x=Math.PI/2; add(bar,0,0.012,-0.36);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.019,0.019,0.05,12),M_STEEL),0,0.012,-0.50,Math.PI/2);
  add(new THREE.Mesh(roundedBox(0.044,0.125,0.072,0.012,2),M_POLY),0,-0.098,-0.055,0.14);
  add(new THREE.Mesh(roundedBox(0.04,0.115,0.055,0.014,2),M_POLY),0,-0.088,0.085,-0.30);
  add(new THREE.Mesh(roundedBox(0.05,0.068,0.17,0.014,2),M_POLY),0,-0.004,0.175);
  add(new THREE.Mesh(roundedBox(0.03,0.014,0.26,0.005,2),M_STEEL),0,0.049,-0.10);
  add(new THREE.Mesh(roundedBox(0.036,0.042,0.095,0.008,2),M_STEEL),0,0.078,-0.03);
  const lens=new THREE.Mesh(new THREE.CylinderGeometry(0.014,0.014,0.01,12),new THREE.MeshStandardMaterial({color:0x8fb6d8,roughness:0.15,metalness:0.6}));
  lens.rotation.x=Math.PI/2; add(lens,0,0.078,-0.082);
  const ch=new THREE.Mesh(roundedBox(0.016,0.02,0.04,0.005,2),M_STEEL); add(ch,0.03,0.055,0.01);
  /* right hand on the grip + forearm from the bottom of the screen */
  const rh=hand([0.004,-0.092,0.098],0.1,0.06,0.12,1.3); g.add(rh);
  const armR=limb([0.008,-0.118,0.135],[0.22,-0.50,0.30],0.036,0.05,M_SLEEVE); g.add(armR);
  g.add(limb([0.006,-0.11,0.125],[0.03,-0.19,0.19],0.033,0.038,M_GLOVE));
  /* left hand on the handguard + forearm */
  const lh=hand([-0.006,-0.036,-0.245],0.1,-0.3,2.85,1.35); g.add(lh);
  const armL=limb([-0.026,-0.066,-0.21],[-0.34,-0.48,0.14],0.034,0.048,M_SLEEVE); g.add(armL);
  g.add(limb([-0.018,-0.055,-0.245],[-0.045,-0.13,-0.02],0.031,0.036,M_GLOVE));
  const fl=new THREE.Mesh(new THREE.PlaneGeometry(0.13,0.13),new THREE.MeshBasicMaterial({map:FLASHTEX,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,opacity:0.95}));
  fl.position.set(0,0.012,-0.53); fl.visible=false; g.add(fl);
  g.userData.flash=fl; g.userData.arms=[armR,armL];
  g.scale.setScalar(0.56); g.position.set(0.245,-0.125,-0.66); g.rotation.set(-0.05,0.05,0.03);
  return g;
}
function makeFlashTex(){
  const N=128,c=document.createElement('canvas');c.width=c.height=N;const x=c.getContext('2d');
  const g=x.createRadialGradient(N/2,N/2,2,N/2,N/2,N/2);
  g.addColorStop(0,'rgba(255,246,214,1)');g.addColorStop(0.35,'rgba(255,186,92,0.75)');g.addColorStop(1,'rgba(255,140,40,0)');
  x.fillStyle=g;x.fillRect(0,0,N,N);
  const s=x.createRadialGradient(N/2,N/2,1,N/2,N/2,N/2*0.55);
  return new THREE.CanvasTexture(c);
}
const FLASHTEX=makeFlashTex();
const vm={rifle:makeRifleVM(),pistol:makePistol(),grenade:makeGrenade()};
vmScene.add(vm.rifle); vmScene.add(vm.pistol); vmScene.add(vm.grenade);
/* glove on the pistol and grenade too */
const phand=hand([0.0,-0.072,0.03],0.1,0,0.1,0.9); vm.pistol.add(phand);
vm.pistol.add(limb([0.0,-0.10,0.06],[0.06,-0.26,0.34],0.03,0.045,M_SLEEVE));
const ghand=hand([0.0,-0.03,0.02],0.0,0,0.0,0.85); vm.grenade.add(ghand);
vm.grenade.add(limb([0.0,-0.07,0.05],[0.05,-0.24,0.30],0.028,0.042,M_SLEEVE));
vm.pistol.visible=false; vm.grenade.visible=false; vm.rifle.visible=true;

function renderAll(){
  renderer.render(scene,camera);
  if(QP0.get('novm')==='1') return;
  renderer.autoClear=false; renderer.clearDepth();
  renderer.render(vmScene,vmCam);
  renderer.autoClear=true;
}

function switchWeapon(w){
  if(!WPN[w]||player.wp===w) return;
  WPN[player.wp].mag=player.mag; WPN[player.wp].res=player.res;
  player.wp=w; player.reload=0; player.rof=0; player.draw=0.42;
  if(w!=='grenade'){ player.mag=WPN[w].mag; player.res=WPN[w].res; }
  vm.pistol.visible=(w==='pistol'); vm.grenade.visible=(w==='grenade'); vm.rifle.visible=(w==='rifle');
  const gunEl=el('gun'); if(gunEl) gunEl.style.display='none';
  document.querySelectorAll('.wsq').forEach(s=>s.classList.toggle('on',s.dataset.w===w));
  sfxClick(330,0.08); setTimeout(()=>sfxClick(205,0.07),130);
  msg(w==='rifle'?'البندقية':(w==='pistol'?'المسدس':'قنبلة صوتية'));
  updateHUD();
}
/* ---------------- grenades ---------------- */
const grenades=[];
function throwGrenade(){
  if(player.gren<=0){ msg('مفيش قنابل'); sfxClick(150,0.05); return; }
  if(player.throwT>0) return;
  player.throwT=0.85; sfxClick(760,0.05);
  setTimeout(()=>{
    if(player.gren<=0) return;
    player.gren--; updateHUD(); spawnGrenade();
  },430);
}
function spawnGrenade(){
  const m=new THREE.Mesh(new THREE.SphereGeometry(0.055,10,8),new THREE.MeshStandardMaterial({color:0x3a4239,roughness:0.7,metalness:0.3}));
  const dir=new THREE.Vector3(); camera.getWorldDirection(dir);
  m.position.set(player.pos.x,1.55,player.pos.z).addScaledVector(dir,0.55);
  scene.add(m);
  grenades.push({m,v:dir.clone().multiplyScalar(7.2).add(new THREE.Vector3(0,2.5,0)),t:0,fuse:1.7});
}
function updateGrenades(dt){
  for(let i=grenades.length-1;i>=0;i--){
    const g=grenades[i]; g.t+=dt; g.v.y-=9.8*dt;
    g.m.position.addScaledVector(g.v,dt);
    g.m.rotation.x+=dt*7; g.m.rotation.z+=dt*4.5;
    if(g.m.position.y<0.07){ g.m.position.y=0.07; g.v.y*=-0.38; g.v.x*=0.7; g.v.z*=0.7; if(Math.abs(g.v.y)<0.5) g.v.y=0; }
    if(g.t>g.fuse){ flashBang(g.m.position.clone()); scene.remove(g.m); g.m.geometry.dispose(); grenades.splice(i,1); }
  }
}
function flashBang(p){
  G.flash=1.0; sfxBang();
  if(Math.hypot(p.x-player.pos.x,p.z-player.pos.z)<9) player.hp=Math.max(0,player.hp-4);
  let n=0;
  for(const c of allChars()){
    if(!c.pos) continue;
    if(Math.hypot(p.x-c.pos.x,p.z-c.pos.z)<7.5){ c.stun=Math.max(c.stun||0,3.2); n++; }
  }
  msg(n?'فلاش — '+n+' اتصابوا بالدوشة':'فلاش');
}

let lookDelta=0, stepPhase=0, wpnT=0;
const FOV_HIP=72, FOV_ADS=52, FOV_SCOPE=25;
function easeIO(t){t=clamp(t,0,1);return t*t*(3-2*t);}
function updateAim(dt){
  const wantAds=(player.ads||player.scope)?1:0, wantSc=player.scope?1:0;
  player.adsT+=(wantAds-player.adsT)*(1-Math.exp(-dt*7.0));
  player.scopeT+=(wantSc-player.scopeT)*(1-Math.exp(-dt*5.6));
  const eA=easeIO(player.adsT), eS=easeIO(player.scopeT);
  const fov=lerp(lerp(FOV_HIP,FOV_ADS,eA),FOV_SCOPE,eS);
  if(Math.abs(camera.fov-fov)>0.02){ camera.fov=fov; camera.updateProjectionMatrix(); }
  player.moveMul=lerp(lerp(1,0.6,eA),0.34,eS);
  const ov=el('scopeOv');
  if(ov){
    ov.style.display=eS<0.004?'none':'block';
    ov.style.opacity=Math.min(1,eS*1.4).toFixed(3);
    ov.style.setProperty('--r',lerp(58,168,eS).toFixed(1)+'px');
  }
  const cr=document.querySelector('.cross');
  if(cr) cr.style.opacity=(0.75*(1-0.5*eA)*(1-eS)).toFixed(2);
  const ba=el('bAim'), bs=el('bScope');
  if(ba) ba.classList.toggle('on',!!player.ads);
  if(bs) bs.classList.toggle('on',!!player.scope);
}
function updateWeapon(dt){
  wpnT+=dt;
  const sp=player.spd, spF=Math.min(1,sp/2.6);
  const wpn=WPN[player.wp];
  if(player.rof>0) player.rof=Math.max(0,player.rof-dt);
  if(player.draw>0) player.draw=Math.max(0,player.draw-dt);
  if(player.throwT>0) player.throwT=Math.max(0,player.throwT-dt);
  if(player.reload>0){
    player.reload-=dt;
    if(player.reload<=0){ player.reload=0; const take=Math.min(wpn.magSize-player.mag,player.res); player.mag+=take; player.res-=take; }
  }
  const rl=player.reload>0?Math.sin(Math.PI*(1-player.reload/wpn.reload)):0;
  player.rec=lerp(player.rec||0,0,Math.min(1,dt*9));
  const swayX=clamp(-lookDelta*1.5,-15,15), swayR=clamp(-lookDelta*0.45,-8,8);
  lookDelta*=Math.pow(0.0016,dt);
  const bobX=Math.cos(player.bob)*2.0*spF, bobY=Math.abs(Math.sin(player.bob))*2.6*spF;
  const breath=Math.sin(wpnT*1.35)*1.25*(1-spF);
  const recY=(player.rec||0)*11, recR=(player.rec||0)*4.5;
  const eA=easeIO(player.adsT), eS=easeIO(player.scopeT), st=1-eA;
  const x=(swayX+bobX)*st-112*eA;
  const y=(bobY+recY+rl*30)*st+breath*(1-0.6*eA)+6*eA;
  const drift=1/1250, dw=player.draw>0?(player.draw/0.42):0, rec=(player.rec||0);
  if(vm.rifle.visible){
    const R=vm.rifle;
    R.position.set(0.245+x*drift-0.245*eA, -0.125-y*drift-0.14*dw-0.075*eA, -0.66+rec*0.08-0.05*eA);
    R.rotation.set(0.01+rec*0.30-rl*0.45+Math.sin(player.bob)*0.004*spF, -0.05*(1-eA)+swayR*0.0016, 0.02+rl*0.34+swayR*0.001);
    R.userData.flash.visible = rec>0.35 && player.wp==='rifle';
    const hideArms=eA>0.42;
    R.userData.arms.forEach(a=>{ a.visible=!hideArms; });
  }
  if(vm.pistol.visible){
    vm.pistol.position.set(-0.025+x*drift-0.02*eA, -0.20-y*drift-0.24*dw+0.04*eA, -0.42+rec*0.05);
    vm.pistol.rotation.set(0.04+rec*0.18, 0.98*(1-eA)+swayR*0.012, 0.05+dw*0.55);
  }
  if(vm.grenade.visible){
    const th=player.throwT>0?(1-player.throwT/0.85):0;
    const arc=Math.sin(Math.PI*Math.min(1,th*1.3))*0.85;
    vm.grenade.position.set(0.03+x*drift+arc*0.10, -0.175-y*drift+arc*0.06-0.28*dw, -0.40+arc*0.05);
    vm.grenade.rotation.set(0.12-arc*1.0,0.35+arc*0.35,0.16);
  }
  // footsteps follow the walk cycle
  if(sp>0.6){
    const ph=Math.floor(player.bob/Math.PI);
    if(ph!==stepPhase){ stepPhase=ph; sfxStep(0.13+0.05*spF); }
  }
}

/* ---------------- main loop ---------------- */
let last=performance.now();
function update(dt){
  if(!G.started||G.over) return;
  G.time-=dt;
  if(G.time<=0){ endGame('time'); return; }
  movePlayer(dt);
  updateMates(dt);
  updateSuspect(dt);
  updateCivs(dt);
  updateDoor(dt);
  for(const c of allChars()){
    if(c.mx){ blendActs(c,c.spd||0); c.mx.update(dt); if(c.gun) holdGrip(c); }
  }
  updateAim(dt);
  updateGrenades(dt);
  updateFx(dt);
  updateCasings(dt);
  updateWeapon(dt);
  updateTracers(dt);
  if(G.msgt>0){ G.msgt-=dt; if(G.msgt<=0) el('msg').classList.remove('show'); }
  if(G.flash>0){ G.flash=Math.max(0,G.flash-dt*1.6); flashEl.style.opacity=(G.flash*0.55).toFixed(3); }
  if(G.comp<=0) endGame('comp');
  if(G.freeCount>=3&&(G.arrested||G.suspectDown)) endGame('win');
  updateHUD();
  updateTags();
}
const flashEl=document.createElement('div');
flashEl.style.cssText='position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;transition:opacity .08s';
el('hud').appendChild(flashEl);

let frameN2=0;
function frame(t){
  requestAnimationFrame(frame);
  frameN2++;
  if(window.__burst && G.started && !G.over && frameN2%9===0){
    player.mag=30; player.res=120; player.rof=0; player.draw=0;
    for(let i=0;i<window.__burst;i++){ player.rof=0; playerShoot(); }
  }
  let dt=(t-last)/1000; last=t;
  if(!isFinite(dt)||dt<=0) dt=1/60;
  dt=Math.min(dt,0.05);
  if(SIM!==null){
    if(SIMFROZEN){ renderAll(); return; }
    simDrive(1/60); update(1/60); frameN++;
    if(frameN%300===0) document.title='RUN '+SIMSTEP+' '+probe();
    return;
  }
  update(dt);
  renderAll();
}

/* ---------------- sim harness ---------------- */
const QP=new URLSearchParams(location.search);
const SIM=QP.has('sim')?parseInt(QP.get('sim')||'0',10):null;
const SIMSTOP=parseInt(QP.get('stop')||'-1',10);
let SIMFROZEN=false,SIMSTEP=0,SIMWAIT=0,frameN=0,SIMTEST={};
const SIMSTEPS=[
  {t:'test'},
  {t:'walk',x:0,z:4.7},
  {t:'order',what:'stack'},
  {t:'wait',s:3.0},
  {t:'walk',x:0,z:3.75},
  {t:'order',what:'breach'},
  {t:'wait',s:2.8},
  {t:'walk',x:0,z:1.2},
  {t:'walk',x:-1.7,z:-2.4},
  {t:'aim'},
  {t:'order',what:'stop'},
  {t:'wait',s:2.0},
  {t:'walk',x:-2.2,z:-3.6},
  {t:'wait',s:1.2},
  {t:'walk',x:-4.6,z:-4.6},
  {t:'walk',x:-4.7,z:-6.0},
  {t:'walk',x:-1.9,z:-1.3},
  {t:'walk',x:0.2,z:-1.6},
  {t:'walk',x:0.3,z:-5.8},
  {t:'walk',x:2.7,z:-5.8},
  {t:'walk',x:3.4,z:-5.6},
  {t:'walk',x:0.4,z:-5.6},
  {t:'walk',x:0.2,z:-2.0},
  {t:'walk',x:2.7,z:-2.0},
  {t:'walk',x:3.6,z:-2.2},
  {t:'wait',s:1.0},
  {t:'fire',n:34},
  {t:'wait',s:2.6}
];
function probe(){
  return JSON.stringify({
    p:[+player.pos.x.toFixed(2),+player.pos.z.toFixed(2)],hp:Math.round(player.hp),
    mates:mates.map(m=>[m.state,+m.pos.x.toFixed(2),+m.pos.z.toFixed(2)]),
    sus:G.suspect?[G.suspect.state,+G.suspect.pos.x.toFixed(2),+G.suspect.pos.z.toFixed(2),Math.round(G.suspect.hp),+(G.suspect.stun||0).toFixed(1)]:null,
    door:G.doorOpen,free:G.freeCount,arrested:G.arrested,down:G.suspectDown,
    comp:Math.round(G.comp),time:Math.ceil(G.time),step:SIMSTEP,over:G.over,test:SIMTEST,mag:player.mag,res:player.res,fov:+camera.fov.toFixed(1),ads:+player.adsT.toFixed(2),scope:+player.scopeT.toFixed(2),wp:player.wp,gren:player.gren,nG:grenades.length
  });
}
function simDrive(dt){
  if(SIMFROZEN) return;
  if(G.over){ finishSim(); return; }
  const st=SIMSTEPS[SIMSTEP];
  if(!st){ finishSim(); return; }
  if(st.t==='ads'||st.t==='scope'||st.t==='unscope'||st.t==='shoot'){
    if(st.t==='ads') player.ads=true;
    if(st.t==='scope'){ player.ads=true; player.scope=true; }
    if(st.t==='unscope'){ player.ads=false; player.scope=false; }
    if(st.t==='shoot') playerShoot();
    st._d=(st._d||0)+dt; if(st._d>0.5){ nextStep(); } return;
  }
  if(st.t==='walk'){
    const dx=st.x-player.pos.x,dz=st.z-player.pos.z,d=Math.hypot(dx,dz);
    if(d<0.4){ input.fwd=0; nextStep(); return; }
    const last=st._last===undefined?d:st._last;
    if(d>last-0.02){ st._stuck=(st._stuck||0)+dt; } else { st._stuck=0; }
    st._last=d;
    if(st._stuck>2.5){ st._stuck=0; input.fwd=0; nextStep(); return; }
    player.yaw=Math.atan2(-dx,-dz); player.pitch=-0.04;
    input.fwd=1; input.side=0;
  }else if(st.t==='aim'){
    const s=G.suspect;
    if(s){ const dx=s.pos.x-player.pos.x,dz=s.pos.z-player.pos.z;
      player.yaw=Math.atan2(-dx,-dz); player.pitch=-0.06; }
    input.fwd=0; nextStep();
  }else if(st.t==='order'){
    input.fwd=0; input.side=0;
    if(st.what==='stack')orderStack(); else if(st.what==='breach')orderBreach(); else if(st.what==='stop')orderStop();
    nextStep();
  }else if(st.t==='test'){
    // fire three shots, force an empty magazine, check the reload refills it
    player.rof=0; playerShoot(); player.rof=0; playerShoot(); player.rof=0; playerShoot();
    player.mag=1; player.rof=0; playerShoot();
    SIMTEST={magAfterShots:player.mag,reloading:player.reload>0};
    SIMWAIT=0; st.t='testwait';
  }else if(st.t==='testwait'){
    SIMWAIT+=dt;
    if(SIMWAIT>2.2){ SIMTEST.magAfterReload=player.mag; SIMTEST.resAfterReload=player.res; nextStep(); }
  }else if(st.t==='fire'){
    input.fwd=0; input.side=0;
    playerShoot();
    st.n--; if(st.n<=0) nextStep();
  }else if(st.t==='wait'){
    input.fwd=0; input.side=0;
    SIMWAIT+=dt;
    if(SIMWAIT>=st.s){ SIMWAIT=0; nextStep(); }
  }
}
function nextStep(){
  SIMSTEP++;
  if(SIMSTOP>=0&&SIMSTEP>SIMSTOP){ finishSim(); }
}
function finishSim(){
  SIMFROZEN=true;
  if(QP.get('scope')==='1'){ player.ads=true; player.scope=true; player.adsT=1; player.scopeT=1; }
  if(QP.get('ads')==='1'){ player.ads=true; player.adsT=1; }
  const lk=QP.get('look');
  if(lk){ const a=lk.split(',').map(Number);
    if(a.length>=2&&isFinite(a[0])&&isFinite(a[1])){
      const dx=a[0]-player.pos.x, dz=a[1]-player.pos.z;
      player.yaw=Math.atan2(-dx,-dz); player.pitch=(a.length>2&&isFinite(a[2]))?a[2]:-0.05;
      camera.position.set(player.pos.x,1.64,player.pos.z);
      camera.rotation.set(player.pitch,player.yaw,0,'YXZ');
    }
  }
  renderAll();
  updateAim(0.016); updateWeapon(0.016);
  document.title='SIM '+probe();
}

/* ---------------- boot ---------------- */
function resize(){
  const w=innerWidth,h=innerHeight;
  renderer.setSize(w,h,false);
  camera.aspect=w/h; camera.updateProjectionMatrix();
  vmCam.aspect=w/h; vmCam.updateProjectionMatrix();
  const s=Math.min(w/844,h/390);
  el('stage').style.transform='translate(-50%,-50%) scale('+s+')';
  applyInsets();
}
addEventListener('resize',resize); resize();
const fsBtn=el('fsExit'); if(fsBtn) fsBtn.addEventListener('click',e=>{ e.preventDefault(); e.stopPropagation(); exitFS(); });
syncFS();


/* ---------------- fullscreen / safe area ---------------- */
var insetProbe=document.createElement('div');
insetProbe.style.cssText='position:fixed;top:0;left:0;width:env(safe-area-inset-left);height:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);padding-bottom:env(safe-area-inset-bottom);visibility:hidden;pointer-events:none';
document.body.appendChild(insetProbe);
function applyInsets(){
  if(!insetProbe||!insetProbe.parentNode) return;
  const tf=el('stage').style.transform||'';
  const m=tf.match(/scale\(([\d.]+)\)/);
  const s=m?parseFloat(m[1]):1;
  const cs=getComputedStyle(insetProbe);
  let sl=(parseFloat(cs.width)||0)/s, st=(parseFloat(cs.height)||0)/s;
  let sr=(parseFloat(cs.paddingRight)||0)/s, sb=(parseFloat(cs.paddingBottom)||0)/s;
  if(QP.get('insets')){
    const a=QP.get('insets').split(',').map(Number);
    sl=a[0]||0; st=a[1]||0; sr=a[2]||0; sb=a[3]||0;
  }
  const hud=el('hud');
  hud.style.setProperty('--sl',sl.toFixed(1)+'px'); hud.style.setProperty('--st',st.toFixed(1)+'px');
  hud.style.setProperty('--sr',sr.toFixed(1)+'px'); hud.style.setProperty('--sb',sb.toFixed(1)+'px');
}
function enterFS(){
  const d=document.documentElement;
  const req=d.requestFullscreen||d.webkitRequestFullscreen||d.msRequestFullscreen;
  if(req){ try{ const p=req.call(d,{navigationUI:'hide'}); if(p&&p.catch) p.catch(()=>{}); }catch(e){} }
  try{ if(screen.orientation&&screen.orientation.lock){ const q=screen.orientation.lock('landscape'); if(q&&q.catch) q.catch(()=>{}); } }catch(e){}
  setTimeout(syncFS,300); setTimeout(resize,400);
}
function exitFS(){
  const ex=document.exitFullscreen||document.webkitExitFullscreen||document.msExitFullscreen;
  if(ex){ try{ const p=ex.call(document); if(p&&p.catch) p.catch(()=>{}); }catch(e){} }
  try{ if(screen.orientation&&screen.orientation.unlock) screen.orientation.unlock(); }catch(e){}
  setTimeout(syncFS,200); setTimeout(resize,300);
}
function fsOn(){ return !!(document.fullscreenElement||document.webkitFullscreenElement||document.msFullscreenElement); }
function syncFS(){ const b=el('fsExit'); if(b) b.style.display=fsOn()?'flex':'none'; }
document.addEventListener('fullscreenchange',()=>{syncFS();resize();});
document.addEventListener('webkitfullscreenchange',()=>{syncFS();resize();});

function startGame(){
  initAudio();
  el('startCard').classList.add('hide');
  const ws=document.getElementById('wstrip'); if(ws) ws.classList.remove('hide');
  if(!G.started){ G.started=true; last=performance.now(); }
  updateHUD();
}
window.__probe=probe;
window.onerror=(m,u,l)=>{document.title='ERR '+m+' @'+l;};
window.__g=G; window.__p=player;

if(QP.get('photo')){
  try{
    const a=QP.get('photo').split(',').map(Number);
    startGame();
    player.pos.x=a[0]; player.pos.z=a[1];
    player.yaw=a[2]||0; player.pitch=a[3]||0;
    if(QP.get('ads')==='1'){ player.ads=true; player.adsT=1; }
    if(QP.get('scope')==='1'){ player.ads=true; player.scope=true; player.adsT=1; player.scopeT=1; }
    const w=QP.get('wp'); if(w) switchWeapon(w);
    if(QP.get('gren')==='0'){ player.gren=0; updateHUD(); }
    if(QP.get('burst')){
      const n=parseInt(QP.get('burst'))||1;
      setInterval(()=>{ player.mag=30; player.res=120; player.rof=0; player.draw=0; for(let i=0;i<n;i++) playerShoot(); },300);
    }
    if(QP.get('throw')==='1'){
      setTimeout(()=>{ throwGrenade(); },500);
      setTimeout(()=>{ document.title='PHOTO '+probe(); },3400);
    }
    updateAim(0.016); updateWeapon(0.016);
  }catch(e){ document.title='PHOTOERR '+e.message; }
}
if(QP.get('dbg')==='1'){scene.add(new THREE.HemisphereLight(0xdfe8f2,0x55606a,2.6));const dl2=new THREE.DirectionalLight(0xffffff,1.6);dl2.position.set(3,6,6);scene.add(dl2);}
loader.loadAsync('lib/Soldier.glb').then(async gltf=>{
  GLB.scene=gltf.scene; GLB.anims=gltf.animations; GLB.ready=true;
  const bakeRoot=skClone(gltf.scene);
  bakeGrip(bakeRoot);
  scene.remove(bakeRoot);
  mkChar('mate',0.0,5.2,0,0x2f4258,true);
  mkChar('mate',1.1,5.6,0,0x2f4258,true);
  G.suspect=mkChar('suspect',-3.6,-5.0,Math.PI*0.5,0x3b3a38,true);
  mkChar('hostage',-4.8,-6.6,Math.PI*0.3,0x6d6357,false);
  mkChar('hostage',3.7,-6.4,Math.PI,0x6d6357,false);
  mkChar('hostage',4.1,-2.7,-Math.PI*0.5,0x6d6357,false);
  buildTags();
  upgradeScene();
  applyQuality();
  updateHUD();
  camera.position.set(player.pos.x,1.64,player.pos.z);
  camera.rotation.set(player.pitch,player.yaw,0,'YXZ');
  renderAll();
  if(SIM!==null){
    const im=new Image(); im.src='/sleep/'+(QP.get('sleep')||9000);
    document.title='READY '+probe(); startGame();
  }
  requestAnimationFrame(frame);
}).catch(e=>{ document.title='LOADERR '+(e&&e.message)+' @@ '+((e&&e.stack)||'').split('\n').slice(0,3).join(' | '); });
