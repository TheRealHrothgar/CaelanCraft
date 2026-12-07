// Caelancraft — procedural 16×16 tile painters. See src/CONTRACTS.md §15 and docs/SPEC-gameplay.md §2.2–§2.5.
//
// PURE: no DOM, no three, no Math.random; the only import is circuitTiles.js (the powder-and-circuits tiles and the Powder
// Keg's painters, DESIGN-circuits §6.2.9). Every tile is painted from a private mulberry32 stream
// seeded with fnv1a(tileName), so textures never depend on the world seed and are bit-identical across runs.
// Output is a Uint8ClampedArray(16*16*4) in RGBA order with idx = (y*16 + x)*4; y grows DOWN the tile image
// (row 0 is the world-up edge of side faces, see CONTRACTS.md §0 — flipY = false).
import { CIRCUIT_TILE_NAMES, CIRCUIT_RECIPES } from './circuitTiles.js';

const W = 16;
const H = 16;
const PIXELS = W * H;
const BYTES = PIXELS * 4;

/**
 * Tile id → tile name. Names are the lower_snake form of the `TILE` keys in blocks.js.
 * @type {Readonly<Record<number, string>>}
 */
export const TILE_NAMES = Object.freeze({
  0: 'stone',
  1: 'dirt',
  2: 'grass_top',
  3: 'grass_side',
  4: 'cobblestone',
  5: 'oak_planks',
  6: 'bedrock',
  7: 'water',
  8: 'sand',
  9: 'gravel',
  10: 'oak_log_side',
  11: 'oak_log_end',
  12: 'oak_leaves',
  13: 'glass',
  14: 'coal_ore',
  15: 'iron_ore',
  16: 'gold_ore',
  17: 'diamond_ore',
  18: 'sandstone_top',
  19: 'sandstone_side',
  20: 'snow',
  21: 'snowy_grass_side',
  22: 'bricks',
  23: 'bookshelf',
  24: 'stone_bricks',
  25: 'wool_white',
  26: 'wool_red',
  27: 'rune',
  28: 'spruce_log_side',
  29: 'spruce_log_end',
  30: 'spruce_planks',
  31: 'spruce_leaves',
  32: 'birch_log_side',
  33: 'birch_log_end',
  34: 'birch_planks',
  35: 'birch_leaves',
  36: 'granite',
  37: 'diorite',
  38: 'andesite',
  39: 'slate',
  40: 'mossy_cobblestone',
  41: 'mossy_stone_bricks',
  42: 'obsidian',
  43: 'clay',
  44: 'red_sand',
  45: 'ice',
  46: 'packed_ice',
  47: 'coal_block',
  48: 'iron_block',
  49: 'gold_block',
  50: 'diamond_block',
  51: 'copper_block',
  52: 'glowstone',
  53: 'honeycomb',
  54: 'hay_bale_side',
  55: 'hay_bale_top',
  56: 'pumpkin_side',
  57: 'pumpkin_top',
  58: 'wool_orange',
  59: 'wool_yellow',
  60: 'wool_lime',
  61: 'wool_green',
  62: 'wool_cyan',
  63: 'wool_light_blue',
  64: 'wool_blue',
  65: 'wool_purple',
  66: 'wool_magenta',
  67: 'wool_pink',
  68: 'wool_brown',
  69: 'wool_black',
  70: 'wool_gray',
  71: 'wool_light_gray',
  72: 'black_hole',
  73: 'campfire_side',
  74: 'campfire_top',
  75: 'barrel_side',
  76: 'barrel_top',
  // v0.9 survival tiles (docs/DESIGN-survival.md §8.1)
  77: 'copper_ore',
  78: 'tin_ore',
  79: 'honeyberry_bush',
  80: 'honeyberry_bush_bare',
  81: 'tussock',
  82: 'cattails_side',
  83: 'cattails_top',
  84: 'tuber_plant',
  85: 'prickly_pear',
  86: 'prickly_pear_bare',
  87: 'stump_side',
  88: 'stump_top',
  89: 'kiln_side',
  90: 'kiln_top',
  91: 'bloomery_side',
  92: 'bloomery_top',
  93: 'forge_side',
  94: 'forge_top',
  95: 'basket_side',
  96: 'basket_top',
  97: 'hide_side',
  98: 'hide_top',
  99: 'remains_side',
  100: 'remains_top',
  101: 'plant_top_clear',
  102: 'loose_stones',
  103: 'fallen_branches',
  104: 'fire_pit_side',
  105: 'lab_side', // §94
  106: 'lab_top',
  107: 'pennant', // §101
  108: 'hawking_seed', // §109
  109: 'portal_side', // §110
  110: 'portal_top',
  // v0.11 (CONTRACTS §67)
  195: 'workbench_side',
  196: 'workbench_top',
  // v0.11 (CONTRACTS §69, §70)
  197: 'snare',
  198: 'snare_baited',
  199: 'snare_sprung',
  200: 'loose_stones_flint',
  201: 'litter_rock',
  202: 'litter_flint',
  203: 'litter_stick',
  // v0.14 (§76 water)
  204: 'tainted_water',
  // §80 farming: a planted seed and its sprout
  205: 'seedbed',
  206: 'sprout',
  // v0.14 (§76 flora): the wild plants of generation 3
  208: 'honeycap_mushroom',
  209: 'frecklecap_mushroom',
  210: 'onion_plant',
  211: 'carrot_plant',
  212: 'hazel_thicket',
  213: 'hazel_thicket_bare',
  214: 'crab_apple_bush',
  215: 'crab_apple_bush_bare',
  216: 'healwort_plant',
  217: 'healwort_plant_bare',
  // §81: the plants that are not food
  218: 'fern',
  219: 'meadow_daisies',
  220: 'thistle',
  221: 'hemlock',
  222: 'nightshade_bush',
  223: 'flax',
  224: 'aloe',
  // §85 (a place to stay): the spring's side and its two tops, the well's picture
  207: 'spring_side',
  225: 'spring_top',
  226: 'spring_drawn_top',
  227: 'well',
  // v0.14 (§76 fauna): the ground nest
  228: 'ground_nest',
  229: 'ground_nest_empty',
  230: 'litter_nest',
  231: 'litter_egg',
  // §85: the well's skin, the rain barrel's picture and skin, the grass bed, the bed's picture and skin
  232: 'well_skin',
  233: 'rain_barrel',
  234: 'rain_barrel_skin',
  235: 'grass_bed',
  236: 'bed',
  237: 'bed_skin',
  // §89 (the aquifer): wet dark rock with water seeping from its cracks
  238: 'aquifer_side',
  239: 'aquifer_top',
  // powder and circuits: 160–194 (DESIGN-circuits §1.4), painted by circuitTiles.js
  ...CIRCUIT_TILE_NAMES,
  240: 'zombie_face',
  241: 'zombie_head_side',
  242: 'zombie_scalp',
  243: 'zombie_shirt',
  244: 'zombie_trousers',
  245: 'zombie_sole',
  250: 'watcher_stone',
  251: 'watcher_cracks',
  252: 'watcher_smoke',
  255: 'missing',
});

// ---------------------------------------------------------------------------------------------------------------
// PRNG (SPEC-gameplay §2.3, verbatim). Private copies — tiles.js must not import noise.js.
// ---------------------------------------------------------------------------------------------------------------

/** @typedef {() => number} Rng  uniform in [0,1) */

/**
 * @param {number} a uint32 seed
 * @returns {Rng}
 */
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * FNV-1a 32-bit over UTF-16 code units.
 * @param {string} s
 * @returns {number} uint32
 */
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** @param {string} seedName @returns {Rng} */
function makeRng(seedName) {
  return mulberry32(fnv1a(seedName));
}

// ---------------------------------------------------------------------------------------------------------------
// Pixel helpers (SPEC-gameplay §2.3). All channel writes go through a Uint8ClampedArray, which clamps to 0..255
// for free, so `adj(hex, d)` is expressed as "set to hex with delta d" and clamping never needs explicit code.
// Colours are packed 0xRRGGBB numbers.
// ---------------------------------------------------------------------------------------------------------------

/** @returns {number} byte offset of pixel (x, y) */
function idx(x, y) {
  return (y * W + x) * 4;
}

/** Wrap a (possibly out-of-range, possibly negative) pixel coordinate into 0..15 without `%`. */
function wrap16(v) {
  return v - Math.floor(v / 16) * 16;
}

/** `randInt(a, b)`: uniform integer in [a, b] inclusive. */
function randInt(rng, a, b) {
  return a + Math.floor(rng() * (b - a + 1));
}

/** `pick(list)`: uniform element of a non-empty list. */
function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

/** `fill(hex)`: every pixel to hex, alpha 255. */
function fill(px, hex) {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  for (let i = 0; i < BYTES; i += 4) {
    px[i] = r;
    px[i + 1] = g;
    px[i + 2] = b;
    px[i + 3] = 255;
  }
}

/**
 * `set(x, y, adj(hex, d), a)`: pixel (x, y) ← hex with `d` added to every channel (clamped). Callers pass
 * in-range coordinates; wrap with `wrap16` first where a recipe says "wrap".
 */
function set(px, x, y, hex, d = 0, a = 255) {
  const i = idx(x, y);
  px[i] = ((hex >> 16) & 255) + d;
  px[i + 1] = ((hex >> 8) & 255) + d;
  px[i + 2] = (hex & 255) + d;
  px[i + 3] = a;
}

/** `adj(pixel, d)`: add `d` to the R,G,B of the existing pixel (clamped); alpha untouched. */
function adjAt(px, x, y, d) {
  const i = idx(x, y);
  px[i] += d;
  px[i + 1] += d;
  px[i + 2] += d;
}

/** Signed noise delta in [-amp, amp] — the §2.3 formula `round((rng()*2-1)*amp)`. */
function delta(rng, amp) {
  return Math.round((rng() * 2 - 1) * amp);
}

/** `noise(amp)`: independent per-pixel grey delta added to R,G,B (alpha untouched). Pixels in idx order. */
function noise(px, rng, amp) {
  for (let i = 0; i < BYTES; i += 4) {
    const d = delta(rng, amp);
    px[i] += d;
    px[i + 1] += d;
    px[i + 2] += d;
  }
}

/** `cellNoise(size, amp)`: one grey delta per size×size cell, cells in row-major order. */
function cellNoise(px, rng, size, amp) {
  for (let cy = 0; cy < H; cy += size) {
    for (let cx = 0; cx < W; cx += size) {
      const d = delta(rng, amp);
      const yEnd = Math.min(cy + size, H);
      const xEnd = Math.min(cx + size, W);
      for (let y = cy; y < yEnd; y++) {
        for (let x = cx; x < xEnd; x++) adjAt(px, x, y, d);
      }
    }
  }
}

/** `speck(count, colors)`: `count` random pixels each set to a random listed colour (alpha 255). */
function speck(px, rng, count, colors) {
  for (let k = 0; k < count; k++) {
    const x = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    set(px, x, y, pick(rng, colors));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Recipes (SPEC-gameplay §2.4). Each is `(px, rng) => void` where `rng` is seeded with the tile's own name.
// Composite recipes (grass_side, snowy_grass_side, ores, bookshelf) first run another tile's recipe with THAT
// tile's seed so the shared base is pixel-identical, then continue with their own stream.
// ---------------------------------------------------------------------------------------------------------------

/** 0 stone */
function paintStone(px, rng) {
  fill(px, 0x7e7e7e);
  cellNoise(px, rng, 2, 14);
  noise(px, rng, 5);
  speck(px, rng, 6, [0x6a6a6a]);
}

/** 1 dirt */
function paintDirt(px, rng) {
  fill(px, 0x866043);
  cellNoise(px, rng, 2, 16);
  noise(px, rng, 6);
  speck(px, rng, 10, [0x9b7653]);
  speck(px, rng, 6, [0x5c3f2a]);
}

/** 2 grass_top */
function paintGrassTop(px, rng) {
  fill(px, 0x5e9e3a);
  cellNoise(px, rng, 2, 18);
  noise(px, rng, 6);
  speck(px, rng, 8, [0x78b84a]);
  speck(px, rng, 8, [0x4a7f2c]);
}

/**
 * Shared shape of grass_side / snowy_grass_side: dirt base (seed "dirt"), then an overhang of `hMin + randInt(0,
 * hRand)` rows per column in `topHex ± topJitter`, and the dirt pixel just beneath darkened by `shade`.
 */
function paintOverhangSide(px, rng, hMin, hRand, topHex, topJitter, shade) {
  paintDirt(px, makeRng('dirt'));
  for (let x = 0; x < W; x++) {
    const h = hMin + randInt(rng, 0, hRand);
    for (let y = 0; y < h; y++) set(px, x, y, topHex, randInt(rng, -topJitter, topJitter));
    adjAt(px, x, h, shade);
  }
}

/** 3 grass_side — dirt base; per column h = 2 + randInt(0,2) rows of #5E9E3A ±10; (x,h) darkened by 14. */
function paintGrassSide(px, rng) {
  paintOverhangSide(px, rng, 2, 2, 0x5e9e3a, 10, -14);
}

/** 21 snowy_grass_side — dirt base; per column h = 3 + randInt(0,1) rows of #F2F8F8 ±4; (x,h) darkened by 10. */
function paintSnowyGrassSide(px, rng) {
  paintOverhangSide(px, rng, 3, 1, 0xf2f8f8, 4, -10);
}

/** 4 cobblestone — toroidal Voronoi with 9 seeds; thin mortar where the two nearest seeds are nearly tied. */
function paintCobblestone(px, rng) {
  const SEEDS = 9;
  const sx = new Array(SEEDS);
  const sy = new Array(SEEDS);
  const sg = new Array(SEEDS);
  for (let i = 0; i < SEEDS; i++) {
    sx[i] = randInt(rng, 0, 15);
    sy[i] = randInt(rng, 0, 15);
    sg[i] = 128 + randInt(rng, -22, 22);
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let d1 = Infinity;
      let d2 = Infinity;
      let g = 128;
      for (let i = 0; i < SEEDS; i++) {
        const ax = Math.abs(x - sx[i]);
        const ay = Math.abs(y - sy[i]);
        const dx = Math.min(ax, 16 - ax);
        const dy = Math.min(ay, 16 - ay);
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          g = sg[i];
        } else if (d < d2) {
          d2 = d;
        }
      }
      if (d2 - d1 < 1.2) {
        set(px, x, y, 0x4a4a4a, randInt(rng, -4, 4));
      } else {
        set(px, x, y, (g << 16) | (g << 8) | g, randInt(rng, -6, 6));
      }
    }
  }
}

/** 5 oak_planks — four 4-row planks with dark seams, staggered end seams and grain streaks. */
function paintOakPlanks(px, rng) {
  paintPlanks(px, rng, 0xa2824e, 0x6e5533);
}

/** Shared plank layout for oak / spruce / birch planks. */
function paintPlanks(px, rng, BASE, SEAM) {
  const END_SEAM_X = [11, 3, 13, 6];
  fill(px, BASE);
  // Per-plank tint on the plank body rows 4p..4p+2.
  for (let p = 0; p < 4; p++) {
    const d = randInt(rng, -8, 8);
    for (let y = 4 * p; y < 4 * p + 3; y++) {
      for (let x = 0; x < W; x++) adjAt(px, x, y, d);
    }
  }
  // Horizontal seams.
  for (const y of [3, 7, 11, 15]) {
    for (let x = 0; x < W; x++) set(px, x, y, SEAM);
  }
  // Vertical end seams, one per plank.
  for (let p = 0; p < 4; p++) {
    const x = END_SEAM_X[p];
    for (let y = 4 * p; y < 4 * p + 3; y++) set(px, x, y, SEAM);
  }
  // Grain streaks: 3 per plank, wrapping in x.
  for (let p = 0; p < 4; p++) {
    for (let s = 0; s < 3; s++) {
      const x0 = randInt(rng, 0, 15);
      const y = 4 * p + randInt(rng, 0, 2);
      const len = randInt(rng, 3, 6);
      for (let k = 0; k < len; k++) adjAt(px, wrap16(x0 + k), y, -14);
    }
  }
  noise(px, rng, 5);
}

/** 6 bedrock */
function paintBedrock(px, rng) {
  fill(px, 0x565656);
  cellNoise(px, rng, 2, 30);
  noise(px, rng, 8);
  speck(px, rng, 8, [0x2b2b2b]);
  speck(px, rng, 6, [0x8e8e8e]);
}

/** 7 water — blue noise, 6 lighter ripples of length 3 (wrap x), alpha 178 everywhere. */
function paintWater(px, rng) {
  fill(px, 0x3b6fd9);
  cellNoise(px, rng, 2, 12);
  noise(px, rng, 4);
  for (let k = 0; k < 6; k++) {
    const x0 = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    for (let i = 0; i < 3; i++) set(px, wrap16(x0 + i), y, 0x6a9bf0);
  }
  for (let i = 3; i < BYTES; i += 4) px[i] = 178;
}

/** 8 sand */
function paintSand(px, rng) {
  fill(px, 0xdbcfa3);
  cellNoise(px, rng, 2, 10);
  noise(px, rng, 5);
  speck(px, rng, 6, [0xc7b98a]);
}

/** 9 gravel — 40 small grey pebbles (1×1, 2×1, 1×2; wrap) over a grey base. */
function paintGravel(px, rng) {
  const SHAPES = [[1, 1], [2, 1], [1, 2]];
  fill(px, 0x7f7c7a);
  for (let k = 0; k < 40; k++) {
    const x0 = randInt(rng, 0, 15);
    const y0 = randInt(rng, 0, 15);
    const [w, h] = pick(rng, SHAPES);
    const g = randInt(rng, 94, 163);
    const hex = (g << 16) | (g << 8) | g;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) set(px, wrap16(x0 + dx), wrap16(y0 + dy), hex);
    }
  }
  noise(px, rng, 6);
}

/** 10 oak_log_side — vertical bark stripes with 3 dark cracks (clipped at the bottom edge). */
function paintOakLogSide(px, rng) {
  paintBarkSide(px, rng, 0x6b5032, 0x4a3620);
}

/** Shared bark: per-column ±16 stripes over `barkHex`, then 3 vertical cracks in `crackHex`, noise 5. */
function paintBarkSide(px, rng, barkHex, crackHex) {
  fill(px, barkHex);
  for (let x = 0; x < W; x++) {
    const d = randInt(rng, -16, 16);
    for (let y = 0; y < H; y++) adjAt(px, x, y, d);
  }
  for (let k = 0; k < 3; k++) {
    const x = randInt(rng, 0, 15);
    const y0 = randInt(rng, 0, 8);
    const len = randInt(rng, 5, 10);
    const yEnd = Math.min(y0 + len, H);
    for (let y = y0; y < yEnd; y++) set(px, x, y, crackHex);
  }
  noise(px, rng, 5);
}

/** 11 oak_log_end — Chebyshev rings: bark rim (r ≥ 6.5), rings at r ∈ {4.5, 2.5, 0.5}, wood elsewhere. */
function paintOakLogEnd(px, rng) {
  paintLogEnd(px, rng, 0x6b5032, 0x8f7345, 0xaf8f5a);
}

/** Shared log end: bark rim, ring and wood colours. */
function paintLogEnd(px, rng, barkHex, ringHex, woodHex) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (r >= 6.5) {
        set(px, x, y, barkHex, randInt(rng, -10, 10));
      } else if (r === 4.5 || r === 2.5 || r === 0.5) {
        set(px, x, y, ringHex);
      } else {
        set(px, x, y, woodHex);
      }
    }
  }
  // noise(6) on the non-bark interior only.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (r < 6.5) adjAt(px, x, y, delta(rng, 6));
    }
  }
}

/** 12 oak_leaves — green noise; ~22% of pixels become alpha-0 holes (RGB kept so cutout edges stay green). */
function paintOakLeaves(px, rng) {
  paintLeaves(px, rng, 0x4a8a2c, 0x6baf3c);
}

/** Shared leaves: base + speck colour, ~22% alpha-0 holes. */
function paintLeaves(px, rng, baseHex, speckHex) {
  fill(px, baseHex);
  cellNoise(px, rng, 2, 16);
  noise(px, rng, 8);
  speck(px, rng, 12, [speckHex]);
  for (let i = 3; i < BYTES; i += 4) px[i] = rng() < 0.22 ? 0 : 255;
}

/** 13 glass — transparent white interior, opaque pale frame with white corners and two diagonal streaks. */
function paintGlass(px) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const onX = x === 0 || x === 15;
      const onY = y === 0 || y === 15;
      if (onX && onY) set(px, x, y, 0xffffff);
      else if (onX || onY) set(px, x, y, 0xe1eef3);
      else set(px, x, y, 0xffffff, 0, 0);
    }
  }
  for (let x = 1; x <= 4; x++) set(px, x, 5 - x, 0xe8f4fa);
  for (let x = 1; x <= 8; x++) set(px, x, 9 - x, 0xe8f4fa);
}

/**
 * 14–17 ores — stone base (seed "stone"), then `count` blobs. Each blob is anchored at (x,y) ∈ [1,13]² and
 * covers (x,y), (x+1,y), (x,y+1) always, (x+1,y+1) with p 0.5, (x−1,y) with p 0.35, (x,y+2) with p 0.25.
 * Every blob pixel is `main` with p 0.7 else `dark`; the anchor pixel becomes `highlight` when given.
 */
function paintOre(px, rng, count, main, dark, highlight = null) {
  paintStone(px, makeRng('stone'));
  for (let k = 0; k < count; k++) {
    const x = randInt(rng, 1, 13);
    const y = randInt(rng, 1, 13);
    set(px, x, y, highlight !== null ? highlight : oreColor(rng, main, dark));
    set(px, x + 1, y, oreColor(rng, main, dark));
    set(px, x, y + 1, oreColor(rng, main, dark));
    if (rng() < 0.5) set(px, x + 1, y + 1, oreColor(rng, main, dark));
    if (rng() < 0.35) set(px, x - 1, y, oreColor(rng, main, dark));
    if (rng() < 0.25) set(px, x, y + 2, oreColor(rng, main, dark));
  }
}

/** `main` with probability 0.7, else `dark`. */
function oreColor(rng, main, dark) {
  return rng() < 0.7 ? main : dark;
}

function paintCoalOre(px, rng) {
  paintOre(px, rng, 6, 0x161616, 0x3b3b3b);
}
function paintIronOre(px, rng) {
  paintOre(px, rng, 5, 0xd8af93, 0xb08466);
}
function paintGoldOre(px, rng) {
  paintOre(px, rng, 5, 0xfcee4b, 0xd4a82a);
}
function paintDiamondOre(px, rng) {
  paintOre(px, rng, 5, 0x5decf5, 0x2fb5c7, 0xe8ffff);
}

/** 18 sandstone_top */
function paintSandstoneTop(px, rng) {
  fill(px, 0xe0d5a8);
  cellNoise(px, rng, 2, 8);
  noise(px, rng, 4);
}

/** 19 sandstone_side — light cap rows, darker base rows, dotted strata at rows 5, 9, 13. */
function paintSandstoneSide(px, rng) {
  fill(px, 0xd9cd9d);
  for (let x = 0; x < W; x++) {
    set(px, x, 0, 0xe3d9af);
    set(px, x, 1, 0xe3d9af);
    set(px, x, 14, 0xcdbf8b);
    set(px, x, 15, 0xb9a874);
  }
  for (const y of [5, 9, 13]) {
    for (let x = 0; x < W; x++) {
      if (rng() < 0.7) set(px, x, y, 0xc3b27b);
    }
  }
  noise(px, rng, 5);
}

/** 20 snow */
function paintSnow(px, rng) {
  fill(px, 0xf2f8f8);
  cellNoise(px, rng, 2, 6);
  noise(px, rng, 3);
  speck(px, rng, 5, [0xdce6e6]);
}

/**
 * Shared brick layout for bricks / stone_bricks. Band b = floor(y/4), offset o = (b%2)*4. Mortar where
 * y%4 == 3 or (x+o)%8 == 7; otherwise a per-brick base tint (brick id (b, floor((x+o)/8))) plus per-pixel jitter.
 * (Plain `%` is fine here: x, y, o are never negative.)
 */
function paintBrickLayout(px, rng, mortarHex, mortarJitter, brickHex, brickJitter, pixelJitter) {
  // Per-brick base offsets, 4 bands × up to 3 brick columns (floor((x+o)/8) ∈ {0,1,2}).
  const brickD = new Array(4 * 3);
  for (let i = 0; i < brickD.length; i++) brickD[i] = randInt(rng, -brickJitter, brickJitter);
  for (let y = 0; y < H; y++) {
    const b = Math.floor(y / 4);
    const o = (b % 2) * 4;
    for (let x = 0; x < W; x++) {
      if (y % 4 === 3 || (x + o) % 8 === 7) {
        set(px, x, y, mortarHex, randInt(rng, -mortarJitter, mortarJitter));
      } else {
        const col = Math.floor((x + o) / 8);
        set(px, x, y, brickHex, brickD[b * 3 + col] + randInt(rng, -pixelJitter, pixelJitter));
      }
    }
  }
}

/** 22 bricks */
function paintBricks(px, rng) {
  paintBrickLayout(px, rng, 0xb4aea5, 4, 0x965040, 10, 5);
}

