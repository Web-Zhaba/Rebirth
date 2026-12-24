import type { InteriorLayout } from "../../buildings/interior";
import { houseVertices } from "./interiorGeometry";

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 color;
layout(location=2) in float kind;
uniform vec3 eye;
uniform vec4 axes;
uniform float sx;
out vec3 local;
out vec3 col;
flat out int material;
void main(){
  vec3 p = position - eye;
  float horiz = dot(p.xy, axes.yx * vec2(1., -1.));
  float forward = dot(p.xy, axes.xy);
  float vertical = p.z * axes.w - forward * axes.z;
  float z = p.z * axes.z + forward * axes.w;
  gl_Position = vec4(horiz * sx, vertical * 1.57, z * 1.003 - .105, z);
  local = position;
  col = color;
  material = int(kind);
}
`;
const fragment = `#version 300 es
precision highp float;
in vec3 local;
in vec3 col;
flat in int material;
uniform vec2 stove;
uniform float daylight;
out vec4 outColor;
void main() {
  vec3 p=local;
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  vec3 c=col;
  float grain=sin(p.x*54.+sin(p.y*8.+p.z*8.)*.7)*sin(p.y*63.+p.z*77.);
  if(material==1) {
    float seam=abs(n.z)>.5 ? smoothstep(.91, .997, fract(p.x*4.4)) : 0.;
    c*=1. + grain*.072 - seam*.23;
  }
  if(material==2) {
    float row=floor(p.z*8.);
    float x=(abs(n.x)>.65 ? p.y : p.x) * 4.5;
    float joint=max(step(.93,fract(p.z*8.)),step(.96,fract(x+mod(row,2.)*.5)));
    c=mix(c*(.93+.09*sin(floor(x)+row*8.)),vec3(.39,.306,.23),joint*.62);
  }
  if(material==3) c*=.93+grain*.14;
  float d=distance(vec3(stove,.65),p);
  float warm=1./(1.+d*d*.30);
  float ceiling=clamp(p.z*.12,0.,.26);
  vec3 light=vec3(.67,.60,.53)*(.78+daylight*.22)+vec3(.59,.34,.13)*warm+ceiling*.23;
  if(material==4) light = c.r>.92 ? vec3(1.20,1.01,.85) : vec3(.46,.59,.79)*(.61+daylight*.55);
  outColor=vec4(clamp(c*light,0.,1.),1.);
}
`;

export function createInteriorRenderer(parent: HTMLElement) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: true });
  if (!gl) return null;
  const compile = (type: number, source: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    console.error(gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  };
  const program = gl.createProgram(), vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
  if (!program || !vs || !fs) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [i, size, offset] of [[0, 3, 0], [1, 3, 12], [2, 1, 24]]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 28, offset);
  }
  gl.enable(gl.DEPTH_TEST);
  const eye = gl.getUniformLocation(program, "eye"), axes = gl.getUniformLocation(program, "axes");
  const sx = gl.getUniformLocation(program, "sx"), stove = gl.getUniformLocation(program, "stove");
  const light = gl.getUniformLocation(program, "daylight");
  canvas.className = "fp-interior-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.hidden = true;
  parent.append(canvas);
  let count = 0;
  let loaded: InteriorLayout | null = null;
  return {
    load(room: InteriorLayout | null) {
      if (loaded === room) return;
      loaded = room;
      if (!room) {
        canvas.hidden = true;
        return;
      }
      const geometry = houseVertices(room);
      const f = room.fixtures.find(p => p.id === "stove")?.box;
      gl.uniform2f(stove, f ? (f[0] + f[2]) / 2 : 1e4, f ? (f[1] + f[3]) / 2 : 1e4);
      gl.bufferData(gl.ARRAY_BUFFER, geometry, gl.STATIC_DRAW);
      count = geometry.length / 7;
      canvas.hidden = false;
    },
    draw(u: number, v: number, h: number, heading: number, elevation: number, daylight: number) {
      if (!loaded || !count) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), hpx = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (w !== canvas.width || hpx !== canvas.height) {
        canvas.width = w;
        canvas.height = hpx;
        gl.viewport(0, 0, w, hpx);
      }
      gl.clearColor(.09, .055, .025, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const yaw = heading * Math.PI / 180, pitch = elevation * Math.PI / 180;
      gl.uniform3f(eye, u, v, h);
      gl.uniform4f(axes, Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch));
      gl.uniform1f(sx, 1.57 * hpx / w);
      gl.uniform1f(light, daylight);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    },
  };
}
