// GRAVITY ISLES — a first-person voxel sandbox on a seeded archipelago, where gravity turns over
// every forty-five seconds. One classic script: no build step, no module loading, no network requests.
//
//   blocks      ten block kinds, their hardness, and the atlas tile of each face
//   rng         mulberry32 and a stable 2D hash: a whole world out of one number
//   archipelago five floating islands, seeded in place, size, height and gap
//   terrain     a hilly top, dirt and stone under it, crystal clusters only underneath
//   atlas       the 16 px pixel tiles drawn once, so the world reads as blocks up close
//   mesher      face-culled chunks with baked ambient occlusion and atlas UVs
//   sky         blue daylight, one square sun, one square moon, blocky clouds
//   body        the blocky player the shots show standing on an island
//   player      first-person movement and collisions, in either gravity
//   mining      a voxel ray, three crack stages, blocks that drop into the hotbar
//   gravity     the 45 s cycle, its 3 s warning, and the shard flip
//   wisps       two drifting hazards per island
//   audio       every sound synthesised with WebAudio
//   hud         title, play, pause, dead, won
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
const UNDER = 8;
const BEDROCK = 9;

// One row of tiles in the atlas, sixteen pixels square each.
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
  [STONE]: { name: 'Ridgestone', hardness: 2.0, swatch: 0x82868c, tiles: { top: T_STONE, side: T_STONE, bottom: T_STONE } },
  [SAND]: { name: 'Pale sand', hardness: 0.5, swatch: 0xe2d19b, tiles: { top: T_SAND, side: T_SAND, bottom: T_SAND } },
  [WOOD]: { name: 'Amberwood', hardness: 1.2, swatch: 0x926e44, tiles: { top: T_WOOD_TOP, side: T_WOOD_SIDE, bottom: T_WOOD_TOP } },
  [LEAVES]: { name: 'Leaf canopy', hardness: 0.2, swatch: 0x3a7a2d, tiles: { top: T_LEAVES, side: T_LEAVES, bottom: T_LEAVES } },
  [CRYSTAL]: { name: 'Gravity crystal', hardness: 3.0, swatch: 0x50ece8, tiles: { top: T_CRYSTAL, side: T_CRYSTAL, bottom: T_CRYSTAL } },
  [UNDER]: { name: 'Rootstone', hardness: 0.6, swatch: 0x60684a, tiles: { top: T_UNDER, side: T_UNDER, bottom: T_UNDER } },
  [BEDROCK]: { name: 'Anchorbedrock', hardness: Infinity, swatch: 0x4a4a50, tiles: { top: T_BEDROCK, side: T_BEDROCK, bottom: T_BEDROCK } },
};

// The world's mix by volume, as the brief asks: grass 10, dirt 25, stone 48, sand 5, wood 4,
// leaves 5, crystal ore 2, bedrock 1. Generation reaches for it from the top down: a grass skin,
// two dirt layers, a stone core, sandy beaches, trees on the larger islands, ore only underneath.
const MIX = [[GRASS, 10], [DIRT, 25], [STONE, 48], [SAND, 5], [WOOD, 4], [LEAVES, 5], [CRYSTAL, 2], [BEDROCK, 1]];
const STONE_MIX = MIX.filter(([id]) => id === DIRT || id === STONE); // 25 : 48
const UNDERSIDE_MIX = [[STONE, 48], [UNDER, 25], [BEDROCK, 1]]; // ore is clustered in after, never alone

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