/** 24 stone_bricks — bricks layout in greys plus 3 chipped pixels. */
function paintStoneBricks(px, rng) {
  paintBrickLayout(px, rng, 0x4f4f4f, 4, 0x7a7a7a, 12, 5);
  for (let k = 0; k < 3; k++) adjAt(px, randInt(rng, 0, 15), randInt(rng, 0, 15), -20);
}

/** 23 bookshelf — oak_planks base (seed "oak_planks"); two shelves (rows 1–6, 9–14) packed with books. */
function paintBookshelf(px, rng) {
  const SHELF_BACK = 0x2b1f14;
  const WIDTHS = [1, 2, 2, 2, 3];
  const COLORS = [0xb23a2e, 0x3b5daa, 0x4e8c3a, 0xc8a43a, 0x7d4faf, 0xd9d2c4, 0x6a4a2b];
  const HEIGHTS = [5, 6, 6];
  paintOakPlanks(px, makeRng('oak_planks'));
  for (const shelfTop of [1, 9]) {
    for (let y = shelfTop; y <= shelfTop + 5; y++) {
      for (let x = 0; x < W; x++) set(px, x, y, SHELF_BACK);
    }
    let x = 0;
    while (x < W) {
      const w = pick(rng, WIDTHS);
      const color = pick(rng, COLORS);
      const h = pick(rng, HEIGHTS);
      const xEnd = Math.min(x + w - 1, 15);
      const yTop = shelfTop + 6 - h;
      const yBot = shelfTop + 5;
      for (let y = yTop; y <= yBot; y++) {
        for (let bx = x; bx <= xEnd; bx++) set(px, bx, y, color);
        adjAt(px, xEnd, y, -30);
      }
      x += w;
    }
  }
}

/** 25/26 wool — diagonal weave (every 4th diagonal darker / lighter) over a base colour, then soft noise. */
function paintWool(px, rng, baseHex) {
  fill(px, baseHex);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = (x + y) % 4;
      if (k === 0) adjAt(px, x, y, -14);
      else if (k === 2) adjAt(px, x, y, 6);
    }
  }
  cellNoise(px, rng, 2, 6);
  noise(px, rng, 4);
}
function paintWoolWhite(px, rng) {
  paintWool(px, rng, 0xe9ecec);
}
function paintWoolRed(px, rng) {
  paintWool(px, rng, 0xa12722);
}

/**
 * Draw a 1-px line from (x0,y0) to (x1,y1) with `hex` (DDA over the longer axis; endpoints inclusive).
 * Coordinates outside the tile are skipped.
 */
function line(px, x0, y0, x1, y1, hex) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    if (x >= 0 && x < W && y >= 0 && y < H) set(px, x, y, hex);
  }
}

/**
 * 27 rune — the Rune Block: dark slate (0x2a2633, noise 6) with a glowing cyan honeycomb rune: a pointy-top
 * hexagon outline of radius 6 centred on (7.5, 7.5), three alternate spokes to the corners, a bright centre
 * dot, and a dim halo on the pixels next to the outline. Seed "rune".
 */
function paintRune(px, rng) {
  fill(px, 0x2a2633);
  noise(px, rng, 6);
  const CX = 7.5;
  const CY = 7.5;
  const R = 6;
  const corners = [];
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k - 90) * Math.PI) / 180; // pointy-top: first corner straight up
    corners.push([CX + R * Math.cos(a), CY + R * Math.sin(a)]);
  }
  // Halo first so the bright outline overwrites it where they coincide.
  for (let k = 0; k < 6; k++) {
    const [ax, ay] = corners[k];
    const [bx, by] = corners[(k + 1) % 6];
    const hx = (ax + bx) / 2 > CX ? 1 : -1;
    const hy = (ay + by) / 2 > CY ? 1 : -1;
    line(px, ax + hx, ay + hy, bx + hx, by + hy, 0x355a6b);
  }
  for (let k = 0; k < 6; k++) {
    const [ax, ay] = corners[k];
    const [bx, by] = corners[(k + 1) % 6];
    line(px, ax, ay, bx, by, 0x7be8ff);
  }
  for (let k = 0; k < 6; k += 2) line(px, CX, CY, corners[k][0], corners[k][1], 0x5fc8e8);
  set(px, 7, 7, 0xd8f8ff);
  set(px, 8, 7, 0xd8f8ff);
  set(px, 7, 8, 0xd8f8ff);
  set(px, 8, 8, 0xd8f8ff);
}

// ---------------------------------------------------------------------------------------------------------------
// v0.4 block batch (tiles 28–71). Same rules: own-name seed, alpha 255 except leaves (holes) and ice (alpha 200).
// ---------------------------------------------------------------------------------------------------------------

/** 28/29/30/31 spruce — dark brown bark and planks, deep blue-green needles. */
function paintSpruceLogSide(px, rng) {
  paintBarkSide(px, rng, 0x3f2c1b, 0x24180d);
}
function paintSpruceLogEnd(px, rng) {
  paintLogEnd(px, rng, 0x3f2c1b, 0x6b4c2c, 0x8a6740);
}
function paintSprucePlanks(px, rng) {
  paintPlanks(px, rng, 0x735434, 0x45311c);
}
function paintSpruceLeaves(px, rng) {
  paintLeaves(px, rng, 0x2e5a3a, 0x427a50);
}

/** 32 birch_log_side — near-white bark with short dark horizontal lenticels. */
function paintBirchLogSide(px, rng) {
  fill(px, 0xd8d4c6);
  cellNoise(px, rng, 2, 6);
  for (let k = 0; k < 9; k++) {
    const x0 = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    const len = randInt(rng, 2, 5);
    for (let i = 0; i < len; i++) set(px, wrap16(x0 + i), y, 0x2e2a24, randInt(rng, -6, 6));
  }
  noise(px, rng, 4);
}
/** 33/34/35 birch end, planks, leaves. */
function paintBirchLogEnd(px, rng) {
  paintLogEnd(px, rng, 0xd8d4c6, 0xb59c6a, 0xd2bc85);
}
function paintBirchPlanks(px, rng) {
  paintPlanks(px, rng, 0xc8b47a, 0x8f7c4c);
}
function paintBirchLeaves(px, rng) {
  paintLeaves(px, rng, 0x6a9a3a, 0x8cbc52);
}

/** Speckled igneous stones: base, cell noise, then two speck colours. */
function paintSpeckled(px, rng, baseHex, cellAmp, a, aCount, b, bCount) {
  fill(px, baseHex);
  cellNoise(px, rng, 2, cellAmp);
  noise(px, rng, 5);
  speck(px, rng, aCount, a);
  speck(px, rng, bCount, b);
}
/** 36 granite */
function paintGranite(px, rng) {
  paintSpeckled(px, rng, 0x9a6a55, 12, [0xb88a74, 0xc49a84], 22, [0x6e4636], 14);
}
/** 37 diorite */
function paintDiorite(px, rng) {
  paintSpeckled(px, rng, 0xbdbdbd, 10, [0xe6e6e6, 0xf4f4f4], 24, [0x7f7f7f, 0x5e5e5e], 18);
}
/** 38 andesite */
function paintAndesite(px, rng) {
  paintSpeckled(px, rng, 0x868886, 12, [0x9c9e9c], 16, [0x666866], 16);
}

/** 39 slate — blue-grey layers: per-row tint bands with a few darker cleavage lines. */
function paintSlate(px, rng) {
  fill(px, 0x4a5058);
  for (let y = 0; y < H; y++) {
    const d = randInt(rng, -8, 8);
    for (let x = 0; x < W; x++) adjAt(px, x, y, d);
  }
  for (let k = 0; k < 4; k++) {
    const y = randInt(rng, 0, 15);
    const x0 = randInt(rng, 0, 15);
    const len = randInt(rng, 5, 11);
    for (let i = 0; i < len; i++) set(px, wrap16(x0 + i), y, 0x30343a);
  }
  noise(px, rng, 4);
}

/** Moss overlay: `count` green 1–3 px clumps over whatever is already painted. */
function moss(px, rng, count) {
  const MOSS = [0x4f7a32, 0x5d8c3a, 0x3e6428];
  for (let k = 0; k < count; k++) {
    const x = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    const c = pick(rng, MOSS);
    set(px, x, y, c);
    if (rng() < 0.6) set(px, wrap16(x + 1), y, c);
    if (rng() < 0.4) set(px, x, wrap16(y + 1), c);
  }
}
/** 40 mossy_cobblestone — cobblestone base (seed "cobblestone") + moss. */
function paintMossyCobblestone(px, rng) {
  paintCobblestone(px, makeRng('cobblestone'));
  moss(px, rng, 26);
}
/** 41 mossy_stone_bricks — stone_bricks base (seed "stone_bricks") + moss. */
function paintMossyStoneBricks(px, rng) {
  paintStoneBricks(px, makeRng('stone_bricks'));
  moss(px, rng, 22);
}

/** 42 obsidian — near-black violet with glassy purple glints. */
function paintObsidian(px, rng) {
  fill(px, 0x150f22);
  cellNoise(px, rng, 2, 8);
  noise(px, rng, 3);
  speck(px, rng, 14, [0x3b2a5c, 0x4c3878]);
  speck(px, rng, 4, [0x7a63a8]);
}

/** 43 clay */
function paintClay(px, rng) {
  fill(px, 0x9fa4b0);
  cellNoise(px, rng, 2, 8);
  noise(px, rng, 4);
  speck(px, rng, 8, [0x8a8f9b]);
}

/** 44 red_sand */
function paintRedSand(px, rng) {
  fill(px, 0xbe6a2c);
  cellNoise(px, rng, 2, 10);
  noise(px, rng, 5);
  speck(px, rng, 6, [0xa4581f]);
}

/** 45 ice — pale blue with white crack lines, alpha 200 everywhere (translucent layer). */
function paintIce(px, rng) {
  fill(px, 0x8cb4f0);
  cellNoise(px, rng, 2, 8);
  noise(px, rng, 3);
  for (let k = 0; k < 3; k++) {
    line(px, randInt(rng, 0, 15), randInt(rng, 0, 15), randInt(rng, 0, 15), randInt(rng, 0, 15), 0xdcebff);
  }
  for (let i = 3; i < BYTES; i += 4) px[i] = 200;
}

/** 46 packed_ice — denser, opaque, faint frost specks. */
function paintPackedIce(px, rng) {
  fill(px, 0x8aa8e0);
  cellNoise(px, rng, 2, 6);
  noise(px, rng, 3);
  speck(px, rng, 16, [0xb4ccf4, 0xc8dcff]);
}

/**
 * Storage blocks (coal / iron / gold / diamond / copper): a bevelled plate — light rim on the top-left edges,
 * dark rim on the bottom-right, a soft diagonal sheen, then fine noise.
 */
function paintStorage(px, rng, baseHex, lightHex, darkHex, amp) {
  fill(px, baseHex);
  cellNoise(px, rng, 4, amp);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x === 0 || y === 0) set(px, x, y, lightHex);
      else if (x === 15 || y === 15) set(px, x, y, darkHex);
      else if (x + y === 9 || x + y === 10) adjAt(px, x, y, 18);
    }
  }
  noise(px, rng, 3);
}
/** 47–51 */
function paintCoalBlock(px, rng) {
  paintStorage(px, rng, 0x1c1c1e, 0x3a3a3e, 0x0a0a0a, 6);
}
function paintIronBlock(px, rng) {
  paintStorage(px, rng, 0xd8d8d8, 0xf6f6f6, 0x9a9a9a, 6);
}
function paintGoldBlock(px, rng) {
  paintStorage(px, rng, 0xf2cf3a, 0xfff38a, 0xb08a18, 6);
}
function paintDiamondBlock(px, rng) {
  paintStorage(px, rng, 0x62e0e4, 0xc8fcff, 0x2a9ea6, 6);
}
function paintCopperBlock(px, rng) {
  paintStorage(px, rng, 0xc06a45, 0xe8936a, 0x7f3e24, 8);
  speck(px, rng, 6, [0x5fa88a]); // a hint of verdigris
}

/** 52 glowstone — warm gold crystals with bright cores (looks lit; no light engine). */
function paintGlowstone(px, rng) {
  fill(px, 0xc89234);
  cellNoise(px, rng, 3, 22);
  for (let k = 0; k < 14; k++) {
    const x = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    set(px, x, y, 0xfff0b0);
    set(px, wrap16(x + 1), y, 0xf8d070);
    set(px, x, wrap16(y + 1), 0xf8d070);
  }
  noise(px, rng, 5);
}

/**
 * 53 honeycomb — the world's own motif: a 2-row honeycomb of small hex cells (amber walls, golden centres).
 * Cell centres sit on an offset grid of pitch 6 × 5 px; a pixel is wall when its two nearest centres are nearly tied.
 */
function paintHoneycomb(px, rng) {
  const centres = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) centres.push([col * 6 + (row % 2) * 3 - 0.5, row * 4 + 1.5]);
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let d1 = Infinity;
      let d2 = Infinity;
      for (const [cx, cy] of centres) {
        const ax = Math.abs(x - cx);
        const ay = Math.abs(y - cy);
        const dx = Math.min(ax, 18 - ax);
        const dy = Math.min(ay, 16 - ay);
        const d = Math.sqrt(dx * dx + dy * dy * 1.3);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
      if (d2 - d1 < 0.9) set(px, x, y, 0xa8661a, randInt(rng, -6, 6));
      else set(px, x, y, d1 < 1.2 ? 0xffd25a : 0xe8a630, randInt(rng, -6, 6));
    }
  }
}

/** 54 hay_bale_side — golden straw stripes with two dark binding bands. */
function paintHayBaleSide(px, rng) {
  fill(px, 0xc8a232);
  for (let x = 0; x < W; x++) {
    const d = randInt(rng, -18, 14);
    for (let y = 0; y < H; y++) adjAt(px, x, y, d);
  }
  for (const y of [3, 12]) {
    for (let x = 0; x < W; x++) set(px, x, y, 0x7a4e1c, randInt(rng, -6, 6));
  }
  noise(px, rng, 6);
}
/** 55 hay_bale_top — cut straw ends: dense specks over a golden base, dark binding ring. */
function paintHayBaleTop(px, rng) {
  fill(px, 0xb8922a);
  cellNoise(px, rng, 1, 16);
  speck(px, rng, 30, [0xe0c050, 0x8e6c1c]);
  for (let i = 0; i < 16; i++) {
    set(px, i, 0, 0x7a4e1c);
    set(px, i, 15, 0x7a4e1c);
    set(px, 0, i, 0x7a4e1c);
    set(px, 15, i, 0x7a4e1c);
  }
}

/** 56 pumpkin_side — orange with darker vertical ribs every 4 px. */
function paintPumpkinSide(px, rng) {
  fill(px, 0xd8781a);
  for (let x = 0; x < W; x++) {
    const rib = x % 4 === 0 ? -34 : x % 4 === 2 ? 10 : 0;
    for (let y = 0; y < H; y++) adjAt(px, x, y, rib);
  }
  noise(px, rng, 5);
}
/** 57 pumpkin_top — orange with a green stalk in the middle and ribs radiating to the edges. */
function paintPumpkinTop(px, rng) {
  fill(px, 0xd27216);
  cellNoise(px, rng, 2, 8);
  for (const [x1, y1] of [[0, 0], [15, 0], [0, 15], [15, 15], [7, 0], [7, 15], [0, 7], [15, 7]]) line(px, 7, 7, x1, y1, 0xa85410);
  for (let y = 6; y <= 9; y++) for (let x = 6; x <= 9; x++) set(px, x, y, 0x4e6a1e, randInt(rng, -8, 8));
  noise(px, rng, 3);
}

/** 58–71 wool colours (same weave as white/red). */
const WOOL_HEX = Object.freeze({
  wool_orange: 0xe87a1a, wool_yellow: 0xf4cc30, wool_lime: 0x74c02a, wool_green: 0x4a6a22, wool_cyan: 0x168c94,
  wool_light_blue: 0x4cb0dc, wool_blue: 0x353aa0, wool_purple: 0x7a2aaa, wool_magenta: 0xbc48b4, wool_pink: 0xec90ac,
  wool_brown: 0x734a2a, wool_black: 0x18181c, wool_gray: 0x3e4448, wool_light_gray: 0x8e8e88,
});

/**
 * 72 black_hole — a starfield (0x0b0716 + a few white specks) behind a two-armed accretion swirl: for r in
 * [3.2, 7.4) around (7.5, 7.5) the arm strength s = (1 + cos(2θ + 1.6r)) / 2 lerps the ring colour (hot orange
 * 0xffb347 at the inner edge to violet 0x7a3fbf at the outer) from 25% to 100%; r < 3.2 is the event horizon,
 * 0x020104 with a 0x3a1c00 photon rim at r ≥ 2.6. Alpha 255.
 */
function paintBlackHole(px, rng) {
  fill(px, 0x0b0716);
  noise(px, rng, 3);
  speck(px, rng, 7, [0xffffff, 0xc8d0ff]);
  const lerp = (a, b, t) => Math.round(a + (b - a) * t);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      const r = Math.hypot(dx, dy);
      if (r < 2.6) {
        set(px, x, y, 0x020104);
      } else if (r < 3.2) {
        set(px, x, y, 0x3a1c00);
      } else if (r < 7.4) {
        const t = (r - 3.2) / 4.2;
        const s = 0.25 + 0.75 * ((1 + Math.cos(2 * Math.atan2(dy, dx) + 1.6 * r)) / 2);
        const cr = lerp(0xff, 0x7a, t) * s;
        const cg = lerp(0xb3, 0x3f, t) * s;
        const cb = lerp(0x47, 0xbf, t) * s;
        set(px, x, y, (Math.round(cr) << 16) | (Math.round(cg) << 8) | Math.round(cb), randInt(rng, -6, 6));
      }
    }
  }
}

/**
 * 108 hawking_seed (§109) — dense, radiant, charged matter: a near-black shell 0x0c1018 with a white-hot heart (radius
 * 2.6: 0xffffff, to 0xbfe0ff at its edge), a blue-white glow falling off to radius 6.5 (0x4fa8ff → the shell), four
 * jagged arcs of charge 0xfff2a0 from the heart to the corners, and a rim of bright rivets 0x8fb8e8 on the border.
 */
function paintHawkingSeed(px, rng) {
  fill(px, 0x0c1018);
  noise(px, rng, 4);
  const mixHex = (a, b, t) => {
    const k = Math.min(1, Math.max(0, t));
    const c = (sh) => Math.round(((a >> sh) & 255) + (((b >> sh) & 255) - ((a >> sh) & 255)) * k);
    return (c(16) << 16) | (c(8) << 8) | c(0);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.hypot(x - 7.5, y - 7.5);
      if (r < 2.6) set(px, x, y, mixHex(0xffffff, 0xbfe0ff, r / 2.6));
      else if (r < 6.5) set(px, x, y, mixHex(0x4fa8ff, 0x0c1018, Math.pow((r - 2.6) / 3.9, 0.7)), randInt(rng, -5, 5));
      if ((x === 0 || x === W - 1 || y === 0 || y === H - 1) && (x + y) % 3 === 0) set(px, x, y, 0x8fb8e8);
    }
  }
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    let x = 7.5 + sx * 2;
    let y = 7.5 + sy * 2;
    for (let i = 0; i < 5; i++) {
      set(px, Math.round(x), Math.round(y), 0xfff2a0);
      if (randInt(rng, 0, 1) === 0) x += sx;
      else y += sy;
      if (i % 2 === 1) {
        x += sx;
        y += sy;
      }
    }
  }
}

/**
 * 109 portal_side (§110) — a swatch of the Portal Generator's casing, 0x2c3038 ± 4, that nothing draws: the generator
 * is a model (circuitGeometry.MODELS), not a hex cabinet.
 */
function paintPortalSide(px, rng) {
  fill(px, 0x2c3038);
  noise(px, rng, 4);
}

/** The Portal Generator's picture (portal_top): 16 rows of 16 letters, '.' clear. */
const PORTAL_PICTURE = Object.freeze({
  pal: Object.freeze({ k: 0x14161c, D: 0x4a505c, d: 0x2c3038, T: 0x3fe0d0, W: 0xc8fff6, C: 0xd9843f, c: 0xa85a26 }),
  rows: Object.freeze([
    '................',
    '..T..........T..',
    '.TWT...TT...TWT.',
    '..T...TWWT...T..',
    '..d....TT....d..',
    '..d....dd....d..',
    '..d..kkkkkk..d..',
    '..d.kTTWWTTk.d..',
    '..d.kDDDDDDk.d..',
    '..d..kCCCCk..d..',
    '..d..kcccck..d..',
    '..d..kCCCCk..d..',
    '..d..kcccck..d..',
    '.kkkkkkkkkkkkkk.',
    'kDDDDDDDDDDDDDDk',
    '.kkkkkkkkkkkkkk.',
  ]),
});

/**
 * 110 portal_top (§110) — the Portal Generator's icon, a flat picture of its model on a clear ground (alpha 0): the dark
 * round base, the copper field coil with its dish of teal light, and the three pylons with their glowing tips.
 */
function paintPortalTop(px) {
  px.fill(0);
  for (let y = 0; y < H; y++) {
    const row = PORTAL_PICTURE.rows[y];
    for (let x = 0; x < W; x++) {
      const ch = row[x];
      if (ch !== '.') set(px, x, y, PORTAL_PICTURE.pal[ch]);
    }
  }
}

/**
 * 73 campfire_side (icon only; the block has its own model) — alpha 0 background; two stacked logs on rows 12–15
 * (bark 0x5a3b22 ± 10 with a lighter top edge, 0xa07848 end rings at x 0–1 and 14–15) and a flame above them:
 * column x burns from row 11 up to height h(x) = round(10·(1 − |x − 7.5|/8.5)) + randInt(−1, 1) rows; within a column
 * the colour goes from 0xfff2a8 (bottom third, middle columns 5–10) through 0xffb02e to a 0xe8501a tip row.
 */
function paintCampfireSide(px, rng) {
  for (let i = 0; i < BYTES; i += 4) px[i + 3] = 0;
  for (let y = 12; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const end = x <= 1 || x >= 14;
      set(px, x, y, end ? 0xa07848 : 0x5a3b22, end ? 0 : randInt(rng, -10, 10));
    }
  }
  for (let x = 2; x < 14; x++) {
    adjAt(px, x, 12, 18);
    adjAt(px, x, 14, -12);
  }
  for (let x = 1; x < 15; x++) {
    const h = Math.max(1, Math.round(10 * (1 - Math.abs(x - 7.5) / 8.5)) + randInt(rng, -1, 1));
    for (let k = 0; k < h; k++) {
      const y = 11 - k;
      const core = k < h / 3 && x >= 5 && x <= 10;
      const hex = k === h - 1 ? 0xe8501a : core ? 0xfff2a8 : 0xffb02e;
      set(px, x, y, hex, randInt(rng, -8, 8));
    }
  }
}

/**
 * 74 campfire_top (icon only) — alpha 0 background; three 2-px logs (0x5a3b22 ± 8) through the centre at 0°, 60° and
 * 120°, and a glowing 4×4 ember bed in the middle (0xffb02e, centre 2×2 0xfff2a8).
 */
function paintCampfireTop(px, rng) {
  for (let i = 0; i < BYTES; i += 4) px[i + 3] = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      if (Math.hypot(dx, dy) > 7.6) continue;
      for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
        // distance from the line through the centre at angle a
        if (Math.abs(-Math.sin(a) * dx + Math.cos(a) * dy) < 1.05) {
          set(px, x, y, 0x5a3b22, randInt(rng, -8, 8));
          break;
        }
      }
    }
  }
  for (let y = 6; y <= 9; y++) for (let x = 6; x <= 9; x++) set(px, x, y, 0xffb02e, randInt(rng, -10, 10));
  for (let y = 7; y <= 8; y++) for (let x = 7; x <= 8; x++) set(px, x, y, 0xfff2a8);
}

/**
 * Pixels (x, y) inside the pointy-top hexagon of circumradius `R` centred on (cx, cy) (corner straight up), tested at
 * the pixel centre against the hexagon's three slab pairs.
 */
function inHexagon(x, y, cx, cy, R) {
  const dx = x + 0.5 - cx;
  const dy = y + 0.5 - cy;
  const inr = (R * Math.sqrt(3)) / 2;
  // Pointy-top: edge normals at 0°, 60° and 120°, so |dx| ≤ inradius (the vertical sides) and the slanted pairs.
  const ax = Math.abs(dx);
  return ax <= inr && ax * 0.5 + Math.abs(dy) * (Math.sqrt(3) / 2) <= inr;
}

// ---------------------------------------------------------------------------------------------------------------
// Zombie parts (CONTRACTS §39). Not block faces: the zombie renderer maps them onto its four hex prisms. The side
// faces they land on are about twice as tall as they are wide, so features are drawn short and wide (an eye socket
// 5 px wide and 3 rows tall reads as a round, hollow socket). Original art; alpha 255 everywhere.
// ---------------------------------------------------------------------------------------------------------------

