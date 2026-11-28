// GRAVITY ISLES — a first-person voxel sandbox on five floating islands, where gravity turns over
// every forty-five seconds. One static file, no build step, no network requests.
//
//   blocks      what the world is made of, and how long each takes to break
//   world       seeded terrain: five islands, trees, crystal ore on the undersides
//   mesher      face-culled chunks of baked vertex colour and ambient occlusion
//   sky         golden-hour gradient, one orbiting sun and moon, clouds under the islands,
//               violet when inverted
//   player      first-person walk / sprint / jump / fall damage, in either gravity
//   mining      a voxel ray, three crack stages, blocks that drop into the hotbar
//   gravity     the 45 s cycle, the 3 s warning, and the manual shard flip
//   wisps       two drifting hazards per island
//   audio       every sound synthesised with WebAudio
//   hud         doors: title, play, pause, dead, won
//   shots       ?shot=cover|inverted|mining|title stages a screenshot and sets __shotReady

const WX = 64;
const WY = 48;
const WZ = 64;

const AIR = 0;
const GRASS = 1;
const DIRT = 2;
const STONE = 3;
const SAND = 4;
const WOOD = 5;
const LEAVES = 6;
const CRYSTAL = 7;
const BEDROCK = 8;
const UNDER = 9;

const BLOCKS = {
  [GRASS]: { name: 'Verdant turf', hardness: 0.6, top: 0x8ed05a, side: 0x6d9b3c, bottom: 0x9a6b43 },
  [DIRT]: { name: 'Loam', hardness: 0.6, top: 0xa3744a, side: 0x8e613c, bottom: 0x7c5535 },
  [STONE]: { name: 'Slate', hardness: 2.0, top: 0x9aa3b2, side: 0x878f9d, bottom: 0x727a88 },
  [SAND]: { name: 'Pale sand', hardness: 0.5, top: 0xf0daa4, side: 0xdfc78d, bottom: 0xcbb27b },
  [WOOD]: { name: 'Amberwood', hardness: 1.2, top: 0xc79a63, side: 0x8b5a2f, bottom: 0x6f4724 },
  [LEAVES]: { name: 'Canopy', hardness: 0.2, top: 0x5aa85b, side: 0x468545, bottom: 0x3a7038 },
  [CRYSTAL]: { name: 'Gravity crystal ore', hardness: 3.0, top: 0x8ffff6, side: 0x59e0da, bottom: 0x34b4b4 },
  [BEDROCK]: { name: 'Anchorstone', hardness: Infinity, top: 0x585f6d, side: 0x4a505c, bottom: 0x3d434e },
  [UNDER]: { name: 'Undergrowth', hardness: 0.6, top: 0x7aab80, side: 0x628f6a, bottom: 0x57845e },
};

// The five islands: one 28x28 heart, two 20x20, two 14x14, floating between Y 10 and Y 34.
const ISLANDS = [
  { cx: 32, cz: 32, r: 14, top: 32, thick: 7 },
  { cx: 53, cz: 53, r: 10, top: 26, thick: 6 },
  { cx: 11, cz: 11, r: 10, top: 22, thick: 5 },
  { cx: 53, cz: 11, r: 7, top: 16, thick: 4 },
  { cx: 11, cz: 53, r: 7, top: 14, thick: 5 },
];

const GRAVITY = 26;
const JUMP_SPEED = Math.sqrt(2 * GRAVITY * 1.25);
const WALK_SPEED = 4.3;
const SPRINT_SPEED = 6.5;
const REACH = 5;
const FLIP_PERIOD = 45;
const WARN_TIME = 3;
const WIN_CRYSTALS = 12;
const MAX_SHARDS = 5;

const world = new Uint8Array(WX * WY * WZ);
const cellIndex = (x, y, z) => (y * WZ + z) * WX + x;

function solid(x, y, z) {
  if (x < 0 || y < 0 || z < 0 || x >= WX || y >= WY || z >= WZ) return false;
  return world[cellIndex(x, y, z)] !== AIR;
}

function blockAt(x, y, z) {
  if (x < 0 || y < 0 || z < 0 || x >= WX || y >= WY || z >= WZ) return AIR;
  return world[cellIndex(x, y, z)];
}

