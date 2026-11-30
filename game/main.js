// GRAVITY ISLES — a first-person voxel sandbox on one seeded continent, where gravity turns over
// every forty-five seconds. One classic script: no build step, no module loading, no network requests.
//
//   blocks      eleven block kinds (river water included), their hardness and atlas tiles
//   rng         mulberry32 plus stable value noise: one seed, one whole world
//   land        one continuous 112 x 112 continent: rolling hills, flat plains, a grassy skin
//   forest      a single dense wood on the plain, trees you can fell with the axe
//   river       a meandering river cut through the land, sandy banks, a water surface
//   riverlife   seagrass and coral on the bed, voxel cod and salmon swimming in the current
//   skylsles    five big islands hanging above the land, crystal seams on their undersides
//   atlas       the 16 px pixel tiles drawn once, so the world reads as blocks up close
//   mesher      face-culled chunks with baked ambient occlusion, plus a separate water layer
//   sky         blue daylight, one square sun, one square moon, blocky clouds
//   body        the blocky player model, its pickaxe and axe swapping with the hotbar
//   viewmodel   the tool held in the first-person right hand
//   player      first-person movement and collisions, in either gravity
//   tools       nine hotbar slots: pickaxe, axe, and seven pockets of mined blocks
//   mining      a voxel ray, three crack stages, blocks that drop into the hotbar
//   gravity     the 45 s cycle, its 3 s warning, and the shard flip
//   wisps       two drifting hazards per sky isle
//   audio       every sound synthesised with WebAudio
//   hud         title, play, pause, dead, won
//   shots       ?shot=cover|inverted|mining|title stages a screenshot and sets __shotReady

const WX = 112;
const WY = 64;
const WZ = 112;

const AIR = 0;
const GRASS = 1;
const DIRT = 2;
const STONE = 3;
const SAND = 4;
const WOOD = 5;
const LEAVES = 6;
const CRYSTAL = 7;
const UNDER = 8;
const BEDROCK = 9;
const WATER = 10;

// One row of tiles in the atlas, sixteen pixels square each. Water has its own sheet.
const T_GRASS_TOP = 0;
const T_GRASS_SIDE = 1;
const T_DIRT = 2;
const T_STONE = 3;
const T_SAND = 4;
const T_WOOD_SIDE = 5;
const T_WOOD_TOP = 6;
const T_LEAVES = 7;
const T_CRYSTAL = 8;
const T_UNDER = 9;
const T_BEDROCK = 10;

const BLOCKS = {
  [GRASS]: { name: 'Sunmoss turf', hardness: 0.6, swatch: 0x61a437, tiles: { top: T_GRASS_TOP, side: T_GRASS_SIDE, bottom: T_DIRT } },
  [DIRT]: { name: 'Loam', hardness: 0.6, swatch: 0x866042, tiles: { top: T_DIRT, side: T_DIRT, bottom: T_DIRT } },
  [STONE]: { name: 'Ridgestone', hardness: 2.2, swatch: 0x82868c, tiles: { top: T_STONE, side: T_STONE, bottom: T_STONE } },
  [SAND]: { name: 'River sand', hardness: 0.5, swatch: 0xe2d19b, tiles: { top: T_SAND, side: T_SAND, bottom: T_SAND } },
  [WOOD]: { name: 'Amberwood', hardness: 1.4, swatch: 0x926e44, tiles: { top: T_WOOD_TOP, side: T_WOOD_SIDE, bottom: T_WOOD_TOP } },
  [LEAVES]: { name: 'Leaf canopy', hardness: 0.2, swatch: 0x3a7a2d, tiles: { top: T_LEAVES, side: T_LEAVES, bottom: T_LEAVES } },
  [CRYSTAL]: { name: 'Gravity crystal', hardness: 3.2, swatch: 0x50ece8, tiles: { top: T_CRYSTAL, side: T_CRYSTAL, bottom: T_CRYSTAL } },
  [UNDER]: { name: 'Rootstone', hardness: 0.7, swatch: 0x60684a, tiles: { top: T_UNDER, side: T_UNDER, bottom: T_UNDER } },
  [BEDROCK]: { name: 'Anchorbedrock', hardness: Infinity, swatch: 0x4a4a50, tiles: { top: T_BEDROCK, side: T_BEDROCK, bottom: T_BEDROCK } },
  [WATER]: { name: 'River water', hardness: Infinity, swatch: 0x2f7fd0, liquid: true, tiles: { top: T_STONE, side: T_STONE, bottom: T_STONE } },
};

// The underside of a sky isle is stone and root-earth, never a green stripe.
const STONE_MIX = [[DIRT, 25], [STONE, 48]];
const UNDERSIDE_MIX = [[STONE, 48], [UNDER, 25], [BEDROCK, 1]];

const GRAVITY = 26;
const JUMP_SPEED = Math.sqrt(2 * GRAVITY * 1.25);
const WALK_SPEED = 4.3;
const SPRINT_SPEED = 6.5;
const REACH = 5.5;
const FLIP_PERIOD = 45;
const WARN_TIME = 3;
const WIN_CRYSTALS = 12;
const MAX_SHARDS = 5;

// The river: water occupies y 10..13, so its surface sits at y 14, one below the sandy banks.
const RIVER_BED = 9;
const RIVER_TOP = 13;
const RIVER_SURFACE = RIVER_TOP + 1;
const BANK_HEIGHT = 14;
const TAU = Math.PI * 2;

const world = new Uint8Array(WX * WY * WZ);
const cellIndex = (x, y, z) => (y * WZ + z) * WX + x;

function blockAt(x, y, z) {
  if (x < 0 || y < 0 || z < 0 || x >= WX || y >= WY || z >= WZ) return AIR;
  return world[cellIndex(x, y, z)];
}

// Everything that stops a body or hides a face. Water is drawn and swum through, never stood on.
function solid(x, y, z) {
  const id = blockAt(x, y, z);
  return id !== AIR && id !== WATER;
}

function solidAt(x, y, z) {
  return solid(x, y, z);
}

function topSolidY(x, z) {
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  for (let y = WY - 1; y >= 0; y -= 1) {
    if (solid(cx, y, cz)) return y;
  }
  return -1;
}

// ---------------------------------------------------------------- seeded rng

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

function hash2(x, z, salt) {
  let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(z + 2147483647, 2246822519) ^ Math.imul(salt, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise on a lattice, so hills roll instead of stair-stepping one column at a time.
function valueNoise2(x, z, scale, salt) {
  const fx = x / scale;
  const fz = z / scale;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = hash2(x0, z0, salt);
  const b = hash2(x0 + 1, z0, salt);
  const c = hash2(x0, z0 + 1, salt);
  const d = hash2(x0 + 1, z0 + 1, salt);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
}

function fbm2(x, z, salt) {
  return valueNoise2(x, z, 34, salt) * 0.62 + valueNoise2(x, z, 13, salt + 1) * 0.28 + valueNoise2(x, z, 5, salt + 2) * 0.1;
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}
const lerp = (a, b, t) => a + (b - a) * t;

function weightedPick(rng, entries) {
  const total = entries.reduce((sum, entry) => sum + entry[1], 0);
  let roll = rng() * total;
  for (const [id, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return id;
  }
  return entries[entries.length - 1][0];
}

// ---------------------------------------------------------------- the continent

// One river, crossing the whole continent from edge to edge, drifting north and south as it goes.
function riverCenterZ(x) {
  return WZ * 0.5 + Math.sin(x * 0.052) * 15 + Math.sin(x * 0.019 + 1.7) * 8.5;
}

function riverHalfWidth(x) {
  return 3.2 + valueNoise2(x, 3.5, 22, 61) * 2.3;
}

function riverDistance(x, z) {
  return Math.abs(z - riverCenterZ(x));
}

function isPlains(x, z) {
  return valueNoise2(x, z, 26, 41) > 0.54;
}

function naturalHeight(x, z) {
  const base = 12.5 + fbm2(x, z, 11) * 8.5;
  const roll = (valueNoise2(x, z, 12, 29) - 0.5) * 3.6;
  const plains = isPlains(x, z);
  const bump = !plains && valueNoise2(x, z, 8, 83) > 0.8 ? 2 : 0;
  return clamp(Math.round(base + (plains ? roll * 0.22 : roll) + bump), 10, 27);
}

// The land column at x, z: a flat channel for the river, sandy banks in a shallow valley, then hills.
function columnPlan(x, z) {
  const hw = riverHalfWidth(x);
  const d = riverDistance(x, z);
  if (d < hw) return { top: RIVER_BED, water: true, sand: true, hw };
  let h = naturalHeight(x, z);
  const near = d - hw;
  if (near < 18) {
    const t = smoothstep(1 - near / 18);
    h = Math.round(lerp(h, BANK_HEIGHT, t * 0.85));
  }
  if (near < 6) h = Math.max(BANK_HEIGHT, h);
  return { top: Math.min(h, WY - 14), water: false, sand: near < 2.6, hw };
}

function buildLand(rng) {
  for (let z = 0; z < WZ; z += 1) {
    for (let x = 0; x < WX; x += 1) {
      const plan = columnPlan(x, z);
      for (let y = 0; y <= plan.top; y += 1) {
        let id;
        if (y === 0) id = BEDROCK;
        else if (y === plan.top) id = plan.sand ? SAND : GRASS;
        else if (y >= plan.top - 3) id = plan.sand ? SAND : DIRT;
        else id = STONE;
        world[cellIndex(x, y, z)] = id;
      }
      if (plan.water) {
        for (let y = plan.top + 1; y <= RIVER_TOP; y += 1) world[cellIndex(x, y, z)] = WATER;
      }
    }
  }
  // Scatter a little stone through the soil so a dug pit does not read as solid beige.
  for (let attempt = 0; attempt < 260; attempt += 1) {
    const x = 2 + Math.floor(rng() * (WX - 4));
    const z = 2 + Math.floor(rng() * (WZ - 4));
    const h = topSolidY(x, z);
    if (h < 6) continue;
    if (blockAt(x, h, z) !== GRASS) continue;
    const y = h - 1 - Math.floor(rng() * 2);
    if (blockAt(x, y, z) === DIRT) world[cellIndex(x, y, z)] = STONE;
  }
}

// ---------------------------------------------------------------- forest

const FOREST_CX = 36;
const FOREST_CZ = 56;

function forestSpace(x, z) {
  const dx = (x - FOREST_CX) / 25;
  const dz = (z - FOREST_CZ) / 19;
  const wobble = (valueNoise2(x, z, 7, 97) - 0.5) * 0.34;
  return 1 - Math.hypot(dx, dz) + wobble;
}

function edgeClear(x, z, radius) {
  if (x < radius + 1 || z < radius + 1 || x >= WX - radius - 1 || z >= WZ - radius - 1) return false;
  return true;
}

function plantTree(x, z, rng, heightBonus = 0) {
  if (!edgeClear(x, z, 3)) return false;
  const top = topSolidY(x, z);
  if (top < 4 || top > WY - 14) return false;
  if (blockAt(x, top, z) !== GRASS) return false;
  if (solid(x, top + 1, z)) return false;
  for (let ox = -1; ox <= 1; ox += 1) {
    for (let oz = -1; oz <= 1; oz += 1) {
      if (blockAt(x + ox, top, z + oz) !== GRASS) return false;
    }
  }

  const height = 5 + Math.floor(rng() * 3) + heightBonus;
  const crown = top + height;
  for (let i = 1; i <= height; i += 1) world[cellIndex(x, top + i, z)] = WOOD;

  // Three leafy layers: a broad skirt, a middle ring, then the crown.
  for (let ly = -2; ly <= 1; ly += 1) {
    const spread = ly <= -1 ? 2 : 1;
    for (let lz = -spread; lz <= spread; lz += 1) {
      for (let lx = -spread; lx <= spread; lx += 1) {
        if (Math.abs(lx) === spread && Math.abs(lz) === spread) {
          if (rng() < 0.7) continue;
        }
        const xx = x + lx;
        const zz = z + lz;
        const yy = crown + ly;
        if (xx < 1 || zz < 1 || xx >= WX - 1 || zz >= WZ - 1 || yy >= WY - 1) continue;
        if (world[cellIndex(xx, yy, zz)] !== AIR) continue;
        world[cellIndex(xx, yy, zz)] = LEAVES;
      }
    }
  }
  world[cellIndex(x, crown + 1, z)] = LEAVES;
  return true;
}

function plantForest(rng) {
  const placed = [];
  // A jittered grid keeps the wood dense but never lets two trunks merge.
  for (let gz = -20; gz <= 20; gz += 3) {
    for (let gx = -24; gx <= 24; gx += 3) {
      const x = FOREST_CX + gx + Math.round((rng() - 0.5) * 2);
      const z = FOREST_CZ + gz + Math.round((rng() - 0.5) * 2);
      const space = forestSpace(x, z);
      if (space < -0.05) continue;
      if (riverDistance(x, z) < riverHalfWidth(x) + 3.5) continue;
      if (rng() > 0.35 + space * 0.55) continue;
      if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 2.4)) continue;
      if (plantTree(x, z, rng, space > 0.35 ? 1 : 0)) placed.push([x, z]);
    }
  }
  // A handful of lone trees out on the plains, the way a Minecraft plain keeps a few.
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const x = 8 + Math.floor(rng() * (WX - 16));
    const z = 8 + Math.floor(rng() * (WZ - 16));
    if (forestSpace(x, z) > -0.02) continue;
    if (riverDistance(x, z) < riverHalfWidth(x) + 4) continue;
    if (rng() > 0.35) continue;
    if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 4)) continue;
    if (plantTree(x, z, rng)) placed.push([x, z]);
    if (placed.length > 150) break;
  }
  return placed;
}