/** Grey-green rotting skin: the base every zombie skin tile starts from. */
const ZOMBIE_SKIN = 0x7b9168;
const ZOMBIE_ROT = 0x5b6e4c;
const ZOMBIE_BRUISE = 0x6c5f70;
const ZOMBIE_PALE = 0x9aab88;
const ZOMBIE_HAIR = 0x2a2520;

/** Skin: ZOMBIE_SKIN with noise 6, 2×2 cell noise 7, a few rot blotches (3–5 px) and bruise / pale specks. */
function zombieSkin(px, rng, blotches) {
  fill(px, ZOMBIE_SKIN);
  noise(px, rng, 6);
  cellNoise(px, rng, 2, 7);
  for (let k = 0; k < blotches; k++) {
    const cx = randInt(rng, 1, 14);
    const cy = randInt(rng, 3, 14);
    const n = randInt(rng, 3, 5);
    for (let i = 0; i < n; i++) set(px, wrap16(cx + randInt(rng, -1, 1)), Math.min(15, cy + randInt(rng, -1, 1)), ZOMBIE_ROT, delta(rng, 5));
  }
  speck(px, rng, 5, [ZOMBIE_BRUISE, ZOMBIE_PALE, ZOMBIE_ROT]);
}

/** Matted hair over rows 0 .. depth−1 with a ragged lower edge (each column 0–2 px longer). */
function zombieHairline(px, rng, depth) {
  for (let x = 0; x < W; x++) {
    const end = depth + randInt(rng, -1, 1) + (rng() < 0.2 ? 1 : 0);
    for (let y = 0; y < end; y++) set(px, x, y, rng() < 0.15 ? 0x3d362d : ZOMBIE_HAIR, delta(rng, 5));
  }
}

/**
 * 240 zombie_face — the head's FRONT side face only: skin with a matted fringe (rows 0–2), a stitched scar on the
 * forehead, two dark eye sockets (0x1b1719, rows 6–8 at x 2–6 and rows 7–9 at x 9–13 — the right one droops) with a
 * sickly 0xd4dc5c glint each, a pair of dark nostril holes, a crooked mouth (0x2a1418: rows 12, 13, 12 left to right)
 * with two pale 0xcfc8a4 teeth, and a rot patch on the chin. Alpha 255.
 */
function paintZombieFace(px, rng) {
  zombieSkin(px, rng, 2);
  zombieHairline(px, rng, 2);
  // Forehead scar with stitches.
  line(px, 9, 4, 13, 4, 0x3c3330);
  for (const x of [10, 12]) {
    set(px, x, 3, 0x2e2a26);
    set(px, x, 5, 0x2e2a26);
  }
  // Brow ridges, then the sockets (dark hollows with a darker rim) and their glints.
  for (let x = 2; x <= 6; x++) set(px, x, 5, ZOMBIE_ROT, delta(rng, 4));
  for (let x = 9; x <= 13; x++) set(px, x, 6, ZOMBIE_ROT, delta(rng, 4));
  const socket = (x0, y0) => {
    for (let y = y0; y < y0 + 3; y++) {
      for (let x = x0; x < x0 + 5; x++) {
        const corner = (x === x0 || x === x0 + 4) && (y === y0 || y === y0 + 2);
        set(px, x, y, corner ? 0x3f4a37 : 0x1b1719, corner ? 0 : delta(rng, 3));
      }
    }
  };
  socket(2, 6);
  socket(9, 7);
  set(px, 4, 7, 0xd4dc5c);
  set(px, 11, 8, 0xd4dc5c);
  set(px, 3, 7, 0x2c2a20);
  // Nose: a dark sunken bridge and two nostril holes.
  set(px, 7, 9, ZOMBIE_ROT);
  set(px, 8, 9, ZOMBIE_ROT);
  set(px, 7, 10, 0x231d1e);
  set(px, 8, 10, 0x231d1e);
  // Crooked mouth: higher on the left, sagging in the middle, hitched up on the right, with a lip shadow above.
  for (let x = 3; x <= 6; x++) set(px, x, 12, 0x2a1418);
  for (let x = 6; x <= 10; x++) set(px, x, 13, 0x2a1418);
  for (let x = 10; x <= 12; x++) set(px, x, 12, 0x2a1418);
  for (let x = 3; x <= 12; x++) set(px, x, x >= 7 && x <= 9 ? 12 : 11, 0x5d4a44, delta(rng, 4));
  set(px, 5, 12, 0xcfc8a4);
  set(px, 9, 13, 0xcfc8a4);
  // Rot on the chin and a darker jaw line.
  for (let x = 2; x <= 13; x++) set(px, x, 15, ZOMBIE_ROT, delta(rng, 5));
  set(px, 11, 14, ZOMBIE_BRUISE);
  set(px, 12, 14, ZOMBIE_BRUISE);
}

/**
 * 241 zombie_head_side — the head's other five sides: rotting skin under a matted hairline (rows 0–3, ragged), with a
 * darker vein running down and a stitched cut. Alpha 255.
 */
function paintZombieHeadSide(px, rng) {
  zombieSkin(px, rng, 4);
  zombieHairline(px, rng, 4);
  let x = randInt(rng, 3, 12);
  for (let y = 6; y < 15; y++) {
    set(px, x, y, 0x55644a, delta(rng, 4));
    if (rng() < 0.35) x = Math.max(1, Math.min(14, x + (rng() < 0.5 ? -1 : 1)));
  }
  line(px, 2, 10, 5, 12, 0x3c3330);
  set(px, 3, 10, 0x2e2a26);
  set(px, 4, 12, 0x2e2a26);
}

/** 242 zombie_scalp — the head's top: matted dark hair (strands of 0x3d362d) with a bald, rotting patch. Alpha 255. */
function paintZombieScalp(px, rng) {
  fill(px, ZOMBIE_HAIR);
  noise(px, rng, 7);
  for (let k = 0; k < 14; k++) {
    const x = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 13);
    set(px, x, y, 0x3d362d);
    set(px, x, y + 1, 0x3d362d, -6);
  }
  // A bald, rotting patch: an uneven blob (squashed, ragged rim) off to one side, and a smaller one behind it.
  for (const [cx, cy, rad] of [[10, 6, 2.4], [5, 11, 1.3]]) {
    for (let y = 0; y < H; y++) {
      for (let xx = 0; xx < W; xx++) {
        const d = Math.hypot((xx + 0.5 - cx) * 0.8, y + 0.5 - cy);
        if (d < rad + rng() * 1.1) set(px, xx, y, d < rad * 0.5 ? ZOMBIE_ROT : ZOMBIE_SKIN, delta(rng, 6));
      }
    }
  }
}

/**
 * 243 zombie_shirt — the torso's sides: a faded teal work shirt (0x4d6a73, weave noise, darker folds at the face edges)
 * with two ragged tears showing grey-green skin through dark frayed rims, a muddy stain and a torn hem (rows 13–15:
 * cloth strips hanging over skin). Alpha 255.
 */
function paintZombieShirt(px, rng) {
  fill(px, 0x4d6a73);
  for (let y = 0; y < H; y++) {
    const d = y % 2 === 0 ? 3 : -2;
    for (let x = 0; x < W; x++) adjAt(px, x, y, d + delta(rng, 5));
  }
  for (let y = 0; y < H; y++) {
    adjAt(px, 0, y, -14);
    adjAt(px, 15, y, -14);
    adjAt(px, 1, y, -6);
  }
  // Tears: an irregular blob of skin each, ringed by dark frayed cloth.
  const tear = (cx, cy, rx, ry) => {
    for (let y = cy - ry - 1; y <= cy + ry + 1; y++) {
      for (let x = cx - rx - 1; x <= cx + rx + 1; x++) {
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const e = ((x - cx) / (rx + 0.5)) ** 2 + ((y - cy) / (ry + 0.5)) ** 2 + (rng() - 0.5) * 0.5;
        if (e < 1) set(px, x, y, ZOMBIE_SKIN, delta(rng, 8));
        else if (e < 1.7) set(px, x, y, 0x26343a, delta(rng, 4));
      }
    }
  };
  tear(randInt(rng, 3, 5), randInt(rng, 3, 5), 1, 2);
  tear(randInt(rng, 9, 12), randInt(rng, 7, 9), 2, 1);
  for (let k = 0; k < 6; k++) set(px, randInt(rng, 5, 9), randInt(rng, 9, 12), 0x5d5a3c, delta(rng, 6));
  // Torn hem: strips of cloth of random length over the skin of the belly.
  for (let x = 0; x < W; x++) {
    const hang = randInt(rng, 13, 16);
    for (let y = 13; y < H; y++) set(px, x, y, y < hang ? 0x405a62 : ZOMBIE_SKIN, delta(rng, 5));
  }
}

/**
 * 244 zombie_trousers — the feet's sides: ragged brown trousers (0x5b4b3b, noise 6, a dark seam down the middle, a
 * lighter patch), a frayed hem (row 10) over a strip of bare ankle (row 11), and a battered dark shoe (rows 12–15:
 * 0x2c2623 with a 0x463c35 top edge, a 0x1a1614 sole and a hole showing one toe). Alpha 255.
 */
function paintZombieTrousers(px, rng) {
  fill(px, 0x5b4b3b);
  noise(px, rng, 6);
  for (let y = 0; y < 10; y++) set(px, 7, y, 0x463a2e, delta(rng, 3));
  const pxs = randInt(rng, 9, 11);
  for (let y = 3; y <= 6; y++) for (let x = pxs; x < pxs + 3; x++) set(px, x, y, 0x6d5c47, delta(rng, 4));
  for (let x = 0; x < W; x++) {
    set(px, x, 10, rng() < 0.5 ? 0x4a3d31 : 0x5b4b3b, delta(rng, 5));
    set(px, x, 11, rng() < 0.3 ? 0x4a3d31 : ZOMBIE_SKIN, delta(rng, 6));
  }
  for (let y = 12; y < H; y++) {
    for (let x = 0; x < W; x++) set(px, x, y, y === 12 ? 0x463c35 : y === 15 ? 0x1a1614 : 0x2c2623, delta(rng, 3));
  }
  set(px, 4, 13, ZOMBIE_PALE);
  set(px, 3, 13, 0x1a1614);
}

/** 245 zombie_sole — the feet's undersides: a worn dark sole with lighter tread bars and a scuffed patch. Alpha 255. */
function paintZombieSole(px, rng) {
  fill(px, 0x2a2421);
  noise(px, rng, 4);
  for (let y = 2; y < 14; y += 3) for (let x = 3; x < 13; x++) set(px, x, y, 0x3a322d, delta(rng, 3));
  for (let k = 0; k < 6; k++) set(px, randInt(rng, 6, 10), randInt(rng, 6, 10), 0x4a413a, delta(rng, 4));
}

// ---------------------------------------------------------------------------------------------------------------
// The Hollow Watcher (CONTRACTS §40). Not block faces: watcherRenderer maps them onto its hollow rings, its lantern and
// its smoke wisp. Weathered ash-grey stone split by thin cracks; the cracks' glow is its own tile (the emissive mask,
// which the renderer reads one tile to the right of every stone texel), so only the cracks shine. Original art;
// alpha 255 everywhere.
// ---------------------------------------------------------------------------------------------------------------

const WATCHER_ASH = 0x8a8884;
const WATCHER_GROOVE = 0x2a3d41;
const WATCHER_CRACK_GLOW = 0x5ae6f0;
const WATCHER_SELF_LIGHT = 0.4;

/**
 * One crack: a 1-px walk of `steps` from (x, y), each step one pixel along (ax, ay) — one of them 0 — plus a sideways
 * drift on the other axis that keeps its last value (30 %), returns to 0 (25 %) or turns to −1 / +1 (45 %), so the
 * crack runs jagged but 8-connected. A drift that would leave the tile turns back; the walk stops when its main
 * direction runs off the tile.
 */
function watcherCrackWalk(rng, out, x, y, ax, ay, steps) {
  let lat = 0;
  for (let s = 0; s < steps; s++) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    out.add(y * W + x);
    const r = rng();
    if (r >= 0.3) lat = r < 0.55 ? 0 : rng() < 0.5 ? -1 : 1;
    const side = ax === 0 ? x : y; // the drifting coordinate
    if (side + lat < 0 || side + lat >= (ax === 0 ? W : H)) lat = -lat;
    x += ax + (ax === 0 ? lat : 0);
    y += ay + (ay === 0 ? lat : 0);
  }
}

/**
 * The crack pixels shared by watcher_stone (dark grooves) and watcher_cracks (their glow), from their own fixed seed
 * ('hollow_watcher_cracks') so the two tiles always agree — two short, thin cracks, so a face's window of the tile
 * shows one, both or none: one running across from column 0–3 at row 8–13 (6–9 steps), one running down from column
 * 6–11 at row 0–3 (6–9 steps) with a 2–3 step branch off toward +x from its fourth pixel.
 * @returns {Set<number>} pixel indices y·16 + x
 */
function watcherCracks() {
  const rng = makeRng('hollow_watcher_cracks');
  /** @type {Set<number>} */
  const out = new Set();
  watcherCrackWalk(rng, out, randInt(rng, 0, 3), randInt(rng, 8, 13), 1, 0, randInt(rng, 6, 9));
  const before = out.size;
  watcherCrackWalk(rng, out, randInt(rng, 6, 11), randInt(rng, 0, 3), 0, 1, randInt(rng, 6, 9));
  const fourth = [...out][Math.min(out.size - 1, before + 3)];
  watcherCrackWalk(rng, out, (fourth % W) + 1, Math.floor(fourth / W), 1, 0, randInt(rng, 2, 3));
  return out;
}

/** The 4-neighbours of `cracks` that are not cracks themselves (a crack's lip). @returns {Set<number>} */
function watcherCrackLips(cracks) {
  /** @type {Set<number>} */
  const lips = new Set();
  for (const i of cracks) {
    const x = i % W;
    const y = Math.floor(i / W);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H || cracks.has(ny * W + nx)) continue;
      lips.add(ny * W + nx);
    }
  }
  return lips;
}

/**
 * 250 watcher_stone — the rings and the lantern: weathered ash-grey stone (WATCHER_ASH 0x8a8884) mottled in 4×4
 * patches (±7) and 2×2 grains (±4), noise 5, ten pale weathered flecks (+12) and eighteen pores (−36, each with a
 * lighter +8 rim pixel under it), then the shared cracks (watcherCracks) as dark teal-grey grooves (WATCHER_GROOVE
 * 0x2a3d41, ±3) with shadowed lips (their 4-neighbours −14). Neutral grey, never black or purple. Alpha 255.
 */
function paintWatcherStone(px, rng) {
  fill(px, WATCHER_ASH);
  cellNoise(px, rng, 4, 7);
  cellNoise(px, rng, 2, 4);
  noise(px, rng, 5);
  for (let k = 0; k < 10; k++) adjAt(px, randInt(rng, 0, 15), randInt(rng, 0, 15), 12);
  for (let k = 0; k < 18; k++) {
    const x = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    adjAt(px, x, y, -36);
    if (y < H - 1) adjAt(px, x, y + 1, 8);
  }
  const cracks = watcherCracks();
  for (const i of watcherCrackLips(cracks)) adjAt(px, i % W, Math.floor(i / W), -14);
  for (const i of cracks) set(px, i % W, Math.floor(i / W), WATCHER_GROOVE, delta(rng, 3));
}

/**
 * 251 watcher_cracks — the stone's self-light (the renderer's emissiveMap, read one tile right of watcher_stone): the
 * stone itself (watcher_stone painted with its own seed) dimmed to WATCHER_SELF_LIGHT (0.4), so by night it still
 * reads as pale stone rather than a black shape, and the shared cracks a bright cyan WATCHER_CRACK_GLOW 0x5ae6f0
 * (±16). Never on screen as a colour of its own. Alpha 255.
 */
function paintWatcherCracks(px, rng) {
  paintWatcherStone(px, makeRng('watcher_stone'));
  for (let i = 0; i < BYTES; i += 4) {
    px[i] = Math.round(px[i] * WATCHER_SELF_LIGHT);
    px[i + 1] = Math.round(px[i + 1] * WATCHER_SELF_LIGHT);
    px[i + 2] = Math.round(px[i + 2] * WATCHER_SELF_LIGHT);
  }
  for (const i of watcherCracks()) set(px, i % W, Math.floor(i / W), WATCHER_CRACK_GLOW, delta(rng, 16));
}

/**
 * 252 watcher_smoke — the wisp under the rings: dark neutral soot 0x2a2b2e (noise 3) with four lighter wisps 0x45474b
 * rising from the bottom row, swaying a pixel left or right on 40 % of the rows and fading as they rise (−0.8 per row,
 * ±4). Alpha 255 (the renderer fades the wisp with vertex alpha).
 */
function paintWatcherSmoke(px, rng) {
  fill(px, 0x2a2b2e);
  noise(px, rng, 3);
  for (let k = 0; k < 4; k++) {
    let x = randInt(rng, 0, 15);
    for (let y = H - 1; y >= 0; y--) {
      set(px, wrap16(x), y, 0x45474b, delta(rng, 4) - Math.round((H - 1 - y) * 0.8));
      if (rng() < 0.4) x += rng() < 0.5 ? -1 : 1;
    }
  }
}

/** 255 missing — 8×8 quadrant checker, magenta top-left / bottom-right, black elsewhere. */
function paintMissing(px) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      set(px, x, y, (x < 8) === (y < 8) ? 0xff00ff : 0x000000);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// v0.9 survival tiles 77–104 (docs/DESIGN-survival.md §8.1–§8.2; original designs, these comments are normative).
// Alpha 255 everywhere except: the plants (honeyberry bushes, tussock, cattails, tuber plant, prickly pears), the litter
// (loose stones, fallen branches), the fire pit's side and Your Belongings, whose empty space is alpha 0 with RGB 0
// (honeyberry holes keep their RGB, like leaves); plant_top_clear is alpha 0 everywhere. The short blocks (tussock,
// tuber plant, loose stones, fallen branches, fire pit) keep the stated upper rows alpha 0, so a full cell reads short.
// ---------------------------------------------------------------------------------------------------------------

/** `mix(a, b, t)`: packed colour a + (b − a)·t per channel, rounded; t is clamped to 0..1. */
function mixHex(a, b, t) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  let out = 0;
  for (const sh of [16, 8, 0]) {
    const ca = (a >> sh) & 255;
    const cb = (b >> sh) & 255;
    out |= Math.round(ca + (cb - ca) * k) << sh;
  }
  return out;
}

/** Every pixel alpha 0 with RGB 0 (the empty space of the plants, the litter and the belongings). */
function clearTile(px) {
  px.fill(0);
}

/** @returns {boolean} pixel (x, y) is inside the tile and opaque */
function opaqueAt(px, x, y) {
  return x >= 0 && x < W && y >= 0 && y < H && px[idx(x, y) + 3] === 255;
}

/** `set` for coordinates that may fall outside the tile (skipped) or above row `minRow` (skipped). */
function setClipped(px, x, y, hex, d = 0, minRow = 0) {
  if (x < 0 || x >= W || y < minRow || y >= H) return;
  set(px, x, y, hex, d);
}

/**
 * 77 copper_ore — stone (seed "stone") with 5 banded malachite blobs, each anchored at (x, y) ∈ [1,12]²: (x, y), (x+1, y),
 * (x, y+1), (x+1, y+1) and (x+2, y+1) always, (x+2, y) and (x+1, y+2) with p 0.6, (x−1, y+1) and (x, y+2) with p 0.4.
 * The blob pixels follow its rows in bands — 0x2f8f5b on one parity, 0x1f6b43 on the other (the phase random per blob)
 * — and the anchor is the highlight 0x6fd39a; then 2–3 copper-orange 0xc8743a specks on stone pixels in [1,14]².
 */
function paintCopperOre(px, rng) {
  paintStone(px, makeRng('stone'));
  for (let k = 0; k < 5; k++) {
    const x = randInt(rng, 1, 12);
    const y = randInt(rng, 1, 12);
    const phase = randInt(rng, 0, 1);
    const band = (yy) => (((yy + phase) & 1) === 0 ? 0x2f8f5b : 0x1f6b43);
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [2, 1]]) set(px, x + dx, y + dy, band(y + dy));
    if (rng() < 0.6) set(px, x + 2, y, band(y));
    if (rng() < 0.6) set(px, x + 1, y + 2, band(y + 2));
    if (rng() < 0.4) set(px, x - 1, y + 1, band(y + 1));
    if (rng() < 0.4) set(px, x, y + 2, band(y + 2));
    set(px, x, y, 0x6fd39a);
  }
  const specks = randInt(rng, 2, 3);
  for (let k = 0, tries = 0; k < specks && tries < 64; tries++) {
    const x = randInt(rng, 1, 14);
    const y = randInt(rng, 1, 14);
    const i = idx(x, y);
    if (px[i + 1] > px[i] + 8) continue; // a malachite pixel: keep looking for stone
    set(px, x, y, 0xc8743a);
    k++;
  }
}

/**
 * 78 tin_ore — stone (seed "stone") with 5 cassiterite crystals: each a short prism anchored at (x, y) ∈ [1,13] × [2,12],
 * 1–2 px wide and 2–3 rows tall, its left column dark 0x2a211c and its right column the lit face 0x4a3a30, with a
 * 1-px 0x2a211c tip above it with p 0.5 and a 2-row twin to its right with p 0.4; then 4 single-pixel white glints
 * 0xf4f2ea on crystal pixels.
 */
function paintTinOre(px, rng) {
  paintStone(px, makeRng('stone'));
  /** @type {number[]} crystal pixel indices (y·16 + x) */
  const crystal = [];
  const put = (x, y, hex) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    set(px, x, y, hex);
    crystal.push(y * W + x);
  };
  for (let k = 0; k < 5; k++) {
    const x = randInt(rng, 1, 13);
    const y = randInt(rng, 2, 12);
    const w = randInt(rng, 1, 2);
    const h = randInt(rng, 2, 3);
    for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) put(x + dx, y + dy, dx === 0 ? 0x2a211c : 0x4a3a30);
    if (rng() < 0.5) put(x, y - 1, 0x2a211c);
    if (rng() < 0.4) {
      put(x + w, y + 1, 0x2a211c);
      put(x + w, y + 2, 0x4a3a30);
    }
  }
  for (let k = 0; k < 4 && crystal.length > 0; k++) {
    const p = crystal[Math.floor(rng() * crystal.length)];
    set(px, p % W, Math.floor(p / W), 0xf4f2ea);
  }
}

/**
 * Shared foliage of the honeyberry bushes: a deeper blue-green leaves recipe — 0x2e6448, 2×2 cell noise 14, noise 7,
 * 12 specks 0x4d8a62 and 6 specks 0x1f4a34 — with alpha-0 holes at probability `holes` (RGB kept, like leaves).
 */
function paintBerryFoliage(px, rng, holes) {
  fill(px, 0x2e6448);
  cellNoise(px, rng, 2, 14);
  noise(px, rng, 7);
  speck(px, rng, 12, [0x4d8a62]);
  speck(px, rng, 6, [0x1f4a34]);
  for (let i = 3; i < BYTES; i += 4) px[i] = rng() < holes ? 0 : 255;
}

/**
 * The honeyberry bush's silhouette (a sprite drawn on crossed planes): a rounded clump of four overlapping discs —
 * centres (4.5, 9.5) r 4.4, (11, 9.5) r 4.4, (7.5, 6.5) r 5 and (7.5, 11) r 4.6 — over rows 2–13, and a 2-px stem at
 * x 7–8 on rows 13–15. Everything outside stays alpha 0.
 */
function inBush(x, y) {
  if (y >= 13 && (x === 7 || x === 8)) return 'stem';
  if (y > 13) return null;
  const px = x + 0.5;
  const py = y + 0.5;
  for (const [cx, cy, r] of [[4.5, 9.5, 4.4], [11, 9.5, 4.4], [7.5, 6.5, 5], [7.5, 11, 4.6]]) {
    if ((px - cx) ** 2 + (py - cy) ** 2 <= r * r) return 'leaf';
  }
  return null;
}

/** Mask the berry foliage to the bush's silhouette: leaves keep their colour (darker toward the bottom), the stem is bark. */
function maskBush(px, rng) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = inBush(x, y);
      const i = (y * W + x) * 4;
      if (at === 'stem') set(px, x, y, 0x5a4630, delta(rng, 6));
      else if (at === null) px[i + 3] = 0;
      else if (y >= 10) { px[i] = Math.round(px[i] * 0.82); px[i + 1] = Math.round(px[i + 1] * 0.82); px[i + 2] = Math.round(px[i + 2] * 0.82); }
    }
  }
}

/**
 * 79 honeyberry_bush — a rounded bush (inBush) of the berry foliage with 8 % holes, darker on its lower rows, standing on a
 * short bark stem, hung with 6–8 clusters of elongated dusky-blue honeyberries inside the silhouette: a cluster is 2–3
 * berries side by side, every other one a row lower, each berry 1 px wide and 2–3 rows tall (a pale bloom 0x9aa6d6 on
 * its top pixel, 0x3b4a8a below it with one 0x5b6bb0 sheen pixel). Berries are opaque even over a hole.
 */