function makeRng(seed) {
  let s = seed >>> 0;
  return function random() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A cheap stable hash, for sand patches and canopy noise that must not depend on draw order.
function hash2(x, z, salt) {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(z + 2147483647, 2246822519) ^ Math.imul(salt, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- world generation

function generateWorld(seed) {
  world.fill(0);
  const rng = makeRng(seed);
  const crystals = [];
  const islandTops = [];

  for (const island of ISLANDS) {
    const phase = Array.from({ length: 4 }, () => rng() * Math.PI * 2);
    const radiusAt = (angle) => island.r * (0.9 + 0.06 * Math.sin(angle * 3 + phase[0]) + 0.04 * Math.sin(angle * 5 + phase[1]));
    const span = Math.ceil(island.r * 1.05);

    for (let dz = -span; dz <= span; dz += 1) {
      for (let dx = -span; dx <= span; dx += 1) {
        const x = island.cx + dx;
        const z = island.cz + dz;
        if (x < 0 || z < 0 || x >= WX || z >= WZ) continue;
        const dist = Math.hypot(dx, dz);
        const radius = radiusAt(Math.atan2(dz, dx));
        if (dist > radius) continue;

        const edge = Math.min(1, dist / radius);
        const top = island.top - Math.round(edge * edge * 2.4) - (hash2(x, z, 3) < 0.16 ? 1 : 0);
        const thickness = island.thick - (edge > 0.82 ? 1 : 0) - (hash2(x, z, 5) < 0.2 ? 1 : 0);
        const bottom = Math.max(2, top - thickness + 1);
        const sandy = hash2(Math.floor(x / 3), Math.floor(z / 3), 11) > 0.93;

        for (let y = bottom; y <= top; y += 1) {
          let id;
          if (y === top) {
            id = sandy ? SAND : GRASS;
          } else if (y === bottom) {
            const roll = rng();
            id = roll < 0.012 ? BEDROCK : roll < 0.032 ? CRYSTAL : UNDER;
          } else if (y === bottom + 1) {
            const roll = rng();
            id = roll < 0.02 ? BEDROCK : roll < 0.045 ? CRYSTAL : STONE;
          } else if (y >= top - 2) {
            id = rng() < 0.62 ? DIRT : STONE;
          } else {
            id = rng() < 0.1 ? DIRT : STONE;
          }
          world[cellIndex(x, y, z)] = id;
          if (id === CRYSTAL) crystals.push([x, y, z]);
        }
      }
    }

    // A few amberwood trees with a leaf canopy, kept off the very centre so the spawn stays clear.
    const treeCount = island.r >= 13 ? 5 : island.r >= 9 ? 3 : 1;
    let planted = 0;
    for (let attempt = 0; attempt < 400 && planted < treeCount; attempt += 1) {
      const dx = Math.round((rng() * 2 - 1) * island.r * 0.72);
      const dz = Math.round((rng() * 2 - 1) * island.r * 0.72);
      const x = island.cx + dx;
      const z = island.cz + dz;
      if (x < 1 || z < 1 || x >= WX - 1 || z >= WZ - 1) continue;
      if (Math.hypot(dx, dz) > island.r * 0.72) continue;
      if (Math.abs(dx) < 4 && Math.abs(dz) < 4) continue;

      let surface = -1;
      for (let y = WY - 1; y >= 0; y -= 1) {
        if (blockAt(x, y, z) !== AIR) { surface = y; break; }
      }
      if (surface < 0 || blockAt(x, surface, z) !== GRASS || solid(x, surface + 1, z)) continue;
      planted += 1;

      const height = 4 + Math.floor(rng() * 3);
      for (let i = 1; i <= height; i += 1) {
        if (surface + i < WY) world[cellIndex(x, surface + i, z)] = WOOD;
      }
      const crownY = surface + height;
      for (let ly = -1; ly <= 2; ly += 1) {
        const spread = ly <= 0 ? 2 : 1;
        for (let lz = -spread; lz <= spread; lz += 1) {
          for (let lx = -spread; lx <= spread; lx += 1) {
            if (Math.abs(lx) === spread && Math.abs(lz) === spread && rng() < 0.7) continue;
            const yy = crownY + ly;
            const xx = x + lx;
            const zz = z + lz;
            if (yy < 0 || yy >= WY || xx < 0 || xx >= WX || zz < 0 || zz >= WZ) continue;
            if (world[cellIndex(xx, yy, zz)] !== AIR) continue;
            world[cellIndex(xx, yy, zz)] = LEAVES;
          }
        }
      }
    }

    let topAtCentre = 0;
    for (let y = WY - 1; y >= 0; y -= 1) {
      if (blockAt(island.cx, y, island.cz) !== AIR) { topAtCentre = y + 1; break; }
    }
    islandTops.push(topAtCentre);
    island.topY = topAtCentre;
  }

  return { crystals, islandTops };
}

// ---------------------------------------------------------------- meshing

const SX = 16;
const SY = 16;
const SZ = 16;
const NSX = WX / SX;
const NSY = WY / SY;
const NSZ = WZ / SZ;
const sectionKey = (sx, sy, sz) => (sy * NSZ + sz) * NSX + sx;

const FACES = [
  { n: [1, 0, 0], o: [1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.82, pick: 'side' },
  { n: [-1, 0, 0], o: [0, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.74, pick: 'side' },
  { n: [0, 1, 0], o: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 1.0, pick: 'top' },
  { n: [0, -1, 0], o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 0.56, pick: 'bottom' },
  { n: [0, 0, 1], o: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], shade: 0.70, pick: 'side' },
  { n: [0, 0, -1], o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], shade: 0.64, pick: 'side' },
];

const AO_LEVELS = [0.52, 0.68, 0.84, 1.0];

// Winding must run counter-clockwise seen from outside, or the face's normal ends up pointing into
// the rock and the sun never reaches it. Check each face once, from its own corner order.
for (const face of FACES) {
  const point = (i, j) => [
    face.o[0] + face.u[0] * i + face.v[0] * j,
    face.o[1] + face.u[1] * i + face.v[1] * j,
    face.o[2] + face.u[2] * i + face.v[2] * j,
  ];
  const [a, b, c] = [point(0, 0), point(1, 0), point(1, 1)];
  const edge1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const edge2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const cross = [
    edge1[1] * edge2[2] - edge1[2] * edge2[1],
    edge1[2] * edge2[0] - edge1[0] * edge2[2],
    edge1[0] * edge2[1] - edge1[1] * edge2[0],
  ];
  const dot = cross[0] * face.n[0] + cross[1] * face.n[1] + cross[2] * face.n[2];
  face.winding = dot >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
}

// Each block's face colour, linear and already shaded once, so the mesher only multiplies by AO.
const FACE_COLOURS = [];
for (const id of Object.keys(BLOCKS)) {
  const def = BLOCKS[id];
  const colour = new THREE.Color();
  FACE_COLOURS[id] = FACES.map((face) => {
    colour.setHex(def[face.pick]);
    return [colour.r * face.shade, colour.g * face.shade, colour.b * face.shade];
  });
}

const sections = new Map();
const dirtySections = new Set();

const blockMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
const crystalMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });

function buildSection(sx, sy, sz) {
  const positions = [];
  const normals = [];
  const colours = [];
  const glowPositions = [];
  const glowNormals = [];
  const glowColours = [];

  const x0 = sx * SX;
  const y0 = sy * SY;
  const z0 = sz * SZ;

  for (let y = y0; y < y0 + SY; y += 1) {
    for (let z = z0; z < z0 + SZ; z += 1) {
      for (let x = x0; x < x0 + SX; x += 1) {
        const id = world[cellIndex(x, y, z)];
        if (id === AIR) continue;
        const isGlow = id === CRYSTAL;

        for (let f = 0; f < 6; f += 1) {
          const face = FACES[f];
          if (solid(x + face.n[0], y + face.n[1], z + face.n[2])) continue;

          const base = FACE_COLOURS[id][f];
          const nx = x + face.n[0];
          const ny = y + face.n[1];
          const nz = z + face.n[2];
          const quad = [];

          for (let corner = 0; corner < 4; corner += 1) {
            const i = corner === 1 || corner === 2 ? 1 : 0;
            const j = corner >= 2 ? 1 : 0;
            const si = i ? 1 : -1;
            const sj = j ? 1 : -1;

            const sideA = solid(nx + face.u[0] * si, ny + face.u[1] * si, nz + face.u[2] * si) ? 1 : 0;
            const sideB = solid(nx + face.v[0] * sj, ny + face.v[1] * sj, nz + face.v[2] * sj) ? 1 : 0;
            const cornerBlock = solid(
              nx + face.u[0] * si + face.v[0] * sj,
              ny + face.u[1] * si + face.v[1] * sj,
              nz + face.u[2] * si + face.v[2] * sj,
            );
            const occlusion = sideA + sideB + (sideA && sideB ? 1 : cornerBlock ? 1 : 0);
            const ao = AO_LEVELS[Math.min(occlusion, 3)];

            const px = x + face.o[0] + face.u[0] * i + face.v[0] * j;
            const py = y + face.o[1] + face.u[1] * i + face.v[1] * j;
            const pz = z + face.o[2] + face.u[2] * i + face.v[2] * j;

            quad.push([px, py, pz, base[0] * ao, base[1] * ao, base[2] * ao]);
          }

          for (const index of face.winding) {
            const [px, py, pz, r, g, b] = quad[index];
            if (isGlow) {
              glowPositions.push(px, py, pz);
              glowNormals.push(face.n[0], face.n[1], face.n[2]);
              glowColours.push(r * 1.35, g * 1.35, b * 1.35);
            } else {
              positions.push(px, py, pz);
              normals.push(face.n[0], face.n[1], face.n[2]);
              colours.push(r, g, b);
            }
          }
        }
      }
    }
  }

  const key = sectionKey(sx, sy, sz);
  const existing = sections.get(key);
  if (existing) {
    scene.remove(existing.solid);
    scene.remove(existing.glow);
    if (existing.solid) existing.solid.geometry.dispose();
    if (existing.glow) existing.glow.geometry.dispose();
  }

  const record = { solid: null, glow: null };

  if (positions.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    const mesh = new THREE.Mesh(geometry, blockMaterial);
    mesh.matrixAutoUpdate = false;
    record.solid = mesh;
    scene.add(mesh);
  }

  if (glowPositions.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(glowPositions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(glowNormals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(glowColours, 3));
    const mesh = new THREE.Mesh(geometry, crystalMaterial);
    mesh.matrixAutoUpdate = false;
    record.glow = mesh;
    scene.add(mesh);
  }

  sections.set(key, record);
}

function markDirty(x, y, z) {
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const xx = x + dx;
        const yy = y + dy;
        const zz = z + dz;
        if (xx < 0 || yy < 0 || zz < 0 || xx >= WX || yy >= WY || zz >= WZ) continue;
        dirtySections.add(sectionKey(Math.floor(xx / SX), Math.floor(yy / SY), Math.floor(zz / SZ)));
      }
    }
  }
}

function rebuildAll() {
  for (const record of sections.values()) {
    scene.remove(record.solid);
    scene.remove(record.glow);
    if (record.solid) record.solid.geometry.dispose();
    if (record.glow) record.glow.geometry.dispose();
  }
  sections.clear();
  for (let sy = 0; sy < NSY; sy += 1) {
    for (let sz = 0; sz < NSZ; sz += 1) {
      for (let sx = 0; sx < NSX; sx += 1) buildSection(sx, sy, sz);
    }
  }
  dirtySections.clear();
}

// ---------------------------------------------------------------- scene, sky, light

const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.32;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xf0a870, 70, 240);

const camera = new THREE.PerspectiveCamera(74, 1, 0.08, 700);

const horizon = new THREE.Color(0xffb066);
const zenith = new THREE.Color(0x2b4f86);
const underSky = new THREE.Color(0x6b4a57);
const sunTint = new THREE.Color(0xffd9a0);

// One sun and one moon ride a single slow orbit around the sky's own up axis. Their positions are
// driven only by elapsed time, never by the gravity state, so a flip turns the world over without
// spinning either body around the camera.
const START_SUN_DIR = new THREE.Vector3(0.55, 0.42, -0.72).normalize();
const SUN_ELEVATION = Math.asin(START_SUN_DIR.y);
const MOON_ELEVATION = 0.33;
const SKY_ORBIT_SPEED = 0.009;
let skyOrbit = Math.atan2(-START_SUN_DIR.z, START_SUN_DIR.x);

const skyUniforms = {
  topColor: { value: zenith.clone() },
  horizonColor: { value: horizon.clone() },
  groundColor: { value: underSky.clone() },
  sunColor: { value: sunTint.clone() },
  sunDir: { value: START_SUN_DIR.clone() },
};

const skyMaterial = new THREE.ShaderMaterial({
  uniforms: skyUniforms,
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  vertexShader: `
    varying vec3 vWorld;
    void main() {
      vWorld = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 topColor;
    uniform vec3 horizonColor;
    uniform vec3 groundColor;
    uniform vec3 sunColor;
    uniform vec3 sunDir;
    varying vec3 vWorld;
    void main() {
      vec3 dir = normalize(vWorld);
      float up = clamp(dir.y, 0.0, 1.0);
      float down = clamp(-dir.y, 0.0, 1.0);
      vec3 tone = mix(horizonColor, topColor, pow(up, 0.62));
      tone = mix(tone, groundColor, pow(down, 0.5));
      float sun = max(dot(dir, normalize(sunDir)), 0.0);
      tone += sunColor * pow(sun, 260.0) * 2.2;
      tone += sunColor * pow(sun, 10.0) * 0.1;
      gl_FragColor = vec4(tone, 1.0);
    }
  `,
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), skyMaterial);
skyDome.frustumCulled = false;
scene.add(skyDome);

const hemi = new THREE.HemisphereLight(0xffe3bd, 0x59607e, 1.35);
scene.add(hemi);