// ---------------------------------------------------------------- sky isles

const ISLAND_SPOTS = [[56, 56], [28, 32], [86, 30], [30, 86], [86, 88]];

function planSkyIsles(rng) {
  const isles = [];
  for (let i = 0; i < ISLAND_SPOTS.length; i += 1) {
    const [bx, bz] = ISLAND_SPOTS[i];
    let cx = clamp(bx + Math.round((rng() - 0.5) * 6), 20, WX - 20);
    let cz = clamp(bz + Math.round((rng() - 0.5) * 6), 20, WZ - 20);
    let r = 11 + Math.floor(rng() * 5); // 11..15 across the radius: big islands, not pebbles
    for (const other of isles) {
      const gap = Math.hypot(cx - other.cx, cz - other.cz) - r - other.r;
      if (gap < 5) {
        cx = other.cx + (cx - other.cx) * 0.8;
        cz = other.cz + (cz - other.cz) * 0.8;
        r = Math.max(9, r - 2);
      }
    }
    isles.push({
      id: i,
      cx,
      cz,
      r,
      top: 46 + Math.floor(rng() * 8),
      thick: 4 + Math.floor(rng() * 4),
      phase: [rng() * TAU, rng() * TAU, rng() * TAU],
      topY: 0,
      bottomY: 0,
      clusters: [],
    });
  }
  return isles;
}

function buildIsle(isle, rng) {
  const span = Math.ceil(isle.r * 1.06) + 1;
  const phase = isle.phase;
  let lowest = WY;
  for (let dz = -span; dz <= span; dz += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const x = isle.cx + dx;
      const z = isle.cz + dz;
      if (x < 1 || z < 1 || x >= WX - 1 || z >= WZ - 1) continue;

      const angle = Math.atan2(dz, dx);
      const dist = Math.hypot(dx, dz);
      const radius = isle.r * (0.88 + 0.07 * Math.sin(angle * 3 + phase[0]) + 0.05 * Math.sin(angle * 5 + phase[1]));
      if (dist > radius) continue;

      const edge = Math.min(1, dist / radius);
      const hill = Math.round((valueNoise2(x, z, 5.5, 21) - 0.5) * 3.2 * (1 - edge * 0.5));
      const top = Math.min(WY - 7, isle.top - Math.round(edge * edge * 2.6) + hill);
      const thickness = 2 + Math.round(Math.pow(1 - edge, 1.25) * (isle.thick + 4));
      const bottom = Math.max(2, top - thickness + 1);
      lowest = Math.min(lowest, bottom);
      const sandy = valueNoise2(x, z, 3.2, 71) > 0.78;

      for (let y = bottom; y <= top; y += 1) {
        const depth = top - y;
        let id;
        if (depth === 0) id = sandy ? SAND : GRASS;
        else if (depth >= thickness - 2) id = weightedPick(rng, UNDERSIDE_MIX);
        else if (depth <= 2) id = weightedPick(rng, STONE_MIX) === STONE && rng() < 0.35 ? STONE : DIRT;
        else id = weightedPick(rng, STONE_MIX);
        world[cellIndex(x, y, z)] = id;
      }
    }
  }
  isle.bottomY = lowest;
}

// Ore lives only on the open underside of an isle, three to five blocks to a cluster, so a seam
// reads as a seam from across the continent instead of a sprinkle of single dots.
function seedClusters(isle, rng, crystals) {
  const shells = [];
  const span = Math.ceil(isle.r * 1.06) + 1;
  for (let dz = -span; dz <= span; dz += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const x = isle.cx + dx;
      const z = isle.cz + dz;
      if (x < 1 || z < 1 || x >= WX - 1 || z >= WZ - 1) continue;
      if (Math.hypot(dx, dz) > isle.r + 2) continue;
      for (let y = 2; y < WY - 1; y += 1) {
        const id = blockAt(x, y, z);
        if (id === AIR || id === BEDROCK || id === CRYSTAL) continue;
        if (blockAt(x, y - 1, z) !== AIR) continue;
        shells.push([x, y, z]);
        break;
      }
    }
  }
  if (!shells.length) return;

  const indexOf = new Map();
  shells.forEach(([x, y, z], i) => indexOf.set(`${x},${y},${z}`, i));

  const used = new Set();
  const seeds = [];
  const clusters = 3;
  for (let c = 0; c < clusters; c += 1) {
    let start = -1;
    for (let attempt = 0; attempt < 200 && start < 0; attempt += 1) {
      const candidate = Math.floor(rng() * shells.length);
      if (used.has(candidate)) continue;
      const x = shells[candidate][0];
      const z = shells[candidate][2];
      if (seeds.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 4.5)) continue;
      start = candidate;
    }
    if (start < 0) break;
    seeds.push([shells[start][0], shells[start][2]]);

    const target = 3 + Math.floor(rng() * 3); // three to five blocks
    const cluster = [start];
    used.add(start);
    for (let step = 1; step < target; step += 1) {
      const from = shells[cluster[Math.floor(rng() * cluster.length)]];
      const options = [];
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const idx = indexOf.get(`${from[0] + ox},${from[1]},${from[2] + oz}`);
        if (idx !== undefined && !used.has(idx)) options.push(idx);
      }
      if (!options.length) break;
      const pick = options[Math.floor(rng() * options.length)];
      used.add(pick);
      cluster.push(pick);
    }

    let sumX = 0;
    let sumZ = 0;
    let lowY = Infinity;
    for (const idx of cluster) {
      const [x, y, z] = shells[idx];
      world[cellIndex(x, y, z)] = CRYSTAL;
      crystals.push([x, y, z]);
      sumX += x;
      sumZ += z;
      lowY = Math.min(lowY, y);
    }
    isle.clusters.push({ x: sumX / cluster.length + 0.5, z: sumZ / cluster.length + 0.5, y: lowY });
  }
}

// ---------------------------------------------------------------- world generation

function findSpawn() {
  // East of the wood, on the plain above the river: the first view is water, trees and open sky.
  const cx = 72;
  const cz = 58;
  for (let ring = 0; ring < 44; ring += 1) {
    for (let dz = -ring; dz <= ring; dz += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const x = cx + dx;
        const z = cz + dz;
        if (x < 8 || z < 8 || x >= WX - 8 || z >= WZ - 8) continue;
        const plan = columnPlan(x, z);
        if (plan.water) continue;
        if (riverDistance(x, z) < riverHalfWidth(x) + 5) continue;
        const top = plan.top;
        if (top < 5) continue;
        if (blockAt(x, top, z) !== GRASS) continue;
        if (solid(x, top + 1, z)) continue;
        return { x: x + 0.5, z: z + 0.5, top };
      }
    }
  }
  return { x: WX / 2 + 0.5, z: WZ / 2 + 0.5, top: Math.max(4, columnPlan(WX / 2, WZ / 2).top) };
}

function generateWorld(seed) {
  world.fill(AIR);
  const rng = makeRng(seed);

  buildLand(rng);
  const forest = plantForest(rng);
  const isles = planSkyIsles(rng);
  const crystals = [];

  for (const isle of isles) buildIsle(isle, rng);
  for (const isle of isles) seedClusters(isle, rng, crystals);

  for (const isle of isles) {
    let surface = isle.top;
    for (let y = WY - 1; y >= 0; y -= 1) {
      if (blockAt(isle.cx, y, isle.cz) !== AIR) { surface = y; break; }
    }
    isle.topY = surface + 1;
  }

  const spawn = findSpawn();
  const river = { x: FOREST_CX, z: riverCenterZ(FOREST_CX), hw: riverHalfWidth(FOREST_CX) };
  return { isles, crystals, spawn, forest: { cx: FOREST_CX, cz: FOREST_CZ, trees: forest }, river };
}

// ---------------------------------------------------------------- atlas

const TILE_PX = 16;
const ATLAS_COLUMNS = 16;