function paintHoneyberryBush(px, rng) {
  paintBerryFoliage(px, rng, 0.08);
  maskBush(px, rng);
  const clusters = randInt(rng, 6, 8);
  for (let k = 0, tries = 0; k < clusters && tries < 200; tries++) {
    const cx = randInt(rng, 2, 12);
    const cy = randInt(rng, 3, 10);
    if (inBush(cx, cy) !== 'leaf' || inBush(cx + 2, cy + 3) !== 'leaf') continue;
    const n = randInt(rng, 2, 3);
    for (let b = 0; b < n; b++) {
      const x = cx + b;
      const y0 = cy + (b & 1);
      const len = randInt(rng, 2, 3);
      const sheen = randInt(rng, 1, len - 1);
      for (let j = 0; j < len; j++) if (inBush(x, y0 + j) === 'leaf') set(px, x, y0 + j, j === 0 ? 0x9aa6d6 : j === sheen ? 0x5b6bb0 : 0x3b4a8a);
    }
    k++;
  }
}

/**
 * 80 honeyberry_bush_bare — the same bush, picked: the ripe bush's foliage and silhouette (painted with the
 * "honeyberry_bush" seed, so the leaves match), sparser — every leaf pixel becomes a hole with p 0.3 — with three bare twigs
 * (3-px diagonal strokes 0x5a4630) inside the clump, and no berries.
 */
function paintHoneyberryBushBare(px, rng) {
  const seed = makeRng('honeyberry_bush');
  paintBerryFoliage(px, seed, 0.08);
  maskBush(px, seed);
  for (let y = 0; y < 13; y++) for (let x = 0; x < W; x++) if (inBush(x, y) === 'leaf' && rng() < 0.3) px[(y * W + x) * 4 + 3] = 0;
  for (let k = 0, tries = 0; k < 3 && tries < 100; tries++) {
    const x = randInt(rng, 3, 11);
    const y = randInt(rng, 4, 9);
    const dir = rng() < 0.5 ? -1 : 1;
    if (inBush(x + 2 * dir, y + 2) !== 'leaf') continue;
    for (let j = 0; j < 3; j++) set(px, x + dir * j, y + j, 0x5a4630, delta(rng, 6));
    k++;
  }
}

/**
 * 81 tussock — a tuft of grass blades on alpha 0, rows 4–15 only (rows 0–3 stay alpha 0). A dense base on rows 12–15
 * (each pixel 0x55722a ±6 with p 0.9), then one blade per column x0: a 1-px line from (x0, 15) up to its tip row
 * t = 4 + round(|x0 − 7.5|·0.5) + randInt(0, 2) (taller in the middle), leaning outward by up to 2 columns
 * (sign(x0 − 7.5)·randInt(0, 2), clipped to the tile). Colour by height in the blade, f = (y − t) / (15 − t): yellow tips
 * 0xd8c860 at f 0 through straw-green 0x8fa244 at f 0.5 to 0x55722a at the base, ±6, blades from odd columns 10 darker.
 * About 45 % of the tile stays alpha 0.
 */
function paintTussock(px, rng) {
  clearTile(px);
  for (let y = 12; y < H; y++) for (let x = 0; x < W; x++) if (rng() < 0.9) set(px, x, y, 0x55722a, delta(rng, 6));
  for (let x0 = 0; x0 < W; x0++) {
    const t = 4 + Math.round(Math.abs(x0 - 7.5) * 0.5) + randInt(rng, 0, 2);
    const lean = Math.sign(x0 - 7.5) * randInt(rng, 0, 2);
    const shade = x0 % 2 === 1 ? -10 : 0;
    for (let y = H - 1; y >= t; y--) {
      const f = (y - t) / (H - 1 - t);
      const hex = f < 0.5 ? mixHex(0xd8c860, 0x8fa244, f / 0.5) : mixHex(0x8fa244, 0x55722a, (f - 0.5) / 0.5);
      const x = x0 + Math.round((lean * (H - 1 - y)) / (H - 1 - t));
      setClipped(px, x, y, hex, delta(rng, 6) + shade);
    }
  }
}

/**
 * 82 cattails_side — on alpha 0, five long leaves and three flower stalks rising from the bottom row. A leaf runs from
 * (x0, 15), x0 ∈ [0,15], to a tip 1–2 columns aside on row 3–7, 0x5f8a34 ±6, doubled one column over on rows 12–15
 * (0x4e7a2c); the stalks (0x6b7f30) stand at x 3, 8 and 12 from row 15 up to row 5, each topped by a brown cattail head
 * 2 px wide over rows 1–4 (left column 0x6b4423, right 0x8a5a30, ±6) with a thin 0xa09060 spike on row 0.
 */
function paintCattailsSide(px, rng) {
  clearTile(px);
  for (let k = 0; k < 5; k++) {
    const x0 = randInt(rng, 0, 15);
    const tip = randInt(rng, 3, 7);
    const dx = (rng() < 0.5 ? -1 : 1) * randInt(rng, 1, 2);
    for (let y = H - 1; y >= tip; y--) {
      const x = x0 + Math.round((dx * (H - 1 - y)) / (H - 1 - tip));
      setClipped(px, x, y, 0x5f8a34, delta(rng, 6));
      if (y >= 12) setClipped(px, x + 1, y, 0x4e7a2c, delta(rng, 6));
    }
  }
  for (const x of [3, 8, 12]) {
    for (let y = 5; y < H; y++) set(px, x, y, 0x6b7f30, delta(rng, 5));
    for (let y = 1; y <= 4; y++) {
      set(px, x, y, 0x6b4423, delta(rng, 6));
      set(px, x + 1, y, 0x8a5a30, delta(rng, 6));
    }
    set(px, x, 0, 0xa09060);
  }
}

/**
 * 83 cattails_top — mostly alpha 0: the plant from above — three 2×2 brown head tops (0x6b4423 with a 0x8a5a30 pixel)
 * at (3, 9), (8, 4) and (11, 10), and 10 single leaf-tip pixels 0x6f9a3c ±8 at random.
 */
function paintCattailsTop(px, rng) {
  clearTile(px);
  for (let k = 0; k < 10; k++) set(px, randInt(rng, 0, 15), randInt(rng, 0, 15), 0x6f9a3c, delta(rng, 8));
  for (const [x, y] of [[3, 9], [8, 4], [11, 10]]) {
    set(px, x, y, 0x8a5a30);
    set(px, x + 1, y, 0x6b4423);
    set(px, x, y + 1, 0x6b4423);
    set(px, x + 1, y + 1, 0x6b4423, -10);
  }
}

/**
 * 84 tuber_plant — rows 0–8 alpha 0; a low leafy rosette on rows 9–15: five broad leaves, discs of radius 2.3 centred
 * 3.8 × 3.0 from (7.5, 13.2) at angles 180°, 225°, 270°, 315° and 360° (pointing up and out). A pixel belongs to the
 * nearest leaf whose disc holds it: 0x4f8a3a ±8, its upper-left half 12 lighter, 26 darker where a 4-neighbour belongs to
 * another leaf or to nothing (the leaves' outlines). A 0x78b04e midrib runs from (7, 14) to each leaf's centre; two
 * purple-brown stems 0x6a3a4a stand on rows 14–15 at x 7–8, with a 0x8a6a3a soil-bump pixel either side on row 15.
 */
function paintTuberPlant(px, rng) {
  clearTile(px);
  const BX = 7.5;
  const BY = 13.2;
  const R2 = 2.3 * 2.3;
  /** @type {[number, number][]} */
  const centres = [];
  for (let k = 0; k < 5; k++) {
    const a = Math.PI + (k * Math.PI) / 4;
    centres.push([BX + Math.cos(a) * 3.8, BY + Math.sin(a) * 3.0]);
  }
  /** @returns {number} the leaf pixel (x, y) belongs to, or −1 */
  const leafOf = (x, y) => {
    if (x < 0 || x >= W || y < 9 || y >= H) return -1;
    let best = -1;
    let bestD = R2;
    for (let k = 0; k < centres.length; k++) {
      const dx = x + 0.5 - centres[k][0];
      const dy = y + 0.5 - centres[k][1];
      const d = dx * dx + dy * dy;
      if (d <= bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  };
  for (let y = 9; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = leafOf(x, y);
      if (k < 0) continue;
      const outline = leafOf(x - 1, y) !== k || leafOf(x + 1, y) !== k || leafOf(x, y - 1) !== k || leafOf(x, y + 1) !== k;
      const lit = x + 0.5 - centres[k][0] + (y + 0.5 - centres[k][1]) < 0;
      set(px, x, y, 0x4f8a3a, delta(rng, 8) + (lit ? 12 : 0) - (outline ? 26 : 0));
    }
  }
  for (const [cx, cy] of centres) line(px, 7, 14, Math.round(cx - 0.5), Math.max(9, Math.round(cy - 0.5)), 0x78b04e);
  for (let y = 14; y < H; y++) {
    set(px, 7, y, 0x6a3a4a);
    set(px, 8, y, 0x6a3a4a, -8);
  }
  set(px, 6, 15, 0x8a6a3a);
  set(px, 9, 15, 0x8a6a3a);
}

/** The prickly pear's pads: [cx, cy, rx, ry] ellipses (bottom pad, then the two upper pads). */
const PEAR_PADS = Object.freeze([[8, 11.6, 3.7, 4.2], [4.3, 5.4, 2.9, 3.5], [11.6, 4.6, 2.9, 3.5]]);

/**
 * Shared pads of the prickly pears (always painted with the "prickly_pear" seed, so the picked plant matches): on alpha 0,
 * three oval pads PEAR_PADS (bottom (8, 11.6) 3.7×4.2; upper (4.3, 5.4) and (11.6, 4.6), 2.9×3.5) in 0x5d8f3a ±6, a
 * lighter 0x7fb04e sheen on their upper-left quarter, a darker 0x3f6a26 rim on every pad pixel with a transparent
 * 4-neighbour, and 14 pale 0xe6dfae spine dots on interior pad pixels.
 */
function paintPearPads(px, rng) {
  clearTile(px);
  for (const [cx, cy, rx, ry] of PEAR_PADS) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ex = (x + 0.5 - cx) / rx;
        const ey = (y + 0.5 - cy) / ry;
        if (ex * ex + ey * ey > 1) continue;
        set(px, x, y, ex < -0.15 && ey < -0.15 ? 0x7fb04e : 0x5d8f3a, delta(rng, 6));
      }
    }
  }
  /** @type {[number, number][]} */
  const rim = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!opaqueAt(px, x, y)) continue;
      if (!opaqueAt(px, x - 1, y) || !opaqueAt(px, x + 1, y) || !opaqueAt(px, x, y - 1) || !opaqueAt(px, x, y + 1)) rim.push([x, y]);
    }
  }
  for (const [x, y] of rim) set(px, x, y, 0x3f6a26, delta(rng, 5));
  for (let k = 0, tries = 0; k < 14 && tries < 200; tries++) {
    const x = randInt(rng, 1, 14);
    const y = randInt(rng, 1, 14);
    if (!opaqueAt(px, x - 1, y) || !opaqueAt(px, x + 1, y) || !opaqueAt(px, x, y - 1) || !opaqueAt(px, x, y + 1)) continue;
    set(px, x, y, 0xe6dfae);
    k++;
  }
}

/** Where the pears' fruit sit: [x, y] of each 2×2 fruit's top-left pixel, on the upper pads' rims and the bottom pad's. */
const PEAR_FRUIT = Object.freeze([[2, 1], [5, 1], [10, 0], [13, 1], [10, 7]]);

/**
 * 85 prickly_pear — the pads with five ripe fruit (tunas) on their rims at PEAR_FRUIT: 2×2, 0xc8302a ±8 with a
 * red-yellow 0xf0b030 highlight top-left and a 0x8a1a1a shade bottom-right.
 */
function paintPricklyPear(px, rng) {
  paintPearPads(px, makeRng('prickly_pear'));
  for (const [x, y] of PEAR_FRUIT) {
    set(px, x, y, 0xf0b030, delta(rng, 6));
    set(px, x + 1, y, 0xc8302a, delta(rng, 8));
    set(px, x, y + 1, 0xc8302a, delta(rng, 8));
    set(px, x + 1, y + 1, 0x8a1a1a, delta(rng, 6));
  }
}

/**
 * 86 prickly_pear_bare — the same pads, picked: no fruit; a pale 0xb0a878 scar pixel where each fruit's base met its pad
 * (the fruit's bottom-left pixel, when that is a pad pixel).
 */
function paintPricklyPearBare(px, rng) {
  paintPearPads(px, makeRng('prickly_pear'));
  for (const [x, y] of PEAR_FRUIT) if (opaqueAt(px, x, y + 1)) set(px, x, y + 1, 0xb0a878, delta(rng, 6));
}

/**
 * 87 stump_side — the Work Stump's bark: oak bark (paintBarkSide 0x6b5032 / 0x4a3620, this tile's seed) under a pale
 * sawn rim (row 0 0xb8935c ±6, row 1 0x8f7345), with a pale axe notch cut into the right edge: on rows 5–10 the
 * wedge reaches depth 5 − 1.4·|y + 0.5 − 8| columns in from x 15, its upper face fresh wood 0xd8b47a and its lower face
 * 0xb8935c (±6), with a dark 0x3e2c18 lip on the bark pixel just above and below the cut.
 */
function paintStumpSide(px, rng) {
  paintBarkSide(px, rng, 0x6b5032, 0x4a3620);
  for (let x = 0; x < W; x++) {
    set(px, x, 0, 0xb8935c, delta(rng, 6));
    set(px, x, 1, 0x8f7345, delta(rng, 6));
  }
  const depth = (y) => 5 - 1.4 * Math.abs(y + 0.5 - 8);
  for (let y = 5; y <= 10; y++) {
    const d = depth(y);
    if (d <= 0) continue;
    for (let x = W - 1; x >= W - d; x--) set(px, x, y, y < 8 ? 0xd8b47a : 0xb8935c, delta(rng, 6));
  }
  for (let x = 10; x < W; x++) {
    for (const y of [4, 11]) {
      const inner = y === 4 ? 5 : 10;
      if (x >= W - depth(inner)) set(px, x, y, 0x3e2c18);
    }
  }
}

/**
 * 88 stump_top — a chopped top: bark 0x5e4630 ±8 where the distance d from (8, 8) is ≥ 7, wood 0xb8935c ±5 inside it
 * with growth rings 0x8f7345 wherever frac(d / 1.7) < 0.3, a 2×2 dark pith 0x6a5030 at (7..8, 7..8), and a set of three
 * parallel chop marks: dark 0x4a3620 strokes 4 px long at one random angle, 2 px apart across it, centred on a random
 * point 2–3.5 from the middle, each with a pale 0xdcc08a lip pixel beside its first pixel.
 */
function paintStumpTop(px, rng) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      if (d >= 7) set(px, x, y, 0x5e4630, delta(rng, 8));
      else set(px, x, y, (d / 1.7) % 1 < 0.3 ? 0x8f7345 : 0xb8935c, delta(rng, 5));
    }
  }
  for (let y = 7; y <= 8; y++) for (let x = 7; x <= 8; x++) set(px, x, y, 0x6a5030);
  const a = rng() * Math.PI;
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const r0 = 2 + rng() * 1.5;
  const b = rng() * Math.PI * 2;
  const mx = 7.5 + Math.cos(b) * r0;
  const my = 7.5 + Math.sin(b) * r0;
  for (const off of [-2, 0, 2]) {
    const cx = mx - uy * off;
    const cy = my + ux * off;
    const x0 = Math.round(cx - ux * 1.5);
    const y0 = Math.round(cy - uy * 1.5);
    line(px, x0, y0, Math.round(cx + ux * 1.5), Math.round(cy + uy * 1.5), 0x4a3620);
    setClipped(px, x0 - Math.round(uy), y0 + Math.round(ux), 0xdcc08a);
  }
}

/** @returns {boolean} (x, y) lies in the kiln's arched mouth: x 4–11, rows ≥ 11, or within 3.6 of (8, 11), from row 8 */
function inKilnMouth(x, y) {
  if (x < 4 || x > 11 || y < 8) return false;
  return y >= 11 || Math.hypot(x + 0.5 - 8, y + 0.5 - 11) <= 3.6;
}

/**
 * 89 kiln_side — clay coil courses: rows in threes, each course 0xc0703a (every other one 0xb0622f) ±6 with a lighter
 * top row (+14) and a dark 0x7a3e1c seam on its last row; a dark arched mouth 0x1c1210 (x 4–11 from row 11 down, arched
 * above within 3.6 of (8, 11) from row 8) framed by a fired-clay rim 0x8a4422 on the pixels next to it, and an ember
 * line on the mouth's bottom two rows: 0xff7a1a / 0xffb02e alternating, ±10.
 */
function paintKilnSide(px, rng) {
  for (let y = 0; y < H; y++) {
    const course = Math.floor(y / 3);
    const row = y % 3;
    const base = course % 2 === 0 ? 0xc0703a : 0xb0622f;
    for (let x = 0; x < W; x++) {
      if (row === 2) set(px, x, y, 0x7a3e1c, delta(rng, 5));
      else set(px, x, y, base, delta(rng, 6) + (row === 0 ? 14 : 0));
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (inKilnMouth(x, y)) {
        const ember = y >= 14;
        set(px, x, y, ember ? ((x + y) % 2 === 0 ? 0xff7a1a : 0xffb02e) : 0x1c1210, ember ? delta(rng, 10) : delta(rng, 3));
      } else if (inKilnMouth(x - 1, y) || inKilnMouth(x + 1, y) || inKilnMouth(x, y + 1)) {
        set(px, x, y, 0x8a4422, delta(rng, 5));
      }
    }
  }
}

/**
 * 90 kiln_top — the dome from above: clay coils as rings 2 px wide around (8, 8) (0xb8683a / 0xa85c30 alternating, ±6),
 * a sooty ring 0x4a3a30 for 2.6 ≤ d < 3.6, a dark smoke vent 0x140e0c for d < 2.6 with three pale-grey 0x8a8580 smoke
 * pixels inside it.
 */
function paintKilnTop(px, rng) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      if (d < 2.6) set(px, x, y, 0x140e0c, delta(rng, 3));
      else if (d < 3.6) set(px, x, y, 0x4a3a30, delta(rng, 6));
      else set(px, x, y, Math.floor(d / 2) % 2 === 0 ? 0xb8683a : 0xa85c30, delta(rng, 6));
    }
  }
  for (const [x, y] of [[7, 7], [8, 6], [8, 8]]) set(px, x, y, 0x8a8580, delta(rng, 6));
}

/**
 * Small-brick courses (bloomery): bricks 4 px wide and 2 rows tall, every other course offset by 2; each brick
 * `brickHex` with one ±10 tint, the mortar (a brick's last row and last column) `mortarHex` ±4, noise 4.
 */
function paintSmallBricks(px, rng, brickHex, mortarHex) {
  for (let course = 0; course < H / 2; course++) {
    const off = (course % 2) * 2;
    for (let b = -1; b < W / 4; b++) {
      const tint = delta(rng, 10);
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const x = b * 4 + off + dx;
          if (x < 0 || x >= W) continue;
          const y = course * 2 + dy;
          const mortar = dy === 1 || dx === 3;
          set(px, x, y, mortar ? mortarHex : brickHex, mortar ? delta(rng, 4) : tint);
        }
      }
    }
  }
  noise(px, rng, 4);
}

/**
 * 91 bloomery_side — a tall brick stack: small bricks (paintSmallBricks 0x8a4a32 / mortar 0x4e3326), sooted on rows 0–2
 * (−24); four dark slag dribbles running from a start row 6–10 down to the bottom row, 2 px wide (0x221c18 and
 * 0x3a2e28 beside it, ±4, with a glassy 0x6a5a4a glint pixel with p 0.15), wandering a column aside with p 0.25 a row
 * (x 6–14) and pooling in a 3-px drop on the bottom row; and a tuyère near the bottom left: a 3×3 clay ring 0xa86a3a ±6
 * around (3, 12), its middle a 0xff8a3a glow, two of its corners dark 0x120c0a.
 */
function paintBloomerySide(px, rng) {
  paintSmallBricks(px, rng, 0x8a4a32, 0x4e3326);
  for (let y = 0; y <= 2; y++) for (let x = 0; x < W; x++) adjAt(px, x, y, -24);
  for (let k = 0; k < 4; k++) {
    let x = randInt(rng, 6, 14);
    for (let y = randInt(rng, 6, 10); y < H; y++) {
      set(px, x, y, rng() < 0.15 ? 0x6a5a4a : 0x221c18, delta(rng, 4));
      setClipped(px, x + 1, y, 0x3a2e28, delta(rng, 4));
      if (rng() < 0.25) x = Math.max(6, Math.min(14, x + (rng() < 0.5 ? -1 : 1)));
    }
    setClipped(px, x - 1, H - 1, 0x221c18);
    setClipped(px, x + 2, H - 1, 0x3a2e28);
  }
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) set(px, 3 + dx, 12 + dy, 0xa86a3a, delta(rng, 6));
  set(px, 3, 12, 0xff8a3a);
  for (const [x, y] of [[2, 11], [4, 13]]) set(px, x, y, 0x120c0a);
}

/**
 * 92 bloomery_top — the throat from above: the small bricks (0x8a4a32 / 0x4e3326) outside d 5.6 from (8, 8), a dark clay
 * lip 0x3e2a20 for 4.8 ≤ d < 5.6, and inside it charcoal lumps — 2×2 cells of 0x1e1e20, 0x2e2e30 or 0x3a3a3e at random —
 * with 8 dim glow pixels between them (0x8a3010, every third 0xc04a18).
 */
function paintBloomeryTop(px, rng) {
  paintSmallBricks(px, rng, 0x8a4a32, 0x4e3326);
  const CHAR = [0x1e1e20, 0x2e2e30, 0x3a3a3e];
  for (let cy = 0; cy < H; cy += 2) {
    for (let cx = 0; cx < W; cx += 2) {
      const lump = pick(rng, CHAR);
      for (let y = cy; y < cy + 2; y++) {
        for (let x = cx; x < cx + 2; x++) {
          const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
          if (d < 4.8) set(px, x, y, lump, delta(rng, 4));
          else if (d < 5.6) set(px, x, y, 0x3e2a20, delta(rng, 4));
        }
      }
    }
  }
  for (let k = 0; k < 8; k++) {
    const a = rng() * Math.PI * 2;
    const r = rng() * 4;
    set(px, Math.floor(8 + Math.cos(a) * r), Math.floor(8 + Math.sin(a) * r), k % 3 === 2 ? 0xc04a18 : 0x8a3010);
  }
}

/**
 * 93 forge_side — a brick hearth: the shared brick layout (paintBrickLayout) in 0x7a4030 with 0x4a3428 mortar; a grey
 * stone lintel 0x6e6e6a ±6 across rows 5–6 (x 2–13) over the opening, the opening (x 4–11, rows 7–13) dark 0x16100e, its
 * rows 11–13 a bed of glowing coal (0xc02a0a, 0xff6a1a, 0xffb02e at random, ±8) with a 0xfff0a0 hot spot at (7–8, 12).
 */
function paintForgeSide(px, rng) {
  paintBrickLayout(px, rng, 0x4a3428, 4, 0x7a4030, 12, 5);
  for (let y = 5; y <= 6; y++) for (let x = 2; x <= 13; x++) set(px, x, y, 0x6e6e6a, delta(rng, 6) + (y === 5 ? 10 : 0));
  for (let y = 7; y <= 13; y++) {
    for (let x = 4; x <= 11; x++) {
      if (y >= 11) set(px, x, y, pick(rng, [0xc02a0a, 0xff6a1a, 0xffb02e]), delta(rng, 8));
      else set(px, x, y, 0x16100e, delta(rng, 3));
    }
  }
  set(px, 7, 12, 0xfff0a0);
  set(px, 8, 12, 0xfff0a0);
}

/**
 * 94 forge_top — a dark iron hexagonal anvil face on bricks: the forge's brick layout (this seed), then a pointy-top
 * hexagon of circumradius 6.4 around (8, 8) in iron 0x3a3d42 ±4, its edge pixels (a 4-neighbour outside) lit 0x6a7078
 * on the upper-left half and 0x24262a on the lower-right, a 2×2 square hardy hole 0x101012 at (9..10, 8..9) and a round
 * pritchel hole 0x101012 at (5, 6).
 */
function paintForgeTop(px, rng) {
  paintBrickLayout(px, rng, 0x4a3428, 4, 0x7a4030, 12, 5);
  const inHex = (x, y) => inHexagon(x, y, 8, 8, 6.4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inHex(x, y)) continue;
      const edge = !inHex(x - 1, y) || !inHex(x + 1, y) || !inHex(x, y - 1) || !inHex(x, y + 1);
      if (edge) set(px, x, y, x + y < 15 ? 0x6a7078 : 0x24262a, delta(rng, 3));
      else set(px, x, y, 0x3a3d42, delta(rng, 4));
    }
  }
  for (const [x, y] of [[9, 8], [10, 8], [9, 9], [10, 9], [5, 6]]) set(px, x, y, 0x101012);
}