function weightedPick(rng, entries) {
  const total = entries.reduce((sum, entry) => sum + entry[1], 0);
  let roll = rng() * total;
  for (const [id, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return id;
  }
  return entries[entries.length - 1][0];
}

// ---------------------------------------------------------------- archipelago

const TAU = Math.PI * 2;
const ISLAND_COUNT = 5;
const MIN_GAP = 6;
const MAX_GAP = 10;

function planIslands(rng) {
  const islands = [];
  for (let i = 0; i < ISLAND_COUNT; i += 1) {
    let spot = null;
    for (let attempt = 0; attempt < 400 && !spot; attempt += 1) {
      const r = 7 + Math.floor(rng() * 8); // 7..14 across the radius: islands of 14..28 blocks
      const anchor = islands.length ? islands[Math.floor(rng() * islands.length)] : null;
      let cx;
      let cz;
      if (anchor) {
        // Hang the next island off a placed one at the width of both plus a 6..10 block gap.
        const reach = anchor.r + r + MIN_GAP + rng() * (MAX_GAP - MIN_GAP);
        const angle = rng() * TAU;
        cx = anchor.cx + Math.cos(angle) * reach;
        cz = anchor.cz + Math.sin(angle) * reach;
      } else {
        cx = WX / 2 + (rng() - 0.5) * 10;
        cz = WZ / 2 + (rng() - 0.5) * 10;
      }
      cx = Math.round(cx);
      cz = Math.round(cz);
      if (cx - r < 2 || cx + r > WX - 3 || cz - r < 2 || cz + r > WZ - 3) continue;
      let clear = true;
      for (const other of islands) {
        if (Math.hypot(cx - other.cx, cz - other.cz) - r - other.r < MIN_GAP) { clear = false; break; }
      }
      if (clear) spot = { cx, cz, r };
    }
    if (!spot) spot = roomiestSpot(islands, rng);
    islands.push({
      id: i,
      cx: spot.cx,
      cz: spot.cz,
      r: spot.r,
      top: 10 + Math.floor(rng() * 25), // island tops between Y 10 and Y 34
      thick: 4 + Math.floor(rng() * 3),
      phase: [rng() * TAU, rng() * TAU, rng() * TAU],
      beach: rng() * TAU,
      topY: 0,
      clusters: [],
    });
  }
  return islands;
}

// A seed that cannot fit a fifth island still gets one: the point with the most room around it.
function roomiestSpot(islands, rng) {
  let best = { cx: 32, cz: 32, r: 6 };
  let bestRoom = -Infinity;
  for (let cz = 9; cz < WZ - 8; cz += 2) {
    for (let cx = 9; cx < WX - 8; cx += 2) {
      let room = Infinity;
      for (const other of islands) room = Math.min(room, Math.hypot(cx - other.cx, cz - other.cz) - other.r);
      if (room > bestRoom) {
        bestRoom = room;
        best = { cx, cz, r: 6 };
      }
    }
  }
  return { cx: best.cx + Math.round((rng() - 0.5) * 3), cz: best.cz + Math.round((rng() - 0.5) * 3), r: best.r };
}

function buildIsland(island, rng) {
  const span = Math.ceil(island.r * 1.06) + 1;
  const phase = island.phase;
  for (let dz = -span; dz <= span; dz += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const x = island.cx + dx;
      const z = island.cz + dz;
      if (x < 1 || z < 1 || x >= WX - 1 || z >= WZ - 1) continue;

      const angle = Math.atan2(dz, dx);
      const dist = Math.hypot(dx, dz);
      const radius = island.r * (0.88 + 0.07 * Math.sin(angle * 3 + phase[0]) + 0.05 * Math.sin(angle * 5 + phase[1]));
      if (dist > radius) continue;

      const edge = Math.min(1, dist / radius);
      // Hills of one to three blocks, gentler toward the rim so the edge stays readable.
      const hill = Math.round((valueNoise2(x, z, 5.5, 21) - 0.5) * 3.2 * (1 - edge * 0.5));
      const top = Math.min(WY - 7, island.top - Math.round(edge * edge * 2.6) + hill);
      // The rock tapers to a wedge underneath: deepest at the middle, a ledge at the rim.
      const thickness = 2 + Math.round(Math.pow(1 - edge, 1.25) * (island.thick + 4));
      const bottom = Math.max(2, top - thickness + 1);
      const sandy = valueNoise2(x, z, 3.2, 71) > 0.76;

      for (let y = bottom; y <= top; y += 1) {
        const depth = top - y;
        let id;
        if (depth === 0) {
          id = sandy ? SAND : GRASS;
        } else if (depth >= thickness - 2) {
          // The open underside is rock and root-earth, never a green stripe.
          id = weightedPick(rng, UNDERSIDE_MIX);
        } else if (depth <= 2) {
          id = weightedPick(rng, STONE_MIX) === STONE && rng() < 0.35 ? STONE : DIRT;
        } else {
          id = weightedPick(rng, STONE_MIX);
        }
        world[cellIndex(x, y, z)] = id;
      }
    }
  }
}

