#!/usr/bin/env bun
/**
 * nb3-3d-viewer — Turns any flat 2D image into a standalone interactive WebGL2 3D Orbit & Relighting widget.
 * Usage:
 *   GEMINI_API_KEY=... bun run scripts/build_3d_viewer.ts --input ./photo.jpg --title "My 3D Object" --out ./viewer
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const KEY = process.env.GEMINI_API_KEY;
if (!KEY) {
  console.error("Missing GEMINI_API_KEY environment variable.");
  process.exit(1);
}

const args = process.argv.slice(2);
const getArg = (flag: string, fallback: string) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const inputPath = resolve(getArg("--input", ""));
if (!inputPath || !args.includes("--input")) {
  console.error("Usage: bun run scripts/build_3d_viewer.ts --input <image> [--aspect 16:9] [--title '3D Viewer'] [--out ./viewer]");
  process.exit(1);
}
const aspect = getArg("--aspect", "16:9");
const title = getArg("--title", "NB 3 · Interactive 3D Viewer");
const outDir = resolve(getArg("--out", "./nb3-3d-viewer"));
mkdirSync(outDir, { recursive: true });

const ext = extname(inputPath).toLowerCase() === ".png" ? "png" : "jpg";
const mime = ext === "png" ? "image/png" : "image/jpeg";
const b64 = readFileSync(inputPath).toString("base64");
copyFileSync(inputPath, join(outDir, `albedo.${ext}`));

const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent?key=${KEY}`;

async function genMap(file: string, prompt: string) {
  const t0 = Date.now();
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data: b64 } }, { text: prompt }] }],
      generationConfig: {
        responseModalities: ["IMAGE", "TEXT"],
        imageConfig: { aspectRatio: aspect, imageSize: "2K", background: "OPAQUE" },
        thinkingConfig: { thinkingLevel: "HIGH" },
      },
    }),
  });
  const data: any = await res.json();
  if (!res.ok) throw new Error(`${file} HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  const img = (data.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.mimeType?.startsWith("image/"));
  if (!img) throw new Error(`${file}: no image returned`);
  writeFileSync(join(outDir, file), Buffer.from(img.inlineData.data, "base64"));
  console.log(`OK ${file} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

await Promise.all([
  genMap(
    "depth.jpg",
    `Generate a clean, exact 1:1 pixel-aligned 16-bit-style grayscale Depth Map of the attached photograph. Pure white (#FFFFFF) represents surfaces closest to the camera, smooth continuous mid-grays represent mid-depth volume, and pure black (#000000) represents the deepest background. Preserve the exact silhouette and every pixel coordinate of the original image with zero shifting or cropping. Zero text, zero color.`
  ),
  genMap(
    "normal.jpg",
    `Generate a clean, exact 1:1 pixel-aligned OpenGL tangent-space RGB Normal Map of the attached photograph. Flat surfaces facing straight toward the camera must be neutral periwinkle-violet (#8080FF), left-facing cyan-green, right-facing magenta-pink, upward bright green-cyan, capturing crisp surface relief and micro-texture. Preserve exact silhouette and every pixel coordinate with zero shifting or cropping. Zero text.`
  ),
]);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title}</title>
<style>
  *{box-sizing:border-box}html,body{margin:0;height:100%;background:#090b10;color:#f5f5f0;font:500 13px/1.3 system-ui,sans-serif;overflow:hidden}
  canvas{display:block;width:100%;height:100%;cursor:grab}canvas:active{cursor:grabbing}
  .hud{position:fixed;left:16px;right:16px;bottom:16px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:10px 14px;border-radius:12px;background:rgba(13,16,23,.88);border:1px solid rgba(255,255,255,.1)}
  .hud b{font-size:14px;margin-right:auto}
  .hud button{background:#181d29;color:#f5f5f0;border:1px solid rgba(255,255,255,.12);border-radius:7px;padding:5px 10px;cursor:pointer}
  .hud button[aria-pressed="true"]{background:#effe4b;color:#090b10;border-color:#effe4b;font-weight:700}
  .hud label{display:flex;align-items:center;gap:6px;color:#9aa3b2}
</style>
</head>
<body>
<canvas id="gl"></canvas>
<div class="hud">
  <b>${title}</b>
  <button data-mode="0" aria-pressed="true">Lit 3D</button>
  <button data-mode="1" aria-pressed="false">Albedo</button>
  <button data-mode="2" aria-pressed="false">Depth</button>
  <button data-mode="3" aria-pressed="false">Normal</button>
  <label>Depth <input id="depth" type="range" min="0" max="0.55" step="0.01" value="0.28" /></label>
  <label>Spec <input id="spec" type="range" min="0" max="1.6" step="0.05" value="0.65" /></label>
</div>
<script>
const canvas = document.getElementById('gl');
const gl = canvas.getContext('webgl2', { antialias: true });
const vs = \`#version 300 es
in vec2 aPos; uniform sampler2D uDepth; uniform float uDepthScale; uniform mat4 uMVP; out vec2 vUv; out vec3 vPos;
void main(){ vUv=aPos*0.5+0.5; vUv.y=1.0-vUv.y; float d=texture(uDepth,vUv).r; vec3 p=vec3(aPos.x*1.6,aPos.y*0.9,d*uDepthScale); vPos=p; gl_Position=uMVP*vec4(p,1.0); }\`;
const fs = \`#version 300 es
precision highp float; in vec2 vUv; in vec3 vPos; uniform sampler2D uAlb,uDep,uNor; uniform vec3 uLight; uniform float uSpec; uniform int uMode; out vec4 frag;
void main(){
  vec3 alb=texture(uAlb,vUv).rgb; float d=texture(uDep,vUv).r; vec3 nTex=texture(uNor,vUv).rgb;
  if(uMode==1){frag=vec4(alb,1.0);return;} if(uMode==2){frag=vec4(vec3(d),1.0);return;} if(uMode==3){frag=vec4(nTex,1.0);return;}
  vec3 N=normalize(nTex*2.0-1.0); vec3 L=normalize(uLight-vPos); vec3 V=normalize(vec3(0.0,0.0,2.6)-vPos); vec3 H=normalize(L+V);
  float diff=max(dot(N,L),0.0); float spec=pow(max(dot(N,H),0.0),36.0)*uSpec;
  vec3 col=alb*(0.22+0.95*diff)+vec3(1.0,0.96,0.88)*spec; frag=vec4(col,1.0);
}\`;
function sh(t,s){const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o;}
const prog=gl.createProgram(); gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs)); gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,fs)); gl.linkProgram(prog); gl.useProgram(prog);
const GX=180,GY=100,verts=[],idx=[];
for(let y=0;y<=GY;y++)for(let x=0;x<=GX;x++)verts.push((x/GX)*2-1,(y/GY)*2-1);
for(let y=0;y<GY;y++)for(let x=0;x<GX;x++){const i=y*(GX+1)+x;idx.push(i,i+1,i+GX+1,i+1,i+GX+2,i+GX+1);}
const vao=gl.createVertexArray(); gl.bindVertexArray(vao);
const vb=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,vb); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);
const loc=gl.getAttribLocation(prog,'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
const ib=gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(idx),gl.STATIC_DRAW);
function loadTex(unit,url){return new Promise(res=>{const im=new Image();im.onload=()=>{const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);res();};im.src=url;});}
let rx=0,ry=0,tx=0,ty=0,lx=0.6,ly=0.5,drag=false,px=0,py=0,mode=0;
canvas.onpointerdown=e=>{drag=true;px=e.clientX;py=e.clientY;};
window.onpointerup=()=>drag=false;
window.onpointermove=e=>{lx=(e.clientX/innerWidth-0.5)*3.6;ly=(0.5-e.clientY/innerHeight)*2.4;if(!drag)return;ty+=(e.clientX-px)*0.004;tx+=(e.clientY-py)*0.004;tx=Math.max(-0.55,Math.min(0.55,tx));ty=Math.max(-0.75,Math.min(0.75,ty));px=e.clientX;py=e.clientY;};
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=+b.dataset.mode;document.querySelectorAll('[data-mode]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));});
function mvp(asp,ax,ay){const f=1/Math.tan(0.55/2),z=3.6,cx=Math.cos(ax),sx=Math.sin(ax),cy=Math.cos(ay),sy=Math.sin(ay);
return new Float32Array([f/asp*cy,f*sx*sy,-cx*sy,-cx*sy,0,f*cx,sx,sx,f/asp*sy,-f*sx*cy,cx*cy,cx*cy,0,0,-z+0.2,z]);}
Promise.all([loadTex(0,'albedo.${ext}'),loadTex(1,'depth.jpg'),loadTex(2,'normal.jpg')]).then(()=>{
  gl.uniform1i(gl.getUniformLocation(prog,'uAlb'),0); gl.uniform1i(gl.getUniformLocation(prog,'uDep'),1); gl.uniform1i(gl.getUniformLocation(prog,'uDepth'),1); gl.uniform1i(gl.getUniformLocation(prog,'uNor'),2);
  gl.enable(gl.DEPTH_TEST);
  const loop=()=>{
    const dpr=Math.min(2,devicePixelRatio||1),w=Math.round(innerWidth*dpr),h=Math.round(innerHeight*dpr);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    gl.viewport(0,0,w,h); gl.clearColor(0.035,0.043,0.063,1); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    rx+=(tx-rx)*0.1; ry+=(ty-ry)*0.1;
    gl.uniformMatrix4fv(gl.getUniformLocation(prog,'uMVP'),false,mvp(w/h,rx,ry));
    gl.uniform1f(gl.getUniformLocation(prog,'uDepthScale'),+document.getElementById('depth').value);
    gl.uniform1f(gl.getUniformLocation(prog,'uSpec'),+document.getElementById('spec').value);
    gl.uniform3f(gl.getUniformLocation(prog,'uLight'),lx,ly,1.6);
    gl.uniform1i(gl.getUniformLocation(prog,'uMode'),mode);
    gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_INT,0);
    requestAnimationFrame(loop);
  };
  loop();
});
</script>
</body>
</html>`;

writeFileSync(join(outDir, "index.html"), html);
console.log(`\nStandalone 3D WebGL2 viewer built at ${join(outDir, "index.html")}`);