/**
 * 195 workbench_side — the workshop bench seen from the front: a thick oak top (rows 0–3, 0xa8743c ±6, a lit 0xc89058 top
 * row and a 0x5a3a1c lip on row 3), a cabinet below (rows 4–13, 0x8a5a2c ±6) with two drawers (rows 5–8 and 9–12, x 3–12,
 * 0x6e4622 outlines, brass 0xe0b040 knobs at x 7–8), a grey iron vice clamped to the left end (x 0–2, rows 0–6, 0x6e7278
 * lit 0x9aa0a8), a coil of copper wire hanging on the right (x 12–15, rows 4–8, 0xd07a38 / 0xa85a24 rings) and two dark
 * 0x3a2614 legs (x 1–2 and 13–14) on rows 14–15 in front of a dark 0x24160c recess (the tile is opaque everywhere).
 */
function paintWorkbenchSide(px, rng) {
  fill(px, 0x24160c);
  for (let y = 0; y <= 13; y++) {
    for (let x = 0; x < W; x++) {
      if (y <= 3) set(px, x, y, y === 0 ? 0xc89058 : y === 3 ? 0x5a3a1c : 0xa8743c, delta(rng, 6));
      else set(px, x, y, 0x8a5a2c, delta(rng, 6));
    }
  }
  for (const [y0, y1] of [[5, 8], [9, 12]]) {
    for (let y = y0; y <= y1; y++) {
      for (let x = 3; x <= 12; x++) {
        const edge = y === y0 || y === y1 || x === 3 || x === 12;
        if (edge) set(px, x, y, 0x6e4622, delta(rng, 4));
      }
    }
    set(px, 7, y0 + 1, 0xe0b040);
    set(px, 8, y0 + 1, 0xe0b040);
    set(px, 7, y0 + 2, 0xa8801c);
    set(px, 8, y0 + 2, 0xa8801c);
  }
  // the vice
  for (let y = 0; y <= 6; y++) for (let x = 0; x <= 2; x++) set(px, x, y, y <= 1 ? 0x9aa0a8 : 0x6e7278, delta(rng, 5));
  set(px, 1, 4, 0x3a3c40);
  // a coil of copper wire on a peg
  for (let y = 4; y <= 8; y++) for (let x = 12; x <= 15; x++) set(px, x, y, (x + y) % 2 === 0 ? 0xd07a38 : 0xa85a24, delta(rng, 6));
  set(px, 13, 6, 0x5a3a1c);
  set(px, 14, 6, 0x5a3a1c);
  for (let y = 14; y <= 15; y++) for (const x of [1, 2, 13, 14]) set(px, x, y, 0x3a2614, delta(rng, 4));
}

/**
 * 196 workbench_top — the bench top from above: oak planks (paintPlanks 0xa8743c / seams 0x6e4622) with, inside the inscribed
 * hexagon, a round glass flask (a ring of radius 2.5 around (5, 6) in 0xd8eef0 holding 0x58c0a8 liquid, a 0xffffff glint),
 * a coil of copper wire (rings of radius 1.5 and 2.6 around (10.5, 10.5) in 0xd07a38 / 0xa85a24), a little battery cell
 * (x 9–12, rows 3–5, 0x2c2c34 with a 0xd07a38 cap on x 12) and three brass 0xe0b040 screws.
 */
function paintWorkbenchTop(px, rng) {
  paintPlanks(px, rng, 0xa8743c, 0x6e4622);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 5, y - 6);
      if (d <= 2.6) set(px, x, y, d >= 1.9 ? 0xd8eef0 : 0x58c0a8, delta(rng, 4));
      const c = Math.hypot(x - 10.5, y - 10.5);
      if ((c >= 1.1 && c <= 1.8) || (c >= 2.3 && c <= 3)) set(px, x, y, (x + y) % 2 ? 0xd07a38 : 0xa85a24, delta(rng, 5));
    }
  }
  set(px, 4, 5, 0xffffff);
  for (let y = 3; y <= 5; y++) for (let x = 9; x <= 12; x++) set(px, x, y, x === 12 ? 0xd07a38 : 0x2c2c34, delta(rng, 3));
  for (const [x, y] of [[3, 11], [6, 12], [12, 7]]) set(px, x, y, 0xe0b040);
}

/**
 * 105 lab_side (§94) — the Lab's bench seen from the front: a pale scrubbed top (rows 0–2, 0xd8c8a8 ±5, a lit 0xece0c4 row 0
 * and a 0x8a7656 lip on row 2), above it nothing (the top is the bench); below, a dark-stained cabinet (rows 3–13, 0x5a4a3c
 * ±5) with a row of three glass-fronted doors (rows 4–11 at x 1–4, 6–9 and 11–14: 0x3c3430 frames round a 0x9cc8c8 pane
 * with a 0xd0eef0 glint at its top left), behind the panes jars of 0x58b878 green, 0xc8a040 amber and 0x5888c8 blue on rows
 * 8–11, two black 0x24201c feet at x 1–2 and 13–14 on rows 14–15 before a 0x1c1612 recess (opaque everywhere).
 */
function paintLabSide(px, rng) {
  fill(px, 0x1c1612);
  for (let y = 0; y <= 13; y++) {
    for (let x = 0; x < W; x++) {
      if (y <= 2) set(px, x, y, y === 0 ? 0xece0c4 : y === 2 ? 0x8a7656 : 0xd8c8a8, delta(rng, 5));
      else set(px, x, y, 0x5a4a3c, delta(rng, 5));
    }
  }
  const jars = [0x58b878, 0xc8a040, 0x5888c8];
  [1, 6, 11].forEach((x0, k) => {
    for (let y = 4; y <= 11; y++) {
      for (let x = x0; x <= x0 + 3; x++) {
        const frame = y === 4 || y === 11 || x === x0 || x === x0 + 3;
        if (frame) set(px, x, y, 0x3c3430, delta(rng, 3));
        else if (y >= 8) set(px, x, y, jars[k], delta(rng, 6));
        else set(px, x, y, 0x9cc8c8, delta(rng, 4));
      }
    }
    set(px, x0 + 1, 5, 0xd0eef0);
  });
  for (let y = 14; y <= 15; y++) for (const x of [1, 2, 13, 14]) set(px, x, y, 0x24201c, delta(rng, 3));
}

/**
 * 106 lab_top (§94) — the Lab's bench from above: a pale scrubbed board (0xd8c8a8 ±5 with faint 0xc4b290 grain every 4th
 * row) holding, inside the inscribed hexagon, a round-bottomed flask (a 0xd8eef0 ring of radius 2.6 round (5, 6) holding
 * 0x58b878 liquid, a 0xffffff glint), a stand of three test tubes (x 9–13, rows 3–8: 0xd8eef0 glass with 0xc84040,
 * 0xc8a040 and 0x5888c8 tops of liquid), a battery jar (a 0x2c3038 square, x 4–7, rows 10–12, with a 0xd07a38 terminal)
 * and a coil of copper wire (rings of radius 1.4 and 2.4 round (11, 11), 0xd07a38 / 0xa85a24).
 */
function paintLabTop(px, rng) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(px, x, y, y % 4 === 1 ? 0xc4b290 : 0xd8c8a8, delta(rng, 5));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 5, y - 6);
      if (d <= 2.6) set(px, x, y, d >= 1.9 ? 0xd8eef0 : 0x58b878, delta(rng, 4));
      const c = Math.hypot(x - 11, y - 11);
      if ((c >= 1 && c <= 1.7) || (c >= 2.1 && c <= 2.8)) set(px, x, y, (x + y) % 2 ? 0xd07a38 : 0xa85a24, delta(rng, 5));
    }
  }
  set(px, 4, 5, 0xffffff);
  [[9, 0xc84040], [11, 0xc8a040], [13, 0x5888c8]].forEach(([x, top]) => {
    for (let y = 3; y <= 8; y++) set(px, x, y, y <= 4 ? top : 0xd8eef0, delta(rng, 3));
  });
  for (let x = 8; x <= 14; x++) set(px, x, 8, 0x6e4622, delta(rng, 3)); // the rack
  for (let y = 10; y <= 12; y++) for (let x = 4; x <= 7; x++) set(px, x, y, 0x2c3038, delta(rng, 3));
  set(px, 7, 10, 0xd07a38);
}

/** §101: the Pennant's colours — honey cloth (H, shaded h), a teal band (T, shaded t), the wooden pole (P, p), its stone foot (S, s). */
const PENNANT_PALETTE = Object.freeze({
  H: 0xf2b33d, h: 0xc98a1e, T: 0x2f9e8f, t: 0x1f6e64, P: 0x9a6a3a, p: 0x6a4422, S: 0x92979c, s: 0x5c6166,
});
/**
 * 107 pennant (§101) — the Pennant's picture: a two-pixel wooden pole on a small stone foot, a honey knob on top, and a
 * honey pennant with a teal band streaming out to the right from under the knob. The rest is clear (a flat icon).
 */
const PENNANT_ART = Object.freeze([
  '  hHHh          ',
  '   pPHHH        ',
  '   pPHHHHHH     ',
  '   pPHHHHHHHH   ',
  '   pPTTTTTTTTTT ',
  '   pPTTTTTTTTt  ',
  '   pPHHHHHHh    ',
  '   pPHHHh       ',
  '   pPhh         ',
  '   pP           ',
  '   pP           ',
  '   pP           ',
  '   pP           ',
  '   pP           ',
  '  sSSs          ',
  ' sSSSSs         ',
]);
function paintPennant(px) {
  clearTile(px);
  paintPicture(px, PENNANT_ART, PENNANT_PALETTE);
}

/**
 * 95 basket_side — a diagonal straw weave: strands run along both diagonals in 3-px bands, and the strand on top at a
 * pixel alternates with the band parity ((floor((x + y) / 3) + floor((x − y + 16) / 3)) & 1): straw 0xc8a45a or the
 * shaded 0xa8843e, ±8; where the band along the visible strand changes (its first pixel) a dark 0x6a5228 gap; the rim
 * on rows 0–1 is darker 0x8a6a32 ±6.
 */
function paintBasketSide(px, rng) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const a = Math.floor((x + y) / 3);
      const b = Math.floor((x - y + 16) / 3);
      const upA = ((a + b) & 1) === 0;
      const along = upA ? (x - y + 16) % 3 : (x + y) % 3;
      if (along === 0) set(px, x, y, 0x6a5228, delta(rng, 5));
      else set(px, x, y, upA ? 0xc8a45a : 0xa8843e, delta(rng, 8));
    }
  }
  for (let y = 0; y <= 1; y++) for (let x = 0; x < W; x++) set(px, x, y, 0x8a6a32, delta(rng, 6) + (y === 0 ? 10 : 0));
}

/**
 * 96 basket_top — a coiled straw lid: rings 2 px wide around (8, 8) alternating 0xc8a45a / 0xb08c48 ±6, with a dark
 * 0x6a5228 stitch on every third pixel of each ring's inner row; a 0x8a6a32 rim beyond d 7.2; and a cord knot in the
 * middle — cords 0x7a5a3a crossing it two pixels each way, a 2×2 knot 0x5a3e24 with a 0x9a7a52 highlight pixel, and two
 * short tails hanging down-right.
 */
function paintBasketTop(px, rng) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      if (d >= 7.2) {
        set(px, x, y, 0x8a6a32, delta(rng, 6));
        continue;
      }
      const ring = Math.floor(d / 2);
      const inner = d - ring * 2 < 0.7;
      if (inner && (x + 2 * y) % 3 === 0) set(px, x, y, 0x6a5228, delta(rng, 4));
      else set(px, x, y, ring % 2 === 0 ? 0xc8a45a : 0xb08c48, delta(rng, 6));
    }
  }
  for (let k = -3; k <= 4; k++) {
    if (k >= 0 && k <= 1) continue;
    set(px, 7 + k, 7, 0x7a5a3a, delta(rng, 4));
    set(px, 7, 7 + k, 0x7a5a3a, delta(rng, 4));
  }
  for (let y = 7; y <= 8; y++) for (let x = 7; x <= 8; x++) set(px, x, y, 0x5a3e24);
  set(px, 7, 7, 0x9a7a52);
  for (const [x, y] of [[9, 9], [10, 10], [9, 10], [9, 11]]) set(px, x, y, 0x7a5a3a, delta(rng, 4));
}

/**
 * 97 hide_side — the Sleeping Hide's edge: rawhide 0xa8825a (2×2 cell noise 10, noise 5) under a rolled edge on rows 0–2
 * (0xc8a070 ±6) with a dark 0x5a4030 line on row 3, and three stake heads along the edge at x 2, 7 and 12: 2×2 pegs
 * 0x6a4a2a on rows 1–2 with a lighter 0x9a7448 top pixel, each with a lashing cord 0x4a3424 slanting down-right to row 6.
 */
function paintHideSide(px, rng) {
  fill(px, 0xa8825a);
  cellNoise(px, rng, 2, 10);
  noise(px, rng, 5);
  for (let y = 0; y <= 2; y++) for (let x = 0; x < W; x++) set(px, x, y, 0xc8a070, delta(rng, 6) + (y === 2 ? -10 : 0));
  for (let x = 0; x < W; x++) set(px, x, 3, 0x5a4030, delta(rng, 4));
  for (const sx of [2, 7, 12]) {
    for (let y = 1; y <= 2; y++) for (let x = sx; x <= sx + 1; x++) set(px, x, y, 0x6a4a2a, delta(rng, 4));
    set(px, sx, 1, 0x9a7448);
    line(px, sx + 1, 3, sx + 3, 6, 0x4a3424);
  }
}

/**
 * 98 hide_top — a hide pegged out at six corner stakes: dark trampled earth 0x3e3226 (noise 6) around a pointy-top
 * hexagon of circumradius 7 at (8, 8) of hide 0xb8905e (2×2 cell noise 10, noise 4) with a darker 0x8a6a40 edge; a stake
 * at each of the six corners (2×2 0x5a3a1e with a 0x8a6a40 top-left pixel, clamped into the tile).
 */
function paintHideTop(px, rng) {
  fill(px, 0x3e3226);
  noise(px, rng, 6);
  const inHex = (x, y) => inHexagon(x, y, 8, 8, 7);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inHex(x, y)) continue;
      const edge = !inHex(x - 1, y) || !inHex(x + 1, y) || !inHex(x, y - 1) || !inHex(x, y + 1);
      set(px, x, y, edge ? 0x8a6a40 : 0xb8905e, delta(rng, 4));
    }
  }
  cellNoiseMasked(px, rng, 2, 10, inHex);
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k - 90) * Math.PI) / 180;
    const sx = Math.max(0, Math.min(14, Math.round(8 + Math.cos(a) * 7 - 1)));
    const sy = Math.max(0, Math.min(14, Math.round(8 + Math.sin(a) * 7 - 1)));
    for (let y = sy; y <= sy + 1; y++) for (let x = sx; x <= sx + 1; x++) set(px, x, y, 0x5a3a1e, delta(rng, 4));
    set(px, sx, sy, 0x8a6a40);
  }
}

/** `cellNoise`, applied only to the pixels where `mask(x, y)` holds. */
function cellNoiseMasked(px, rng, size, amp, mask) {
  for (let cy = 0; cy < H; cy += size) {
    for (let cx = 0; cx < W; cx += size) {
      const d = delta(rng, amp);
      for (let y = cy; y < cy + size; y++) for (let x = cx; x < cx + size; x++) if (mask(x, y)) adjAt(px, x, y, d);
    }
  }
}

/** Honey tag colours of Your Belongings (the honey of the survival screens, #e8b04a). */
const TAG_HONEY = 0xe8b04a;
const TAG_EDGE = 0xa87420;
const TAG_HOLE = 0x5a3a10;

/** A honey hex tag: a pointy-top hexagon of circumradius R at (cx, cy), honey with a darker outline. */
function paintHexTag(px, cx, cy, R) {
  const inHex = (x, y) => inHexagon(x, y, cx, cy, R);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inHex(x, y)) continue;
      const edge = !inHex(x - 1, y) || !inHex(x + 1, y) || !inHex(x, y - 1) || !inHex(x, y + 1);
      set(px, x, y, edge ? TAG_EDGE : TAG_HONEY);
    }
  }
}

/**
 * 99 remains_side — Your Belongings, on alpha 0: a hide-wrapped heap on rows 9–15 (pixels inside the half-ellipse at
 * (7, 16), 6.2 wide and 6.6 tall: hide 0x8a6a48 ±8, its lower half 0x6a4e34, a 0x5a4030 outline on pixels with a
 * transparent 4-neighbour) tied with cord 0x4a3424 in a hex knot (the outline of a pointy-top hexagon of circumradius 2.2
 * at (7, 12.5)); a tall marker stick 0x6a4a2a ±6 at x 12 from row 15 up to row 4; and at its top a honey hex tag
 * (pointy-top hexagon of circumradius 3 at (12.5, 3): 0xe8b04a, outline 0xa87420) with a dark 0x5a3a10 hole.
 */
function paintRemainsSide(px, rng) {
  clearTile(px);
  const inHeap = (x, y) => {
    if (y < 9 || x < 0 || x >= W || y >= H) return false;
    const ex = (x + 0.5 - 7) / 6.2;
    const ey = (y + 0.5 - 16) / 6.6;
    return ex * ex + ey * ey <= 1;
  };
  for (let y = 9; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inHeap(x, y)) continue;
      const edge = !inHeap(x - 1, y) || !inHeap(x + 1, y) || !inHeap(x, y - 1);
      set(px, x, y, edge ? 0x5a4030 : y >= 13 ? 0x6a4e34 : 0x8a6a48, delta(rng, 8));
    }
  }
  const inKnot = (x, y) => inHexagon(x, y, 7, 12.5, 2.2);
  for (let y = 9; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inKnot(x, y)) continue;
      if (!inKnot(x - 1, y) || !inKnot(x + 1, y) || !inKnot(x, y - 1) || !inKnot(x, y + 1)) set(px, x, y, 0x4a3424);
    }
  }
  for (let y = 4; y < H; y++) set(px, 12, y, 0x6a4a2a, delta(rng, 6));
  paintHexTag(px, 12.5, 3, 3);
  set(px, 12, 2, TAG_HOLE);
}

/**
 * 100 remains_top — the marker's tag from above, on alpha 0: a small honey hex knot at the centre (pointy-top hexagon of
 * circumradius 2.4 at (8, 8): 0xe8b04a, outline 0xa87420, a 0x5a3a10 centre pixel at (7, 7)). Everything else stays
 * alpha 0: the top face is drawn a whole cell up, so it must stay small.
 */
function paintRemainsTop(px) {
  clearTile(px);
  paintHexTag(px, 8, 8, 2.4);
  set(px, 7, 7, TAG_HOLE);
}

/**
 * 101 plant_top_clear — every pixel alpha 0 (RGB 0): the top and bottom faces of the short plants, the litter and the fire
 * pit, which the mesher draws a whole cell up (§8.1), so nothing shows there.
 */
function paintPlantTopClear(px) {
  px.fill(0);
}

/** The dark outline every piece of ground litter is drawn with, so it stands out on grass, sand and snow. */
const LITTER_OUTLINE = 0x1c1a16;

/** The pebbles of the loose-stones decals: [centre x, centre y, radius x, radius y]; the first is the big one. */
const PEBBLES = Object.freeze([[5.2, 6.2, 3.3, 2.7], [10.8, 5.4, 2.4, 2.1], [10.2, 10.6, 2.9, 2.4], [4.6, 11.2, 2.1, 1.8]]);

/**
 * Paint one bold pebble: a LITTER_OUTLINE rim one pixel wide, a body of `base` shaded from a bright upper left
 * (`light`) to a dark lower right (`dark`), and a white glint. @returns {void}
 */
function paintPebble(px, rng, cx, cy, rx, ry, base, light, dark) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5 - cx) / rx;
      const v = (y + 0.5 - cy) / ry;
      const d = u * u + v * v;
      if (d > 1.55) continue;
      if (d > 1) {
        set(px, x, y, LITTER_OUTLINE);
        continue;
      }
      const side = u + v; // −: upper left, +: lower right
      set(px, x, y, side < -0.55 ? light : side > 0.55 ? dark : base, delta(rng, 5));
    }
  }
  set(px, Math.round(cx - rx * 0.45), Math.round(cy - ry * 0.5), 0xffffff);
}

/** The plain pebbles shared by tiles 102 and 200 (`skipFirst`: leave room for the flint). */
function paintPebbles(px, rng, skipFirst) {
  clearTile(px);
  const TONES = [[0xb9b4a8, 0xe9e5da, 0x7c776c], [0xc9bda6, 0xf0e8d6, 0x8a7e68], [0xa9a8a4, 0xdedcd6, 0x6e6c68], [0xbfb7ad, 0xebe5dc, 0x80786e]];
  PEBBLES.forEach(([cx, cy, rx, ry], i) => {
    if (i === 0 && skipFirst) return;
    const [base, light, dark] = TONES[i % TONES.length];
    paintPebble(px, rng, cx, cy, rx, ry, base, light, dark);
  });
}

/**
 * 201 litter_rock — the SKIN of the 3D loose stones (CONTRACTS §75; the mesher cuts each small face from it): a pale
 * warm-grey rock surface (0x9a968e) in 2-px blotches with fine grain, light flecks (0xbdb9b0) and a few dark pits
 * (0x6a665f). Opaque, no picture: the shape is in the mesh.
 */
function paintLitterRock(px, rng) {
  fill(px, 0x9a968e);
  cellNoise(px, rng, 2, 9);
  noise(px, rng, 5);
  speck(px, rng, 14, [0xbdb9b0, 0xb0aca4]);
  speck(px, rng, 9, [0x6a665f, 0x777369]);
}

/**
 * 202 litter_flint — the skin of a FLINT nodule among loose stones: glossy blue-black (0x1f2434) with slanting blue-grey
 * conchoidal streaks (0x55628a), white glints, and flecks of chalky cortex (0xe9e3d2).
 */
function paintLitterFlint(px, rng) {
  fill(px, 0x1f2434);
  noise(px, rng, 5);
  for (let k = 0; k < 7; k++) {
    const x0 = randInt(rng, 0, 15);
    const y0 = randInt(rng, 0, 15);
    for (let t = 0; t < 3; t++) set(px, wrap16(x0 + t), wrap16(y0 - t), 0x55628a, delta(rng, 6));
  }
  speck(px, rng, 8, [0xe9e3d2, 0xd9d3c2]);
  speck(px, rng, 5, [0xf4f6ff]);
}

/**
 * 203 litter_stick — the skin of the 3D fallen branches: bark running ALONG the tile (grain in x): each row its own brown
 * (0x7d5c38 ± 14), fine noise, short dark splits (0x4d3820) and pale flecks (0xa98656).
 */
function paintLitterStick(px, rng) {
  for (let y = 0; y < H; y++) {
    const d = delta(rng, 14);
    for (let x = 0; x < W; x++) set(px, x, y, 0x7d5c38, d);
  }
  noise(px, rng, 5);
  for (let k = 0; k < 10; k++) {
    const x0 = randInt(rng, 0, 15);
    const y0 = randInt(rng, 0, 15);
    const len = randInt(rng, 2, 4);
    for (let t = 0; t < len; t++) set(px, wrap16(x0 + t), y0, 0x4d3820, delta(rng, 5));
  }
  speck(px, rng, 10, [0xa98656, 0x96744a]);
}

// ---- v0.14 (§76 fauna): the ground nest ----

/** The nest's eggs in its picture: [centre x, centre y]. */
const NEST_EGGS = Object.freeze([[6, 7], [10, 7], [8, 10.5]]);

/**
 * The nest seen from above, shared by tiles 228 and 229: on alpha 0 a round bowl of woven dry grass — a LITTER_OUTLINE
 * rim (radius 6.9 around (8, 8.5)), a ring of straw (0xc49a56 / 0x93703a, the strands alternating along the ring) and a
 * shadowed hollow (0x5e4526 ± 6, radius 3.9).
 */
function paintNestBowl(px, rng) {
  clearTile(px);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - 8;
      const dy = y + 0.5 - 8.5;
      const d = Math.hypot(dx, dy);
      if (d > 6.9) continue;
      if (d > 5.9) {
        set(px, x, y, LITTER_OUTLINE);
      } else if (d > 3.9) {
        // strands run round the ring: light and dark by the angle, a little brighter toward the upper left
        const strand = Math.floor((Math.atan2(dy, dx) + Math.PI) * 4.5 + d * 0.9) % 2 === 0;
        set(px, x, y, strand ? 0xc49a56 : 0x93703a, delta(rng, 7) + (dx + dy < -3 ? 14 : dx + dy > 4 ? -14 : 0));
      } else {
        set(px, x, y, 0x5e4526, delta(rng, 6));
      }
    }
  }
}

/**
 * 228 ground_nest — the Ground Nest's picture (its icon; the block itself is 3D pieces, like the loose stones): the bowl
 * with three eggs in it, cream (0xf3ead6, lit 0xfffaf0 upper left, 0xcbbd9c lower right) with a brown speckle each.
 */
function paintGroundNest(px, rng) {
  paintNestBowl(px, rng);
  for (const [cx, cy] of NEST_EGGS) {
    paintPebble(px, rng, cx, cy, 1.9, 2.2, 0xf3ead6, 0xfffaf0, 0xcbbd9c);
    set(px, Math.round(cx + 0.4), Math.round(cy + 0.3), 0x9a7a52);
  }
}