const sunLight = new THREE.DirectionalLight(0xffcf95, 2.6);
sunLight.position.set(62, 78, -54);
scene.add(sunLight);

// The inverted world is lit from below: a moon-violet key that only wakes when the sky turns.
const fillLight = new THREE.DirectionalLight(0xe0ccff, 0);
fillLight.position.set(-35, -85, 25);
scene.add(fillLight);

function radialTexture(inner, outer, softness = 1) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(Math.min(0.95, 0.35 * softness), outer);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: radialTexture('rgba(255,248,226,1)', 'rgba(255,196,120,0.55)'),
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  depthTest: false,
  transparent: true,
  fog: false,
  toneMapped: false,
}));
sunSprite.scale.set(72, 72, 1);
sunSprite.position.copy(skyUniforms.sunDir.value).multiplyScalar(330);
sunSprite.name = 'sun';
scene.add(sunSprite);

// The moon is the one body the sky is allowed besides the sun: a single pale disc, opposite the sun.
const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: radialTexture('rgba(242,246,255,1)', 'rgba(203,216,255,0.92)', 2.4),
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  depthTest: false,
  transparent: true,
  fog: false,
  toneMapped: false,
}));
moonSprite.scale.set(32, 32, 1);
moonSprite.name = 'moon';
scene.add(moonSprite);

// Clouds sit under the islands; when the view turns over they are above instead, for free.
const clouds = new THREE.Group();
const cloudMaterial = new THREE.MeshLambertMaterial({ color: 0xfff6ea, transparent: true, opacity: 0.8 });
const cloudRng = makeRng(9182);
for (let bank = 0; bank < 26; bank += 1) {
  const bx = -50 + cloudRng() * 164;
  const bz = -50 + cloudRng() * 164;
  const by = -34 + cloudRng() * 13;
  const puffs = 2 + Math.floor(cloudRng() * 3);
  for (let i = 0; i < puffs; i += 1) {
    const width = 3.5 + cloudRng() * 4.5;
    const depth = 3 + cloudRng() * 4;
    const puff = new THREE.Mesh(new THREE.BoxGeometry(width, 0.6 + cloudRng() * 0.7, depth), cloudMaterial);
    puff.position.set(bx + (cloudRng() - 0.5) * 9, by + (cloudRng() - 0.5) * 1.2, bz + (cloudRng() - 0.5) * 9);
    puff.rotation.y = cloudRng() * Math.PI;
    clouds.add(puff);
  }
}
scene.add(clouds);

const glowTexture = radialTexture('rgba(180, 255, 250, 0.95)', 'rgba(70, 220, 220, 0.35)');
const softTexture = radialTexture('rgba(255, 255, 255, 0.95)', 'rgba(190, 150, 255, 0.4)');
const crystalGlows = [];
const crystalLights = [];

// ---------------------------------------------------------------- player

const player = {
  pos: new THREE.Vector3(32.5, 40, 32.5),
  vel: new THREE.Vector3(),
  yaw: 0.6,
  pitch: -0.12,
  grounded: false,
  fallDistance: 0,
  invulnerable: 0,
  eyed: 0,
};

const state = {
  mode: 'title',
  time: 0,
  hp: 100,
  lives: 3,
  crystals: 0,
  shards: 0,
  blocksMined: 0,
  blocksPlaced: 0,
  pickaxe: 0,
  inverted: false,
  flipTimer: FLIP_PERIOD,
  warning: false,
  best: 0,
  bestScore: 0,
  spawn: new THREE.Vector3(32.5, 40, 32.5),
  lastSafe: new THREE.Vector3(32.5, 40, 32.5),
  message: '',
  messageTimer: 0,
  craftOpen: false,
  mining: { x: -1, y: -1, z: -1, progress: 0 },
  shake: 0,
};

let gSign = -1; // -1 pulls down (normal), +1 pulls up (inverted)
let flipMix = 0;
let seedValue = 1;
let crystalsInWorld = [];
let wisps = [];

const hotbar = [
  { id: DIRT, count: 10 },
  { id: STONE, count: 8 },
  { id: WOOD, count: 6 },
  { id: SAND, count: 6 },
  { id: LEAVES, count: 6 },
  { id: GRASS, count: 4 },
  { id: AIR, count: 0 },
  { id: AIR, count: 0 },
  { id: AIR, count: 0 },
];
let selectedSlot = 0;

function slotFor(id) {
  let slot = hotbar.findIndex((s) => s.id === id && s.count > 0);
  if (slot >= 0) return slot;
  slot = hotbar.findIndex((s) => s.id === AIR || s.count === 0);
  if (slot >= 0) {
    hotbar[slot] = { id, count: 0 };
    return slot;
  }
  return -1;
}

function addBlockToHotbar(id) {
  const slot = slotFor(id);
  if (slot < 0) return;
  if (hotbar[slot].id !== id) {
    hotbar[slot].id = id;
    hotbar[slot].count = 0;
  }
  hotbar[slot].count += 1;
  renderHotbar();
}

function countOf(id) {
  return hotbar.reduce((total, slot) => total + (slot.id === id ? slot.count : 0), 0);
}

function spend(id, amount) {
  let left = amount;
  for (const slot of hotbar) {
    if (left <= 0) break;
    if (slot.id !== id) continue;
    const used = Math.min(slot.count, left);
    slot.count -= used;
    left -= used;
    if (slot.count === 0) slot.id = AIR;
  }
  renderHotbar();
  return left === 0;
}

// ---------------------------------------------------------------- collision & movement

const HALF_WIDTH = 0.3;
const HALF_HEIGHT = 0.9;
const PROBE = 0.06;

function collidesAt(x, y, z, halfHeight = HALF_HEIGHT) {
  const minX = Math.floor(x - HALF_WIDTH + 1e-4);
  const maxX = Math.floor(x + HALF_WIDTH - 1e-4);
  const minY = Math.floor(y - halfHeight + 1e-4);
  const maxY = Math.floor(y + halfHeight - 1e-4);
  const minZ = Math.floor(z - HALF_WIDTH + 1e-4);
  const maxZ = Math.floor(z + HALF_WIDTH - 1e-4);
  for (let yy = minY; yy <= maxY; yy += 1) {
    for (let zz = minZ; zz <= maxZ; zz += 1) {
      for (let xx = minX; xx <= maxX; xx += 1) {
        if (solid(xx, yy, zz)) return true;
      }
    }
  }
  return false;
}

function touchesGround() {
  // A thin slab just past the feet, on whichever side gravity pulls toward: a drop of even one
  // block starts a fall, rather than leaving the player standing in the air above a slope.
  const feetY = player.pos.y + gSign * HALF_HEIGHT;
  return collidesAt(player.pos.x, feetY + gSign * PROBE, player.pos.z, PROBE);
}

function moveAxis(axis, amount) {
  if (amount === 0) return;
  const steps = Math.max(1, Math.ceil(Math.abs(amount) / 0.04));
  const step = amount / steps;
  for (let i = 0; i < steps; i += 1) {
    player.pos[axis] += step;
    if (collidesAt(player.pos.x, player.pos.y, player.pos.z)) {
      player.pos[axis] -= step;
      player.vel[axis] = 0;
      return;
    }
  }
}

function bodyUp() {
  return new THREE.Vector3(0, -gSign, 0);
}

function eyePosition() {
  const eye = player.pos.clone();
  eye.y += -gSign * 0.68;
  return eye;
}

function lookDirection() {
  const cos = Math.cos(player.pitch);
  const dir = new THREE.Vector3(Math.sin(player.yaw) * cos, 0, -Math.cos(player.yaw) * cos);
  dir.y = Math.sin(player.pitch) * -gSign;
  return dir.normalize();
}

function updatePlayer(dt) {
  const forward = new THREE.Vector3(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, Math.sin(player.yaw));

  let wishX = 0;
  let wishZ = 0;
  if (keys.has('KeyW')) wishZ += 1;
  if (keys.has('KeyS')) wishZ -= 1;
  if (keys.has('KeyD')) wishX += 1;
  if (keys.has('KeyA')) wishX -= 1;

  const wish = new THREE.Vector3()
    .addScaledVector(forward, wishZ)
    .addScaledVector(right, wishX);
  if (wish.lengthSq() > 0) wish.normalize();

  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? SPRINT_SPEED : WALK_SPEED;
  player.vel.x = wish.x * speed;
  player.vel.z = wish.z * speed;

  const groundedBefore = player.grounded;
  player.grounded = touchesGround();

  if (player.grounded && (keys.has('Space') || jumpQueued)) {
    player.vel.y = -gSign * JUMP_SPEED;
    player.grounded = false;
    jumpQueued = false;
    soundJump();
  } else if (jumpQueued) {
    jumpQueued = false;
  }

  if (!player.grounded) {
    player.vel.y += gSign * GRAVITY * dt;
    // Terminal speed keeps a long fall readable and survivable to watch.
    const cap = 34;
    player.vel.y = THREE.MathUtils.clamp(player.vel.y, -cap, cap);
  } else if (player.vel.y * gSign > 0) {
    player.vel.y = 0;
  }

  const beforeY = player.pos.y;
  moveAxis('x', player.vel.x * dt);
  moveAxis('z', player.vel.z * dt);
  moveAxis('y', player.vel.y * dt);

  const landed = !groundedBefore && touchesGround();
  const fell = (player.pos.y - beforeY) * gSign > 0;
  if (fell && !player.grounded) player.fallDistance += Math.abs(player.pos.y - beforeY);

  if (landed) {
    if (player.fallDistance > 4) {
      const damage = (player.fallDistance - 4) * 8;
      damagePlayer(damage, 'fall');
    }
    player.fallDistance = 0;
    if (player.grounded) state.lastSafe.copy(player.pos);
  }
  if (player.grounded) player.fallDistance = 0;

  if (player.pos.y < -12 || player.pos.y > WY + 12) {
    damagePlayer(25, 'void', true);
    if (state.mode === 'play') respawn(false);
  }

  player.invulnerable = Math.max(0, player.invulnerable - dt);
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt);
}

