import * as THREE from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { threeAttribute } from "bloodwire/runtime"

export const count = 16_384
export const systems = [
  { name: "Lorenz", center: [-2.4, 0, 25], scale: 0.048, eye: [1.5, 0.4, 3.9],
    dark: [0.95, 0.036, 0.072], light: [1, 0.6, 0.25], accent: "#ff725d" },
  { name: "Aizawa", center: [0, 0, 0.63], scale: 0.81, eye: [-2, 2.2, 3.1],
    dark: [0.16, 0.11, 0.9], light: [0.59, 0.87, 1], accent: "#a69aff" },
  { name: "Rössler", center: [1, -1, 10.4], scale: 0.078, eye: [-2.1, 2.7, 2.7],
    dark: [0.015, 0.36, 0.53], light: [0.24, 1, 0.64], accent: "#69e5cb" },
]

const vertex = `
  uniform vec3 center, dark, light;
  uniform float scale, pixelRatio;
  attribute vec2 sampleInfo;
  varying vec4 ink;
  void main() {
    vec3 p = (position - center) * scale;
    vec4 view = modelViewMatrix * vec4(p.x, p.z, -p.y, 1.);
    gl_Position = projectionMatrix * view;
    float seed = sampleInfo.y;
    float fade = pow(1. - sampleInfo.x, 1.65);
    float depth = clamp(1.3 + (view.z + 4.) * .75, .35, 2.);
    vec3 color = mix(dark, light, smoothstep(.35, 1.2, seed + p.z * .15));
    float a = (.04 + .24 * pow(seed, 3.)) * fade * depth;
    #ifdef HEADS
      gl_PointSize = clamp((1.4 + seed * 2.) * pixelRatio * depth, 1., 10.);
      a *= .85;
    #endif
    ink = vec4(color, a);
  }
`
const fragment = `
  varying vec4 ink;
  void main() {
    float a = ink.a;
    #ifdef HEADS
      float r = 2. * length(gl_PointCoord - .5);
      a *= 1. - smoothstep(.06, 1., r);
    #endif
    gl_FragColor = vec4(ink.rgb, a);
  }
`

// The Blood function writes positions in the same order that Three.js reads.
// Only the sample ages, brightness and line indices are initialized here.
export function makeScene(canvas, sim) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setClearColor(0x06070c, 1)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.enableDamping = true
  controls.dampingFactor = 0.075
  controls.minDistance = 1.4
  controls.maxDistance = 14

  const flow = sim.struct.Flow()
  const points = sim.buffer.f32(count * 8 * 3)
  const link = threeAttribute(THREE, points, 3)
  const info = new Float32Array(count * 8 * 2)
  const indices = new Uint32Array(count * 7 * 2), heads = new Uint32Array(count)
  let cursor = 0
  for (let i = 0; i < count; i++) {
    const seed = (i * 0.61803398875) % 1
    heads[i] = i * 8
    for (let j = 0; j < 8; j++) {
      const k = i * 8 + j
      info[2 * k] = j / 7
      info[2 * k + 1] = seed
      if (j !== 7) {
        indices[cursor++] = k
        indices[cursor++] = k + 1
      }
    }
  }
  const samples = new THREE.BufferAttribute(info, 2)
  const uniforms = Object.fromEntries(["center", "scale", "light", "dark", "pixelRatio"].map(k => [k, { value: null }]))
  function geometry(lines) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute("position", link.attribute)
    geo.setAttribute("sampleInfo", samples)
    geo.setIndex(new THREE.BufferAttribute(lines ? indices : heads, 1))
    const material = new THREE.ShaderMaterial({
      uniforms, vertexShader: vertex, fragmentShader: fragment,
      defines: lines ? {} : { HEADS: 1 },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    })
    const object = lines ? new THREE.LineSegments(geo, material) : new THREE.Points(geo, material)
    object.frustumCulled = false
    scene.add(object)
  }
  geometry(true)
  geometry(false)

  function resize(width, height, ratio) {
    camera.aspect = width / height
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(19)) * Math.max(1, 1.15 / camera.aspect)))
    camera.updateProjectionMatrix()
    uniforms.pixelRatio.value = Math.min(2, ratio)
    renderer.setPixelRatio(uniforms.pixelRatio.value)
    renderer.setSize(width, height, false)
  }
  function select(index) {
    const system = systems[index]
    sim.seed(flow, points, index)
    for (const key of ["center", "scale", "light", "dark"]) uniforms[key].value = system[key]
    camera.position.fromArray(system.eye)
    camera.lookAt(0, 0, 0)
    controls.update()
  }
  function draw(steps, seconds) {
    for (let j = 0; j < steps; j++) sim.advance(flow, points)
    controls.update(seconds)
    renderer.render(scene, camera)
  }
  function dispose() {
    controls.dispose()
    link.dispose()
    for (const mesh of scene.children) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    renderer.dispose()
    points.dispose()
    flow.dispose()
  }
  return { select, draw, resize, dispose, flow }
}