/** 229 ground_nest_empty — the same bowl with nothing in it but a few flecks of pale down (0xe9e2d0). */
function paintGroundNestEmpty(px, rng) {
  paintNestBowl(px, rng);
  for (const [x, y] of [[7, 8], [9, 9], [8, 7]]) set(px, x, y, 0xe9e2d0, delta(rng, 6));
}

/**
 * 230 litter_nest — the SKIN of the 3D nest (the mesher cuts each small face from it): woven dry grass — rows of straw
 * (0xb88e4e ± 12 by row), fine noise, slanting dark gaps (0x6a4e28) and pale stalks (0xdcc07e). Opaque.
 */
function paintLitterNest(px, rng) {
  for (let y = 0; y < H; y++) {
    const d = delta(rng, 12);
    for (let x = 0; x < W; x++) set(px, x, y, 0xb88e4e, d);
  }
  noise(px, rng, 5);
  for (let k = 0; k < 12; k++) {
    const x0 = randInt(rng, 0, 15);
    const y0 = randInt(rng, 0, 15);
    for (let t = 0; t < 3; t++) set(px, wrap16(x0 + t), wrap16(y0 + (t >> 1)), 0x6a4e28, delta(rng, 5));
  }
  speck(px, rng, 14, [0xdcc07e, 0xcdb06c]);
}

/** 231 litter_egg — the skin of an egg in the nest: cream shell (0xf1e8d2), fine noise, a few brown speckles (0x9a7a52). */
function paintLitterEgg(px, rng) {
  fill(px, 0xf1e8d2);
  noise(px, rng, 4);
  speck(px, rng, 9, [0x9a7a52, 0xb39468]);
}

/**
 * 204 tainted_water (§76 water) — still, murky pond water, told from fresh water (blue, rippled) at a glance: a dull
 * olive base (0x566029) clouded in 2×2 patches, six dark silt smears two pixels long (0x3d4220, wrap x) where water has
 * ripples, and pale green scum flecks (0x93a658, 0x7c9048). Alpha 216 everywhere: cloudier than water (178), so the bed
 * barely shows through.
 */
function paintTaintedWater(px, rng) {
  fill(px, 0x566029);
  cellNoise(px, rng, 2, 12);
  noise(px, rng, 4);
  for (let k = 0; k < 6; k++) {
    const x0 = randInt(rng, 0, 15);
    const y = randInt(rng, 0, 15);
    for (let i = 0; i < 2; i++) set(px, wrap16(x0 + i), y, 0x3d4220, delta(rng, 4));
  }
  speck(px, rng, 9, [0x93a658, 0x7c9048]);
  for (let i = 3; i < BYTES; i += 4) px[i] = 216;
}

/**
 * 102 loose_stones — seen from ABOVE (a decal lying on the cell's floor): on alpha 0, inside the tile's inscribed hexagon,
 * four bold pebbles (PEBBLES), each with a dark LITTER_OUTLINE rim, a pale warm-grey body lit from the upper left and
 * shaded to the lower right, and a white glint — drawn to stand out on grass. No flint: tile 200 is the one with flint.
 */
function paintLooseStones(px, rng) {
  paintPebbles(px, rng, false);
}

/**
 * 200 loose_stones_flint — the same pebbles, but the big one is a FLINT nodule, unmistakable: a glossy blue-black body
 * (0x1b1f2c, lit 0x4a5674, shaded 0x0c0e16) in a chalk-white cortex (0xf6f2e6 on its lower right rim), split to show a
 * blue-grey conchoidal face (0x6a7898 strokes) and two white glints. The mesher draws this tile for the loose stones
 * that hold flint (blocks.flintAt), so the player can see where flint is.
 */
function paintLooseStonesFlint(px, rng) {
  paintPebbles(px, rng, true);
  const [cx, cy, rx, ry] = PEBBLES[0];
  paintPebble(px, rng, cx, cy, rx + 0.3, ry + 0.3, 0x1b1f2c, 0x4a5674, 0x0c0e16);
  // the chalk cortex along the lower right, the split face, the glints
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5 - cx) / (rx + 0.3);
      const v = (y + 0.5 - cy) / (ry + 0.3);
      const d = u * u + v * v;
      if (d <= 1 && d > 0.5 && u + v > 0.5) set(px, x, y, 0xf6f2e6, delta(rng, 4));
    }
  }
  set(px, 4, 6, 0x6a7898);
  set(px, 5, 5, 0x6a7898);
  set(px, 6, 6, 0x6a7898);
  set(px, 3, 5, 0xffffff);
  set(px, 5, 7, 0xdfe6ff);
}

/**
 * 103 fallen_branches — seen from ABOVE (a decal lying on the cell's floor): on alpha 0, inside the tile's inscribed
 * hexagon, three crossed sticks drawn bold: each a LITTER_OUTLINE silhouette one pixel fatter than its warm bark core
 * (0xb9834a with a 0xe6b877 lit upper edge), pale cut ends (0xf6dfa6), a side twig, and three fresh green leaves
 * (0x6cc23c / 0x4b9a2a) so the pile reads at a glance.
 */
function paintFallenBranches(px, rng) {
  clearTile(px);
  const STICKS = [[2.5, 5.5, 12.5, 9.5], [4.5, 12, 11.5, 3.5], [6, 9.5, 9.5, 12.5]];
  const dist = (x, y, [x0, y0, x1, y1]) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
    return [Math.hypot(x - (x0 + dx * t), y - (y0 + dy * t)), t];
  };
  // silhouettes first, so every stick keeps its outline where they cross
  for (let pass = 0; pass < 2; pass++) {
    for (const st of STICKS) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const [d, t] = dist(x + 0.5, y + 0.5, st);
          if (pass === 0) {
            if (d <= 1.75) set(px, x, y, LITTER_OUTLINE);
          } else if (d <= 0.95) {
            const end = t < 0.06 || t > 0.94;
            const lit = (y + 0.5) < st[1] + (st[3] - st[1]) * t; // the upper side of the stick
            set(px, x, y, end ? 0xf6dfa6 : lit ? 0xe6b877 : 0xb9834a, delta(rng, 5));
          }
        }
      }
    }
  }
  // a side twig and three leaves
  for (const [x, y] of [[9, 6], [10, 5]]) set(px, x, y, 0xb9834a, delta(rng, 5));
  for (const [x, y, c] of [[11, 4, 0x6cc23c], [12, 5, 0x4b9a2a], [5, 4, 0x6cc23c], [4, 5, 0x4b9a2a], [10, 12, 0x6cc23c]]) set(px, x, y, c);
}

/** A ring of cord (the snare's noose) of radius `r` around (cx, cy): LITTER_OUTLINE either side of a pale cord. */
function paintNoose(px, cx, cy, r) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (Math.abs(d - r) <= 1.2) set(px, x, y, LITTER_OUTLINE);
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (Math.abs(d - r) <= 0.55) set(px, x, y, (x + y) % 2 ? 0xe9d39a : 0xc9ae6e);
    }
  }
}

/** The snare's peg and bent stick, shared by its three tiles: a stake at (8, 2) and the cord running down from it. */
function paintSnareFrame(px, cordToY) {
  for (let y = 1; y <= 4; y++) for (let x = 7; x <= 9; x++) set(px, x, y, LITTER_OUTLINE);
  set(px, 8, 2, 0xb9834a);
  set(px, 8, 3, 0xe6b877);
  for (let y = 5; y <= cordToY; y++) set(px, 8, y, (y % 2) ? 0xe9d39a : 0xc9ae6e);
}

/**
 * 197 snare — a set snare seen from above (a floor decal): on alpha 0 a wide noose of pale cord (radius 4.2 around
 * (8, 10)) with a dark outline, tied to a wooden stake at the top.
 */
function paintSnare(px) {
  clearTile(px);
  paintNoose(px, 8, 10, 4.2);
  paintSnareFrame(px, 5);
}

/**
 * 198 snare_baited — the set snare with bait in the noose: three red berries (0xd92b3f with 0xff8a94 glints) and a
 * green leaf (0x6cc23c) at its middle.
 */
function paintSnareBaited(px) {
  paintSnare(px);
  for (const [x, y] of [[7, 10], [9, 10], [8, 11]]) {
    set(px, x, y, 0xd92b3f);
    set(px, x, y - 1, 0xd92b3f);
  }
  set(px, 7, 9, 0xff8a94);
  set(px, 9, 9, 0xff8a94);
  set(px, 8, 8, 0x6cc23c);
  set(px, 9, 8, 0x4b9a2a);
}

/**
 * 199 snare_sprung — the noose pulled tight (radius 1.8 around (8, 11)) on a taut cord from the stake: something is
 * caught in it.
 */
function paintSnareSprung(px) {
  clearTile(px);
  paintNoose(px, 8, 11, 1.8);
  paintSnareFrame(px, 9);
}

/**
 * 104 fire_pit_side — the Cold Fire Pit: rows 0–9 alpha 0; three charred sticks leaning out of the pit, 2 px wide, from
 * (x0, 13) up to a top row 10 or 11 one column aside, at x0 4, 7 and 10 (0x1a1612 ±4, a 0x3a302a end pixel and a 0x8a8680
 * ash tip); pale ash 0xd8d4cc / 0xb8b4ac (±5) filling rows 13–15 between them; and in front, four rounded fire stones
 * over rows 12–15 centred at x 2, 6, 10 and 14 (half-width 1.8, 1.7–2.2 rows high, standing on row 15: grey 0x6e6e6a /
 * 0x5e5e5a ±8, lit +18 on their top pixels, −22 on the other outline pixels, and the top pixel nearest the middle
 * sooted −30).
 */
function paintFirePitSide(px, rng) {
  clearTile(px);
  for (let y = 13; y < H; y++) for (let x = 0; x < W; x++) set(px, x, y, rng() < 0.5 ? 0xd8d4cc : 0xb8b4ac, delta(rng, 5));
  for (const [x0, lean] of [[4, -1], [7, 1], [10, 1]]) {
    const top = randInt(rng, 10, 11);
    for (let y = top; y <= 13; y++) {
      const xs = x0 + (y <= top + 1 ? lean : 0);
      for (let x = xs; x <= xs + 1; x++) set(px, x, y, 0x1a1612, delta(rng, 4));
    }
    set(px, x0 + lean, top, 0x3a302a);
    set(px, x0 + lean + 1, top, 0x8a8680);
  }
  for (const cx of [2, 6, 10, 14]) {
    const hw = 1.8;
    const hh = 1.7 + rng() * 0.5;
    const hex = rng() < 0.5 ? 0x6e6e6a : 0x5e5e5a;
    const inStone = (x, y) => {
      const ex = (x + 0.5 - cx) / hw;
      const ey = (y + 0.5 - (H - hh)) / hh;
      return y >= 12 && y < H && ex * ex + ey * ey <= 1.1;
    };
    let sooted = false;
    for (let y = 12; y < H; y++) {
      for (let x = Math.max(0, Math.floor(cx - hw)); x <= Math.min(W - 1, Math.ceil(cx + hw)); x++) {
        if (!inStone(x, y)) continue;
        const lit = !inStone(x, y - 1);
        const outline = !inStone(x - 1, y) || !inStone(x + 1, y);
        let d = delta(rng, 8) + (lit ? 18 : outline ? -22 : 0);
        if (lit && !sooted && Math.abs(x + 0.5 - 8) < Math.abs(cx - 8)) {
          d -= 30;
          sooted = true;
        }
        set(px, x, y, hex, d);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// v0.14 (§76 flora) tiles 208–217: the wild plants of generation 3 (original designs; these comments are normative).
// Each is a sprite on alpha 0 with RGB 0, alpha 0 or 255 only, drawn on three crossed planes: a bold shape standing on
// the bottom row, in a colour no other plant has — honey and tawny caps, white bulbs, an orange root, pale-husked nuts,
// red apples, violet flower spikes — so each reads against grass and none is taken for another. Only the two mushrooms
// look alike, and that is the point.
// ---------------------------------------------------------------------------------------------------------------

/** `set` every pixel of the inclusive span x0..x1 on row y (clipped to the tile). */
function span(px, y, x0, x1, hex, d = 0) {
  for (let x = x0; x <= x1; x++) setClipped(px, x, y, hex, d);
}

/**
 * One mushroom of a mushroom tile. Rows are [y, x0, x1] spans.
 * @typedef {Object} MushroomShape
 * @property {number[][]} cap       the cap's rows, top first
 * @property {number[]} gills       the row under the cap
 * @property {number[][]} stem      the stem's rows, down to row 15
 * @property {number[]} [ring]      a ring round the stem (one row), if it has one
 * @property {number[][]} freckles  [x, y] pale dots on the cap
 */

/**
 * The two mushrooms share one layout — a big mushroom with a small one at its right foot — so at a glance they are the
 * same plant. What tells them apart is drawn in three places, on both mushrooms of the tile:
 * - the CAP: the Honeycap's is a smooth round dome of honey gold 0xdb9c2c; the Frecklecap's is flatter and wider under a
 *   pointed peak, a duller tawny 0xc27a30, dotted with pale freckles 0xfff3d2;
 * - under the cap: the Honeycap has a pale yellow sponge 0xead48c; the Frecklecap white gills 0xf4eedc with a dark
 *   0xb0a488 line on every other pixel;
 * - the STEM: the Honeycap's is fat and plain cream 0xecdcb4, widening to its foot; the Frecklecap's is thin and white
 *   0xf2ecdc, with a ring 0xd6ccb2 under the cap and a bulb at its foot.
 * @type {Readonly<Record<string, { capHex: number, gillA: number, gillB: number, stemHex: number, ringHex: number, big: MushroomShape, small: MushroomShape }>>}
 */
const MUSHROOMS = Object.freeze({
  honeycap: {
    capHex: 0xdb9c2c, gillA: 0xead48c, gillB: 0xead48c, stemHex: 0xecdcb4, ringHex: 0,
    big: {
      cap: [[4, 6, 9], [5, 4, 11], [6, 3, 12], [7, 2, 13], [8, 2, 13]], gills: [9, 3, 12],
      stem: [[10, 6, 9], [11, 6, 9], [12, 6, 9], [13, 5, 10], [14, 5, 10], [15, 5, 10]], freckles: [],
    },
    small: { cap: [[10, 12, 14], [11, 11, 15]], gills: [12, 12, 14], stem: [[13, 12, 14], [14, 12, 14], [15, 12, 14]], freckles: [] },
  },
  frecklecap: {
    capHex: 0xc27a30, gillA: 0xf4eedc, gillB: 0xb0a488, stemHex: 0xf2ecdc, ringHex: 0xd6ccb2,
    big: {
      cap: [[4, 7, 8], [5, 5, 10], [6, 3, 12], [7, 1, 14], [8, 1, 14]], gills: [9, 3, 12],
      stem: [[10, 7, 8], [11, 7, 8], [12, 7, 8], [13, 7, 8], [14, 6, 9], [15, 5, 10]], ring: [11, 5, 10],
      freckles: [[9, 5], [5, 6], [11, 6], [2, 7], [7, 7], [13, 8], [4, 8]],
    },
    small: {
      cap: [[10, 13, 13], [11, 11, 15]], gills: [12, 12, 14], stem: [[13, 13, 13], [14, 13, 13], [15, 12, 14]],
      freckles: [[12, 11], [14, 11]],
    },
  },
});

/**
 * Paint one MushroomShape: the cap in `capHex` ±5 — 20 lighter on its top row and on the left third of the next, 22
 * darker on its bottom row (the rim's shadow) and 12 darker on the last pixel of every row — then its freckles; the
 * gill row (gillA, with gillB on every other pixel, its two end pixels 26 darker); the stem (its first column 10
 * lighter, its last 24 darker when it is wider than 1) and the ring over it (its end pixels 22 darker).
 */
function paintMushroomShape(px, rng, kind, shape) {
  const top = shape.cap[0][0];
  const rim = shape.cap[shape.cap.length - 1][0];
  for (const [y, x0, x1] of shape.cap) {
    for (let x = x0; x <= x1; x++) {
      let d = delta(rng, 5);
      if (y === top || (y === top + 1 && x < x0 + (x1 - x0 + 1) / 3)) d += 20;
      else if (y === rim) d -= 22;
      if (x === x1 && y !== top) d -= 12;
      set(px, x, y, kind.capHex, d);
    }
  }
  for (const [x, y] of shape.freckles) set(px, x, y, 0xfff3d2);
  const [gy, g0, g1] = shape.gills;
  for (let x = g0; x <= g1; x++) set(px, x, gy, (x - g0) % 2 === 1 ? kind.gillB : kind.gillA, x === g0 || x === g1 ? -26 : 0);
  for (const [y, x0, x1] of shape.stem) {
    for (let x = x0; x <= x1; x++) set(px, x, y, kind.stemHex, delta(rng, 4) + (x1 > x0 && x === x1 ? -24 : x === x0 ? 10 : 0));
  }
  if (shape.ring) {
    const [y, x0, x1] = shape.ring;
    for (let x = x0; x <= x1; x++) set(px, x, y, kind.ringHex, x === x0 || x === x1 ? -22 : 0);
  }
}

/** 208 honeycap_mushroom — the good one: MUSHROOMS.honeycap, big and small (see MUSHROOMS for how to tell it). */
function paintHoneycapMushroom(px, rng) {
  clearTile(px);
  paintMushroomShape(px, rng, MUSHROOMS.honeycap, MUSHROOMS.honeycap.big);
  paintMushroomShape(px, rng, MUSHROOMS.honeycap, MUSHROOMS.honeycap.small);
}

/** 209 frecklecap_mushroom — the look-alike that poisons: MUSHROOMS.frecklecap, big and small. */
function paintFrecklecapMushroom(px, rng) {
  clearTile(px);
  paintMushroomShape(px, rng, MUSHROOMS.frecklecap, MUSHROOMS.frecklecap.big);
  paintMushroomShape(px, rng, MUSHROOMS.frecklecap, MUSHROOMS.frecklecap.small);
}

/**
 * 210 onion_plant — wild onion: two white bulbs showing at the soil, centred at x 4 and x 11 (3 px wide on rows 14–15,
 * 0xf4f0e2, their right pixel 0xd4ccb4; a rose-purple 0xb878a8 neck pixel on row 13), each sending up three thin hollow
 * leaves of blue-green 0x4f9a86 ±6 from its neck — tips at (1, 6), (4, 4), (6, 8) and (9, 8), (11, 4), (14, 6), the middle
 * leaf of each 16 darker — and between them a pale stalk 0x9cc0a2 at x 7 from row 13 up to row 4, carrying a round
 * white flower head on rows 0–3 (x 7–8 on rows 0 and 3, x 6–9 on rows 1–2: 0xfbf8ff, lilac-grey 0xcbbfe0 on its lower
 * right pixels (8, 3), (9, 2), and a 0xe6dcf4 pixel at (7, 2)).
 */
function paintOnionPlant(px, rng) {
  clearTile(px);
  for (let y = 4; y <= 13; y++) set(px, 7, y, 0x9cc0a2, delta(rng, 4));
  /** @type {Array<[number, number[][]]>} each bulb's centre column and its three leaf tips */
  const bulbs = [[4, [[1, 6], [4, 4], [6, 8]]], [11, [[9, 8], [11, 4], [14, 6]]]];
  for (const [bx, tips] of bulbs) {
    tips.forEach(([tx, ty], k) => {
      const d = delta(rng, 6) + (k === 1 ? -16 : 0);
      const steps = 12 - ty;
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(bx + ((tx - bx) * i) / steps);
        set(px, x, 12 - i, 0x4f9a86, d);
      }
    });
    set(px, bx, 13, 0xb878a8);
    for (let y = 14; y < H; y++) {
      span(px, y, bx - 1, bx, 0xf4f0e2);
      set(px, bx + 1, y, 0xd4ccb4);
    }
  }
  span(px, 0, 7, 8, 0xfbf8ff);
  span(px, 1, 6, 9, 0xfbf8ff);
  span(px, 2, 6, 9, 0xfbf8ff);
  span(px, 3, 7, 8, 0xfbf8ff);
  set(px, 7, 2, 0xe6dcf4);
  set(px, 9, 2, 0xcbbfe0);
  set(px, 8, 3, 0xcbbfe0);
}

/** The Wild Carrot's five fronds: the tip of each, from the crown at (7 or 8, 11). The Hemlock grows the very same. */
const CARROT_FRONDS = Object.freeze([[1, 7], [3, 2], [7, 0], [12, 2], [14, 7]]);

/**
 * The feathery fronds of the Wild Carrot (and of its look-alike): ribs 0x2f7d2c ±5 from the crown (7 or 8, 11) to the
 * tips CARROT_FRONDS, and at every second rib pixel from the third a pair of leaflets 0x7fca4e ±6, one either side (left
 * and right of a steep rib, above and below a shallow one) — a fern's ladder, not a blade of grass.
 */
function paintCarrotFronds(px, rng) {
  // every leaflet first, then every rib, so no leaflet lies over a rib
  for (let pass = 0; pass < 2; pass++) {
    for (const [tx, ty] of CARROT_FRONDS) {
      const x0 = tx < 8 ? 7 : 8;
      const steps = Math.max(Math.abs(tx - x0), 11 - ty);
      const steep = 11 - ty >= Math.abs(tx - x0);
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(x0 + ((tx - x0) * i) / steps);
        const y = Math.round(11 + ((ty - 11) * i) / steps);
        if (pass === 1) set(px, x, y, 0x2f7d2c, delta(rng, 5));
        else if (i >= 2 && i % 2 === 0) {
          for (const side of [-1, 1]) setClipped(px, steep ? x + side : x, steep ? y : y + side, 0x7fca4e, delta(rng, 6));
        }
      }
    }
  }
}

/**
 * The shoulder of a root standing out of the soil under the fronds (x 7–8 on row 12, x 6–9 on rows 13–15): `skin`, its
 * first column `light`, its last `dark`, and a growth `ring` across x 7–8 on row 14.
 */
function paintRootCrown(px, skin, light, dark, ring) {
  span(px, 12, 7, 8, skin);
  set(px, 7, 12, light);
  for (let y = 13; y < H; y++) {
    set(px, 6, y, light);
    span(px, y, 7, 8, y === 14 ? ring : skin);
    set(px, 9, y, dark);
  }
}

/**
 * 211 carrot_plant — wild carrot: the orange shoulder of its root stands out of the soil (paintRootCrown: 0xe8842c, its
 * first column 0xf6a44e, its last 0xbf6418, a darker 0xc86a1c growth ring) under a spray of five feathery fronds
 * (paintCarrotFronds). It has no flowers.
 */
function paintCarrotPlant(px, rng) {
  clearTile(px);
  paintCarrotFronds(px, rng);
  paintRootCrown(px, 0xe8842c, 0xf6a44e, 0xbf6418, 0xc86a1c);
}

/** The hazel thicket's crown: [cx, cy, r] discs. */
const HAZEL_CROWN = Object.freeze([[3.5, 5.5, 3.3], [8, 3.6, 3.6], [12.5, 5.5, 3.3], [6, 8, 2.4], [10.5, 8, 2.4]]);
/** Where its nut clusters hang: the top-left pixel of each 2×2 cluster. */
const HAZEL_NUTS = Object.freeze([[2, 4], [6, 2], [10, 2], [13, 5], [5, 7], [9, 6]]);

/**
 * Shared leaves of the hazel thickets (always painted with the "hazel_thicket" seed, so the picked thicket matches): on
 * alpha 0, five hazel rods 0x7d6248 ±6 fanning from the foot (x 7–8 on row 15) up to (2, 8), (5, 6), (8, 5), (10, 6) and
 * (13, 8), under a wide crown of broad yellow-green leaves — the discs HAZEL_CROWN — in 0x9eb53c (much yellower than
 * the grass it stands on) with 2×2 cell noise 12 and noise 6, 10 lighter 0xbfd45c and 8 darker 0x738f2c specks, and 26
 * darker on every leaf pixel with no leaf below it (the crown's underside). No holes: a thicket is dense.
 */
function paintHazelLeaves(px, rng) {
  const leaves = new Uint8ClampedArray(BYTES);
  fill(leaves, 0x9eb53c);
  cellNoise(leaves, rng, 2, 12);
  noise(leaves, rng, 6);
  speck(leaves, rng, 10, [0xbfd45c]);
  speck(leaves, rng, 8, [0x738f2c]);
  clearTile(px);
  for (const [tx, ty] of [[2, 8], [5, 6], [8, 5], [10, 6], [13, 8]]) {
    const x0 = tx < 8 ? 7 : 8;
    const d = delta(rng, 6);
    const steps = 15 - ty;
    for (let i = 0; i <= steps; i++) set(px, Math.round(x0 + ((tx - x0) * i) / steps), 15 - i, 0x7d6248, d);
  }
  const inCrown = (x, y) => HAZEL_CROWN.some(([cx, cy, r]) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inCrown(x, y)) continue;
      const i = idx(x, y);
      const shade = inCrown(x, y + 1) ? 0 : 26;
      px[i] = leaves[i] - shade;
      px[i + 1] = leaves[i + 1] - shade;
      px[i + 2] = leaves[i + 2] - shade;
      px[i + 3] = 255;
    }
  }
}