function respawn(dead) {
  player.pos.copy(state.spawn);
  player.pos.y += 0.02;
  player.vel.set(0, 0, 0);
  player.fallDistance = 0;
  player.grounded = true;
  if (dead) player.invulnerable = 2;
}

// ---------------------------------------------------------------- targeting

function raycastVoxel(origin, dir, maxDistance) {
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.y > 0 ? 1 : -1;
  const stepZ = dir.z > 0 ? 1 : -1;
  const deltaX = dir.x === 0 ? Infinity : Math.abs(1 / dir.x);
  const deltaY = dir.y === 0 ? Infinity : Math.abs(1 / dir.y);
  const deltaZ = dir.z === 0 ? Infinity : Math.abs(1 / dir.z);
  let maxX = dir.x === 0 ? Infinity : ((stepX > 0 ? x + 1 - origin.x : origin.x - x) || 1) * deltaX;
  let maxY = dir.y === 0 ? Infinity : ((stepY > 0 ? y + 1 - origin.y : origin.y - y) || 1) * deltaY;
  let maxZ = dir.z === 0 ? Infinity : ((stepZ > 0 ? z + 1 - origin.z : origin.z - z) || 1) * deltaZ;

  let normal = [0, 0, 0];
  let travelled = 0;
  for (let guard = 0; guard < 256; guard += 1) {
    if (solid(x, y, z)) return { x, y, z, nx: normal[0], ny: normal[1], nz: normal[2], distance: travelled };
    if (maxX < maxY && maxX < maxZ) {
      x += stepX;
      travelled = maxX;
      maxX += deltaX;
      normal = [-stepX, 0, 0];
    } else if (maxY < maxZ) {
      y += stepY;
      travelled = maxY;
      maxY += deltaY;
      normal = [0, -stepY, 0];
    } else {
      z += stepZ;
      travelled = maxZ;
      maxZ += deltaZ;
      normal = [0, 0, -stepZ];
    }
    if (travelled > maxDistance) return null;
  }
  return null;
}

function currentTarget() {
  return raycastVoxel(eyePosition(), lookDirection(), REACH);
}

function pickaxeMultiplier(id) {
  if (id !== STONE && id !== CRYSTAL) return 1;
  if (state.pickaxe === 2) return 4;
  if (state.pickaxe === 1) return 2;
  return 1;
}

// ---------------------------------------------------------------- mining & building

let placeCooldown = 0;
const mouse = { left: false, right: false };

function updateMining(dt) {
  placeCooldown = Math.max(0, placeCooldown - dt);

  if (state.mode !== 'play' || state.craftOpen) {
    state.mining.progress = 0;
    state.mining.x = -1;
    return;
  }

  const target = mouse.left ? currentTarget() : null;

  if (!target) {
    state.mining.progress = 0;
    state.mining.x = -1;
    return;
  }

  const id = blockAt(target.x, target.y, target.z);
  const def = BLOCKS[id];
  if (!def || def.hardness === Infinity) {
    state.mining.progress = 0;
    return;
  }

  const sameBlock = state.mining.x === target.x && state.mining.y === target.y && state.mining.z === target.z;
  state.mining.progress = sameBlock ? state.mining.progress + dt : 0;
  state.mining.x = target.x;
  state.mining.y = target.y;
  state.mining.z = target.z;

  const total = def.hardness / pickaxeMultiplier(id);
  if (state.mining.progress >= total) {
    breakBlock(target.x, target.y, target.z);
    state.mining.progress = 0;
  }
}

function breakBlock(x, y, z) {
  const id = blockAt(x, y, z);
  if (id === AIR || BLOCKS[id].hardness === Infinity) return;
  world[cellIndex(x, y, z)] = AIR;
  markDirty(x, y, z);
  state.blocksMined += 1;
  burst(x + 0.5, y + 0.5, z + 0.5, BLOCKS[id].side, 14, 3.4);
  soundBreak(id);

  if (id === CRYSTAL) {
    state.crystals += 1;
    state.shards = Math.min(MAX_SHARDS, state.shards + 1);
    burst(x + 0.5, y + 0.5, z + 0.5, 0x9bfff8, 18, 4.2);
    soundPickup();
    toast(state.crystals >= WIN_CRYSTALS ? 'Twelve crystals — the isles settle' : `Crystal ${state.crystals} of ${WIN_CRYSTALS}`);
    if (state.crystals >= WIN_CRYSTALS) win();
  } else {
    addBlockToHotbar(id);
  }
  updateHud();
  refreshCraft();
}

function placeBlock() {
  if (placeCooldown > 0 || state.mode !== 'play' || state.craftOpen) return;
  const target = currentTarget();
  if (!target) return;
  const slot = hotbar[selectedSlot];
  if (!slot || slot.id === AIR || slot.count <= 0) return;
  const x = target.x + target.nx;
  const y = target.y + target.ny;
  const z = target.z + target.nz;
  if (x < 0 || y < 0 || z < 0 || x >= WX || y >= WY || z >= WZ) return;
  if (solid(x, y, z)) return;

  // Never seal the player inside a block.
  const p = player.pos;
  const overlaps =
    Math.abs(p.x - (x + 0.5)) < HALF_WIDTH + 0.5 &&
    Math.abs(p.z - (z + 0.5)) < HALF_WIDTH + 0.5 &&
    Math.abs(p.y - (y + 0.5)) < HALF_HEIGHT + 0.5;
  if (overlaps) return;

  world[cellIndex(x, y, z)] = slot.id;
  markDirty(x, y, z);
  slot.count -= 1;
  if (slot.count <= 0) slot.id = AIR;
  state.blocksPlaced += 1;
  placeCooldown = 0.18;
  burst(x + 0.5, y + 0.5, z + 0.5, BLOCKS[world[cellIndex(x, y, z)] || DIRT].side, 7, 1.8);
  soundPlace();
  renderHotbar();
  updateHud();
}

// ---------------------------------------------------------------- gravity cycle

function flipGravity(manual) {
  if (state.mode !== 'play') return;

  const feetY = player.pos.y + gSign * HALF_HEIGHT;
  const span = solidColumnNear(player.pos.x, player.pos.z, feetY, gSign);

  gSign = -gSign;
  state.inverted = gSign === 1;
  state.flipTimer = FLIP_PERIOD;
  state.warning = false;

  // The turn drags you through the rock you were on, onto its far face, so the sky that was above
  // is still above and the island you stood on is still underfoot.
  if (span) {
    if (state.inverted) {
      player.pos.y = span.lo - HALF_HEIGHT - 0.001;
    } else {
      player.pos.y = span.hi + 1 + HALF_HEIGHT + 0.001;
    }
    player.vel.y = 0;
    state.lastSafe.copy(player.pos);
  } else {
    player.vel.y = 0;
  }

  player.fallDistance = 0;
  player.grounded = false;
  state.shake = 0.45;
  soundFlip();
  flash();
  updateHud();
}

// The slab of blocks in the player's column, searched from the feet up to 8 blocks along the
// direction gravity pulls, so a flip finds the island even from a step above or below it.
function solidColumnNear(x, z, feetY, dir) {
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  const start = Math.floor(feetY - 0.001);
  for (let step = 0; step <= 8; step += 1) {
    const y = start + dir * step;
    if (y < 0 || y >= WY) break;
    if (solid(cx, y, cz)) return { lo: spanLow(cx, y, cz), hi: spanHigh(cx, y, cz) };
  }
  return null;
}

function spanLow(x, y, z) {
  let lo = y;
  while (solid(x, lo - 1, z)) lo -= 1;
  return lo;
}

function spanHigh(x, y, z) {
  let hi = y;
  while (solid(x, hi + 1, z)) hi += 1;
  return hi;
}

// ---------------------------------------------------------------- hazards