function plantTrees(island, rng) {
  const count = island.r >= 13 ? 4 + Math.floor(rng() * 2) : island.r >= 10 ? 2 + Math.floor(rng() * 2) : 0;
  let planted = 0;
  for (let attempt = 0; attempt < 600 && planted < count; attempt += 1) {
    const angle = rng() * TAU;
    const reach = Math.sqrt(rng()) * island.r * 0.7;
    const x = island.cx + Math.round(Math.cos(angle) * reach);
    const z = island.cz + Math.round(Math.sin(angle) * reach);
    if (x < 2 || z < 2 || x >= WX - 2 || z >= WZ - 2) continue;
    if (island.id === 0 && Math.hypot(x - island.cx, z - island.cz) < 4.5) continue; // keep the spawn open

    let surface = -1;
    for (let y = WY - 1; y >= 0; y -= 1) {
      if (solid(x, y, z)) { surface = y; break; }
    }
    if (surface < 0 || blockAt(x, surface, z) !== GRASS || solid(x, surface + 1, z)) continue;

    let flat = true;
    for (let ox = -1; ox <= 1 && flat; ox += 1) {
      for (let oz = -1; oz <= 1 && flat; oz += 1) {
        if (blockAt(x + ox, surface, z + oz) !== GRASS) flat = false;
      }
    }
    if (!flat) continue;
    planted += 1;

    const height = 4 + Math.floor(rng() * 3);
    for (let i = 1; i <= height; i += 1) world[cellIndex(x, surface + i, z)] = WOOD;
    const crown = surface + height;
    for (let ly = -1; ly <= 2; ly += 1) {
      const spread = ly <= 0 ? 2 : 1;
      for (let lz = -spread; lz <= spread; lz += 1) {
        for (let lx = -spread; lx <= spread; lx += 1) {
          if (Math.abs(lx) === spread && Math.abs(lz) === spread && rng() < 0.65) continue;
          const xx = x + lx;
          const zz = z + lz;
          const yy = crown + ly;
          if (xx < 1 || zz < 1 || xx >= WX - 1 || zz >= WZ - 1 || yy >= WY - 1) continue;
          if (world[cellIndex(xx, yy, zz)] !== AIR) continue;
          world[cellIndex(xx, yy, zz)] = LEAVES;
        }
      }
    }
  }
}