/**
 * 212 hazel_thicket — the leaves and rods of paintHazelLeaves hung with six clusters of hazelnuts at HAZEL_NUTS: each
 * 2×2, a pale green husk on top (0xdfe8a8, then 0xbccb76) over two brown nuts (0xb8803e, then 0x8c5a26).
 */
function paintHazelThicket(px) {
  paintHazelLeaves(px, makeRng('hazel_thicket'));
  for (const [x, y] of HAZEL_NUTS) {
    set(px, x, y, 0xdfe8a8);
    set(px, x + 1, y, 0xbccb76);
    set(px, x, y + 1, 0xb8803e);
    set(px, x + 1, y + 1, 0x8c5a26);
  }
}

/**
 * 213 hazel_thicket_bare — the same thicket, picked: no nuts; where each cluster hung, its top-left pixel is an empty
 * husk 0xc8d27e.
 */
function paintHazelThicketBare(px) {
  paintHazelLeaves(px, makeRng('hazel_thicket'));
  for (const [x, y] of HAZEL_NUTS) set(px, x, y, 0xc8d27e);
}

/** Where the crab apples hang: the top-left pixel of each 2×2 apple. */
const CRAB_APPLES = Object.freeze([[2, 4], [5, 1], [9, 2], [12, 4], [4, 6], [8, 5], [11, 7]]);

/**
 * Shared tree of the crab apple bushes (always painted with the "crab_apple_bush" seed): a little tree. A trunk 2 px
 * wide at x 7–8 on rows 9–15 (0x73502f, then 0x553a22, ±5) with a root flare on row 15 (x 6 and x 9, 0x553a22) and a
 * branch stub either side under the crown ((6, 10) and (9, 10)); over it a round crown, the ellipse centred (8, 5) with
 * radii 6.6 × 5.2 (rows 0–9): a deep apple-leaf green 0x2f6a2c (darker than the grass round it) with 2×2 cell noise 12
 * and noise 6, 10 lighter 0x4f9040 specks, 14 lighter where it faces up and left (ex + ey < −0.5) and 24 darker on every
 * crown pixel with no crown below it.
 */
function paintCrabAppleTree(px, rng) {
  const leaves = new Uint8ClampedArray(BYTES);
  fill(leaves, 0x2f6a2c);
  cellNoise(leaves, rng, 2, 12);
  noise(leaves, rng, 6);
  speck(leaves, rng, 10, [0x4f9040]);
  clearTile(px);
  for (let y = 9; y < H; y++) {
    set(px, 7, y, 0x73502f, delta(rng, 5));
    set(px, 8, y, 0x553a22, delta(rng, 5));
  }
  for (const [x, y] of [[6, 15], [9, 15], [6, 10], [9, 10]]) set(px, x, y, 0x553a22);
  const at = (x, y) => {
    const ex = (x + 0.5 - 8) / 6.6;
    const ey = (y + 0.5 - 5) / 5.2;
    return ex * ex + ey * ey <= 1 ? ex + ey : null;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const lit = at(x, y);
      if (lit === null) continue;
      const i = idx(x, y);
      const d = (lit < -0.5 ? 14 : 0) - (at(x, y + 1) === null ? 24 : 0);
      px[i] = leaves[i] + d;
      px[i + 1] = leaves[i + 1] + d;
      px[i + 2] = leaves[i + 2] + d;
      px[i + 3] = 255;
    }
  }
}

/**
 * 214 crab_apple_bush — the tree of paintCrabAppleTree hung with seven red apples at CRAB_APPLES: each 2×2, 0xd8372b
 * with a 0xff9a78 shine on its top-left pixel and a 0x9c1f1d shade on its bottom-right.
 */
function paintCrabAppleBush(px) {
  paintCrabAppleTree(px, makeRng('crab_apple_bush'));
  for (const [x, y] of CRAB_APPLES) {
    set(px, x, y, 0xff9a78);
    set(px, x + 1, y, 0xd8372b);
    set(px, x, y + 1, 0xd8372b);
    set(px, x + 1, y + 1, 0x9c1f1d);
  }
}

/**
 * 215 crab_apple_bush_bare — the same tree, picked: no apples; where each hung, its top-left pixel is a bare twig
 * 0x6b4a2c.
 */
function paintCrabAppleBushBare(px) {
  paintCrabAppleTree(px, makeRng('crab_apple_bush'));
  for (const [x, y] of CRAB_APPLES) set(px, x, y, 0x6b4a2c);
}

/** The Healwort's flower stalks: [x, top row, foot row]. */
const HEALWORT_STALKS = Object.freeze([[4, 4, 11], [8, 1, 12], [11, 3, 11]]);

/**
 * Shared rosette of the Healworts (always painted with the "healwort_plant" seed): six narrow silver-green leaves
 * fanning from the foot (x 7 or 8, row 15) to tips at (1, 12), (3, 9), (6, 10), (9, 10), (12, 9) and (14, 12) — each a
 * stroke of 0xa9cfae ±5 with a darker 0x7dac8a stroke one row under it (its shaded underside) — and three stalks
 * 0x6f9a78 at HEALWORT_STALKS, each standing from its foot row up to `stalkTop(stalk)`.
 */
function paintHealwortRosette(px, rng, stalkTop) {
  clearTile(px);
  for (const [x, top, foot] of HEALWORT_STALKS) for (let y = stalkTop([x, top, foot]); y <= foot; y++) set(px, x, y, 0x6f9a78);
  for (const [tx, ty] of [[1, 12], [3, 9], [6, 10], [9, 10], [12, 9], [14, 12]]) {
    const x0 = tx < 8 ? 7 : 8;
    const steps = Math.max(Math.abs(tx - x0), 15 - ty);
    const d = delta(rng, 5);
    for (let pass = 0; pass < 2; pass++) {
      // the underside first, then the leaf over it
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(x0 + ((tx - x0) * i) / steps);
        const y = Math.round(15 + ((ty - 15) * i) / steps);
        if (pass === 0) setClipped(px, x, y + 1, 0x7dac8a, d);
        else set(px, x, y, 0xa9cfae, d);
      }
    }
  }
}

/**
 * 216 healwort_plant — the rosette with its three stalks in flower: on the top five rows of each stalk a spike of
 * violet florets — the stalk pixel itself 0x9b4fd6 (its top one a pale 0xdcb4f8), and a floret 0xb87cec beside it, left
 * on the spike's 2nd and 4th row, right on its 3rd and 5th. No other plant is violet: this is the one to protect.
 */
function paintHealwortPlant(px) {
  paintHealwortRosette(px, makeRng('healwort_plant'), ([, top]) => top);
  for (const [x, top] of HEALWORT_STALKS) {
    for (let k = 0; k < 5; k++) {
      set(px, x, top + k, k === 0 ? 0xdcb4f8 : 0x9b4fd6);
      if (k > 0) set(px, x + (k % 2 === 1 ? -1 : 1), top + k, 0xb87cec);
    }
  }
}

/**
 * 217 healwort_plant_bare — the same rosette, cut: each stalk is a stub of its lowest two rows under a pale cut end
 * 0xdfeacc, and nothing is violet.
 */
function paintHealwortPlantBare(px) {
  paintHealwortRosette(px, makeRng('healwort_plant'), ([, , foot]) => foot - 1);
  for (const [x, , foot] of HEALWORT_STALKS) set(px, x, foot - 2, 0xdfeacc);
}

// ---------------------------------------------------------------------------------------------------------------
// §80 farming, tiles 205–206: a planted seed and its sprout (original designs; these comments are normative). Both are
// cut-outs on alpha 0 (RGB 0, alpha 0 or 255 only) and both stand on the same mound, so a sprout is plainly the seedbed
// it came from. (Their 3D models are kit models on the plant atlas since §105; these pictures are their Pack icons.)
// ---------------------------------------------------------------------------------------------------------------

/** The mound's rows, [y, x0, x1]: a low heap of earth six rows high, widest on the bottom three. */
const SEED_MOUND = Object.freeze([[10, 5, 10], [11, 3, 12], [12, 2, 13], [13, 1, 14], [14, 1, 14], [15, 1, 14]]);

/**
 * Shared mound of the two farm tiles (always painted with the "seedbed" seed, so the sprout stands on the very same
 * earth): on alpha 0, the rows SEED_MOUND in dark tilled earth 0x5b3d26 ±5. It is 16 lighter on the crest row and on
 * the first two pixels of the next two rows (lit from the upper left), 18 darker along row 13 (the furrow a tilled bed
 * shows), 8 darker on the bottom row and 14 darker on the last pixel of every row. Then four pale crumbs 0x80603f at
 * (4, 12), (9, 11), (6, 14) and (11, 14).
 */
function paintSeedMound(px) {
  clearTile(px);
  const rng = makeRng('seedbed');
  for (const [y, x0, x1] of SEED_MOUND) {
    for (let x = x0; x <= x1; x++) {
      let d = delta(rng, 5);
      if (y === 10 || (y <= 12 && x < x0 + 2)) d += 16;
      if (y === 13) d -= 18;
      if (y === 15) d -= 8;
      if (x === x1) d -= 14;
      set(px, x, y, 0x5b3d26, d);
    }
  }
  for (const [x, y] of [[4, 12], [9, 11], [6, 14], [11, 14]]) set(px, x, y, 0x80603f);
}

/**
 * 205 seedbed — a planted seed: the mound, and a short marker twig standing in it at x 7–8 from row 3 down to row 9
 * (0xa98252 on its left pixel, 0x74552f on its right, its top row 12 lighter), with a pale rag tied to it as a flag on
 * rows 4–5 at x 9–11 (0xe2cf9a, the lower row 0xbfa66a). Nothing green: the seed has not come up.
 */
function paintSeedbed(px) {
  paintSeedMound(px);
  for (let y = 3; y <= 9; y++) {
    set(px, 7, y, 0xa98252, y === 3 ? 12 : 0);
    set(px, 8, y, 0x74552f, y === 3 ? 12 : 0);
  }
  span(px, 4, 9, 11, 0xe2cf9a);
  span(px, 5, 9, 11, 0xbfa66a);
}

/**
 * 206 sprout — the seed has come up: the same mound, a green stem at x 7–8 from row 5 down to row 9 (0x5fa83c on its
 * left pixel, 0x3f7f2c on its right) and two seed leaves spread like a Y. The left leaf lies on rows 3–5 (x 2–5, 1–6,
 * 2–6), the right one a row higher on rows 2–4 (x 10–13, 9–14, 9–13): bright 0x7fca4e, 18 lighter on a leaf's top row,
 * 20 darker on its bottom row, with a midrib 0x4f9a3a along its middle row but for the two end pixels.
 */
function paintSprout(px) {
  paintSeedMound(px);
  for (let y = 5; y <= 9; y++) {
    set(px, 7, y, 0x5fa83c);
    set(px, 8, y, 0x3f7f2c);
  }
  for (const rows of [[[3, 2, 5], [4, 1, 6], [5, 2, 6]], [[2, 10, 13], [3, 9, 14], [4, 9, 13]]]) {
    rows.forEach(([y, x0, x1], k) => {
      for (let x = x0; x <= x1; x++) {
        if (k === 1 && x > x0 && x < x1) set(px, x, y, 0x4f9a3a);
        else set(px, x, y, 0x7fca4e, k === 0 ? 18 : k === 2 ? -20 : 0);
      }
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// §81 tiles 218–224: the plants that are not food (original designs; these comments are normative). Each is a cut-out
// on alpha 0 with RGB 0 (alpha 0 or 255 only) standing on the bottom row, in bold shapes and few colours, lit from the
// upper left. Five are written out as pictures, pixel for pixel. The two look-alikes are painted FROM the plant each
// imitates, so that what differs is exactly what the comments say and nothing else:
// - the Hemlock is the Wild Carrot's leaves with three flat white flower heads, a purple-blotched stem and a pale root;
// - the Nightshade is the Honeyberry's bush with shiny black berries and purple star flowers.
// (Their 3D models are kit models on the plant atlas since §105, the same look-alike rules in 3D; these pictures are
// their Pack icons and, far away, the crossed pictures their models give way to.)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Paint a sprite written out as a picture: 16 rows of 16 characters. '.' leaves the pixel as it is, ' ' clears it, any
 * other character sets the colour `palette` gives it.
 * @param {Uint8ClampedArray} px @param {readonly string[]} rows @param {Readonly<Record<string, number>>} palette
 */
function paintPicture(px, rows, palette) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ch = rows[y][x];
      if (ch === '.') continue;
      if (ch === ' ') px.fill(0, idx(x, y), idx(x, y) + 4);
      else set(px, x, y, palette[ch]);
    }
  }
}

/**
 * 218 fern — forest-floor greenery: a feathery upright frond with two tiers of fronds arching out of it either side,
 * their tips drooping. Deep green G with a dark rib D, toothed light edges L above and a darker underside l: much
 * darker than the grass it stands on, and nothing on it but green (no flower, no root, no fruit).
 */
const FERN_ART = Object.freeze([
  '.......LG.......',
  '......LGGl......',
  '..L.L..Gl..L.L..',
  '.LGLGLLGGlLGLGl.',
  'LGDGDG.Gl.GDGDGl',
  'G.l.lDLGGlDl.l.G',
  'l....lDGGDl....l',
  '..L.L.LGGl.L.L..',
  '.LGLGL.Gl.LGLGl.',
  'LGDGDGLGGlGDGDGl',
  'G.l.lDGGGDDl.l.G',
  'l....lDGGDl....l',
  '......LGGl......',
  '.......Gl.......',
  '......lGGl......',
  '.......ll.......',
]);
function paintFern(px) {
  clearTile(px);
  paintPicture(px, FERN_ART, { L: 0x9bdc5e, G: 0x2f7a3a, D: 0x163f26, l: 0x215a2e });
}

/**
 * 219 meadow_daisies — a clump of daisies: three flowers on thin stems S over a tuft of leaves (G, lit L, shaded g) and
 * a bud. A flower is 3 × 3: white petals W (its corners the shaded w) round a yellow heart Y.
 */
const DAISY_ART = Object.freeze([
  '................',
  '..........wWw...',
  '..wWw.....WYW...',
  '..WYW.....wWw...',
  '..wWw..wWw.S....',
  '...S...WYW.S....',
  '...S...wWw.S....',
  '...S....S..S....',
  '....S...S.S..w..',
  '.L..S...S.S.wYw.',
  'LGg..S..SS...S..',
  'LGGg.S.SS.LGgS..',
  '.LGGgSgS.LGGg...',
  '..LGGgGgLGGg....',
  '...LGGGGGGg.....',
  '....gGGGGg......',
]);
function paintMeadowDaisies(px) {
  clearTile(px);
  paintPicture(px, DAISY_ART, { W: 0xffffff, w: 0xcfd6e6, Y: 0xf6c428, S: 0x3f7f34, G: 0x4a9440, g: 0x2f6a30, L: 0x8ccc5c });
}

/**
 * 220 thistle — a stout stalk (S, shaded s) with three pairs of jagged leaves (G, g) ending in pale spines T, under a
 * scaly green bulb (B, its scales k, shaded b) that carries a purple tuft (P, lit Q, shaded p): the only purple flower
 * head that sits on a single stalk. Its greens are grey and dark, to stand off the grass.
 */
const THISTLE_ART = Object.freeze([
  '......QPPp......',
  '.....QPPPPp.....',
  '.....PPPPPp.....',
  '.....kBkBkb.....',
  '.....BkBkBb.....',
  '......BBBb......',
  '.......Ss.......',
  '.T.....Ss....T..',
  '..Gg...Ss...Gg..',
  '.TGGg..Ss..GGgT.',
  '...GGg.Ss.GGg...',
  '..T.GGgSsGGg.T..',
  '.....GGSsGg.....',
  '..TGg..Ss..GgT..',
  '...GGGgSsGGGg...',
  '.....GGSsGg.....',
]);
function paintThistle(px) {
  clearTile(px);
  paintPicture(px, THISTLE_ART, {
    P: 0xb44fd0, p: 0x7c2f9c, Q: 0xdc96f0, B: 0x4f7f58, b: 0x2e5038, k: 0x93c48e, S: 0x467850, s: 0x2c563a, T: 0xf2f4c4,
    G: 0x3f7054, g: 0x2a5240,
  });
}

/**
 * 221 hemlock — the Wild Carrot's look-alike, and it poisons. It is painted as the carrot is (paintCarrotFronds with
 * the "carrot_plant" seed: the same leaves, pixel for pixel) and differs in three places:
 * - FLOWERS: three flat white flower heads, each a plate two rows deep (white W 0xfbfbf2 over its shaded underside w
 *   0xc0ccb0) — one 6 wide on top of the middle (rows 0–1, x 5–10) and one 4 wide either side (rows 2–3, x 1–4 and
 *   x 10–13). The carrot has no flowers.
 * - the STEM: a stalk 2 px wide at x 7–8 from row 2 down to row 11, green (S 0x6aa84a, shaded s 0x4a8438) with purple
 *   blotches p 0x8a3f9c at (7, 3), (8, 5), (7, 7), (8, 9) and (7, 11).
 * - the ROOT: the same shoulder, but pale (paintRootCrown: 0xe6dcb8, lit 0xf6f0da, shaded 0xb3a47c, ring 0xcabd94).
 *   The carrot's is orange.
 */
const HEMLOCK_ART = Object.freeze([
  '     WWWWWW     ',
  '     wwwwww     ',
  ' WWWW  Ss WWWW  ',
  ' wwww .pS wwww  ',
  '.......Ss.......',
  '.......Sp.......',
  '.......Ss.......',
  '.......pS.......',
  '.......Ss.......',
  '.......Sp.......',
  '.......Ss.......',
  '.......ps.......',
  '................',
  '................',
  '................',
  '................',
]);
function paintHemlock(px) {
  clearTile(px);
  paintCarrotFronds(px, makeRng('carrot_plant'));
  paintPicture(px, HEMLOCK_ART, { W: 0xfbfbf2, w: 0xc0ccb0, S: 0x6aa84a, s: 0x4a8438, p: 0x8a3f9c });
  paintRootCrown(px, 0xe6dcb8, 0xf6f0da, 0xb3a47c, 0xcabd94);
}

/** Where the Nightshade's berries sit: the top-left pixel of each 2 × 2 berry. */
const NIGHTSHADE_BERRIES = Object.freeze([[4, 4], [10, 5], [1, 9], [7, 8], [13, 8], [9, 10], [5, 11]]);
/** Where its flowers open: the middle of each five-pixel star. */
const NIGHTSHADE_FLOWERS = Object.freeze([[7, 5], [3, 7], [12, 11]]);

/**
 * 222 nightshade_bush — the Honeyberry's look-alike, and it poisons. It is the Honeyberry Bush's own bush (the berry
 * foliage and silhouette painted with the "honeyberry_bush" seed, so every leaf matches; its holes cleared to RGB 0) and
 * differs in what hangs on it:
 * - BERRIES: seven round, shiny black-purple berries at NIGHTSHADE_BERRIES, each 2 × 2: a pale glint 0xcfc0f0 on its
 *   top-left pixel, then 0x2c1a44, 0x221236 and 0x150a24. The honeyberry's are long and pale blue.
 * - FLOWERS: three small purple stars at NIGHTSHADE_FLOWERS, each a yellow heart 0xf4d03c with a petal 0xa868e0 above,
 *   below, left and right of it. The honeyberry has none.
 */
function paintNightshadeBush(px) {
  const seed = makeRng('honeyberry_bush');
  paintBerryFoliage(px, seed, 0.08);
  maskBush(px, seed);
  for (let i = 0; i < BYTES; i += 4) if (px[i + 3] === 0) px.fill(0, i, i + 4);
  for (const [x, y] of NIGHTSHADE_BERRIES) {
    set(px, x, y, 0xcfc0f0);
    set(px, x + 1, y, 0x2c1a44);
    set(px, x, y + 1, 0x221236);
    set(px, x + 1, y + 1, 0x150a24);
  }
  for (const [x, y] of NIGHTSHADE_FLOWERS) {
    for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) set(px, x + dx, y + dy, 0xa868e0);
    set(px, x, y, 0xf4d03c);
  }
}

/**
 * 223 flax — the fibre plant: a sheaf of slender dark stems (S, shaded s) with small leaves l, carrying five sky-blue
 * flowers. A flower is 3 × 3: petals C (the top-left one lit H, the bottom-right one shaded c) round a pale heart Y.
 * No other plant is sky blue.
 */
const FLAX_ART = Object.freeze([
  '.......HCC......',
  '.HCC...CYC..HCC.',
  '.CYC...CCc..CYC.',
  '.CCc.HCCS...CCc.',
  '..S..CYCS....S..',
  '..S..CCcSHCC.S..',
  '..Sl..S.SCYC.S..',
  '..S...S.SCCc.S..',
  '.lS...SlS..S.Sl.',
  '..S...S.S..S.S..',
  '..Sl..S.Sl.SS...',
  '...S..SlS.lS....',
  '...S..S.S.S.....',
  '....S.SsS.S.....',
  '.....SSsSS......',
  '......SsS.......',
]);
function paintFlax(px) {
  clearTile(px);
  paintPicture(px, FLAX_ART, { C: 0x62b4f4, c: 0x3478cc, H: 0xc4e8ff, Y: 0xfff2a8, S: 0x2f6a44, s: 0x234f36, l: 0x74b456 });
}

/**
 * 224 aloe — a desert rosette of thick, pointed leaves: one upright in the middle and two leaning out either side, each
 * sea green A with a lit left edge L and a dark right edge a, and pale teeth T along the outer edges.
 */
const ALOE_ART = Object.freeze([
  '................',
  '.......LAa......',
  '.......LAa......',
  '.L....TLAa....a.',
  '.LA...LAAaT..Aa.',
  '.TLA..LAAaa.LAaT',
  '..LAa.LAAa.LAa..',
  'L..LAaLAAaLAa..a',
  'LAT.LAaAAaAa.TAa',
  '.LAA.LAAAAa.AAa.',
  '..LAAaLAAaLAAa..',
  '.T.LAAaAAaAAa.T.',
  '....LAAAAAAa....',
  '.....LAAAAa.....',
  '......aAAa......',
  '......aaaa......',
]);
function paintAloe(px) {
  clearTile(px);
  paintPicture(px, ALOE_ART, { A: 0x5aa27a, a: 0x2a6a50, L: 0x9ee0ae, T: 0xf4f8d4 });
}

// ---------------------------------------------------------------------------------------------------------------
// §85 tiles: a place to stay (original designs; these comments are normative). Bold shapes and few colours, lit from
// the upper left, like the plants of §81. The spring is a prism and has ordinary opaque faces. The well, the rain
// barrel and the beds are small 3D models: each has a PICTURE (a cut-out on alpha 0 with RGB 0, alpha 0 or 255 only:
// the Pack's icon) and — but the grass bed, whose picture is solid enough to wrap its boxes — a SKIN of opaque
// swatches that plantModels.js cuts its box model's faces from.
// ---------------------------------------------------------------------------------------------------------------

/** The rim stones of a spring's top: [centre x, centre y, radius x, radius y, tone], round the pool, clockwise from the top. */
const SPRING_STONES = Object.freeze([
  [8, 1.6, 2.9, 2.0, 0], [12.6, 3.6, 2.3, 2.3, 1], [14.0, 8.2, 2.0, 2.8, 2], [12.2, 12.8, 2.6, 2.1, 0],
  [7.6, 14.5, 2.8, 1.9, 1], [3.2, 12.6, 2.4, 2.2, 2], [1.9, 7.8, 2.0, 2.8, 0], [3.6, 3.4, 2.4, 2.2, 1],
]);
/** Their greys: [base, lit, shaded]. Cooler and darker than the loose stones: wet rock. */
const SPRING_TONES = Object.freeze([[0x8f959b, 0xc6ccd2, 0x5c6268], [0x9a9a92, 0xd0d0c6, 0x66665e], [0x7f878f, 0xb4bcc4, 0x525a62]]);
/** The pool: a disc of this radius round (8, 8). */
const SPRING_POOL_R = 4.6;

/** The wet dark ground between the stones (0x2c3238, noise 5), then the eight rim stones of SPRING_STONES as bold pebbles. */
function paintSpringRim(px, rng) {
  fill(px, 0x2c3238);
  noise(px, rng, 5);
  for (const [cx, cy, rx, ry, t] of SPRING_STONES) {
    const [base, light, dark] = SPRING_TONES[t];
    paintPebble(px, rng, cx, cy, rx, ry, base, light, dark);
  }
  // moss in four of the gaps
  for (const [x, y] of [[10, 2], [14, 11], [5, 14], [1, 5]]) set(px, x, y, 0x5d8a4a);
}

/**
 * 225 spring_top — a spring, welling: the rim (paintSpringRim, seed "spring_rim": both tops share it stone for stone)
 * round a pool of clear water, a disc of radius SPRING_POOL_R at (8, 8): deep blue 0x2a78c2 at its edge (d > 3.6),
 * bright 0x45a8e6 inside, and where the water wells up a pale ring 0xa8e4fa (1.2 < d ≤ 2.2) round a 2 × 2 white heart;
 * two white glints at (5, 7) and (10, 5). Far brighter and clearer than pond water: it is seen from a distance.
 */