function spawnWisps() {
  for (const wisp of wisps) scene.remove(wisp.group);
  wisps = [];
  for (const island of ISLANDS) {
    for (let i = 0; i < 2; i += 1) {
      const group = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.34, 1),
        new THREE.MeshBasicMaterial({ color: 0xe0b6ff, toneMapped: false }),
      );
      group.add(core);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: softTexture,
        color: 0xb066ff,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        toneMapped: false,
      }));
      halo.scale.set(2.6, 2.6, 1);
      group.add(halo);
      scene.add(group);
      wisps.push({
        group,
        cx: island.cx,
        cz: island.cz,
        radius: island.r * (0.72 + i * 0.22),
        angle: i * Math.PI + island.cx * 0.2,
        base: island.top + 2.4 + i * 2.6,
        bob: i * 1.7,
        speed: 1 / (island.r * 1.1),
      });
    }
  }
}

function updateWisps(dt, elapsed) {
  for (const wisp of wisps) {
    wisp.angle += wisp.speed * dt;
    const x = wisp.cx + Math.cos(wisp.angle) * wisp.radius;
    const z = wisp.cz + Math.sin(wisp.angle) * wisp.radius;
    const y = wisp.base + Math.sin(elapsed * 0.9 + wisp.bob) * 1.6;
    wisp.group.position.set(x, y, z);
    wisp.group.rotation.y += dt * 1.4;
    if (state.mode === 'play' && player.invulnerable <= 0) {
      const dx = x - player.pos.x;
      const dy = y - player.pos.y;
      const dz = z - player.pos.z;
      if (dx * dx + dy * dy + dz * dz < 1.1 * 1.1) {
        damagePlayer(10, 'wisp');
        const away = new THREE.Vector3(dx, 0, dz);
        if (away.lengthSq() < 0.001) away.set(1, 0, 0);
        away.normalize().multiplyScalar(7.5);
        player.vel.x = away.x;
        player.vel.z = away.z;
        player.vel.y = -gSign * 4;
        player.grounded = false;
        player.invulnerable = 1.1;
      }
    }
  }
}

function damagePlayer(amount, cause, silent) {
  if (state.mode !== 'play') return;
  state.hp = Math.max(0, state.hp - amount);
  if (!silent) {
    if (cause === 'wisp') soundHurt();
    hurtFlash();
  }
  updateHud();
  if (state.hp <= 0) died();
}

function died() {
  soundDeath();
  state.lives -= 1;
  state.crystals = Math.max(0, state.crystals - 2);
  if (state.lives <= 0) {
    finishRun('over');
  } else {
    state.hp = 100;
    respawn(true);
    toast(`Down a life — ${state.lives} left, two crystals lost`);
    state.shake = 0.5;
  }
  updateHud();
  renderHotbar();
}

function finishRun(mode) {
  state.mode = mode;
  if (document.pointerLockElement) document.exitPointerLock();
  showScreen(mode);
  state.bestScore = Math.max(state.bestScore, scoreNow());
  try {
    window.localStorage.setItem('gravity-isles-best', String(state.bestScore));
  } catch {
    // storage may be off; the best score then lasts this visit
  }
  if (mode === 'won') {
    document.getElementById('wonScore').textContent = String(scoreNow());
    document.getElementById('wonCrystals').textContent = String(state.crystals);
    document.getElementById('wonTime').textContent = clock(state.time);
    soundWin();
  } else {
    document.getElementById('overCrystals').textContent = String(state.crystals);
    document.getElementById('overScore').textContent = String(scoreNow());
  }
  document.getElementById('bestScore').textContent = state.bestScore ? String(state.bestScore) : '—';
  updateHud();
}

function win() {
  if (state.mode !== 'play') return;
  finishRun('won');
}

// ---------------------------------------------------------------- audio

const audio = { ctx: null, master: null, wind: null, windGain: null };

function ensureAudio() {
  if (audio.ctx) {
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
    return audio.ctx;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  audio.ctx = ctx;
  audio.master = ctx.createGain();
  audio.master.gain.value = 0.55;
  audio.master.connect(ctx.destination);

  // A two second noise bed reused by the thocks, whooshes and the wind.
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  audio.noise = buffer;

  const wind = ctx.createBufferSource();
  wind.buffer = buffer;
  wind.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 420;
  filter.Q.value = 0.6;
  const gain = ctx.createGain();
  gain.gain.value = 0.028;
  wind.connect(filter).connect(gain).connect(audio.master);
  wind.start();
  audio.windGain = gain;

  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.09;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 210;
  lfo.connect(lfoGain).connect(filter.frequency);
  lfo.start();
  return ctx;
}

function noiseBurst(seconds, gainValue, filterType, startFreq, endFreq, q = 1) {
  const ctx = audio.ctx;
  if (!ctx) return;
  const src = ctx.createBufferSource();
  src.buffer = audio.noise;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.Q.value = q;
  const now = ctx.currentTime;
  filter.frequency.setValueAtTime(startFreq, now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + seconds);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(gainValue, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
  src.connect(filter).connect(gain).connect(audio.master);
  src.start(now);
  src.stop(now + seconds + 0.02);
}

function tone(freq, endFreq, seconds, type, gainValue, delay = 0) {
  const ctx = audio.ctx;
  if (!ctx) return;
  const osc = ctx.createOscillator();
  osc.type = type;
  const now = ctx.currentTime + delay;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + seconds);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainValue, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
  osc.connect(gain).connect(audio.master);
  osc.start(now);
  osc.stop(now + seconds + 0.03);
}

function soundBreak(id) {
  if (!audio.ctx) return;
  noiseBurst(0.14, 0.32, 'bandpass', id === STONE ? 1500 : 800, 220, 1.2);
  tone(id === STONE ? 120 : 160, 70, 0.13, 'triangle', 0.22);
}
function soundPlace() {
  if (!audio.ctx) return;
  noiseBurst(0.05, 0.16, 'highpass', 1800, 900, 0.8);
  tone(320, 240, 0.06, 'square', 0.08);
}
function soundPickup() {
  if (!audio.ctx) return;
  tone(880, 880, 0.1, 'sine', 0.16);
  tone(1320, 1320, 0.16, 'sine', 0.12, 0.05);
}
function soundFlip() {
  if (!audio.ctx) return;
  noiseBurst(0.75, 0.3, 'bandpass', 220, 2400, 0.9);
  tone(70, 44, 0.85, 'sine', 0.4, 0.12);
  tone(180, 60, 0.5, 'sawtooth', 0.12, 0.36);
}
function soundHurt() {
  if (!audio.ctx) return;
  noiseBurst(0.18, 0.26, 'lowpass', 900, 160, 1);
  tone(110, 62, 0.22, 'triangle', 0.3);
}
function soundDeath() {
  if (!audio.ctx) return;
  tone(330, 70, 0.9, 'sawtooth', 0.18);
  noiseBurst(0.6, 0.2, 'lowpass', 700, 90, 1);
}
function soundWin() {
  if (!audio.ctx) return;
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
  notes.forEach((freq, i) => tone(freq, freq, 0.5, 'sine', 0.14, i * 0.13));
}
function soundJump() {
  if (!audio.ctx) return;
  tone(300, 190, 0.09, 'sine', 0.05);
}
function soundCraft() {
  if (!audio.ctx) return;
  noiseBurst(0.12, 0.2, 'bandpass', 900, 2400, 2);
  tone(440, 660, 0.14, 'triangle', 0.12);
}
function soundWarn() {
  if (!audio.ctx) return;
  tone(300, 620, 1.6, 'sine', 0.09);
}

// ---------------------------------------------------------------- hud

const hud = document.getElementById('hud');
const el = {
  hpValue: document.getElementById('hpValue'),
  hpFill: document.getElementById('hpFill'),
  hearts: document.getElementById('hearts'),
  crystalValue: document.getElementById('crystalValue'),
  scoreValue: document.getElementById('scoreValue'),
  gravArrow: document.getElementById('gravArrow'),
  gravTime: document.getElementById('gravTime'),
  gravState: document.getElementById('gravState'),
  hotbar: document.getElementById('hotbar'),
  toolName: document.getElementById('toolName'),
  shardCount: document.getElementById('shardCount'),
  toast: document.getElementById('toast'),
  vignette: document.getElementById('vignette'),
  damage: document.getElementById('damage'),
  flash: document.getElementById('flash'),
  craft: document.getElementById('craft'),
  craftFoot: document.getElementById('craftFoot'),
  recipeWood: document.getElementById('recipeWood'),
  recipeCrystal: document.getElementById('recipeCrystal'),
};

for (let i = 0; i < 9; i += 1) {
  const slot = document.createElement('div');
  slot.className = 'slot empty';
  slot.innerHTML = `<div class="swatch"></div><div class="count"></div><div class="key">${i + 1}</div>`;
  el.hotbar.appendChild(slot);
}

function renderHotbar() {
  const slots = el.hotbar.children;
  for (let i = 0; i < 9; i += 1) {
    const data = hotbar[i];
    const node = slots[i];
    const swatch = node.querySelector('.swatch');
    const count = node.querySelector('.count');
    const empty = !data || data.id === AIR || data.count <= 0;
    node.classList.toggle('empty', empty);
    node.classList.toggle('sel', i === selectedSlot);
    if (empty) {
      swatch.style.background = 'rgba(255,255,255,0.06)';
      count.textContent = '';
    } else {
      const hex = '#' + BLOCKS[data.id].side.toString(16).padStart(6, '0');
      swatch.style.background = `linear-gradient(180deg, ${hex}, rgba(0,0,0,0.35)), ${hex}`;
      count.textContent = String(data.count);
    }
  }
}

function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function scoreNow() {
  const bonus = Math.max(0, 1000 - 10 * Math.floor(state.time / 60));
  return state.crystals * 100 + state.blocksMined + state.blocksPlaced * 2 + bonus;
}

function updateHud() {
  el.hpValue.textContent = String(Math.round(state.hp));
  el.hpFill.style.width = `${Math.max(0, Math.min(100, state.hp))}%`;
  const hearts = el.hearts.children;
  for (let i = 0; i < hearts.length; i += 1) hearts[i].classList.toggle('spent', i >= state.lives);
  el.crystalValue.textContent = `${state.crystals} / ${WIN_CRYSTALS}`;
  el.scoreValue.textContent = `score ${scoreNow()}`;
  el.gravArrow.classList.toggle('flipped', state.inverted);
  el.gravTime.textContent = state.flipTimer.toFixed(1);
  el.gravTime.classList.toggle('soon', state.flipTimer <= WARN_TIME);
  el.gravState.textContent = state.inverted ? 'gravity up' : 'gravity down';
  el.shardCount.textContent = `${state.shards} / ${MAX_SHARDS}`;
  el.toolName.textContent = state.pickaxe === 2 ? 'Crystal pickaxe (4×)' : state.pickaxe === 1 ? 'Amberwood pickaxe (2×)' : 'Bare hands';
  el.vignette.classList.toggle('warn', state.warning && state.mode === 'play');
}

for (let i = 0; i < 3; i += 1) {
  const heart = document.createElement('div');
  heart.className = 'heart';
  el.hearts.appendChild(heart);
}

function toast(text) {
  state.message = text;
  state.messageTimer = 2.4;
  el.toast.textContent = text;
  el.toast.classList.add('show');
}

function hurtFlash() {
  el.damage.style.opacity = '1';
  window.setTimeout(() => { el.damage.style.opacity = '0'; }, 140);
}

function flash() {
  el.flash.style.opacity = '0.55';
  window.setTimeout(() => { el.flash.style.opacity = '0'; }, 60);
}

function showScreen(name) {
  for (const id of ['title', 'pause', 'over', 'won']) {
    document.getElementById(id).classList.toggle('hidden', id !== name);
  }
  hud.classList.toggle('hidden', name !== null);
}

function refreshCraft() {
  const wood = countOf(WOOD);
  el.craftFoot.textContent = `You carry ${wood} amberwood, ${state.crystals} crystal.`;
  el.recipeWood.classList.toggle('ready', wood >= 3);
  el.recipeCrystal.classList.toggle('ready', state.crystals >= 3 && wood >= 2);
}

function craft(which) {
  if (which === 0) {
    if (state.pickaxe >= 1) { toast('You already carry that pickaxe'); return; }
    if (countOf(WOOD) < 3) { toast('Need 3 amberwood'); return; }
    spend(WOOD, 3);
    state.pickaxe = Math.max(state.pickaxe, 1);
    toast('Forged an amberwood pickaxe');
  } else {
    if (state.pickaxe >= 2) { toast('You already carry that pickaxe'); return; }
    if (state.crystals < 3 || countOf(WOOD) < 2) { toast('Need 3 crystal + 2 amberwood'); return; }
    state.crystals -= 3;
    spend(WOOD, 2);
    state.pickaxe = 2;
    toast('Forged a gravity crystal pickaxe');
  }
  soundCraft();
  refreshCraft();
  updateHud();
}

// ---------------------------------------------------------------- particles

const MAX_PARTICLES = 420;
const particlePositions = new Float32Array(MAX_PARTICLES * 3);
const particleColours = new Float32Array(MAX_PARTICLES * 3);
const particleGeometry = new THREE.BufferGeometry();
particleGeometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
particleGeometry.setAttribute('color', new THREE.BufferAttribute(particleColours, 3));
particleGeometry.setDrawRange(0, 0);
const particlePoints = new THREE.Points(particleGeometry, new THREE.PointsMaterial({
  size: 0.16, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true,
}));
particlePoints.frustumCulled = false;
scene.add(particlePoints);
const particles = [];

function burst(x, y, z, hex, count, speed) {
  const colour = new THREE.Color(hex);
  for (let i = 0; i < count; i += 1) {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push({
      x, y, z,
      vx: (Math.random() - 0.5) * speed,
      vy: (Math.random() - 0.3) * speed * 0.9,
      vz: (Math.random() - 0.5) * speed,
      life: 0.5 + Math.random() * 0.6,
      maxLife: 1.1,
      r: colour.r, g: colour.g, b: colour.b,
    });
  }
}

function updateParticles(dt) {
  let count = 0;
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.vy -= 9 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    if (count < MAX_PARTICLES) {
      particlePositions[count * 3] = p.x;
      particlePositions[count * 3 + 1] = p.y;
      particlePositions[count * 3 + 2] = p.z;
      const fade = Math.max(0, Math.min(1, p.life / 0.5));
      particleColours[count * 3] = p.r * fade;
      particleColours[count * 3 + 1] = p.g * fade;
      particleColours[count * 3 + 2] = p.b * fade;
      count += 1;
    }
  }
  particleGeometry.setDrawRange(0, count);
  particleGeometry.attributes.position.needsUpdate = true;
  particleGeometry.attributes.color.needsUpdate = true;
}