function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_PX * ATLAS_COLUMNS;
  canvas.height = TILE_PX;
  const g = canvas.getContext('2d');
  const clampByte = (n) => Math.max(0, Math.min(255, Math.round(n)));
  const shade = (colour, factor) => [colour[0] * factor, colour[1] * factor, colour[2] * factor];

  const paint = (tile, colourAt) => {
    const rng = makeRng(9001 + tile * 7919);
    const ox = tile * TILE_PX;
    for (let y = 0; y < TILE_PX; y += 1) {
      for (let x = 0; x < TILE_PX; x += 1) {
        const [r, gr, b] = colourAt(x, y, rng());
        g.fillStyle = `rgb(${clampByte(r)},${clampByte(gr)},${clampByte(b)})`;
        g.fillRect(ox + x, y, 1, 1);
      }
    }
  };

  paint(T_GRASS_TOP, (x, y, roll) => shade([97, 163, 54], roll < 0.22 ? 0.86 : roll > 0.84 ? 1.1 : 1));

  paint(T_GRASS_SIDE, (x, y, roll) => {
    const fringe = 3 + ((x * 5 + ((x * 11) % 3)) % 3);
    if (y < fringe) return shade([97, 163, 54], roll < 0.25 ? 0.88 : 1.05);
    return shade([134, 96, 66], roll < 0.25 ? 0.85 : roll > 0.88 ? 1.12 : 1);
  });

  paint(T_DIRT, (x, y, roll) => {
    if (roll < 0.1) return shade([110, 77, 50], 1.02);
    return shade([134, 96, 66], roll < 0.3 ? 0.86 : roll > 0.9 ? 1.12 : 1);
  });

  paint(T_STONE, (x, y, roll) => {
    const blob = hash2(Math.floor(x / 3), Math.floor(y / 3), 5) > 0.72;
    return shade(blob ? [112, 116, 122] : [130, 134, 140], roll < 0.2 ? 0.9 : roll > 0.86 ? 1.1 : 1);
  });

  paint(T_SAND, (x, y, roll) => shade([226, 209, 155], roll < 0.18 ? 0.89 : roll > 0.9 ? 1.06 : 1));

  paint(T_WOOD_SIDE, (x, y, roll) => {
    const stripe = (x + (y % 4)) % 5 < 2;
    return shade(stripe ? [88, 62, 36] : [111, 80, 47], roll < 0.2 ? 0.9 : 1);
  });

  paint(T_WOOD_TOP, (x, y, roll) => {
    const ring = Math.sin(Math.hypot(x - 7.5, y - 7.5) * 1.7) > 0 ? 1.1 : 0.92;
    return shade([146, 112, 68], ring * (roll < 0.18 ? 0.94 : 1));
  });

  paint(T_LEAVES, (x, y, roll) => {
    if (roll < 0.24) return shade([36, 84, 28], 1.05);
    return shade([58, 122, 45], roll > 0.9 ? 1.16 : 1);
  });

  paint(T_CRYSTAL, (x, y, roll) => {
    if ((x + y) % 7 === 0 || (x * 3 + y) % 11 === 0) return [206, 255, 253];
    return shade([80, 236, 232], roll < 0.28 ? 1.14 : roll > 0.9 ? 0.9 : 1);
  });

  paint(T_UNDER, (x, y, roll) => {
    const root = hash2(x, Math.floor(y / 2), 9) > 0.82;
    return shade(root ? [70, 78, 54] : [96, 104, 74], roll < 0.2 ? 0.9 : roll > 0.9 ? 1.1 : 1);
  });

  paint(T_BEDROCK, (x, y, roll) => {
    const blob = hash2(Math.floor(x / 4), Math.floor(y / 4), 13) > 0.5;
    return shade(blob ? [58, 58, 64] : [88, 88, 94], roll < 0.2 ? 0.92 : 1);
  });

  return canvas;
}

const atlasCanvas = makeAtlas();
const atlasTexture = new THREE.CanvasTexture(atlasCanvas);
atlasTexture.magFilter = THREE.NearestFilter;
atlasTexture.minFilter = THREE.NearestMipmapLinearFilter;
atlasTexture.colorSpace = THREE.SRGBColorSpace;
atlasTexture.anisotropy = 4;