function paintSpringTop(px) {
  paintSpringRim(px, makeRng('spring_rim'));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      if (d > SPRING_POOL_R) continue;
      set(px, x, y, d > 3.6 ? 0x2a78c2 : d > 2.2 ? 0x45a8e6 : d > 1.2 ? 0xa8e4fa : 0xffffff);
    }
  }
  set(px, 5, 7, 0xffffff);
  set(px, 10, 5, 0xffffff);
  set(px, 10, 10, 0x8fd2f4);
}

/**
 * 226 spring_drawn_top — the same spring just drawn from: the same rim, and in place of the pool its wet bed — dark
 * stone 0x3d444b with a darker edge 0x2a3036 (d > 3.6) and three pale pebbles of the bed — with a trickle in the
 * middle: a 2 × 2 of water 0x45a8e6 with one white pixel, and a thread of it running to the lower right.
 */
function paintSpringDrawnTop(px) {
  const rng = makeRng('spring_rim');
  paintSpringRim(px, rng);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      if (d > SPRING_POOL_R) continue;
      set(px, x, y, d > 3.6 ? 0x2a3036 : 0x3d444b, delta(rng, 4));
    }
  }
  for (const [x, y] of [[5, 6], [10, 6], [6, 10]]) set(px, x, y, 0x6a727a);
  for (const [x, y] of [[7, 7], [8, 7], [7, 8], [8, 8], [9, 9], [10, 10]]) set(px, x, y, 0x45a8e6);
  set(px, 7, 7, 0xffffff);
}

/**
 * 207 spring_side — the rock a spring is set in, seen where the hill falls away below it: stone (seed "stone") a shade
 * darker, a rim of pale stones along the top two rows, and water running down the middle: a wet streak 0x39424c two
 * pixels wide from row 2 to row 13 with a thread of water 0x45a8e6 in it and three white glints; moss 0x5d8a4a beside it.
 */
function paintSpringSide(px, rng) {
  paintStone(px, makeRng('stone'));
  for (let i = 0; i < BYTES; i += 4) {
    px[i] -= 14;
    px[i + 1] -= 12;
    px[i + 2] -= 8;
  }
  for (let x = 0; x < W; x++) {
    const gap = x % 5 === 4;
    set(px, x, 0, gap ? 0x4a4f55 : 0xc0c6cc, delta(rng, 5));
    set(px, x, 1, gap ? 0x4a4f55 : 0x8f959b, delta(rng, 5));
  }
  for (let y = 2; y <= 13; y++) {
    set(px, 7, y, 0x39424c);
    set(px, 8, y, y % 3 === 0 ? 0x39424c : 0x45a8e6);
  }
  for (const y of [4, 7, 11]) set(px, 8, y, 0xffffff);
  for (const [x, y] of [[6, 4], [9, 6], [6, 9], [9, 12], [6, 13], [10, 13]]) set(px, x, y, 0x5d8a4a);
}

/** The colours of the well's stones (lit L, plain S, shaded s, the gaps K), wood (B, b, post P, p), cord C and pot (O, o, rim R). */
const WELL_PALETTE = Object.freeze({
  L: 0xc2c6ca, S: 0x92979c, s: 0x6a6f74, K: 0x34383c, B: 0xa0703a, b: 0x6e4a22, P: 0x8a5a2c, p: 0x5c3a1a, C: 0xd8c08a,
  O: 0xb8613a, o: 0x8a4526, R: 0xd98a5c, W: 0x45a8e6, H: 0xffffff, w: 0x2a78c2, D: 0x14181c, d: 0x232a30,
});

/**
 * 227 well — the Well's picture: a ring of big stones in two courses (rows 9–15), two posts and a beam over it, a cord
 * wound on the beam and a clay pot hanging from it over the water.
 */
const WELL_ART = Object.freeze([
  '                ',
  '  PP        PP  ',
  ' BBBBBBCCBBBBBB ',
  ' bbbbbbCCbbbbbb ',
  '  Pp   C    Pp  ',
  '  Pp   C    Pp  ',
  '  Pp  RRRR  Pp  ',
  '  Pp  OOOo  Pp  ',
  '  Pp  OOoo  Pp  ',
  ' LLLSKwWWHwLLSs ',
  ' LSSsKLLLSKLSSs ',
  ' SSssKLSSsKSSss ',
  ' KKKKKKKKKKKKKK ',
  ' LSKLLSSKLLSKLs ',
  ' SsKLSSsKLSsKSs ',
  ' ssKSSssKSssKss ',
]);
function paintWell(px) {
  clearTile(px);
  paintPicture(px, WELL_ART, WELL_PALETTE);
}

/**
 * 232 well_skin — what the Well's model is cut from. Rows 0–6: masonry, two courses of big stones (3 rows each) with a
 * dark joint between them. Below it, left to right: water [0, 7, 8, 8]; a stone's top [8, 7, 3, 8]; a post [11, 7, 2, 8];
 * the cord [13, 7, 1, 8]; the dark of the shaft [14, 7, 2, 3] over the pot's clay [14, 10, 2, 5]; row 15: the beam.
 */
const WELL_SKIN_ART = Object.freeze([
  'LLLSsKLLSSsKLLSs',
  'LSSSsKLSSSsKLSSs',
  'SSSssKSSSssKSSss',
  'KKKKKKKKKKKKKKKK',
  'SsKLLSSsKLLSSsKL',
  'SsKLSSSsKLSSSsKL',
  'ssKSSSssKSSSssKS',
  'wwWWWWwwLLSPpCDD',
  'wWWHWWWwLSSPpCDd',
  'WWWWWWWWLSsPpCdD',
  'WWWWWHWWSSsPpCRR',
  'WHWWWWWWLLSPpCOo',
  'WWWWWWWWLSSPpCOo',
  'wWWWWWWwSSsPpCOo',
  'wwWWWWwwSssPpCoo',
  'BBBBBbBBBBBBbBBB',
]);
function paintWellSkin(px) {
  paintPicture(px, WELL_SKIN_ART, WELL_PALETTE);
}

/** The Rain Barrel's colours: staves (lit L, plain B, the joints b, shaded d), the cord hoops C (c shaded), the dark inside D, water. */
const BARREL_PALETTE = Object.freeze({
  L: 0xc89858, B: 0xa87840, b: 0x7a5228, d: 0x5c3c1c, C: 0xe0c890, c: 0xa89058, D: 0x2a1c10, W: 0x45a8e6, w: 0x2a78c2,
  H: 0xffffff, E: 0xd8b070,
});

/**
 * 233 rain_barrel — the Rain Barrel's picture: an open barrel of upright staves bound by two cord hoops, wider at its
 * belly, seen a little from above so its open top shows the water in it; a raindrop falling into it.
 */
const RAIN_BARREL_ART = Object.freeze([
  '       W        ',
  '      WHW       ',
  '   EEEEEEEEEE   ',
  '  EdWWWHWWWWdE  ',
  '  EEdwWWWWwdEE  ',
  '  LEEEEEEEEEEd  ',
  '  LBbBBbBBbBBd  ',
  ' CCCCCCCCCCCCcc ',
  ' LBBbBBbBBbBBdd ',
  ' LBBbBBbBBbBBdd ',
  ' LBBbBBbBBbBBdd ',
  ' CCCCCCCCCCCCcc ',
  '  LBbBBbBBbBBd  ',
  '  LBbBBbBBbBBd  ',
  '  dBbBBbBBbBdd  ',
  '   dddddddddd   ',
]);
function paintRainBarrel(px) {
  clearTile(px);
  paintPicture(px, RAIN_BARREL_ART, BARREL_PALETTE);
}

/**
 * 234 rain_barrel_skin — what the Rain Barrel's model is cut from. Left half, rows 0–12: staves [0, 0, 8, 13], upright
 * boards two pixels wide with a dark joint between them and the two cord hoops across them on rows 3 and 9. Right half:
 * water [8, 0, 8, 8] over the dark boards of the bottom [8, 8, 8, 5]. Rows 13–15: the pale cut tops of the staves.
 */
const RAIN_BARREL_SKIN_ART = Object.freeze([
  'LBbBBbBdwwWWWWww',
  'LBbBBbBdwWWHWWWw',
  'LBbBBbBdWWWWWWWW',
  'CCCCCCccWWWWWHWW',
  'LBbBBbBdWHWWWWWW',
  'LBbBBbBdWWWWWWWW',
  'LBbBBbBdwWWWWWWw',
  'LBbBBbBdwwWWWWww',
  'LBbBBbBdDDdDDdDD',
  'CCCCCCccDDdDDdDD',
  'LBbBBbBddddddddd',
  'LBbBBbBdDDdDDdDD',
  'LBbBBbBdDDdDDdDD',
  'EEEEEEEEEEEEEEEE',
  'EEEBEEEEEBEEEEBE',
  'EBEEEEBEEEEEBEEE',
]);
function paintRainBarrelSkin(px) {
  paintPicture(px, RAIN_BARREL_SKIN_ART, BARREL_PALETTE);
}

/**
 * 235 grass_bed — the Grass Bed, picture and skin in one: a low heap of dry grass (Y, its shaded stalks y, lit ones L,
 * the dark under it d) lying on sticks whose ends (T, shaded t) show at its foot. Rows 6–12 are solid straw from x 2 to
 * x 13: the model's heap is cut from there, its sticks from the bottom corners.
 */
const GRASS_BED_ART = Object.freeze([
  '                ',
  '                ',
  '                ',
  '      y   L     ',
  '    yLYy yYYy   ',
  '  yYYYLYYYYLYy  ',
  ' yYLYYyYYLYYYYy ',
  ' YYYyYYLYYYyYLY ',
  'yYLYYYyYYYLYYYYy',
  'YYYYyYYYLYYYyYLY',
  'YyYLYYYyYYYLYYYY',
  'YYYYYLYYYyYYYYyY',
  'dYyYYYYyYYYLYYYd',
  'TTTdYyYYYYyYdTTT',
  'tTTTddddddddTTTt',
  ' tt          tt ',
]);
function paintGrassBed(px) {
  clearTile(px);
  paintPicture(px, GRASS_BED_ART, { Y: 0xd9b85a, y: 0xb08c3a, L: 0xf2e09a, d: 0x7a5e28, T: 0x8a6238, t: 0x5c4020 });
}

/** The Bed's colours: frame (lit H, plain F, shaded f), mattress M (m shaded), pillow P (p shaded), blanket R (stripe S, shaded r). */
const BED_PALETTE = Object.freeze({
  H: 0xb07a40, F: 0x8a5a2c, f: 0x5c3a1a, M: 0xe8dcc0, m: 0xb8a888, P: 0xfaf6ea, p: 0xcfc8b4, R: 0xb8483a, S: 0xe8c860,
  r: 0x80302a,
});

/**
 * 236 bed — the Bed's picture, seen from the side: a wooden frame on four legs with a tall headboard on the left and a
 * low footboard, a pale stuffed mattress, a white pillow, and a red woollen blanket with two yellow stripes.
 */
const BED_ART = Object.freeze([
  '                ',
  '                ',
  ' HF             ',
  ' HFf            ',
  ' HFf            ',
  ' HFfPPPp        ',
  ' HFfPPPpRRRRRR  ',
  ' HFfpppRRSRRSRHf',
  ' HFfRRRRRSRRSRFf',
  ' HFfRRRRRSRRSrFf',
  ' HFfMMMMMMMMMmFf',
  ' HFFFFFFFFFFFFFf',
  ' HFfffffffffffFf',
  ' HFf         HFf',
  ' HFf         HFf',
  ' fff         fff',
]);
function paintBed(px) {
  clearTile(px);
  paintPicture(px, BED_ART, BED_PALETTE);
}

/**
 * 237 bed_skin — what the Bed's model is cut from. Rows 0–7: boards [0, 0, 9, 8] (three planks with dark joints) and
 * the blanket [9, 0, 7, 8], red with two yellow stripes. Rows 8–11: the mattress's ticking [0, 8, 12, 4] and, right of
 * it down to row 13, the pillow [12, 8, 4, 6]. Rows 12–15: dark leg wood [0, 12, 4, 4] and the blanket's edge [4, 12, 8, 2].
 */
const BED_SKIN_ART = Object.freeze([
  'HHHHHHHHHRRSRRSR',
  'FFFFFFFFFRRSRRSR',
  'fffffffffRRSRRSR',
  'HHHHHHHHHRRSRRSR',
  'FFFFFFFFFRRSRRSR',
  'fffffffffRRSRRSR',
  'HHHHHHHHHRRSRRSR',
  'FFFFFFFFFrrSrrSr',
  'MMMMMMMMMMMMPPPP',
  'MMmMMMmMMMmMPPPP',
  'MMMMMMMMMMMMPPPP',
  'mmmmmmmmmmmmPPPp',
  'FFFfRRSRRSRRPPPp',
  'FFFfrrSrrSrrpppp',
  'FFFfFFFFFFFFFFFF',
  'ffffffffffffffff',
]);
function paintBedSkin(px) {
  paintPicture(px, BED_SKIN_ART, BED_PALETTE);
}

// ---------------------------------------------------------------------------------------------------------------
// §89 tiles: the aquifer (original designs; these comments are normative). Wet rock that holds the ground's water,
// drawn bold like the spring of §85: dark slate-blue rock, black cracks, and bright water coming out of them. Both
// faces are opaque.
// ---------------------------------------------------------------------------------------------------------------

/**
 * The aquifer's colours: the rock R (0x3b4753, the base the pictures are laid on: cell noise 2 / 16 and noise 6), its
 * wet sheen L, the dark streak a seep leaves on it S, the cracks K, water W (the spring's bright blue), deep water w and
 * white glints H.
 */
const AQUIFER_PALETTE = Object.freeze({
  R: 0x3b4753, L: 0x71879a, S: 0x26303a, K: 0x10161c, W: 0x45a8e6, w: 0x2a78c2, H: 0xffffff,
});

/** The wet rock both faces are laid on: AQUIFER_PALETTE.R with cell noise (2, 16) and noise 6. */
function paintAquiferRock(px, rng) {
  fill(px, AQUIFER_PALETTE.R);
  cellNoise(px, rng, 2, 16);
  noise(px, rng, 6);
}

/**
 * 238 aquifer_side — the wet rock in a cliff or a pit wall: on the rock (paintAquiferRock; '.' keeps it) three black
 * cracks K, and out of each a thread of water W running straight down to the bottom edge beside a dark wet streak S,
 * with white glints H on it and a darker bead w at its foot; a little wet sheen L on the rock between them.
 */
const AQUIFER_SIDE_ART = Object.freeze([
  '.LL..K.....LL...',
  '....KK.......K..',
  '...KK.......KK..',
  '..KKW......KK...',
  '..K.WS....KK.W..',
  '.KK.WS.LL.K..WS.',
  'KK..HS....K..WS.',
  'K...WS...KK..HS.',
  '....WS..KK...WS.',
  '..LLwS..K....wS.',
  '....WS.KK....WS.',
  '....WS.K.LL..WS.',
  '....HS.KW....HS.',
  '....WS.KWS...WS.',
  '..L.wS..WS...wS.',
  '....WS..wS...WS.',
]);
function paintAquiferSide(px, rng) {
  paintAquiferRock(px, rng);
  paintPicture(px, AQUIFER_SIDE_ART, AQUIFER_PALETTE);
}

/**
 * 239 aquifer_top — the same rock seen from above, where the water comes up: on the rock a web of black cracks K, the
 * three biggest brimming with water W (deep water w where they meet) with white glints H, and two patches of wet sheen L.
 */
const AQUIFER_TOP_ART = Object.freeze([
  '...K.......K....',
  '...KW.....KW....',
  '....KW...KW.....',
  '.LL..KWWWK...LL.',
  '.....KHwWK......',
  '....KW..WK......',
  'KKKKW....KWKK...',
  'WWWW.......WWKKK',
  '..LL..L.....KWWH',
  '...........K....',
  '....KKK...KW..L.',
  '...KWwHK.KW.....',
  '..KW...KKW......',
  '.KW.....W.......',
  'KW..LL..K.......',
  'K.......K.......',
]);
function paintAquiferTop(px, rng) {
  paintAquiferRock(px, rng);
  paintPicture(px, AQUIFER_TOP_ART, AQUIFER_PALETTE);
}

/** @type {Readonly<Record<string, (px: Uint8ClampedArray, rng: Rng) => void>>} */
const RECIPES = Object.freeze({
  stone: paintStone,
  dirt: paintDirt,
  grass_top: paintGrassTop,
  grass_side: paintGrassSide,
  cobblestone: paintCobblestone,
  oak_planks: paintOakPlanks,
  bedrock: paintBedrock,
  water: paintWater,
  sand: paintSand,
  gravel: paintGravel,
  oak_log_side: paintOakLogSide,
  oak_log_end: paintOakLogEnd,
  oak_leaves: paintOakLeaves,
  glass: paintGlass,
  coal_ore: paintCoalOre,
  iron_ore: paintIronOre,
  gold_ore: paintGoldOre,
  diamond_ore: paintDiamondOre,
  sandstone_top: paintSandstoneTop,
  sandstone_side: paintSandstoneSide,
  snow: paintSnow,
  snowy_grass_side: paintSnowyGrassSide,
  bricks: paintBricks,
  bookshelf: paintBookshelf,
  stone_bricks: paintStoneBricks,
  wool_white: paintWoolWhite,
  wool_red: paintWoolRed,
  rune: paintRune,
  spruce_log_side: paintSpruceLogSide,
  spruce_log_end: paintSpruceLogEnd,
  spruce_planks: paintSprucePlanks,
  spruce_leaves: paintSpruceLeaves,
  birch_log_side: paintBirchLogSide,
  birch_log_end: paintBirchLogEnd,
  birch_planks: paintBirchPlanks,
  birch_leaves: paintBirchLeaves,
  granite: paintGranite,
  diorite: paintDiorite,
  andesite: paintAndesite,
  slate: paintSlate,
  mossy_cobblestone: paintMossyCobblestone,
  mossy_stone_bricks: paintMossyStoneBricks,
  obsidian: paintObsidian,
  clay: paintClay,
  red_sand: paintRedSand,
  ice: paintIce,
  packed_ice: paintPackedIce,
  coal_block: paintCoalBlock,
  iron_block: paintIronBlock,
  gold_block: paintGoldBlock,
  diamond_block: paintDiamondBlock,
  copper_block: paintCopperBlock,
  glowstone: paintGlowstone,
  honeycomb: paintHoneycomb,
  hay_bale_side: paintHayBaleSide,
  hay_bale_top: paintHayBaleTop,
  pumpkin_side: paintPumpkinSide,
  pumpkin_top: paintPumpkinTop,
  black_hole: paintBlackHole,
  campfire_side: paintCampfireSide,
  campfire_top: paintCampfireTop,
  copper_ore: paintCopperOre,
  tin_ore: paintTinOre,
  honeyberry_bush: paintHoneyberryBush,
  honeyberry_bush_bare: paintHoneyberryBushBare,
  tussock: paintTussock,
  cattails_side: paintCattailsSide,
  cattails_top: paintCattailsTop,
  tuber_plant: paintTuberPlant,
  prickly_pear: paintPricklyPear,
  prickly_pear_bare: paintPricklyPearBare,
  stump_side: paintStumpSide,
  stump_top: paintStumpTop,
  kiln_side: paintKilnSide,
  kiln_top: paintKilnTop,
  bloomery_side: paintBloomerySide,
  bloomery_top: paintBloomeryTop,
  forge_side: paintForgeSide,
  forge_top: paintForgeTop,
  basket_side: paintBasketSide,
  basket_top: paintBasketTop,
  hide_side: paintHideSide,
  hide_top: paintHideTop,
  remains_side: paintRemainsSide,
  remains_top: paintRemainsTop,
  plant_top_clear: paintPlantTopClear,
  loose_stones: paintLooseStones,
  fallen_branches: paintFallenBranches,
  fire_pit_side: paintFirePitSide,
  workbench_side: paintWorkbenchSide,
  lab_side: paintLabSide,
  lab_top: paintLabTop,
  pennant: paintPennant, // §101
  hawking_seed: paintHawkingSeed, // §109
  portal_side: paintPortalSide, // §110
  portal_top: paintPortalTop,
  workbench_top: paintWorkbenchTop,
  snare: paintSnare,
  snare_baited: paintSnareBaited,
  snare_sprung: paintSnareSprung,
  loose_stones_flint: paintLooseStonesFlint,
  litter_rock: paintLitterRock,
  litter_flint: paintLitterFlint,
  litter_stick: paintLitterStick,
  honeycap_mushroom: paintHoneycapMushroom,
  frecklecap_mushroom: paintFrecklecapMushroom,
  onion_plant: paintOnionPlant,
  carrot_plant: paintCarrotPlant,
  hazel_thicket: paintHazelThicket,
  hazel_thicket_bare: paintHazelThicketBare,
  crab_apple_bush: paintCrabAppleBush,
  crab_apple_bush_bare: paintCrabAppleBushBare,
  healwort_plant: paintHealwortPlant,
  healwort_plant_bare: paintHealwortPlantBare,
  fern: paintFern, // §81: the plants that are not food
  meadow_daisies: paintMeadowDaisies,
  thistle: paintThistle,
  hemlock: paintHemlock,
  nightshade_bush: paintNightshadeBush,
  flax: paintFlax,
  aloe: paintAloe,
  spring_side: paintSpringSide, // §85: a place to stay
  spring_top: paintSpringTop,
  spring_drawn_top: paintSpringDrawnTop,
  well: paintWell,
  well_skin: paintWellSkin,
  rain_barrel: paintRainBarrel,
  rain_barrel_skin: paintRainBarrelSkin,
  grass_bed: paintGrassBed,
  bed: paintBed,
  bed_skin: paintBedSkin,
  aquifer_side: paintAquiferSide, // §89: the aquifer
  aquifer_top: paintAquiferTop,
  tainted_water: paintTaintedWater, // v0.14 (§76 water)
  seedbed: paintSeedbed, // §80 farming
  sprout: paintSprout,
  ground_nest: paintGroundNest,
  ground_nest_empty: paintGroundNestEmpty,
  litter_nest: paintLitterNest,
  litter_egg: paintLitterEgg,
  zombie_face: paintZombieFace,
  zombie_head_side: paintZombieHeadSide,
  zombie_scalp: paintZombieScalp,
  zombie_shirt: paintZombieShirt,
  zombie_trousers: paintZombieTrousers,
  zombie_sole: paintZombieSole,
  watcher_stone: paintWatcherStone,
  watcher_cracks: paintWatcherCracks,
  watcher_smoke: paintWatcherSmoke,
  ...Object.fromEntries(Object.entries(WOOL_HEX).map(([name, hex]) => [name, (px, rng) => paintWool(px, rng, hex)])),
  missing: paintMissing,
  // Last: the 35 powder-and-circuits tiles and the Powder Keg's barrel_side / barrel_top (circuitTiles.js, §6.2.9).
  ...CIRCUIT_RECIPES,
});

// ---------------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------------

/**
 * Resolve a tile id to its recipe name; anything that is not a known numeric tile id paints 'missing'.
 * @param {number} tile
 * @returns {string}
 */
function tileName(tile) {
  if (typeof tile === 'number' && Object.hasOwn(TILE_NAMES, tile)) return TILE_NAMES[tile];
  return 'missing';
}

/**
 * Paint one 16×16 tile. Deterministic: depends only on `tile`, never on the world seed or call order.
 * @param {number} tile  tile id (blocks.js TILE.*); unknown ids paint the magenta/black 'missing' checker
 * @returns {Uint8ClampedArray} fresh RGBA buffer of length 16*16*4, idx = (y*16 + x)*4
 */
export function paintTile(tile) {
  const name = tileName(tile);
  const px = new Uint8ClampedArray(BYTES);
  RECIPES[name](px, makeRng(name));
  return px;
}

/** @type {Map<string, [number, number, number]>} memo — tiles are deterministic so the mean never changes */
const averageCache = new Map();

/**
 * Mean RGB of the tile over pixels with alpha >= 128 (used for particles / tints).
 * @param {number} tile
 * @returns {[number, number, number]} [r, g, b] integers 0..255 (rounded mean); [0,0,0] if no pixel qualifies
 */
export function averageColor(tile) {
  const name = tileName(tile);
  const cached = averageCache.get(name);
  if (cached) return [cached[0], cached[1], cached[2]];
  const px = paintTile(tile);
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < BYTES; i += 4) {
    if (px[i + 3] >= 128) {
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
      n++;
    }
  }
  /** @type {[number, number, number]} */
  const out = n === 0 ? [0, 0, 0] : [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  averageCache.set(name, out);
  return [out[0], out[1], out[2]];
}

/**
 * Convenience for the atlas builder: one zero-argument painter per known tile id (numeric keys, including 255).
 * @returns {Map<number, () => Uint8ClampedArray>}
 */
export function createTilePainters() {
  /** @type {Map<number, () => Uint8ClampedArray>} */
  const painters = new Map();
  for (const key of Object.keys(TILE_NAMES)) {
    const tile = Number(key);
    painters.set(tile, () => paintTile(tile));
  }
  return painters;
}