// ---------------------------------------------------------------- overlays: target, cracks

const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)),
  new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.85 }),
);
highlight.visible = false;
scene.add(highlight);

function crackTexture(stage) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(16, 12, 20, 0.72)';
  g.lineWidth = 1.1;
  g.lineCap = 'round';
  const rng = makeRng(7788);
  const rays = 3 + stage * 2;
  for (let i = 0; i < rays; i += 1) {
    const angle = (i / rays) * Math.PI * 2 + rng() * 0.9;
    const reach = 8 + rng() * (10 + stage * 10);
    g.beginPath();
    g.moveTo(32 + Math.cos(angle) * 2, 32 + Math.sin(angle) * 2);
    for (let seg = 1; seg <= 3; seg += 1) {
      const jitter = (rng() - 0.5) * 0.7;
      g.lineTo(
        32 + Math.cos(angle + jitter) * (reach * seg) / 3,
        32 + Math.sin(angle + jitter) * (reach * seg) / 3,
      );
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const crackTextures = [crackTexture(0), crackTexture(1), crackTexture(2)];
const crackMesh = new THREE.Mesh(
  new THREE.BoxGeometry(1.012, 1.012, 1.012),
  new THREE.MeshBasicMaterial({ map: crackTextures[0], transparent: true, depthWrite: false, toneMapped: false }),
);
crackMesh.visible = false;
crackMesh.material.polygonOffset = true;
crackMesh.material.polygonOffsetFactor = -2;
scene.add(crackMesh);

let lastCrackStage = -1;
function updateOverlays() {
  if (!shotMode) {
    const target = state.mode === 'play' ? currentTarget() : null;
    if (target) {
      highlight.visible = true;
      highlight.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
    } else {
      highlight.visible = false;
    }
  }

  const mining = state.mining;
  const id = mining.x >= 0 ? blockAt(mining.x, mining.y, mining.z) : AIR;
  if (mining.x >= 0 && id !== AIR && BLOCKS[id].hardness !== Infinity) {
    const total = BLOCKS[id].hardness / pickaxeMultiplier(id);
    const fraction = Math.min(0.999, mining.progress / total);
    const stage = Math.min(2, Math.floor(fraction * 3));
    crackMesh.visible = true;
    crackMesh.position.set(mining.x + 0.5, mining.y + 0.5, mining.z + 0.5);
    if (stage !== lastCrackStage) {
      crackMesh.material.map = crackTextures[stage];
      crackMesh.material.needsUpdate = true;
      lastCrackStage = stage;
    }
  } else {
    crackMesh.visible = false;
    lastCrackStage = -1;
  }
}

// ---------------------------------------------------------------- input

const keys = new Set();
let jumpQueued = false;

// Ask for pointer lock without turning a refusal into an uncaught error: the browser rejects this
// when the document is not active (an unfocused window, or a headless run), and the run goes on.
function lockPointer() {
  if (document.pointerLockElement) return;
  const request = canvas.requestPointerLock();
  if (request && typeof request.catch === 'function') request.catch(() => {});
}

function setMode(next) {
  if (state.mode === 'won' || state.mode === 'over') {
    if (next !== 'reset') return;
  }
  if (next === 'play') {
    state.mode = 'play';
    showScreen(null);
    ensureAudio();
    lockPointer();
  } else if (next === 'paused') {
    state.mode = 'paused';
    showScreen('pause');
    if (document.pointerLockElement) document.exitPointerLock();
  }
}

function resetRun() {
  seedValue = Math.floor(Math.random() * 4294967296);
  startWorld(seedValue);
  state.mode = 'play';
  state.time = 0;
  state.hp = 100;
  state.lives = 3;
  state.crystals = 0;
  state.shards = 0;
  state.blocksMined = 0;
  state.blocksPlaced = 0;
  state.pickaxe = 0;
  state.inverted = false;
  gSign = -1;
  flipMix = 0;
  state.flipTimer = FLIP_PERIOD;
  state.warning = false;
  state.mining.progress = 0;
  state.craftOpen = false;
  el.craft.classList.add('hidden');
  hotbar.splice(0, 9,
    { id: DIRT, count: 10 }, { id: STONE, count: 8 }, { id: WOOD, count: 6 },
    { id: SAND, count: 6 }, { id: LEAVES, count: 6 }, { id: GRASS, count: 4 },
    { id: AIR, count: 0 }, { id: AIR, count: 0 }, { id: AIR, count: 0 },
  );
  selectedSlot = 0;
  renderHotbar();
  showScreen(null);
  ensureAudio();
  updateHud();
  lockPointer();
}

canvas.addEventListener('mousedown', (event) => {
  if (state.mode !== 'play') return;
  if (document.pointerLockElement !== canvas) {
    lockPointer();
    return;
  }
  if (event.button === 0) mouse.left = true;
  if (event.button === 2) {
    mouse.right = true;
    placeBlock();
  }
});

window.addEventListener('mouseup', (event) => {
  if (event.button === 0) mouse.left = false;
  if (event.button === 2) mouse.right = false;
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  if (state.mode !== 'play') return;
  const sensitivity = 0.0022;
  // Mouse-look follows the screen, never the world. Upright, the camera's up is +Y and a rightward
  // pointer has to increase yaw; inverted, the camera is rolled a half turn, screen-right is world
  // -X, and the same pointer has to decrease yaw. Without the -gSign factor the horizontal axis
  // reverses every time the sky turns over, so aiming left would swing the view right.
  player.yaw += event.movementX * sensitivity * -gSign;
  player.pitch = THREE.MathUtils.clamp(player.pitch - event.movementY * sensitivity, -1.53, 1.53);
});

document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && state.mode === 'play') {
    state.mode = 'paused';
    showScreen('pause');
    mouse.left = false;
    mouse.right = false;
  }
});