// A small rolling-water sheet, scrolled along the river so the surface never looks frozen.
function makeWaterTexture() {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  g.fillStyle = '#2e79b8';
  g.fillRect(0, 0, size, size);
  const rng = makeRng(4242);
  for (let i = 0; i < 90; i += 1) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const light = rng() > 0.45;
    g.fillStyle = light ? 'rgba(150, 215, 250, 0.35)' : 'rgba(20, 70, 120, 0.35)';
    g.fillRect(x, y, 2 + Math.floor(rng() * 3), 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

const waterTexture = makeWaterTexture();
const waterMaterial = new THREE.MeshLambertMaterial({
  map: waterTexture,
  color: 0x8fc9f0,
  transparent: true,
  opacity: 0.66,
  depthWrite: false,
  side: THREE.DoubleSide,
  vertexColors: true,
});

// ---------------------------------------------------------------- meshing

const SX = 16;
const SY = 16;
const SZ = 16;
const NSX = WX / SX;
const NSY = WY / SY;
const NSZ = WZ / SZ;
const sectionKey = (sx, sy, sz) => (sy * NSZ + sz) * NSX + sx;

const FACES = [
  { n: [1, 0, 0], o: [1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.86, pick: 'side' },
  { n: [-1, 0, 0], o: [0, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.78, pick: 'side' },
  { n: [0, 1, 0], o: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 1.0, pick: 'top' },
  { n: [0, -1, 0], o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 0.62, pick: 'bottom' },
  { n: [0, 0, 1], o: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], shade: 0.72, pick: 'side' },
  { n: [0, 0, -1], o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], shade: 0.66, pick: 'side' },
];

const AO_LEVELS = [0.5, 0.67, 0.84, 1.0];

// Winding must run counter-clockwise seen from outside, or a face's normal points into the rock.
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

const sections = new Map();
const dirtySections = new Set();

const blockMaterial = new THREE.MeshLambertMaterial({ map: atlasTexture, vertexColors: true });
const crystalMaterial = new THREE.MeshBasicMaterial({ map: atlasTexture, vertexColors: true, toneMapped: false });

function buildSection(sx, sy, sz) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const colours = [];
  const glowPositions = [];
  const glowNormals = [];
  const glowUvs = [];
  const glowColours = [];
  const waterPositions = [];
  const waterNormals = [];
  const waterUvs = [];
  const waterColours = [];

  const x0 = sx * SX;
  const y0 = sy * SY;
  const z0 = sz * SZ;

  for (let y = y0; y < y0 + SY; y += 1) {
    for (let z = z0; z < z0 + SZ; z += 1) {
      for (let x = x0; x < x0 + SX; x += 1) {
        const id = world[cellIndex(x, y, z)];
        if (id === AIR) continue;

        if (id === WATER) {
          for (let f = 0; f < 6; f += 1) {
            const face = FACES[f];
            const neighbour = blockAt(x + face.n[0], y + face.n[1], z + face.n[2]);
            if (neighbour === WATER || (neighbour !== AIR && neighbour !== WATER)) continue;

            const quad = [];
            for (let corner = 0; corner < 4; corner += 1) {
              const i = corner === 1 || corner === 2 ? 1 : 0;
              const j = corner >= 2 ? 1 : 0;
              const px = x + face.o[0] + face.u[0] * i + face.v[0] * j;
              const py = y + face.o[1] + face.u[1] * i + face.v[1] * j;
              const pz = z + face.o[2] + face.u[2] * i + face.v[2] * j;
              const tu = face.n[1] === 0 ? (px + pz) * 0.22 : px * 0.22;
              const tv = face.n[1] === 0 ? py * 0.22 : pz * 0.22;
              quad.push([px, py, pz, face.shade * 0.98, tu, tv]);
            }
            for (const index of face.winding) {
              const [px, py, pz, light, tu, tv] = quad[index];
              waterPositions.push(px, py, pz);
              waterNormals.push(face.n[0], face.n[1], face.n[2]);
              waterUvs.push(tu, tv);
              waterColours.push(light, light, light);
            }
          }
          continue;
        }

        const glow = id === CRYSTAL;

        for (let f = 0; f < 6; f += 1) {
          const face = FACES[f];
          if (solid(x + face.n[0], y + face.n[1], z + face.n[2])) continue;

          const tile = BLOCKS[id].tiles[face.pick];
          const u0 = (tile + 0.035) / ATLAS_COLUMNS;
          const uSpan = 0.93 / ATLAS_COLUMNS;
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

            quad.push([px, py, pz, ao * face.shade, u0 + i * uSpan, 0.035 + j * 0.93]);
          }

          for (const index of face.winding) {
            const [px, py, pz, light, tu, tv] = quad[index];
            if (glow) {
              glowPositions.push(px, py, pz);
              glowNormals.push(face.n[0], face.n[1], face.n[2]);
              glowUvs.push(tu, tv);
              glowColours.push(light * 1.25, light * 1.25, light * 1.25);
            } else {
              positions.push(px, py, pz);
              normals.push(face.n[0], face.n[1], face.n[2]);
              uvs.push(tu, tv);
              colours.push(light, light, light);
            }
          }
        }
      }
    }
  }

  const key = sectionKey(sx, sy, sz);
  const existing = sections.get(key);
  if (existing) removeSection(key, existing);

  const record = { solid: null, glow: null, water: null };

  if (positions.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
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
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(glowUvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(glowColours, 3));
    const mesh = new THREE.Mesh(geometry, crystalMaterial);
    mesh.matrixAutoUpdate = false;
    record.glow = mesh;
    scene.add(mesh);
  }

  if (waterPositions.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(waterPositions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(waterNormals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(waterUvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(waterColours, 3));
    const mesh = new THREE.Mesh(geometry, waterMaterial);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 2;
    record.water = mesh;
    scene.add(mesh);
  }

  sections.set(key, record);
}

function removeSection(key, record) {
  for (const mesh of [record.solid, record.glow, record.water]) {
    if (!mesh) continue;
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  sections.delete(key);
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
  for (const [key, record] of Array.from(sections.entries())) removeSection(key, record);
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
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const DAY_FOG = new THREE.Color(0xcbe8fb);
scene.fog = new THREE.Fog(DAY_FOG.clone(), 160, 460);

const camera = new THREE.PerspectiveCamera(74, 1, 0.08, 900);
camera.rotation.order = 'YXZ';
scene.add(camera);

const DAY = { zenith: new THREE.Color(0x3a8ee6), horizon: new THREE.Color(0xd6efff), ground: new THREE.Color(0x9cc4d8) };
const DUSK = { zenith: new THREE.Color(0x241046), horizon: new THREE.Color(0x9a5ad8), ground: new THREE.Color(0x30144f) };

const START_SUN_DIR = new THREE.Vector3(0.5, 0.62, -0.6).normalize();
const SUN_ELEVATION = Math.asin(START_SUN_DIR.y);
const MOON_ELEVATION = 0.36;
const SKY_ORBIT_SPEED = 0.0085;
let skyOrbit = Math.atan2(-START_SUN_DIR.z, START_SUN_DIR.x);

const skyUniforms = {
  topColor: { value: DAY.zenith.clone() },
  horizonColor: { value: DAY.horizon.clone() },
  groundColor: { value: DAY.ground.clone() },
  sunColor: { value: new THREE.Color(0xfff6d8) },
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
      vec3 tone = mix(horizonColor, topColor, pow(up, 0.55));
      tone = mix(tone, groundColor, pow(down, 0.45));
      float sun = max(dot(dir, normalize(sunDir)), 0.0);
      tone += sunColor * pow(sun, 12.0) * 0.09;
      gl_FragColor = vec4(tone, 1.0);
    }
  `,
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), skyMaterial);
skyDome.frustumCulled = false;
scene.add(skyDome);

const ambient = new THREE.AmbientLight(0xcfe6f7, 0.55);
scene.add(ambient);

const hemi = new THREE.HemisphereLight(0xd9efff, 0x9aa885, 1.15);
scene.add(hemi);

const sunLight = new THREE.DirectionalLight(0xfff6e0, 2.0);
sunLight.position.set(60, 78, -54);
scene.add(sunLight);

// The inverted world is lit from below: a violet key that only wakes when the sky turns.
const fillLight = new THREE.DirectionalLight(0xd9c2ff, 0);
fillLight.position.set(-35, -85, 25);
scene.add(fillLight);

function squareTexture(inner, outer, border) {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = outer;
  g.fillRect(0, 0, size, size);
  g.fillStyle = border;
  g.fillRect(6, 6, size - 12, size - 12);
  g.fillStyle = inner;
  g.fillRect(11, 11, size - 22, size - 22);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: squareTexture('#fffdf0', '#ffe9a8', '#fff3c4'),
  depthWrite: false,
  transparent: true,
  fog: false,
  toneMapped: false,
}));
sunSprite.scale.set(44, 44, 1);
sunSprite.position.copy(skyUniforms.sunDir.value).multiplyScalar(380);
sunSprite.name = 'sun';
scene.add(sunSprite);

const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: squareTexture('#ffffff', '#dfe8ff', '#eef3ff'),
  depthWrite: false,
  transparent: true,
  fog: false,
  toneMapped: false,
}));
moonSprite.scale.set(26, 26, 1);
moonSprite.name = 'moon';
scene.add(moonSprite);

// Blocky white clouds, one deck above the isles; when the view turns over they are below instead.
const clouds = new THREE.Group();
const cloudMaterial = new THREE.MeshLambertMaterial({
  color: 0xf2f9ff,
  emissive: 0x93b7d6,
  emissiveIntensity: 0.5,
});
const cloudRng = makeRng(9182);
for (let bank = 0; bank < 22; bank += 1) {
  const bx = -40 + cloudRng() * 200;
  const bz = -40 + cloudRng() * 200;
  const by = 60 + cloudRng() * 8;
  const puffs = 5 + Math.floor(cloudRng() * 4);
  for (let i = 0; i < puffs; i += 1) {
    const core = i === 0;
    const width = core ? 7 + cloudRng() * 5 : 3 + cloudRng() * 5;
    const depth = core ? 6 + cloudRng() * 4 : 3 + cloudRng() * 5;
    const height = core ? 2.6 + cloudRng() * 1.4 : 1.6 + cloudRng() * 2.4;
    const puff = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), cloudMaterial);
    const reach = core ? 1.5 : 4.5;
    puff.position.set(
      bx + (cloudRng() - 0.5) * 2 * reach,
      by + (cloudRng() - 0.5) * (core ? 2.4 : 4.2),
      bz + (cloudRng() - 0.5) * 2 * reach,
    );
    puff.rotation.y = cloudRng() * Math.PI;
    clouds.add(puff);
  }
}
scene.add(clouds);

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

const glowTexture = radialTexture('rgba(180, 255, 250, 0.95)', 'rgba(70, 220, 220, 0.35)');
const softTexture = radialTexture('rgba(255, 255, 255, 0.95)', 'rgba(190, 150, 255, 0.4)');
const crystalGlows = [];
const crystalLights = [];

// ---------------------------------------------------------------- river life

const riverLife = new THREE.Group();
scene.add(riverLife);
const fishes = [];

function buildRiverLife(seed) {
  clearRiverLife();
  const rng = makeRng((seed ^ 0x5eed) >>> 0);

  const bladeGeo = new THREE.BoxGeometry(0.07, 1, 0.07);
  bladeGeo.translate(0, 0.5, 0);
  const grassMat = new THREE.MeshLambertMaterial({ color: 0x2f8a44 });
  const blades = [];
  const bladeColours = [];

  const coralGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  const coralMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const coralBoxes = [];
  const coralColours = [];
  const coralPalette = [0xff87ab, 0xffb26b, 0x63e5d6, 0xf2f08a, 0xd08bff];

  for (let x = 3; x < WX - 3; x += 1) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const hw = riverHalfWidth(x);
      const z = Math.round(riverCenterZ(x) + (rng() * 2 - 1) * (hw - 1));
      if (blockAt(x, RIVER_TOP, z) !== WATER) continue;

      if (rng() < 0.55) {
        const clump = 3 + Math.floor(rng() * 3);
        for (let i = 0; i < clump; i += 1) {
          const height = 0.7 + rng() * 1.5;
          const matrix = new THREE.Matrix4();
          matrix.makeTranslation(
            x + 0.5 + (rng() - 0.5) * 0.7,
            RIVER_BED + 1.01,
            z + 0.5 + (rng() - 0.5) * 0.7,
          );
          const scale = new THREE.Matrix4().makeScale(1 + rng() * 0.5, height, 1 + rng() * 0.5);
          const tilt = new THREE.Matrix4().makeRotationZ((rng() - 0.5) * 0.35);
          matrix.multiply(scale).multiply(tilt);
          blades.push(matrix);
          bladeColours.push(new THREE.Color(0.18 + rng() * 0.2, 0.5 + rng() * 0.25, 0.2 + rng() * 0.1));
        }
      }

      if (rng() < 0.22) {
        const pieces = 3 + Math.floor(rng() * 4);
        const colour = new THREE.Color(coralPalette[Math.floor(rng() * coralPalette.length)]);
        for (let i = 0; i < pieces; i += 1) {
          const matrix = new THREE.Matrix4();
          matrix.makeTranslation(
            x + 0.5 + (rng() - 0.5) * 0.75,
            RIVER_BED + 1.08 + rng() * 0.5,
            z + 0.5 + (rng() - 0.5) * 0.75,
          );
          const scale = new THREE.Matrix4().makeScale(0.7 + rng() * 1.1, 0.7 + rng() * 2.2, 0.7 + rng() * 1.1);
          matrix.multiply(scale);
          coralBoxes.push(matrix);
          coralColours.push(colour.clone().multiplyScalar(0.8 + rng() * 0.35));
        }
      }
    }
  }

  const grass = new THREE.InstancedMesh(bladeGeo, grassMat, Math.max(1, blades.length));
  blades.forEach((matrix, i) => {
    grass.setMatrixAt(i, matrix);
    grass.setColorAt(i, bladeColours[i]);
  });
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  grass.count = blades.length;
  grass.frustumCulled = false;
  riverLife.add(grass);

  const coral = new THREE.InstancedMesh(coralGeo, coralMat, Math.max(1, coralBoxes.length));
  coralBoxes.forEach((matrix, i) => {
    coral.setMatrixAt(i, matrix);
    coral.setColorAt(i, coralColours[i]);
  });
  coral.instanceMatrix.needsUpdate = true;
  if (coral.instanceColor) coral.instanceColor.needsUpdate = true;
  coral.count = coralBoxes.length;
  coral.frustumCulled = false;
  riverLife.add(coral);

  // Twenty-four voxel fish: cod are sandy with a pale belly, salmon run rose-pink.
  const fishGeos = {
    body: new THREE.BoxGeometry(0.7, 0.3, 0.26),
    head: new THREE.BoxGeometry(0.22, 0.24, 0.22),
    tail: new THREE.BoxGeometry(0.06, 0.26, 0.3),
    fin: new THREE.BoxGeometry(0.26, 0.05, 0.03),
    eye: new THREE.BoxGeometry(0.03, 0.06, 0.04),
  };
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x14161c });
  const fishMats = {
    cod: {
      body: new THREE.MeshLambertMaterial({ color: 0xc7a06a }),
      belly: new THREE.MeshLambertMaterial({ color: 0xefe0bf }),
      fin: new THREE.MeshLambertMaterial({ color: 0x9c7a45 }),
    },
    salmon: {
      body: new THREE.MeshLambertMaterial({ color: 0xe0735a }),
      belly: new THREE.MeshLambertMaterial({ color: 0xf7c3b1 }),
      fin: new THREE.MeshLambertMaterial({ color: 0xb95340 }),
    },
  };

  for (let i = 0; i < 24; i += 1) {
    const kind = rng() < 0.45 ? 'salmon' : 'cod';
    const mats = fishMats[kind];
    const group = new THREE.Group();
    const body = new THREE.Mesh(fishGeos.body, mats.body);
    body.scale.y = 0.95;
    group.add(body);
    const head = new THREE.Mesh(fishGeos.head, mats.body);
    head.position.x = 0.44;
    group.add(head);
    const belly = new THREE.Mesh(fishGeos.body, mats.belly);
    belly.scale.set(0.92, 0.45, 0.86);
    belly.position.y = -0.1;
    group.add(belly);
    const tail = new THREE.Mesh(fishGeos.tail, mats.fin);
    tail.position.x = -0.42;
    const tailPivot = new THREE.Group();
    tailPivot.position.x = -0.36;
    tail.position.x = -0.06;
    tailPivot.add(tail);
    group.add(tailPivot);
    const fin = new THREE.Mesh(fishGeos.fin, mats.fin);
    fin.position.set(0, 0.18, 0);
    group.add(fin);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(fishGeos.eye, eyeMat);
      eye.position.set(0.5, 0.05, side * 0.1);
      group.add(eye);
    }
    group.scale.setScalar(1.05 + rng() * 0.35);
    group.traverse((node) => { if (node.isMesh) node.frustumCulled = false; });
    riverLife.add(group);

    const homeX = 6 + rng() * (WX - 12);
    const hw = riverHalfWidth(homeX);
    fishes.push({
      group,
      tail: tailPivot,
      homeX,
      offset: (rng() * 2 - 1) * (hw - 1.2),
      range: 1.8 + rng() * 3.4,
      speed: 0.35 + rng() * 0.5,
      phase: rng() * TAU,
      baseY: RIVER_BED + 1.5 + rng() * 2.2,
      bobPhase: rng() * TAU,
    });
  }
}

function clearRiverLife() {
  while (riverLife.children.length) {
    const child = riverLife.children.pop();
    riverLife.remove(child);
    child.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material && node.material !== waterMaterial) node.material.dispose();
    });
  }
  fishes.length = 0;
}

function updateRiverLife(dt, elapsed) {
  waterTexture.offset.x = (elapsed * 0.012) % 1;
  waterTexture.offset.y = Math.sin(elapsed * 0.35) * 0.02;
  for (const fish of fishes) {
    const t = elapsed * fish.speed + fish.phase;
    const x = fish.homeX + Math.sin(t) * fish.range;
    const z = riverCenterZ(x) + fish.offset;
    const dx = Math.cos(t) * fish.range * fish.speed;
    const slope = (riverCenterZ(x + 0.4) - riverCenterZ(x - 0.4)) / 0.8;
    const dz = slope * dx;
    const y = fish.baseY + Math.sin(elapsed * 1.6 + fish.bobPhase) * 0.28;
    fish.group.position.set(x, y, z);
    if (Math.abs(dx) + Math.abs(dz) > 1e-4) fish.group.rotation.y = Math.atan2(-dz, dx);
    fish.tail.rotation.y = Math.sin(elapsed * 9 + fish.phase) * 0.55;
  }
}

// ---------------------------------------------------------------- the player's body

function makePickaxeModel(headColour) {
  const group = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.07), new THREE.MeshLambertMaterial({ color: 0x8a6238 }));
  handle.position.y = 0.28;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.1), new THREE.MeshLambertMaterial({ color: headColour }));
  head.position.y = 0.62;
  const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.13, 0.13), new THREE.MeshLambertMaterial({ color: headColour }));
  tip.position.set(0.22, 0.6, 0);
  const tip2 = tip.clone();
  tip2.position.x = -0.22;
  group.add(handle, head, tip, tip2);
  group.rotation.set(0.5, 0, 0.18);
  group.position.set(0, -0.68, 0.06);
  return group;
}

function makeAxeModel(headColour) {
  const group = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.78, 0.07), new THREE.MeshLambertMaterial({ color: 0x8a6238 }));
  handle.position.y = 0.3;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.3), new THREE.MeshLambertMaterial({ color: headColour }));
  blade.position.set(0.03, 0.62, 0.04);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.06), new THREE.MeshLambertMaterial({ color: 0xd7e2ea }));
  edge.position.set(0.11, 0.62, 0.04);
  group.add(handle, blade, edge);
  group.rotation.set(0.5, 0, 0.18);
  group.position.set(0, -0.68, 0.06);
  return group;
}

function buildBody() {
  const group = new THREE.Group();
  const skin = new THREE.MeshLambertMaterial({ color: 0xd8a173 });
  const tunic = new THREE.MeshLambertMaterial({ color: 0x2f8f86 });
  const trousers = new THREE.MeshLambertMaterial({ color: 0x39414f });
  const hair = new THREE.MeshLambertMaterial({ color: 0x40301f });
  const boot = new THREE.MeshLambertMaterial({ color: 0x2b2620 });

  const part = (w, h, d, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  part(0.24, 0.5, 0.24, trousers, -0.14, 0.5, 0);
  part(0.24, 0.5, 0.24, trousers, 0.14, 0.5, 0);
  part(0.26, 0.18, 0.32, boot, -0.14, 0.09, 0.03);
  part(0.26, 0.18, 0.32, boot, 0.14, 0.09, 0.03);
  part(0.56, 0.62, 0.32, tunic, 0, 1.04, 0);
  part(0.5, 0.5, 0.5, skin, 0, 1.62, 0);
  part(0.54, 0.14, 0.54, hair, 0, 1.86, 0);
  part(0.54, 0.34, 0.14, hair, 0, 1.7, -0.22);
  part(0.08, 0.09, 0.04, hair, -0.12, 1.68, 0.25);
  part(0.08, 0.09, 0.04, hair, 0.12, 1.68, 0.25);

  const arm = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.38, 1.32, 0);
    const limb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 0.2), tunic);
    limb.position.y = -0.28;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.14, 0.19), skin);
    hand.position.y = -0.62;
    pivot.add(limb, hand);
    group.add(pivot);
    return pivot;
  };
  const armLeft = arm(-1);
  const armRight = arm(1);
  armLeft.rotation.x = 0.12;
  armRight.rotation.x = -0.35;

  const pick = makePickaxeModel(0xa9b4bd);
  const axe = makeAxeModel(0xa9b4bd);
  pick.position.set(0, -0.68, 0.06);
  axe.position.set(0, -0.68, 0.06);
  armRight.add(pick, axe);

  group.traverse((node) => {
    if (node.isMesh) node.frustumCulled = false;
  });
  group.visible = false;
  scene.add(group);
  return { group, armRight, pick, axe };
}

const body = buildBody();
const avatar = body.group;

// The first-person tool sits in the camera's own frame, so it stays in the same corner of the
// screen whichever way gravity is pulling.
const viewModel = new THREE.Group();
viewModel.position.set(0.55, -0.72, -0.85);
viewModel.rotation.set(0.06, -0.3, 0.04);
const viewPick = makePickaxeModel(0xa9b4bd);
const viewAxe = makeAxeModel(0xa9b4bd);
const viewBlock = new THREE.Group();
const viewBlockMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.34, 0.34, 0.34),
  new THREE.MeshLambertMaterial({ color: 0x866042 }),
);
viewBlock.add(viewBlockMesh);
for (const held of [viewPick, viewAxe]) {
  held.position.set(0, 0, 0);
  held.rotation.set(0.28, -0.3, 0.5);
  held.scale.setScalar(0.8);
}
viewBlock.scale.setScalar(1);
viewModel.add(viewPick, viewAxe, viewBlock);
camera.add(viewModel);

// ---------------------------------------------------------------- player

const HALF_WIDTH = 0.3;
const HALF_HEIGHT = 0.9;
const PROBE = 0.06;

const player = {
  pos: new THREE.Vector3(56.5, 40, 70.5),
  vel: new THREE.Vector3(),
  yaw: -1.2,
  pitch: -0.1,
  grounded: false,
  fallDistance: 0,
  invulnerable: 0,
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
  pickaxeTier: 1,
  axeTier: 1,
  selected: 0,
  inverted: false,
  flipTimer: FLIP_PERIOD,
  warning: false,
  bestScore: 0,
  seed: 0,
  spawn: new THREE.Vector3(56.5, 40, 70.5),
  message: '',
  messageTimer: 0,
  craftOpen: false,
  mining: { x: -1, y: -1, z: -1, progress: 0 },
  shake: 0,
  swing: 0,
  push: new THREE.Vector3(),
  pushTimer: 0,
};

let gSign = -1; // -1 pulls down (normal), +1 pulls up (inverted)
let flipMix = 0;
let seedValue = 1;
let isles = [];
let crystalsInWorld = [];
let wisps = [];
let forestInfo = { cx: FOREST_CX, cz: FOREST_CZ };

const emptySlot = () => ({ kind: 'block', id: AIR, count: 0 });

function freshHotbar() {
  return [
    { kind: 'tool', tool: 'pickaxe' },
    { kind: 'tool', tool: 'axe' },
    emptySlot(), emptySlot(), emptySlot(), emptySlot(), emptySlot(), emptySlot(), emptySlot(),
  ];
}

let hotbar = freshHotbar();

function selectedSlotData() {
  return hotbar[state.selected];
}

function slotFor(id) {
  for (let i = 2; i < 9; i += 1) {
    if (hotbar[i].id === id && hotbar[i].count > 0) return i;
  }
  for (let i = 2; i < 9; i += 1) {
    if (hotbar[i].id === AIR || hotbar[i].count === 0) return i;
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
  let total = 0;
  for (const slot of hotbar) if (slot.kind === 'block' && slot.id === id) total += slot.count;
  return total;
}

function spend(id, amount) {
  let left = amount;
  for (const slot of hotbar) {
    if (left <= 0) break;
    if (slot.kind !== 'block' || slot.id !== id) continue;
    const used = Math.min(slot.count, left);
    slot.count -= used;
    left -= used;
    if (slot.count === 0) slot.id = AIR;
  }
  renderHotbar();
  return left === 0;
}

function currentTool() {
  const slot = selectedSlotData();
  return slot && slot.kind === 'tool' ? slot.tool : 'hand';
}

function toolMultiplier(id) {
  const tool = currentTool();
  const tier = tool === 'pickaxe' ? state.pickaxeTier : state.axeTier;
  const speed = tier >= 2 ? 4 : 2.2;
  if (id === WOOD && tool === 'axe') return speed;
  if ((id === STONE || id === CRYSTAL || id === UNDER) && tool === 'pickaxe') return speed;
  return 1;
}

// ---------------------------------------------------------------- collision & movement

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
  return new THREE.Vector3(
    Math.sin(player.yaw) * cos,
    -gSign * Math.sin(player.pitch),
    -Math.cos(player.yaw) * cos,
  ).normalize();
}

function inWater(x, y, z) {
  return blockAt(Math.floor(x), Math.floor(y), Math.floor(z)) === WATER;
}

function updatePlayer(dt) {
  const up = bodyUp();
  const forward = new THREE.Vector3(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3().crossVectors(forward, up);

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

  const eye = eyePosition();
  const swimming = inWater(eye.x, eye.y, eye.z);
  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? SPRINT_SPEED : WALK_SPEED) * (swimming ? 0.62 : 1);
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
    player.vel.y = THREE.MathUtils.clamp(player.vel.y, -34, 34);
  } else if (player.vel.y * gSign > 0) {
    player.vel.y = 0;
  }

  const beforeY = player.pos.y;
  moveAxis('x', player.vel.x * dt);
  moveAxis('z', player.vel.z * dt);
  moveAxis('y', player.vel.y * dt);

  if (state.pushTimer > 0) {
    state.pushTimer = Math.max(0, state.pushTimer - dt);
    moveAxis('x', state.push.x * dt);
    moveAxis('z', state.push.z * dt);
    moveAxis('y', state.push.y * dt);
  }

  const landed = !groundedBefore && touchesGround();
  const fell = (player.pos.y - beforeY) * gSign > 0;
  if (fell && !player.grounded) player.fallDistance += Math.abs(player.pos.y - beforeY);

  if (landed) {
    if (player.fallDistance > 4) damagePlayer((player.fallDistance - 4) * 8, 'fall');
    player.fallDistance = 0;
  }
  if (player.grounded) player.fallDistance = 0;

  if (player.pos.y < -12 || player.pos.y > WY + 14) {
    damagePlayer(25, 'void', true);
    if (state.mode === 'play') respawn(false);
  }

  player.invulnerable = Math.max(0, player.invulnerable - dt);
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt);
}

function respawn(dead) {
  player.pos.copy(state.spawn);
  player.vel.set(0, 0, 0);
  player.fallDistance = 0;
  player.grounded = false;
  if (gSign === 1) seatForGravity();
  else player.pos.y += 0.02;
  if (dead) player.invulnerable = 2;
}

// ---------------------------------------------------------------- seating for gravity

function solidAbove(x, z, fromY) {
  for (let y = Math.max(0, fromY); y < WY; y += 1) if (solid(x, y, z)) return y;
  return -1;
}

function solidBelow(x, z, fromY) {
  for (let y = Math.min(WY - 1, fromY); y >= 0; y -= 1) if (solid(x, y, z)) return y;
  return -1;
}

function spanLowColumn(x, y, z) {
  let lo = y;
  while (solid(x, lo - 1, z)) lo -= 1;
  return lo;
}

function spanHighColumn(x, y, z) {
  let hi = y;
  while (solid(x, hi + 1, z)) hi += 1;
  return hi;
}

function nearestIsland(x, z) {
  let best = null;
  let bestDist = Infinity;
  for (const isle of isles) {
    const d = Math.hypot(isle.cx - x, isle.cz - z);
    if (d < bestDist) { bestDist = d; best = isle; }
  }
  return bestDist < 60 ? best : null;
}

// The floor the player now stands on is whichever face of rock gravity pulls toward. When the sky
// turns over, that floor is the underside of a sky isle: be set down under the nearest one.
function seatForGravity() {
  let cx = Math.floor(player.pos.x);
  let cz = Math.floor(player.pos.z);
  let moved = false;

  if (gSign === 1) {
    let y = solidAbove(cx, cz, Math.floor(player.pos.y + HALF_HEIGHT) + 1);
    if (y < 0) {
      const isle = nearestIsland(player.pos.x, player.pos.z);
      if (isle) {
        const dx = player.pos.x - isle.cx;
        const dz = player.pos.z - isle.cz;
        const len = Math.hypot(dx, dz) || 1;
        const maxR = Math.max(2, isle.r - 3);
        const k = Math.min(1, maxR / len);
        player.pos.x = isle.cx + dx * k;
        player.pos.z = isle.cz + dz * k;
        cx = Math.floor(player.pos.x);
        cz = Math.floor(player.pos.z);
        y = solidAbove(cx, cz, Math.floor(player.pos.y + HALF_HEIGHT) + 1);
        if (y < 0) y = solidAbove(cx, cz, 2);
        moved = true;
      }
    }
    if (y >= 0) {
      player.pos.y = spanLowColumn(cx, y, cz) - HALF_HEIGHT - 0.02;
    }
  } else {
    const y = solidBelow(cx, cz, Math.floor(player.pos.y - HALF_HEIGHT) - 1);
    if (y >= 0) player.pos.y = spanHighColumn(cx, y, cz) + 1 + HALF_HEIGHT + 0.02;
  }

  player.vel.set(0, 0, 0);
  player.fallDistance = 0;
  player.grounded = false;
  if (moved) toast('The sky pulls you under an isle');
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

  if (mouse.left) state.swing = Math.min(1, state.swing + dt * 2.6);

  const total = def.hardness / toolMultiplier(id);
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
  burst(x + 0.5, y + 0.5, z + 0.5, BLOCKS[id].swatch, 14, 3.4);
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
  const slot = selectedSlotData();
  if (!slot || slot.kind !== 'block' || slot.id === AIR || slot.count <= 0) return;
  const target = currentTarget();
  if (!target) return;
  const x = target.x + target.nx;
  const y = target.y + target.ny;
  const z = target.z + target.nz;
  if (x < 0 || y < 0 || z < 0 || x >= WX || y >= WY || z >= WZ) return;
  if (solid(x, y, z)) return;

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
  burst(x + 0.5, y + 0.5, z + 0.5, BLOCKS[slot.id] ? BLOCKS[slot.id].swatch : 0x866042, 7, 1.8);
  soundPlace();
  renderHotbar();
  updateHud();
}

// ---------------------------------------------------------------- gravity cycle

function flipGravity(manual) {
  if (state.mode !== 'play') return;

  gSign = -gSign;
  state.inverted = gSign === 1;
  state.flipTimer = FLIP_PERIOD;
  state.warning = false;
  seatForGravity();

  state.pushTimer = 0;
  state.shake = 0.45;
  soundFlip();
  flash();
  updateHud();
}

// ---------------------------------------------------------------- hazards

function spawnWisps() {
  for (const wisp of wisps) scene.remove(wisp.group);
  wisps = [];
  for (const isle of isles) {
    for (let i = 0; i < 2; i += 1) {
      const group = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.34, 1),
        new THREE.MeshBasicMaterial({ color: 0xd8a6ff, toneMapped: false }),
      );
      group.add(core);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: softTexture,
        color: 0xa45cff,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        toneMapped: false,
      }));
      halo.scale.set(2.4, 2.4, 1);
      group.add(halo);
      scene.add(group);
      const radius = isle.r * (0.65 + i * 0.22) + 1.4;
      wisps.push({
        group,
        cx: isle.cx + 0.5,
        cz: isle.cz + 0.5,
        radius,
        angle: i * Math.PI + isle.cx * 0.2,
        base: isle.bottomY - 2.4 - i * 2.6,
        bob: i * 1.7,
        speed: 1 / radius,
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
        away.normalize();
        state.push.copy(away).multiplyScalar(11);
        state.push.y = -gSign * 5;
        state.pushTimer = 0.28;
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
  seedTag: document.getElementById('seedTag'),
  titleSeed: document.getElementById('titleSeed'),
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
  recipePick: document.getElementById('recipePick'),
  recipeAxe: document.getElementById('recipeAxe'),
};

for (let i = 0; i < 9; i += 1) {
  const slot = document.createElement('div');
  slot.className = 'slot empty';
  slot.innerHTML = `<div class="swatch"></div><div class="count"></div><div class="key">${i + 1}</div>`;
  el.hotbar.appendChild(slot);
}

// Small pixel icons for the two tools, drawn once into data URLs.
function drawToolIcon(kind) {
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const g = c.getContext('2d');
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (kind === 'pickaxe') {
    g.strokeStyle = '#7d5733';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(15, 43);
    g.lineTo(31, 13);
    g.stroke();
    g.strokeStyle = '#9aa6ae';
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(8, 21);
    g.quadraticCurveTo(24, 3, 40, 19);
    g.stroke();
    g.strokeStyle = '#e4edf3';
    g.lineWidth = 2.4;
    g.beginPath();
    g.moveTo(10, 18);
    g.quadraticCurveTo(24, 5, 38, 16);
    g.stroke();
  } else {
    g.strokeStyle = '#7d5733';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(17, 43);
    g.lineTo(30, 12);
    g.stroke();
    g.fillStyle = '#aeb9c0';
    g.beginPath();
    g.moveTo(23, 14);
    g.quadraticCurveTo(33, 2, 43, 12);
    g.quadraticCurveTo(37, 25, 26, 27);
    g.closePath();
    g.fill();
    g.strokeStyle = '#eef5f8';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(29, 13);
    g.quadraticCurveTo(35, 7, 41, 12);
    g.stroke();
  }
  return c.toDataURL();
}

const toolIcons = { pickaxe: drawToolIcon('pickaxe'), axe: drawToolIcon('axe') };

function renderHotbar() {
  const slots = el.hotbar.children;
  for (let i = 0; i < 9; i += 1) {
    const data = hotbar[i];
    const node = slots[i];
    const swatch = node.querySelector('.swatch');
    const count = node.querySelector('.count');
    node.classList.toggle('sel', i === state.selected);

    if (data.kind === 'tool') {
      node.classList.remove('empty');
      swatch.classList.add('icon');
      swatch.style.backgroundImage = `url(${toolIcons[data.tool]})`;
      swatch.style.background = '';
      swatch.style.backgroundColor = 'transparent';
      swatch.style.backgroundImage = `url(${toolIcons[data.tool]})`;
      const tier = data.tool === 'pickaxe' ? state.pickaxeTier : state.axeTier;
      count.textContent = tier >= 2 ? 'II' : '';
      continue;
    }

    swatch.classList.remove('icon');
    swatch.style.backgroundImage = '';
    const empty = !data || data.id === AIR || data.count <= 0;
    node.classList.toggle('empty', empty);
    if (empty) {
      swatch.style.background = 'rgba(255,255,255,0.06)';
      count.textContent = '';
    } else {
      const hex = '#' + BLOCKS[data.id].swatch.toString(16).padStart(6, '0');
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

function toolLabel() {
  const slot = selectedSlotData();
  if (!slot || slot.kind === 'tool') {
    const tool = currentTool();
    if (tool === 'hand') return 'Bare hands';
    const tier = tool === 'pickaxe' ? state.pickaxeTier : state.axeTier;
    const name = tool === 'pickaxe' ? 'Pickaxe' : 'Axe';
    return `${tier >= 2 ? 'Crystal-fanged' : 'Ridgestone'} ${name} · ${tier >= 2 ? '4×' : '2.2×'}`;
  }
  return `Holding ${BLOCKS[slot.id].name} ×${slot.count}`;
}

function updateHud() {
  el.hpValue.textContent = String(Math.round(state.hp));
  el.hpFill.style.width = `${Math.max(0, Math.min(100, state.hp))}%`;
  const hearts = el.hearts.children;
  for (let i = 0; i < hearts.length; i += 1) hearts[i].classList.toggle('spent', i >= state.lives);
  el.crystalValue.textContent = `${state.crystals} / ${WIN_CRYSTALS}`;
  el.scoreValue.textContent = `score ${scoreNow()}`;
  el.seedTag.textContent = `seed ${state.seed}`;
  el.titleSeed.textContent = String(state.seed);
  el.gravArrow.classList.toggle('flipped', state.inverted);
  el.gravTime.textContent = state.flipTimer.toFixed(1);
  el.gravTime.classList.toggle('soon', state.flipTimer <= WARN_TIME);
  el.gravState.textContent = state.inverted ? 'gravity up' : 'gravity down';
  el.shardCount.textContent = `${state.shards} / ${MAX_SHARDS}`;
  el.toolName.textContent = toolLabel();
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
  const stone = countOf(STONE);
  const wood = countOf(WOOD);
  el.craftFoot.textContent = `You carry ${stone} ridgestone, ${wood} amberwood, ${state.crystals} crystal.`;
  el.recipePick.classList.toggle('ready', stone >= 3 && wood >= 2);
  el.recipeAxe.classList.toggle('ready', wood >= 2 && state.crystals >= 2);
}

function craft(which) {
  if (which === 0) {
    if (state.pickaxeTier >= 2) { toast('You already carry that pickaxe'); return; }
    if (countOf(STONE) < 3 || countOf(WOOD) < 2) { toast('Need 3 ridgestone + 2 amberwood'); return; }
    spend(STONE, 3);
    spend(WOOD, 2);
    state.pickaxeTier = 2;
    toast('Forged a crystal-fanged pickaxe');
  } else {
    if (state.axeTier >= 2) { toast('You already carry that axe'); return; }
    if (state.crystals < 2 || countOf(WOOD) < 2) { toast('Need 2 crystal + 2 amberwood'); return; }
    state.crystals -= 2;
    spend(WOOD, 2);
    state.axeTier = 2;
    toast('Forged a crystal-fanged axe');
  }
  soundCraft();
  refreshCraft();
  renderHotbar();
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
  new THREE.LineBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.85 }),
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
  const def = BLOCKS[id];
  if (mining.x >= 0 && def && def.hardness !== Infinity) {
    const total = def.hardness / toolMultiplier(id);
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

function selectSlot(slot) {
  if (slot < 0 || slot > 8) return;
  state.selected = slot;
  syncHeldModels();
  renderHotbar();
  updateHud();
}

function resetRun() {
  seedValue = Math.floor(Math.random() * 4294967295);
  startWorld(seedValue);
  state.mode = 'play';
  state.time = 0;
  state.hp = 100;
  state.lives = 3;
  state.crystals = 0;
  state.shards = 0;
  state.blocksMined = 0;
  state.blocksPlaced = 0;
  state.pickaxeTier = 1;
  state.axeTier = 1;
  state.inverted = false;
  state.warning = false;
  state.mining.progress = 0;
  state.mining.x = -1;
  state.craftOpen = false;
  state.pushTimer = 0;
  state.swing = 0;
  state.message = '';
  state.messageTimer = 0;
  el.toast.textContent = '';
  el.toast.classList.remove('show');
  el.craft.classList.add('hidden');
  hotbar = freshHotbar();
  selectSlot(0);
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

window.addEventListener('wheel', (event) => {
  if (state.mode !== 'play' || state.craftOpen) return;
  const delta = event.deltaY > 0 ? 1 : -1;
  selectSlot((state.selected + delta + 9) % 9);
}, { passive: true });

document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  if (state.mode !== 'play') return;
  const sensitivity = 0.0022;
  // The camera rolls a half turn with the sky, so screen-right is world -X while inverted. Yaw is
  // taken in the screen's frame here, which keeps a rightward mouse turning the view right on
  // screen in both states: no control flips under the player when gravity does.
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
    selectSlot(Number(event.code.slice(5)) - 1);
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
    if (state.mode === 'over' || state.mode === 'won' || state.mode === 'paused' || event.shiftKey) {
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

document.getElementById('title').addEventListener('click', (event) => {
  if (event.target.id === 'title') {
    ensureAudio();
    setMode('play');
  }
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

function syncHeldModels() {
  const tool = currentTool();
  const slot = selectedSlotData();
  body.pick.visible = tool === 'pickaxe';
  body.axe.visible = tool === 'axe';
  viewPick.visible = tool === 'pickaxe';
  viewAxe.visible = tool === 'axe';
  viewBlock.visible = slot.kind === 'block' && slot.id !== AIR && slot.count > 0;
  if (viewBlock.visible) {
    viewBlockMesh.material.color.setHex(BLOCKS[slot.id].swatch);
  }
}

function updateViewmodel(dt) {
  viewModel.visible = !shotMode && state.mode === 'play';
  const sw = state.swing;
  const bob = state.mode === 'play' && player.grounded ? Math.sin(elapsed * 7) * 0.008 : 0;
  viewModel.position.set(0.55, -0.72 + bob - Math.sin(sw * Math.PI) * 0.05, -0.85);
  viewModel.rotation.set(0.06 - Math.sin(sw * Math.PI) * 0.55, -0.3, 0.04);
  if (!mouse.left) state.swing = Math.max(0, state.swing - dt * 3.4);
}

function updateCamera() {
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
  sunSprite.position.copy(skyUniforms.sunDir.value).multiplyScalar(380);
  moonSprite.position.set(
    Math.cos(moonAngle) * moonRing,
    Math.sin(MOON_ELEVATION),
    -Math.sin(moonAngle) * moonRing,
  ).multiplyScalar(380);
  sunLight.position.copy(skyUniforms.sunDir.value).multiplyScalar(90);
}

function updateSky(dt) {
  updateSkyOrbit(dt);

  const target = state.inverted ? 1 : 0;
  flipMix += THREE.MathUtils.clamp(target - flipMix, -dt * 2.4, dt * 2.4);

  skyUniforms.topColor.value.copy(DAY.zenith).lerp(DUSK.zenith, flipMix);
  skyUniforms.horizonColor.value.copy(DAY.horizon).lerp(DUSK.horizon, flipMix);
  skyUniforms.groundColor.value.copy(DAY.ground).lerp(DUSK.ground, flipMix);

  sunSprite.material.color.setRGB(1, 1 - flipMix * 0.15, 1 - flipMix * 0.35);
  sunSprite.material.opacity = 1 - flipMix * 0.4;
  moonSprite.material.opacity = 0.75 + flipMix * 0.25;

  scene.fog.color.copy(DAY_FOG).lerp(new THREE.Color(0x40205c), flipMix);
  hemi.color.copy(new THREE.Color(0xd6ecff)).lerp(new THREE.Color(0xc0a6ff), flipMix);
  hemi.groundColor.copy(new THREE.Color(0x6d8a52)).lerp(new THREE.Color(0x5a3a86), flipMix);
  hemi.intensity = 1.15 + flipMix * 0.35;
  sunLight.intensity = 2.0 - flipMix * 1.4;
  fillLight.intensity = flipMix * 2.6;
  ambient.intensity = 0.55 + flipMix * 0.25;

  for (const puff of clouds.children) {
    puff.position.x += dt * 0.6;
    if (puff.position.x > 150) puff.position.x -= 210;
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
  seedValue = seed;
  state.seed = seed;
  const info = generateWorld(seed);
  isles = info.isles;
  crystalsInWorld = info.crystals;
  forestInfo = info.forest;

  rebuildAll();
  buildRiverLife(seed);

  for (const sprite of crystalGlows) scene.remove(sprite);
  crystalGlows.length = 0;
  for (const light of crystalLights) scene.remove(light);
  crystalLights.length = 0;

  for (const [x, y, z] of info.crystals) {
    let glowAt = null;
    if (!solid(x, y - 1, z)) glowAt = [x + 0.5, y - 0.1, z + 0.5];
    else if (!solid(x + 1, y, z)) glowAt = [x + 1.1, y + 0.5, z + 0.5];
    else if (!solid(x, y, z + 1)) glowAt = [x + 0.5, y + 0.5, z + 1.1];
    else if (!solid(x - 1, y, z)) glowAt = [x - 0.1, y + 0.5, z + 0.5];
    else if (!solid(x, y, z - 1)) glowAt = [x + 0.5, y + 0.5, z - 0.1];
    if (!glowAt) continue;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture, color: 0x7ff8f0, blending: THREE.AdditiveBlending,
      depthWrite: false, transparent: true, opacity: 0.75, toneMapped: false,
    }));
    sprite.position.set(glowAt[0], glowAt[1], glowAt[2]);
    sprite.scale.set(4.2, 4.2, 1);
    scene.add(sprite);
    crystalGlows.push(sprite);
  }

  const lit = isles.filter((isle) => isle.clusters.length);
  for (const isle of lit.slice(0, 4)) {
    const anchor = isle.clusters[0];
    const light = new THREE.PointLight(0x63f2ea, 2.2, 18, 2);
    light.position.set(anchor.x, anchor.y - 1.2, anchor.z);
    scene.add(light);
    crystalLights.push(light);
  }

  spawnWisps();

  state.spawn.set(info.spawn.x, info.spawn.top + 1 + HALF_HEIGHT + 0.02, info.spawn.z);
  player.pos.copy(state.spawn);
  player.vel.set(0, 0, 0);
  // Face the river, which runs just north of the spawn: the first thing you see is water.
  player.yaw = -0.85;
  player.pitch = -0.08;
  player.grounded = true;
  player.fallDistance = 0;
  player.invulnerable = 0;
  gSign = -1;
  state.inverted = false;
  state.flipTimer = FLIP_PERIOD;
  state.warning = false;
  state.pushTimer = 0;
  state.swing = 0;
  syncHeldModels();
  updateHud();
}

function setAvatarPose(pose) {
  body.armRight.rotation.x = pose === 'mine' ? -1.25 : -0.35;
  body.armRight.rotation.z = pose === 'mine' ? -0.3 : 0;
  body.pick.rotation.set(0.5, 0, 0.18);
}

function placeAvatar() {
  const up = bodyUp();
  const forward = new THREE.Vector3(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3().crossVectors(up, forward);
  avatar.position.copy(player.pos);
  avatar.position.y += gSign * HALF_HEIGHT;
  avatar.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward));
}

// ---------------------------------------------------------------- main loop

let lastTime = performance.now();
let accumulator = 0;
let elapsed = 0;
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
  updateRiverLife(dt, elapsed);

  if (!state.craftOpen && state.mode === 'play' && mouse.right) {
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
    const hero = titleIsle();
    const t = now / 1000;
    const angle = hero.angle + Math.sin(t * 0.05) * 0.08;
    const distance = hero.isle.r * 1.8 + 11;
    shotView = {
      pos: [hero.isle.cx + Math.cos(angle) * distance, hero.isle.topY + 2.5, hero.isle.cz + Math.sin(angle) * distance],
      look: [hero.isle.cx, hero.isle.topY - 2.5, hero.isle.cz],
      up: [0, 1, 0],
    };
  } else if (shotView) {
    shotView = null;
  }

  updateViewmodel(delta);
  updateCamera();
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

function titleIsle() {
  let best = isles[0];
  let bestGap = -Infinity;
  for (const isle of isles) {
    let nearest = Infinity;
    for (const other of isles) {
      if (other === isle) continue;
      nearest = Math.min(nearest, Math.hypot(other.cx - isle.cx, other.cz - isle.cz));
    }
    if (nearest > bestGap) { bestGap = nearest; best = isle; }
  }
  let crowdX = 0;
  let crowdZ = 0;
  for (const other of isles) {
    if (other === best) continue;
    crowdX += other.cx - best.cx;
    crowdZ += other.cz - best.cz;
  }
  const angle = Math.atan2(crowdZ, crowdX) + Math.PI * 0.85;
  return { isle: best, angle };
}

// The isle whose nearest neighbour is farthest: it can fill a shot alone, open sky around it.
function loneliestIsland() {
  let best = isles[0];
  let bestGap = -Infinity;
  for (const isle of isles) {
    if (!isle.clusters.length) continue;
    let nearest = Infinity;
    for (const other of isles) {
      if (other === isle) continue;
      nearest = Math.min(nearest, Math.hypot(other.cx - isle.cx, other.cz - isle.cz));
    }
    if (nearest > bestGap) { bestGap = nearest; best = isle; }
  }
  return best;
}

function clusterToward(isle, want) {
  let best = null;
  let bestScore = -Infinity;
  for (const cluster of isle.clusters) {
    const dx = cluster.x - isle.cx;
    const dz = cluster.z - isle.cz;
    const len = Math.hypot(dx, dz) || 1;
    const score = (dx / len) * want.x + (dz / len) * want.z;
    if (score > bestScore) { bestScore = score; best = cluster; }
  }
  return best;
}

function crystalCellNear(cluster) {
  let best = null;
  let bestDist = Infinity;
  for (const [x, y, z] of crystalsInWorld) {
    const d = Math.hypot(x + 0.5 - cluster.x, z + 0.5 - cluster.z);
    if (d < bestDist) { bestDist = d; best = [x, y, z]; }
  }
  return best;
}

function stageMiner(x, z, feetY, yaw) {
  player.pos.set(x, feetY + gSign * -HALF_HEIGHT, z);
  player.yaw = yaw;
  player.vel.set(0, 0, 0);
  setAvatarPose('mine');
  avatar.visible = true;
}

// A staged camera reading: a screenshot shows this isle alone, so the frame holds no half-cropped
// neighbour. Only blocks above the isles' undersides are cleared; the continent is untouched.
function soloIsle(keep) {
  for (const isle of isles) {
    if (isle === keep) continue;
    const span = Math.ceil(isle.r * 1.06) + 2;
    for (let dz = -span; dz <= span; dz += 1) {
      for (let dx = -span; dx <= span; dx += 1) {
        if (Math.hypot(dx, dz) > isle.r + 3) continue;
        const x = isle.cx + dx;
        const z = isle.cz + dz;
        if (x < 1 || z < 1 || x >= WX - 1 || z >= WZ - 1) continue;
        for (let y = Math.max(2, isle.bottomY - 1); y < WY; y += 1) world[cellIndex(x, y, z)] = AIR;
      }
    }
  }
  rebuildAll();
  for (const wisp of wisps) scene.remove(wisp.group);
  wisps = [];
}

function carveSeam(x, y, z, width, height) {
  for (let dx = -width; dx <= width; dx += 1) {
    for (let dy = 0; dy <= height; dy += 1) {
      for (let dz = 0; dz <= 1; dz += 1) {
        const xx = x + dx;
        const yy = y + dy;
        const zz = z + dz;
        if (xx < 1 || yy < 1 || zz < 1 || xx >= WX - 1 || yy >= WY - 1 || zz >= WZ - 1) continue;
        world[cellIndex(xx, yy, zz)] = CRYSTAL;
      }
    }
  }
}

function stageShot(name) {
  shotMode = true;
  state.mode = 'play';
  showScreen(null);
  hud.classList.remove('hidden');
  state.hp = 78;
  state.crystals = 5;
  state.shards = 3;
  state.blocksMined = 26;
  state.blocksPlaced = 9;
  state.time = 138;
  state.pickaxeTier = 1;
  state.axeTier = 1;
  state.bestScore = 12480;
  document.getElementById('bestScore').textContent = String(state.bestScore);
  avatar.visible = true;
  setAvatarPose('stand');
  flipMix = 0;
  state.inverted = false;
  gSign = -1;
  state.flipTimer = 22.4;
  particles.length = 0;
  hotbar = freshHotbar();
  hotbar[2] = { kind: 'block', id: DIRT, count: 14 };
  hotbar[3] = { kind: 'block', id: STONE, count: 9 };
  hotbar[4] = { kind: 'block', id: WOOD, count: 7 };
  hotbar[5] = { kind: 'block', id: SAND, count: 6 };
  state.selected = 0;
  syncHeldModels();

  if (name === 'title') {
    state.mode = 'title';
    showScreen('title');
    hud.classList.add('hidden');
    avatar.visible = false;
    sunSprite.visible = true;
    moonSprite.visible = true;
    const hero = titleIsle();
    soloIsle(hero.isle);
    const distance = hero.isle.r * 2.1 + 10;
    const angle = Math.atan2(-0.6, 0.5);
    shotView = {
      pos: [
        hero.isle.cx + Math.cos(angle) * distance,
        hero.isle.topY + 27,
        hero.isle.cz + Math.sin(angle) * distance,
      ],
      look: [hero.isle.cx, hero.isle.topY + 13, hero.isle.cz],
      up: [0, 1, 0],
    };
    renderHotbar();
    updateHud();
    return;
  }

  if (name === 'inverted') {
    // One isle alone against the violet sky: the player stands on its underside, the seam lighting him.
    const isle = loneliestIsland();
    soloIsle(isle);
    let crowdX = 0;
    let crowdZ = 0;
    for (const other of isles) {
      if (other === isle) continue;
      crowdX += other.cx - isle.cx;
      crowdZ += other.cz - isle.cz;
    }
    const crowd = new THREE.Vector3(crowdX, 0, crowdZ).normalize();
    const cluster = clusterToward(isle, crowd.clone().negate()) ?? isle.clusters[0];
    const cell = cluster ? crystalCellNear(cluster) : null;
    state.inverted = true;
    gSign = 1;
    flipMix = 1;
    state.flipTimer = 21.4;
    state.crystals = 8;
    state.shards = 4;
    const cx = cluster ? cluster.x : isle.cx + 0.5;
    const cz = cluster ? cluster.z : isle.cz + 0.5;
    const cy = cell ? cell[1] : isle.topY - 5;
    const out = new THREE.Vector3(cx - isle.cx, 0, cz - isle.cz).normalize();
    const side = new THREE.Vector3(-out.z, 0, out.x);

    const px = cx + side.x * 1.3;
    const pz = cz + side.z * 1.3;
    stageMiner(px, pz, cy, Math.atan2(cx - px, -(cz - pz)));

    const camDist = isle.r * 0.62 + 3.4;
    const cam = new THREE.Vector3(cx, cy, cz).addScaledVector(out, camDist);
    cam.y = cy - 4.6;
    burst(cx + 0.5, cy - 0.2, cz + 0.5, 0x9bfff8, 18, 2.4);
    shotView = {
      pos: cam.toArray(),
      look: [cx + 0.5, cy - 0.9, cz + 0.5],
      up: [0, -1, 0],
    };
    renderHotbar();
    updateHud();
    return;
  }

  if (name === 'cover') {
    stageCoverShot();
    return;
  }

  // mining: a close-up of an underside seam, the miner's pickaxe buried in the glow.
  const isle = loneliestIsland();
  soloIsle(isle);
  let crowdX = 0;
  let crowdZ = 0;
  for (const other of isles) {
    if (other === isle) continue;
    crowdX += other.cx - isle.cx;
    crowdZ += other.cz - isle.cz;
  }
  const crowd = new THREE.Vector3(crowdX, 0, crowdZ).normalize();
  const cluster = clusterToward(isle, crowd.clone().negate()) ?? isle.clusters[0];
  const cell = cluster ? crystalCellNear(cluster) : null;
  if (!cell) return;
  const [x, y, z] = cell;
  state.inverted = true;
  gSign = 1;
  flipMix = 1;
  state.flipTimer = 33.6;
  state.crystals = 6;

  const outward = new THREE.Vector3(x + 0.5 - isle.cx, 0, z + 0.5 - isle.cz).normalize();
  const side = new THREE.Vector3(-outward.z, 0, outward.x);
  const px = x + 0.5 + side.x * 1.9 + outward.x * 0.5;
  const pz = z + 0.5 + side.z * 1.9 + outward.z * 0.5;
  stageMiner(px, pz, y, Math.atan2(x + 0.5 - px, -(z + 0.5 - pz)));
  state.mining.x = x;
  state.mining.y = y;
  state.mining.z = z;
  state.mining.progress = BLOCKS[CRYSTAL].hardness * 0.74;

  const cam = new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5)
    .addScaledVector(outward, 4.6)
    .addScaledVector(side, 2.1);
  cam.y = y - 1.3;
  burst(x + 0.5 - outward.x * 0.5, y - 0.05, z + 0.5 - outward.z * 0.5, 0x9bfff8, 26, 3.0);
  shotView = { pos: cam.toArray(), look: [x + 0.5, y + 0.35, z + 0.5], up: [0, -1, 0] };
  highlight.visible = true;
  highlight.position.set(x + 0.5, y + 0.5, z + 0.5);
  renderHotbar();
  updateHud();
}

// The cover: a low camera at the water's edge, a big crystal seam in the bank ahead, the miner
// swinging at it, and the wood and the river running away behind him.
function stageCoverShot() {
  const fx = forestInfo.cx;
  const fz = forestInfo.cz;
  let bestX = 20;
  let bestScore = Infinity;
  let bestSide = 1;
  for (let x = 14; x <= WX - 14; x += 1) {
    const rz = riverCenterZ(x);
    const hw = riverHalfWidth(x);
    const side = fz < rz ? -1 : 1; // seam on the forest bank, camera across the water
    const bankZ = rz + side * (hw + 2);
    const fxDist = Math.hypot(x - fx, bankZ - fz);
    const heightPenalty = Math.abs(topSolidY(x, bankZ) - BANK_HEIGHT) * 0.4;
    const score = fxDist + heightPenalty;
    if (score < bestScore) { bestScore = score; bestX = x; bestSide = side; }
  }

  const x = bestX;
  const rz = riverCenterZ(x);
  const hw = riverHalfWidth(x);
  const side = bestSide;
  // Whole-number cells: a fractional z here would make every world write below a no-op.
  const bankZ = Math.floor(rz + side * (hw + 2));
  const bankTop = topSolidY(x, bankZ);

  // A five-wide, three-high crystal seam pushed out of the bank, with the rock around it cleared.
  for (let dx = -3; dx <= 3; dx += 1) {
    for (let dy = -1; dy <= 4; dy += 1) {
      for (let dz = -1; dz <= 2; dz += 1) {
        const xx = x + dx;
        const yy = bankTop + dy;
        const zz = bankZ - side * dz;
        if (xx < 1 || yy < 1 || zz < 1 || xx >= WX - 1 || yy >= WY - 2 || zz >= WZ - 1) continue;
        world[cellIndex(xx, yy, zz)] = AIR;
      }
    }
  }
  for (let dz = 0; dz <= 1; dz += 1) {
    for (let dy = 0; dy <= 1; dy += 1) {
      const xx = x + (dz === 0 ? -1 : 1);
      const yy = bankTop + dy;
      const zz = bankZ - side * dz;
      if (xx < 1 || yy < 1 || zz < 1 || xx >= WX - 1 || yy >= WY - 2 || zz >= WZ - 1) continue;
      world[cellIndex(xx, yy, zz)] = CRYSTAL;
    }
  }
  carveSeam(x, bankTop, bankZ, 2, 1);
  // Re-lay the bank under the seam so it does not float.
  for (let dx = -3; dx <= 3; dx += 1) {
    for (let dz = -2; dz <= 2; dz += 1) {
      const xx = x + dx;
      const zz = bankZ - side * dz;
      if (xx < 1 || zz < 1 || xx >= WX - 1 || zz >= WZ - 1) continue;
      for (let y = bankTop - 2; y <= bankTop; y += 1) {
        if (y < 1) continue;
        if (!solid(xx, y, zz)) world[cellIndex(xx, y, zz)] = y === bankTop ? GRASS : DIRT;
      }
    }
  }
  rebuildAll();

  const seamLight = new THREE.PointLight(0x63f2ea, 3.6, 16, 2);
  seamLight.position.set(x + 0.5, bankTop + 1.4, bankZ - side * 0.6 + 0.5);
  scene.add(seamLight);
  const seamGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0x8ffff8, blending: THREE.AdditiveBlending,
    depthWrite: false, transparent: true, opacity: 0.9, toneMapped: false,
  }));
  seamGlow.position.set(x + 0.5, bankTop + 1.2, bankZ - side * 0.4 + 0.5);
  seamGlow.scale.set(7.2, 7.2, 1);
  scene.add(seamGlow);

  // The miner stands in the shallows to the left of the seam, pickaxe already into it, so his
  // body never hides the crystal from the camera across the water.
  const mineX = x - 2.6;
  const mineZ = bankZ - side * 3.1;
  const mineFeet = Math.max(RIVER_BED + 1, topSolidY(Math.floor(mineX), Math.floor(mineZ)) + 1);
  stageMiner(mineX, mineZ, mineFeet, Math.atan2(x + 0.5 - mineX, -(bankZ + 0.5 - mineZ)));
  state.mining.x = x - 1;
  state.mining.y = bankTop + 1;
  state.mining.z = bankZ - side;
  state.mining.progress = BLOCKS[CRYSTAL].hardness * 0.6;
  burst(x + 0.6, bankTop + 1.4, bankZ + 0.2, 0x9bfff8, 22, 2.2);

  // Camera just above the water, on the far side of the river, low and close, slightly right of
  // the seam so the miner and the crystal wall read side by side.
  const camX = x + 4.9;
  const camZ = rz - side * (hw * 0.25);
  shotView = {
    pos: [camX, RIVER_SURFACE + 0.55, camZ],
    look: [x + 0.9, bankTop + 1.45, bankZ + 0.5],
    up: [0, 1, 0],
  };
  state.crystals = 7;
  renderHotbar();
  updateHud();
}

function runShot(name) {
  shotMode = true;
  stageShot(name);
  let painted = 0;
  function paint() {
    if (avatar.visible) placeAvatar();
    updateViewmodel(1 / 60);
    updateCamera();
    updateSky(1 / 60);
    updateRiverLife(1 / 60, performance.now() / 1000);
    updateOverlays();
    render();
    painted += 1;
    if (painted === 10) window.__shotReady = true;
    requestAnimationFrame(paint);
  }
  requestAnimationFrame(paint);
}

// ---------------------------------------------------------------- boot

const params = new URLSearchParams(window.location.search);
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
seedValue = Number.isInteger(seedParam) ? seedParam >>> 0 : Math.floor(Math.random() * 4294967295);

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
updateCamera();
updateSky(0);
render();

const shot = params.get('shot');
if (shot) {
  hud.classList.remove('hidden');
  runShot(shot);
} else {
  requestAnimationFrame(frame);
}