// Ore lives only on the open underside of an island, three to five blocks to a cluster, so a seam
// reads as a seam from across the archipelago instead of a sprinkle of single dots.
function seedClusters(island, rng, crystals) {
  const shells = [];
  const span = Math.ceil(island.r * 1.06) + 1;
  for (let dz = -span; dz <= span; dz += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const x = island.cx + dx;
      const z = island.cz + dz;
      if (x < 1 || z < 1 || x >= WX - 1 || z >= WZ - 1) continue;
      if (Math.hypot(dx, dz) > island.r + 2) continue;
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
  const clusters = 2 + (island.r >= 11 ? 1 : 0);
  for (let c = 0; c < clusters; c += 1) {
    let start = -1;
    for (let attempt = 0; attempt < 160 && start < 0; attempt += 1) {
      const candidate = Math.floor(rng() * shells.length);
      if (used.has(candidate)) continue;
      const [, , z] = shells[candidate];
      const x = shells[candidate][0];
      if (seeds.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 4)) continue;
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
    island.clusters.push({ x: sumX / cluster.length + 0.5, z: sumZ / cluster.length + 0.5, y: lowY });
  }
}

function generateWorld(seed) {
  world.fill(AIR);
  const rng = makeRng(seed);
  const islands = planIslands(rng);
  const crystals = [];

  for (const island of islands) buildIsland(island, rng);
  for (const island of islands) plantTrees(island, rng);
  for (const island of islands) seedClusters(island, rng, crystals);

  for (const island of islands) {
    let surface = island.top;
    for (let y = WY - 1; y >= 0; y -= 1) {
      if (blockAt(island.cx, y, island.cz) !== AIR) { surface = y; break; }
    }
    island.topY = surface + 1;
  }

  return { islands, crystals };
}

// ---------------------------------------------------------------- atlas

const TILE_PX = 16;
const ATLAS_COLUMNS = 16;

function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_PX * ATLAS_COLUMNS;
  canvas.height = TILE_PX;
  const g = canvas.getContext('2d');
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  const shade = (colour, factor) => [colour[0] * factor, colour[1] * factor, colour[2] * factor];

  const paint = (tile, colourAt) => {
    const rng = makeRng(9001 + tile * 7919);
    const ox = tile * TILE_PX;
    for (let y = 0; y < TILE_PX; y += 1) {
      for (let x = 0; x < TILE_PX; x += 1) {
        const [r, gr, b] = colourAt(x, y, rng());
        g.fillStyle = `rgb(${clamp(r)},${clamp(gr)},${clamp(b)})`;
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

  const x0 = sx * SX;
  const y0 = sy * SY;
  const z0 = sz * SZ;

  for (let y = y0; y < y0 + SY; y += 1) {
    for (let z = z0; z < z0 + SZ; z += 1) {
      for (let x = x0; x < x0 + SX; x += 1) {
        const id = world[cellIndex(x, y, z)];
        if (id === AIR) continue;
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
// Flat, saturated output: the point is a bright blocky world, not a filmic one.
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const DAY_FOG = new THREE.Color(0xcbe8fb);
scene.fog = new THREE.Fog(DAY_FOG.clone(), 130, 360);

const camera = new THREE.PerspectiveCamera(74, 1, 0.08, 700);

const DAY = { zenith: new THREE.Color(0x3a8ee6), horizon: new THREE.Color(0xd6efff), ground: new THREE.Color(0x9cc4d8) };
const DUSK = { zenith: new THREE.Color(0x241046), horizon: new THREE.Color(0x9a5ad8), ground: new THREE.Color(0x30144f) };

// One sun and one moon share a single slow orbit, driven by elapsed time alone: a flip turns the
// world over without spinning either body around the camera.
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
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), skyMaterial);
skyDome.frustumCulled = false;
scene.add(skyDome);

const ambient = new THREE.AmbientLight(0xcfe6f7, 0.5);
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
sunSprite.position.copy(skyUniforms.sunDir.value).multiplyScalar(330);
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

// Blocky white clouds, one deck above the islands; when the view turns over they are below instead.
// Lit rather than flat: the sun picks their tops out and their shaded sides keep them from reading as
// white paper against the sky. Each bank is a tall central lump with smaller puffs piled around it, so
// the silhouette stays lumpy from below as well as from the side.
const clouds = new THREE.Group();
const cloudMaterial = new THREE.MeshLambertMaterial({
  color: 0xf2f9ff,
  emissive: 0x93b7d6,
  emissiveIntensity: 0.5,
});
const cloudRng = makeRng(9182);
for (let bank = 0; bank < 22; bank += 1) {
  const bx = -40 + cloudRng() * 150;
  const bz = -40 + cloudRng() * 150;
  const by = 44 + cloudRng() * 8;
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

const glowTexture = radialTexture('rgba(180, 255, 250, 0.95)', 'rgba(70, 220, 220, 0.35)');
const softTexture = radialTexture('rgba(255, 255, 255, 0.95)', 'rgba(190, 150, 255, 0.4)');
const crystalGlows = [];
const crystalLights = [];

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

// ---------------------------------------------------------------- the player's body

function buildBody() {
  const group = new THREE.Group();
  const skin = new THREE.MeshLambertMaterial({ color: 0xd8a173 });
  const tunic = new THREE.MeshLambertMaterial({ color: 0x2f8f86 });
  const trousers = new THREE.MeshLambertMaterial({ color: 0x39414f });
  const hair = new THREE.MeshLambertMaterial({ color: 0x40301f });
  const boot = new THREE.MeshLambertMaterial({ color: 0x2b2620 });
  const metal = new THREE.MeshLambertMaterial({ color: 0xa9b4bd });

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

  // A pickaxe in the right hand: amberwood handle, ridgestone head.
  const pick = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.07), new THREE.MeshLambertMaterial({ color: 0x8a6238 }));
  handle.position.y = 0.28;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.1), metal);
  head.position.y = 0.62;
  pick.add(handle, head);
  pick.position.set(0, -0.68, 0.06);
  pick.rotation.set(0.5, 0, 0.18);
  armRight.add(pick);

  group.traverse((node) => {
    if (node.isMesh) node.frustumCulled = false;
  });
  group.visible = false;
  scene.add(group);
  return { group, armRight };
}

const body = buildBody();
const avatar = body.group;

// ---------------------------------------------------------------- player

const HALF_WIDTH = 0.3;
const HALF_HEIGHT = 0.9;
const PROBE = 0.06;

const player = {
  pos: new THREE.Vector3(32.5, 40, 32.5),
  vel: new THREE.Vector3(),
  yaw: 0.6,
  pitch: -0.12,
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
  pickaxe: 0,
  inverted: false,
  flipTimer: FLIP_PERIOD,
  warning: false,
  bestScore: 0,
  seed: 0,
  spawn: new THREE.Vector3(32.5, 40, 32.5),
  message: '',
  messageTimer: 0,
  craftOpen: false,
  mining: { x: -1, y: -1, z: -1, progress: 0 },
  shake: 0,
  push: new THREE.Vector3(),
  pushTimer: 0,
};

let gSign = -1; // -1 pulls down (normal), +1 pulls up (inverted)
let flipMix = 0;
let seedValue = 1;
let islands = [];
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
  // A thin slab just past the feet, on whichever side gravity pulls toward.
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

function updatePlayer(dt) {
  // The body frame is built from the camera's own up, so W is always the way the screen faces and
  // D always steps to the right of the screen, in either gravity.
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
    player.vel.y = THREE.MathUtils.clamp(player.vel.y, -34, 34);
  } else if (player.vel.y * gSign > 0) {
    player.vel.y = 0;
  }

  const beforeY = player.pos.y;
  moveAxis('x', player.vel.x * dt);
  moveAxis('z', player.vel.z * dt);
  moveAxis('y', player.vel.y * dt);

  // A wisp's shove moves the body for a quarter second, about three blocks, then lets go.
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
    if (player.fallDistance > 4) {
      damagePlayer((player.fallDistance - 4) * 8, 'fall');
    }
    player.fallDistance = 0;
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
  // With the sky turned over, the spawn's grassy top is a ceiling: come back under the home isle,
  // on the face gravity now pulls toward, instead of being dragged straight up into the void.
  if (gSign === 1) {
    const cx = Math.floor(state.spawn.x);
    const cz = Math.floor(state.spawn.z);
    for (let y = 0; y < WY; y += 1) {
      if (solid(cx, y, cz)) {
        player.pos.y = y - HALF_HEIGHT - 0.02;
        break;
      }
    }
  }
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
  burst(x + 0.5, y + 0.5, z + 0.5, BLOCKS[blockAt(x, y, z)] ? BLOCKS[blockAt(x, y, z)].swatch : 0x866042, 7, 1.8);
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

  // The turn drags you through the rock you were on and onto its far face, so the island you stood
  // on is still underfoot and the sky that was above is still above.
  if (span) {
    player.pos.y = state.inverted ? span.lo - HALF_HEIGHT - 0.001 : span.hi + 1 + HALF_HEIGHT + 0.001;
    player.vel.y = 0;
  } else {
    player.vel.y = 0;
  }

  player.fallDistance = 0;
  player.grounded = false;
  state.pushTimer = 0;
  state.shake = 0.45;
  soundFlip();
  flash();
  updateHud();
}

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
  for (const island of islands) {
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
      const radius = island.r * (0.7 + i * 0.2) + 1.5;
      wisps.push({
        group,
        cx: island.cx + 0.5,
        cz: island.cz + 0.5,
        radius,
        angle: i * Math.PI + island.cx * 0.2,
        base: island.topY + 2.6 + i * 2.4,
        bob: i * 1.7,
        speed: 1 / radius, // one block a second around the island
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
        // About three blocks of shove, applied over a quarter second.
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

  // Two seconds of noise, reused by the thocks, whooshes and the wind.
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
  state.pickaxe = 0;
  state.inverted = false;
  state.warning = false;
  state.mining.progress = 0;
  state.mining.x = -1;
  state.craftOpen = false;
  state.pushTimer = 0;
  state.message = '';
  state.messageTimer = 0;
  el.toast.textContent = '';
  el.toast.classList.remove('show');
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
  // The camera rolls a half turn with the sky, so screen-right is world -X while inverted. Yaw is
  // taken in the screen's frame here, which is what keeps a rightward mouse turning the view right
  // on screen in both states: no control flips under the player when gravity does.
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
  ambient.intensity = 0.5 + flipMix * 0.25;

  for (const puff of clouds.children) {
    puff.position.x += dt * 0.6;
    if (puff.position.x > 110) puff.position.x -= 150;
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
  islands = info.islands;
  crystalsInWorld = info.crystals;

  rebuildAll();

  for (const sprite of crystalGlows) scene.remove(sprite);
  crystalGlows.length = 0;
  for (const light of crystalLights) scene.remove(light);
  crystalLights.length = 0;

  for (const [x, y, z] of info.crystals) {
    // Only ore with an open face gets a halo, set just outside that face so the rock it grows out
    // of does not swallow it.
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

  // A handful of real lights so the ore spills cyan across the rock around it.
  const lit = islands.filter((island) => island.clusters.length);
  for (const island of lit.slice(0, 4)) {
    const anchor = island.clusters[0];
    const light = new THREE.PointLight(0x63f2ea, 2.2, 18, 2);
    light.position.set(anchor.x, anchor.y - 1.2, anchor.z);
    scene.add(light);
    crystalLights.push(light);
  }

  spawnWisps();

  const home = islands[0];
  state.spawn.set(home.cx + 0.5, home.topY + HALF_HEIGHT + 0.02, home.cz + 0.5);
  player.pos.copy(state.spawn);
  player.vel.set(0, 0, 0);
  player.yaw = 0.7;
  player.pitch = -0.18;
  player.grounded = true;
  player.fallDistance = 0;
  player.invulnerable = 0;
  gSign = -1;
  state.inverted = false;
  state.flipTimer = FLIP_PERIOD;
  state.warning = false;
  state.pushTimer = 0;
  updateHud();
}

function setAvatarPose(pose) {
  body.armRight.rotation.x = pose === 'mine' ? -2.1 : -0.35;
  body.armRight.rotation.z = pose === 'mine' ? -0.12 : 0;
}

function placeAvatar() {
  const up = bodyUp();
  const forward = new THREE.Vector3(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3().crossVectors(up, forward);
  avatar.position.copy(player.pos);
  avatar.position.y += gSign * HALF_HEIGHT; // the model stands feet-first on whichever face gravity pulls toward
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
    const home = islands[0] ?? { cx: 32, cz: 32, r: 12, topY: 30 };
    const t = now / 1000;
    const crowd = crowdDirection(home);
    const angle = Math.atan2(crowd.z, crowd.x) + Math.PI + Math.sin(t * 0.05) * 0.12;
    const distance = home.r * 1.85 + 12;
    shotView = {
      pos: [home.cx + Math.cos(angle) * distance, home.topY + 6, home.cz + Math.sin(angle) * distance],
      look: [home.cx, home.topY - 2, home.cz],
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

// The direction, in the ground plane, from one island toward the rest of the archipelago.
function crowdDirection(island) {
  const dir = new THREE.Vector3();
  for (const other of islands) {
    if (other === island) continue;
    dir.x += other.cx - island.cx;
    dir.z += other.cz - island.cz;
  }
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
  return dir.normalize();
}

// The cluster on an island's underside nearest a wanted ground-plane direction.
function clusterToward(island, want) {
  let best = null;
  let bestScore = -Infinity;
  for (const cluster of island.clusters) {
    const dx = cluster.x - island.cx;
    const dz = cluster.z - island.cz;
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

// The island whose nearest neighbour is farthest: it can fill a shot alone, with open sky around it.
function loneliestIsland() {
  let best = islands[0];
  let bestGap = -Infinity;
  for (const island of islands) {
    if (!island.clusters.length) continue;
    let nearest = Infinity;
    for (const other of islands) {
      if (other === island) continue;
      nearest = Math.min(nearest, Math.hypot(other.cx - island.cx, other.cz - island.cz));
    }
    if (nearest > bestGap) { bestGap = nearest; best = island; }
  }
  return best;
}

function topSolidAt(x, z) {
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  if (cx < 0 || cz < 0 || cx >= WX || cz >= WZ) return -1;
  for (let y = WY - 1; y >= 0; y -= 1) if (solid(cx, y, cz)) return y;
  return -1;
}

// A standing miner for the staged scenes: feet on the given face, facing yaw, pickaxe raised.
function stageMiner(x, z, feetY, yaw) {
  player.pos.set(x, feetY + gSign * -HALF_HEIGHT, z);
  player.yaw = yaw;
  player.vel.set(0, 0, 0);
  setAvatarPose('mine');
  avatar.visible = true;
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
  state.pickaxe = 1;
  state.bestScore = 12480;
  document.getElementById('bestScore').textContent = String(state.bestScore);
  renderHotbar();
  updateHud();
  avatar.visible = true;
  setAvatarPose('stand');
  flipMix = 0;
  state.inverted = false;
  gSign = -1;
  state.flipTimer = 22.4;
  particles.length = 0;

  const home = islands[0];

  if (name === 'title') {
    state.mode = 'title';
    showScreen('title');
    hud.classList.add('hidden');
    avatar.visible = false;
    sunSprite.visible = true;
    moonSprite.visible = true;
    const crowd = crowdDirection(home);
    const angle = Math.atan2(crowd.z, crowd.x) + Math.PI * 0.82;
    const distance = home.r * 1.75 + 11;
    shotView = {
      pos: [home.cx + Math.cos(angle) * distance, home.topY + 5, home.cz + Math.sin(angle) * distance],
      look: [home.cx, home.topY - 1, home.cz],
      up: [0, 1, 0],
    };
    return;
  }

  if (name === 'inverted') {
    // One island alone against the violet sky: the player stands on its underside, the seam lighting him.
    const island = loneliestIsland();
    const crowd = crowdDirection(island);
    const cluster = clusterToward(island, crowd.clone().negate()) ?? island.clusters[0];
    const cell = cluster ? crystalCellNear(cluster) : null;
    state.inverted = true;
    gSign = 1;
    flipMix = 1;
    state.flipTimer = 21.4;
    state.crystals = 8;
    state.shards = 4;
    const cx = cluster ? cluster.x : island.cx + 0.5;
    const cz = cluster ? cluster.z : island.cz + 0.5;
    const cy = cell ? cell[1] : island.topY - 5;
    const out = new THREE.Vector3(cx - island.cx, 0, cz - island.cz).normalize();
    const side = new THREE.Vector3(-out.z, 0, out.x);

    // Stand beside the seam, on the underside, facing into the glow.
    const px = cx + side.x * 1.3;
    const pz = cz + side.z * 1.3;
    stageMiner(px, pz, cy, Math.atan2(cx - px, -(cz - pz)));

    // From below and a little wider: the island fills the frame, the sky only beyond its edge.
    const camDist = island.r * 0.62 + 3.4;
    const cam = new THREE.Vector3(cx, cy, cz).addScaledVector(out, camDist);
    cam.y = cy - 4.6;
    burst(cx + 0.5, cy - 0.2, cz + 0.5, 0x9bfff8, 18, 2.4);
    shotView = {
      pos: cam.toArray(),
      look: [cx + 0.5, cy - 0.9, cz + 0.5],
      up: [0, -1, 0],
    };
    updateHud();
    return;
  }

  if (name === 'cover') {
    // Daylight, low and close on the crowd-facing rim: a shallow cut in the turf has opened a seam in
    // the rock below the edge, and the player stands in it swinging at the crystal. Past the lip, the
    // rest of the archipelago and its clouds.
    const crowd = crowdDirection(home);
    const out = new THREE.Vector3(crowd.x, 0, crowd.z).normalize();
    const side = new THREE.Vector3(-out.z, 0, out.x);

    // The last solid column along the crowd direction is the rim.
    let rimT = home.r - 3;
    for (let t = home.r - 6; t <= home.r + 1; t += 1) {
      const x = Math.round(home.cx + out.x * t);
      const z = Math.round(home.cz + out.z * t);
      if (topSolidAt(x, z) >= 0) rimT = t;
    }
    const rimX = Math.round(home.cx + out.x * rimT);
    const rimZ = Math.round(home.cz + out.z * rimT);
    const rimTop = Math.max(6, topSolidAt(rimX, rimZ));

    // Cut a three-deep working face back from the rim, three blocks wide.
    for (let d = 1; d <= 3; d += 1) {
      for (let s = -1; s <= 1; s += 1) {
        const x = Math.round(rimX - out.x * d + side.x * s);
        const z = Math.round(rimZ - out.z * d + side.z * s);
        for (let y = rimTop; y >= rimTop - 2; y -= 1) {
          if (x > 0 && z > 0 && x < WX - 1 && z < WZ - 1) world[cellIndex(x, y, z)] = AIR;
        }
      }
    }
    // The exposed rock of the rim wall is the seam: three wide, two high, bright cyan.
    const seam = [];
    for (let s = -1; s <= 1; s += 1) {
      for (let h = 1; h <= 2; h += 1) {
        const x = rimX + Math.round(side.x * s);
        const z = rimZ + Math.round(side.z * s);
        const y = rimTop - h;
        if (x > 0 && z > 0 && x < WX - 1 && z < WZ - 1) {
          world[cellIndex(x, y, z)] = CRYSTAL;
          seam.push([x + 0.5, y + 0.5, z + 0.5]);
        }
      }
    }
    rebuildAll();

    // Light the seam, so the cover's foreground glows like it does in play.
    const seamLight = new THREE.PointLight(0x63f2ea, 3.4, 14, 2);
    seamLight.position.set(rimX + out.x * 0.4 + 0.5, rimTop - 1.2, rimZ + out.z * 0.4 + 0.5);
    scene.add(seamLight);
    const seamGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture, color: 0x8ffff8, blending: THREE.AdditiveBlending,
      depthWrite: false, transparent: true, opacity: 0.85, toneMapped: false,
    }));
    seamGlow.position.set(rimX + 0.5 - out.x * 1.0, rimTop - 1.0, rimZ + 0.5 - out.z * 1.0);
    seamGlow.scale.set(6.4, 6.4, 1);
    scene.add(seamGlow);

    // The miner stands in the cut, back to us, pickaxe into the seam.
    const px = rimX - out.x * 2.4 + 0.5;
    const pz = rimZ - out.z * 2.4 + 0.5;
    stageMiner(px, pz, rimTop - 2, Math.atan2(out.x, -out.z));
    state.crystals = 7;
    state.mining.x = Math.round(rimX + side.x * 0.5);
    state.mining.y = rimTop - 1;
    state.mining.z = Math.round(rimZ + side.z * 0.5);
    if (blockAt(state.mining.x, state.mining.y, state.mining.z) !== CRYSTAL) {
      state.mining.x = rimX;
      state.mining.z = rimZ;
    }
    state.mining.progress = BLOCKS[CRYSTAL].hardness * 0.7;
    const spark = seam[Math.floor(seam.length / 2)] ?? [rimX + 0.5, rimTop - 1, rimZ + 0.5];
    burst(spark[0], spark[1], spark[2], 0x9bfff8, 22, 2.2);

    const cam = new THREE.Vector3(px - out.x * 3.9, rimTop + 1.7, pz - out.z * 3.9)
      .addScaledVector(side, 1.2);
    shotView = {
      pos: cam.toArray(),
      look: [rimX + 0.5 + out.x * 1.2, rimTop - 0.2, rimZ + 0.5 + out.z * 1.2],
      up: [0, 1, 0],
    };
    updateHud();
    return;
  }

  // mining: the player works an underside seam with the crack stages and sparks showing, filmed from
  // off the island's edge so the ore reads against open violet sky instead of a wall of stone.
  const island = loneliestIsland();
  const crowd = crowdDirection(island);
  // The cluster nearest the rim on the side the rest of the archipelago does not sit behind.
  const cluster = clusterToward(island, crowd.clone().negate()) ?? island.clusters[0];
  const cell = cluster ? crystalCellNear(cluster) : null;
  if (!cell) return;
  const [x, y, z] = cell;
  state.inverted = true;
  gSign = 1;
  flipMix = 1;
  state.flipTimer = 33.6;
  state.crystals = 6;

  // Stand on the underside a step back from the ore, facing it, and hold the swing.
  const outward = new THREE.Vector3(x + 0.5 - island.cx, 0, z + 0.5 - island.cz).normalize();
  const side = new THREE.Vector3(-outward.z, 0, outward.x);
  const px = x + 0.5 + side.x * 2.4 + outward.x * 0.6;
  const pz = z + 0.5 + side.z * 2.4 + outward.z * 0.6;
  stageMiner(px, pz, y, Math.atan2(x + 0.5 - px, -(z + 0.5 - pz)));
  state.mining.x = x;
  state.mining.y = y;
  state.mining.z = z;
  state.mining.progress = BLOCKS[CRYSTAL].hardness * 0.74;
  updateHud();

  // Hold the camera out past the seam, low under the island, with the rim running away at the top of
  // the frame and the crystal centred.
  const cam = new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5)
    .addScaledVector(outward, island.r * 0.5 + 5.4)
    .addScaledVector(side, 2.8);
  cam.y = y - 2.2;
  burst(x + 0.5 - outward.x * 0.5, y - 0.05, z + 0.5 - outward.z * 0.5, 0x9bfff8, 26, 3.0);
  shotView = { pos: cam.toArray(), look: [x + 0.5, y + 0.35, z + 0.5], up: [0, -1, 0] };
  highlight.visible = true;
  highlight.position.set(x + 0.5, y + 0.5, z + 0.5);
}

// A shot keeps painting: the browser composites the drawing buffer it last saw, and a still frame
// stops being presented once it is handed to the compositor.
function runShot(name) {
  shotMode = true;
  stageShot(name);
  let painted = 0;
  function paint() {
    if (avatar.visible) placeAvatar();
    updateCamera(performance.now() / 1000);
    updateSky(1 / 60);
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