document.addEventListener('keydown', (event) => {
  if (event.code === 'F5' || event.code === 'F12') return;
  if (state.mode === 'play' || state.mode === 'paused') keys.add(event.code);

  if (event.repeat) {
    if (event.code === 'Space' && state.mode === 'play') jumpQueued = true;
    return;
  }

  if (event.code === 'Digit1' || event.code === 'Digit2') {
    if (state.craftOpen) { craft(event.code === 'Digit1' ? 0 : 1); return; }
  }

  if (event.code.startsWith('Digit') && state.mode === 'play') {
    const slot = Number(event.code.slice(5)) - 1;
    if (slot >= 0 && slot < 9) {
      selectedSlot = slot;
      renderHotbar();
    }
  }

  if (event.code === 'Space' && state.mode === 'play') {
    jumpQueued = true;
    event.preventDefault();
  }

  if (event.code === 'KeyC' && state.mode === 'play') {
    state.craftOpen = !state.craftOpen;
    el.craft.classList.toggle('hidden', !state.craftOpen);
    refreshCraft();
    mouse.left = false;
  }

  if (event.code === 'KeyF' && state.mode === 'play') {
    if (state.shards > 0) {
      state.shards -= 1;
      flipGravity(true);
      toast('You pull the sky over');
    } else {
      toast('No shards — mine crystal ore');
    }
    updateHud();
  }

  if (event.code === 'KeyR') {
    if (state.mode === 'over' || state.mode === 'won' || event.shiftKey) {
      resetRun();
      return;
    }
  }

  if (event.code === 'Escape') {
    if (state.craftOpen) {
      state.craftOpen = false;
      el.craft.classList.add('hidden');
    } else if (state.mode === 'play') {
      setMode('paused');
    }
  }

  if (state.mode === 'paused' && (event.code === 'Enter' || event.code === 'Space')) setMode('play');
});

document.addEventListener('keyup', (event) => {
  keys.delete(event.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  mouse.left = false;
  mouse.right = false;
});

document.getElementById('playBtn').addEventListener('click', () => {
  ensureAudio();
  setMode('play');
});

document.getElementById('resumeBtn').addEventListener('click', () => {
  setMode('play');
});

document.getElementById('pause').addEventListener('click', (event) => {
  if (event.target.id === 'pause') setMode('play');
});

// ---------------------------------------------------------------- camera & render

let shotView = null;
let shotMode = false;

function updateCamera(elapsed) {
  if (shotView) {
    camera.up.set(shotView.up[0], shotView.up[1], shotView.up[2]);
    camera.position.set(shotView.pos[0], shotView.pos[1], shotView.pos[2]);
    camera.lookAt(shotView.look[0], shotView.look[1], shotView.look[2]);
    return;
  }

  const eye = eyePosition();
  const shake = state.shake > 0 ? state.shake * 0.09 : 0;
  camera.position.set(
    eye.x + (Math.random() - 0.5) * shake,
    eye.y + (Math.random() - 0.5) * shake,
    eye.z + (Math.random() - 0.5) * shake,
  );
  camera.up.copy(bodyUp());
  const dir = lookDirection();
  camera.lookAt(camera.position.x + dir.x, camera.position.y + dir.y, camera.position.z + dir.z);
}

function updateSkyOrbit(dt) {
  skyOrbit += dt * SKY_ORBIT_SPEED;
  const sunRing = Math.cos(SUN_ELEVATION);
  const moonRing = Math.cos(MOON_ELEVATION);
  const moonAngle = skyOrbit + Math.PI;

  skyUniforms.sunDir.value.set(
    Math.cos(skyOrbit) * sunRing,
    Math.sin(SUN_ELEVATION),
    -Math.sin(skyOrbit) * sunRing,
  );
  sunSprite.position.copy(skyUniforms.sunDir.value).multiplyScalar(330);
  moonSprite.position.set(
    Math.cos(moonAngle) * moonRing,
    Math.sin(MOON_ELEVATION),
    -Math.sin(moonAngle) * moonRing,
  ).multiplyScalar(330);
}

function updateSky(dt) {
  updateSkyOrbit(dt);

  const target = state.inverted ? 1 : 0;
  flipMix += THREE.MathUtils.clamp(target - flipMix, -dt * 2.4, dt * 2.4);

  skyUniforms.topColor.value.copy(zenith).lerp(new THREE.Color(0x241046), flipMix);
  skyUniforms.horizonColor.value.copy(horizon).lerp(new THREE.Color(0x8a4fc0), flipMix);
  skyUniforms.groundColor.value.copy(underSky).lerp(new THREE.Color(0x2a1148), flipMix);
  skyUniforms.sunColor.value.copy(sunTint).lerp(new THREE.Color(0xd9a8ff), flipMix);

  sunSprite.material.color.copy(new THREE.Color(0xffffff)).lerp(new THREE.Color(0xcdb4ff), flipMix);
  sunSprite.material.opacity = 1 - flipMix * 0.35;
  moonSprite.material.opacity = 0.7 + flipMix * 0.3;

  scene.fog.color.copy(new THREE.Color(0xf0a870)).lerp(new THREE.Color(0x3a1a5c), flipMix);
  hemi.color.copy(new THREE.Color(0xffe3bd)).lerp(new THREE.Color(0xb79bff), flipMix);
  hemi.groundColor.copy(new THREE.Color(0x59607e)).lerp(new THREE.Color(0x6a4a9e), flipMix);
  hemi.intensity = 1.35 + flipMix * 1.1;
  sunLight.intensity = 2.6 - flipMix * 1.7;
  fillLight.intensity = flipMix * 4.6;
  renderer.toneMappingExposure = 1.32 + flipMix * 0.22;

  clouds.rotation.y = 0;
  for (const puff of clouds.children) {
    puff.position.x += dt * 0.55;
    if (puff.position.x > 96) puff.position.x -= 128;
  }
}

function render() {
  renderer.render(scene, camera);
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- world lifecycle

function startWorld(seed) {
  const info = generateWorld(seed);
  crystalsInWorld = info.crystals;

  rebuildAll();

  for (const sprite of crystalGlows) scene.remove(sprite);
  crystalGlows.length = 0;
  for (const light of crystalLights) scene.remove(light);
  crystalLights.length = 0;

  for (const [x, y, z] of info.crystals) {
    // Only ore with an open face gets a halo, and the halo sits just outside that face so the rock
    // it grows out of does not swallow it.
    let glowAt = null;
    if (!solid(x, y - 1, z)) glowAt = [x + 0.5, y - 0.1, z + 0.5];
    else if (!solid(x + 1, y, z)) glowAt = [x + 1.1, y + 0.5, z + 0.5];
    else if (!solid(x, y, z + 1)) glowAt = [x + 0.5, y + 0.5, z + 1.1];
    else if (!solid(x - 1, y, z)) glowAt = [x - 0.1, y + 0.5, z + 0.5];
    else if (!solid(x, y, z - 1)) glowAt = [x + 0.5, y + 0.5, z - 0.1];
    if (!glowAt) continue;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture, color: 0x7ff8f0, blending: THREE.AdditiveBlending,
      depthWrite: false, transparent: true, opacity: 0.8, toneMapped: false,
    }));
    sprite.position.set(glowAt[0], glowAt[1], glowAt[2]);
    sprite.scale.set(4.0, 4.0, 1);
    scene.add(sprite);
    crystalGlows.push(sprite);
  }

  // A handful of real lights so the ore spills cyan across the rock around it.
  const picks = [
    [ISLANDS[0].cx, ISLANDS[0].top - 6, ISLANDS[0].cz],
    [ISLANDS[1].cx, ISLANDS[1].top - 5, ISLANDS[1].cz],
    [ISLANDS[2].cx, ISLANDS[2].top - 4, ISLANDS[2].cz],
  ];
  for (const [x, y, z] of picks) {
    const light = new THREE.PointLight(0x63f2ea, 2.4, 16, 2);
    light.position.set(x, y, z);
    scene.add(light);
    crystalLights.push(light);
  }

  spawnWisps();

  const topY = info.islandTops[0] || 34;
  state.spawn.set(ISLANDS[0].cx + 0.5, topY + HALF_HEIGHT + 0.02, ISLANDS[0].cz + 0.5);
  state.lastSafe.copy(state.spawn);
  player.pos.copy(state.spawn);
  player.vel.set(0, 0, 0);
  player.yaw = 0.7;
  player.pitch = -0.18;
  player.grounded = true;
  player.fallDistance = 0;
  gSign = -1;
  state.inverted = false;
  state.flipTimer = FLIP_PERIOD;
}

// ---------------------------------------------------------------- main loop

let lastTime = performance.now();
let accumulator = 0;
let elapsed = 0;
let warned = false;
const STEP = 1 / 60;

function stepWorld(dt) {
  elapsed += dt;

  if (state.mode === 'play') {
    state.flipTimer -= dt;
    if (state.flipTimer <= WARN_TIME && state.flipTimer > 0 && !state.warning) {
      state.warning = true;
      soundWarn();
    }
    if (state.flipTimer <= 0) flipGravity(false);

    state.time += dt;
    updatePlayer(dt);
    updateMining(dt);
  }

  if (state.mode === 'play' || state.mode === 'paused') updateWisps(dt, elapsed);

  if (!state.craftOpen && state.mode === 'play' && mouse.right) {
    // holding place repeats at the cooldown
    if (placeCooldown <= 0) placeBlock();
  }

  updateSky(dt);
  updateParticles(dt);

  if (dirtySections.size) {
    let budget = 6;
    for (const key of Array.from(dirtySections)) {
      const sx = key % NSX;
      const sz = Math.floor(key / NSX) % NSZ;
      const sy = Math.floor(key / (NSX * NSZ));
      buildSection(sx, sy, sz);
      dirtySections.delete(key);
      budget -= 1;
      if (budget <= 0) break;
    }
  }

  if (state.messageTimer > 0) {
    state.messageTimer -= dt;
    if (state.messageTimer <= 0) el.toast.classList.remove('show');
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const delta = Math.min((now - lastTime) / 1000, 0.25);
  lastTime = now;
  accumulator += delta;

  let guard = 0;
  while (accumulator >= STEP && guard < 8) {
    stepWorld(STEP);
    accumulator -= STEP;
    guard += 1;
  }

  if (state.mode === 'title') {
    const t = now / 1000;
    shotView = {
      pos: [32 + Math.cos(t * 0.045) * 34, 44, 32 + Math.sin(t * 0.045) * 34 + 14],
      look: [32 - 4, 24, 32 - 10],
      up: [0, 1, 0],
    };
  } else if (shotView) {
    shotView = null;
  }

  updateCamera(now / 1000);
  updateOverlays();
  updateHudValuesThrottled(now);
  render();
}

let lastHud = 0;
function updateHudValuesThrottled(now) {
  if (now - lastHud < 90) return;
  lastHud = now;
  if (state.mode === 'play') updateHud();
}

// ---------------------------------------------------------------- screenshots

// The rim-most ore on the big island's underside, so the shot can frame it against the open sky.
function findRimCrystal() {
  const heart = ISLANDS[0];
  let best = null;
  let bestDistance = -1;
  for (const [x, y, z] of crystalsInWorld) {
    const distance = Math.hypot(x - heart.cx, z - heart.cz);
    if (distance > heart.r) continue;
    if (distance > bestDistance) { bestDistance = distance; best = [x, y, z]; }
  }
  return best;
}

function stageShot(name) {
  state.mode = 'play';
  showScreen(null);
  hud.classList.remove('hidden');
  state.hp = 78;
  state.crystals = 5;
  state.shards = 3;
  state.blocksMined = 26;
  state.blocksPlaced = 9;
  state.time = 138;
  state.pickaxe = 1;
  renderHotbar();
  updateHud();

  if (name === 'title') {
    state.mode = 'title';
    showScreen('title');
    hud.classList.add('hidden');
    document.getElementById('bestScore').textContent = state.bestScore ? String(state.bestScore) : '—';
    // The menu frames the same vista, but with the sun and moon out of the lettering.
    sunSprite.visible = false;
    moonSprite.visible = false;
    shotView = {
      pos: [ISLANDS[0].cx + 2, 34, ISLANDS[0].cz + 68],
      look: [ISLANDS[0].cx - 32, 26, ISLANDS[0].cz],
      up: [0, 1, 0],
    };
    return;
  }

  sunSprite.visible = true;
  moonSprite.visible = true;

  if (name === 'inverted') {
    state.inverted = true;
    gSign = 1;
    flipMix = 1;
    state.flipTimer = 21.4;
    state.crystals = 8;
    state.shards = 4;
    updateHud();
    player.pos.set(ISLANDS[0].cx + 0.5, ISLANDS[0].top - 0.9 - 0.02, ISLANDS[0].cz - 4.5);
    player.grounded = true;
    shotView = {
      pos: [ISLANDS[0].cx + 5.5, ISLANDS[0].top - 9.6, ISLANDS[0].cz + 13.5],
      look: [ISLANDS[0].cx - 1.5, ISLANDS[0].top - 6.4, ISLANDS[0].cz - 2],
      up: [0, -1, 0],
    };
    return;
  }

  if (name === 'cover') {
    shotView = {
      pos: [ISLANDS[0].cx + 2, 34, ISLANDS[0].cz + 68],
      look: [ISLANDS[0].cx, 26, ISLANDS[0].cz],
      up: [0, 1, 0],
    };
    state.crystals = 7;
    updateHud();
    return;
  }

  // mining: stand off the rim of the underside and crack an exposed crystal vein.
  const crystal = findRimCrystal();
  if (crystal) {
    const [x, y, z] = crystal;
    state.inverted = true;
    gSign = 1;
    flipMix = 1;
    state.flipTimer = 33.6;
    player.pos.set(x + 0.5, y - 1.0, z + 0.5);
    state.mining.x = x;
    state.mining.y = y;
    state.mining.z = z;
    state.mining.progress = (BLOCKS[CRYSTAL].hardness / 2) * 0.74;
    state.crystals = 6;
    updateHud();

    const outward = new THREE.Vector3(x - ISLANDS[0].cx, 0, z - ISLANDS[0].cz).normalize();
    const camX = x + 0.5 + outward.x * 6.4;
    const camZ = z + 0.5 + outward.z * 6.4;
    burst(x + 0.5, y + 0.1, z + 0.5, 0x9bfff8, 26, 3.0);
    shotView = { pos: [camX, y - 2.2, camZ], look: [x + 0.5 - outward.x * 1.2, y + 1.2, z + 0.5 - outward.z * 1.2], up: [0, -1, 0] };
    highlight.visible = true;
    highlight.position.set(x + 0.5, y + 0.5, z + 0.5);
  }
}

// A shot keeps painting: the browser composites the drawing buffer it last saw, and a still frame
// stops being presented once it is handed to the compositor.
function runShot(name) {
  shotMode = true;
  stageShot(name);
  let painted = 0;
  function paint() {
    updateCamera(performance.now() / 1000);
    updateSky(1 / 60);
    updateOverlays();
    render();
    painted += 1;
    if (painted === 4) window.__shotReady = true;
    requestAnimationFrame(paint);
  }
  requestAnimationFrame(paint);
}

// ---------------------------------------------------------------- boot

const params = new URLSearchParams(window.location.search);
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
seedValue = Number.isInteger(seedParam) ? seedParam : 20261128;

try {
  state.bestScore = Number.parseInt(window.localStorage.getItem('gravity-isles-best') ?? '0', 10) || 0;
} catch {
  state.bestScore = 0;
}
document.getElementById('bestScore').textContent = state.bestScore ? String(state.bestScore) : '—';

resize();
startWorld(seedValue);
renderHotbar();
updateHud();
showScreen('title');
updateCamera(0);
updateSky(0);
render();

const shot = params.get('shot');
if (shot) {
  hud.classList.remove('hidden');
  runShot(shot);
} else {
  requestAnimationFrame(frame);
}
