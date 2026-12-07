// Caelancraft — the Survival Handbook's content: thirteen chapters of hand-written prose, and every table that restates game
// data GENERATED from the game's own tables (recipes, tool tiers, block rules, food values, climate, damage, the animals,
// the zombie kinds, throws), so the book can never disagree with the game. The numbers the prose quotes about the game
// are read from its constants and recipes too (a few real-world figures and rough distances aside). Pure: no DOM. See
// docs/DESIGN-survival.md §14 and CONTRACTS §43, §48 and §73.
//
// One text, two books: handbookUI.js draws these chapters as the clean Guide (title screen and pause menu) and as the
// rustic field book (the `handbook` item). A chapter is `{ id, title, short, icon, pages }`; a page is a list of blocks:
//   { kind: 'h', text }                            a heading
//   { kind: 'p', text }                            a paragraph
//   { kind: 'tip', text } | { kind: 'warn', text } a tip / a warning (the field book pencils them into its margin)
//   { kind: 'list', items, ordered }               a list; `ordered` lists are steps
//   { kind: 'table', id, caption, head, rows, keys, source, part, parts }
//       `rows` are lists of plain-text cells. A generated table names its `source` (the game table it restates) and gives
//       each row's source key in `keys` (a recipe id, an item key, a block id, a damage cause …); a hand-written one has
//       `source: null`. A long table is split over pages: each part keeps the table's `id`, with `part` / `parts`.
//   { kind: 'figure', figure, caption, data }      a drawing ('fire-spots', 'ages', 'bands'), drawn by handbookUI as SVG
// Text in h, p, tip, warn and list items may carry two marks (inlineParts): *emphasis* and [Key] (a key cap). Table cells
// are plain text.
//
// Imports are read-only data and pure functions: config, blocks, items, crafting, harvest, climate, daynight, vitals,
// cooking, and the constants of zombies, animals, looseItems, survivalControl, farming, spread, weather, campfires,
// light (LIGHT_EMISSION), homestead and sleep.
import {
  DAY_LENGTH_SECONDS, SUNRISE_TIME, SUNSET_TIME, DAYTIME_SECONDS, NIGHT_SECONDS, START_TIME, HOTBAR_SIZE, PACK_SLOTS,
  STATION_RANGE, STATION_WORK_RANGE, MAX_CRAFT_JOBS,
  CAMPFIRE_FUEL_START_S, CAMPFIRE_FUEL_MAX_S, FUEL_STICK_S, FUEL_LOG_S, RELIGHT_HOLD_S, GULP_GAP_S, TAP_HOLD_S,
  PIG_HEALTH, PIG_NOTICE, ZOMBIE_DAMAGE, ZOMBIE_SIGHT, ZOMBIE_CHASE_MAX_RISE, ZOMBIE_MAX_DROP, ZOMBIE_SPAWN_MIN, ZOMBIE_FIRE_FEAR,
  ZOMBIE_SPAWN_FIRE_CLEAR, FIRE_BURN_DAMAGE,
  CRUSH_DAMAGE_PER_CELL, BREATH_MAX_S, REGROW_MEAN_S, GRAVITY, MAX_SUBSTEP_DT, TERMINAL_VELOCITY,
  BODY_TEMP_NORMAL, BASKET_SLOTS, REACH, CAMPFIRE_LIGHT, TORCH_LIGHT, LIGHT_MAX, LAMP_LIGHT_MIN, LAMP_LIGHT_MAX,
} from './config.js';
import { BLOCK, BIOME, BIOME_NAMES, FLINT_SHARE, getBlockDef } from './blocks.js';
import { ITEMS, ITEM_KEYS, TIER_NAMES, TIER_SPEED, getItem, itemName } from './items.js';
import { VEHICLE_ITEMS } from './vehicleData.js';
import { RECIPES, STATION_IDS, STATION_NAMES, STATION_BLOCKS, getRecipe, inputLabel } from './crafting.js';
import {
  BLOCK_RULES, PICKABLE, HAND_GATHER, MOB_DROPS, breakSeconds, ruleFor, toolPower, UNDERWATER_DIG_FACTOR, DEEP_BELOW_SEA,
  GRAVEL_FLINT_P, digWear, SAPLING_LEAF_P,
} from './harvest.js';
import {
  HEAT_SOURCES, DIURNAL_AMPLITUDE, DIURNAL_PEAK_T, ALTITUDE_LAPSE, ALTITUDE_REF_Y, SUN_HEAT, SHELTER_HEAT, SHELTER_BELOW,
  ACTIVITY_HEAT, GROUND_CHILL, WET_CHILL, WET_INSULATION_LOSS, WET_DRY_S, INSULATION_HOT_FROM, COMFORT_LOW, COMFORT_HIGH,
  feltTemperature, bodyTarget, heatAt,
} from './climate.js';
import { realSecondsBetween } from './daynight.js';
import { RATES, DAMAGE_CAUSES, SOFT_LANDING, fallDamage, tempBand, WORK_ACTIVITY, fatigueRate, HARD_WORK_LABEL } from './vitals.js';
import { FIRE_TRANSFORMS, SKEWER_SPOTS } from './cooking.js';
import {
  ZOMBIE_KINDS, KIND_STATS, RUNNER_P, HORDE_SIZE, HORDE_RADIUS, HORDE_CHECK_S, ALPHA_CONVERT_P, ALPHA_MAX, ALPHA_RALLY, CLIMB,
  WALKER_WAKE_RANGE, PROVOKE_S, DAWN_BURROW_MIN_S, DAWN_BURROW_RAND_S, DAY_ALPHA_FACTOR, DAY_ALPHA_DAMAGE,
  ZOMBIE_SPAWN_LIGHT_MAX, ZOMBIE_DREAD_LIGHT, ALPHA_DREAD_LIGHT, ZOMBIE_SHY_LIGHT, GLARE_CLIMB, glareSpeed, strikeDamage,
} from './zombies.js';
import { LIGHT_EMISSION } from './light.js'; // §86: the lights that keep zombies off
import {
  SPECIES, ANIMAL_KINDS, SNEAK_NOTICE, SPRINT_NOTICE, BEHIND_NOTICE, VIEW_HALF_ANGLE, HERD_WEIGHTS, HIT_FLEE_S, FED_CALM_S, LURE_RANGE,
  SHEAR_REGROW_S, SHEAR_WOOL, MILK_REGROW_S, TRAP_HOLD_S, TRAP_IMMUNE_S, BAIT_RANGE, WOLF_GUARD, WOLF_BITE, WOLF_BITE_S,
  HOME_RANGE, RIDE_SCALE, RIDE_LEAP,
  BEAR_DAMAGE, BEAR_WARN_S, BEAR_CHARGE_DIST, BEAR_CHASE_S, BEAR_GIVE_UP, poolOf,
  COVER_NOTICE, SCENT_UPWIND, SCENT_DOWNWIND, SUSPECT_WATCH, SUSPECT_CALM, SUSPECT_SETTLE,
} from './animals.js';
// §88: animals that live in the world
import { ZONE_SIZE, WANDER_DAYS, WANDER_SOURCE_MIN, YOUTH_DAYS, MATE_RANGE, FEED_RANGE, TAME_CAP, PIG_LANDS, FISH_CELLS } from './populations.js';
import { PIG_TAME } from './pigs.js';
import {
  throwOf, STONE_KEYS, LOOSE_DESPAWN_S, LOOSE_BLINK_S, COLLECT_RADIUS,
  // §100: the draw (hold Place to throw), the bows and the arrows of every age
  DRAW_FULL_S, DRAW_SPEED_MIN, DRAW_SPEED_FULL, DRAW_POWER_MIN, DRAW_POWER_FULL, ARROW_KEYS, ARROW_PREFERENCE, ARROWS, BOWS,
  hitBreakP, missBreakP,
} from './looseItems.js';
import { ZOOM_LEVELS, ZOOM_DEFAULT, SPYGLASS_KEY, zoomLabel } from './spyglass.js'; // §103
import { RELIGHT_STICKS, STRIKE_REACH, STRIKE_REACH_MAX } from './survivalControl.js';
// §80: planting, and the plants that spread; §81: the plants that are not food
import { SEED_DROPS, FERN_FIBRE_P } from './harvest.js';
import {
  CROPS, FARM_WATER_REACH, REED_WATER_REACH, SPROUT_MEAN_S, GROW_MEAN_S, SEED_TAKES, SEED_BACK_P, SOIL_EARTH, cropOf, soilWords,
} from './farming.js';
import { SPREAD_KINDS, SPREAD_MEAN_S, SPREAD_STEP, SPREAD_RADIUS, SPREAD_RANGE, SPONTANEOUS_MEAN_S } from './spread.js';
// §84: the seasons and the rain
import {
  YEAR_DAYS, RAINS_DAYS, DRY_DAYS, FAIR_START_DAYS, RAIN_SHARE, SHOWER_MIN_S, SHOWER_MAX_S, SLOTS_PER_DAY, RAINS_MAX_DRY_DAYS, LEAF_COVER,
  SEASON_LINES, calendarLine, showerChance,
} from './weather.js';
import { RAIN_WATERS_S } from './farming.js';
import { RAIN_DOUSE_MEAN_S } from './campfires.js';
import { RAIN_WET_S } from './climate.js';
// §87: sleep
import { TIRED_AT, EXHAUSTED_AT, WEAK_AT, DELIRIOUS_AT, WEAK_MOVE, WEAK_DIG, WEAK_STRIKE, FATIGUE_STAGES } from './vitals.js';
import {
  SPOTS, SLEEP_MIN_FATIGUE, SLEEP_RATE, SLEEP_FULL_H, SLEEP_MAX_H, SLEEP_ZOMBIE_NEAR, NIGHT_ATTACK_P, LIGHT_GUARD_FULL, ATTACK_MIN,
  ATTACK_MAX, SECURE_RADIUS, SECURE_RISE, SECURE_MAX_CELLS, SECURE_REASONS, SLEEP_LINES, nightAttackChance,
} from './sleep.js';
// §85: a place to stay
import {
  SPRING_DRAUGHT, SPRING_MEAN_S, SPRING_NEAREST_CELLS, WELL_GULPS, WELL_MEAN_S, WELL_DESERT_FACTOR, WELL_SHARE, BARREL_POTS,
  BARREL_FILL_MEAN_S,
} from './homestead.js';
import { HAND_WATER_S, handWaterChance } from './farming.js';
// §83: water that runs out
import { BODY_MAX_CELLS, SPILL_STEP_S } from './fluids.js';
import { CELL_GULPS, POT_GULPS, DRY_MEAN_S, STREAM_DRY_MEAN_S, ROOF_DRY_FACTOR, FILL_MEAN_S, AQUIFER_FLOW, AQUIFER_HOUR_S } from './waterBodies.js';

/** @typedef {import('./types.js').ItemStack} ItemStack */

/** The handbook's item key (items.js registers it). */
export const HANDBOOK_KEY = 'handbook';
/** The sentence main adds to §1.2's "Survival: you carry nothing …" chat line when a survival state begins (§14.2). */
export const HANDBOOK_CHAT_LINE = 'Your handbook is in the last hotbar slot — hold it and press R to read.';
/** A generated table longer than this is split over several pages (each part as even as possible). */
export const TABLE_ROWS_PER_PAGE = 10;

/**
 * @typedef {{ kind: 'h'|'p'|'tip'|'warn', text: string }} TextBlock
 * @typedef {{ kind: 'list', items: string[], ordered: boolean, start?: number }} ListBlock  `start`: a numbered list cut over two pages carries on
 * @typedef {{ kind: 'table', id: string, caption: string, head: string[], rows: string[][], keys: (string|number)[],
 *   source: string|null, part: number, parts: number }} TableBlock
 * @typedef {{ kind: 'figure', figure: 'fire-spots'|'ages'|'bands', caption: string, data: any }} FigureBlock
 * @typedef {TextBlock|ListBlock|TableBlock|FigureBlock} Block
 * @typedef {{ id: string, title: string, short: string, icon: string, pages: Block[][] }} Chapter
 */

// ---------------------------------------------------------------------------------------------------------------------
// Formatting (pure, exported for tests)
// ---------------------------------------------------------------------------------------------------------------------

/** A number for people: at most `digits` decimals, trailing zeros dropped, a real minus sign (−). */
export function fmtNum(n, digits = 2) {
  if (!Number.isFinite(n)) return '—';
  const f = 10 ** digits;
  const r = Math.round(n * f) / f + 0;
  const s = String(Math.abs(r));
  return r < 0 ? `−${s}` : s;
}

/** "+8", "−4", "0". */
export function fmtSigned(n, digits = 2) {
  return n > 0 ? `+${fmtNum(n, digits)}` : fmtNum(n, digits);
}

/** A chance 0..1 as "5 %" (one decimal below 1 %). */
export function fmtPct(p) {
  const v = p * 100;
  return `${fmtNum(v, v < 1 ? 1 : 0)} %`;
}

/** °C with one decimal kept ("34.7 °C", "−11.2 °C", "37.0 °C"). */
export function fmtTemp(t) {
  const r = Math.round(t * 10) / 10 + 0;
  const s = Math.abs(r).toFixed(1);
  return `${r < 0 ? '−' : ''}${s} °C`;
}

/** A duration for people: "40 s", "5 min", "4½ min", "1 min 40 s". */
export function fmtDuration(seconds) {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  if (rest === 0) return `${m} min`;
  if (rest === 30) return `${m}½ min`;
  return `${m} min ${rest} s`;
}

/** A duration in words, for prose: "40 seconds", "5 minutes", "4½ minutes", "a minute". */
export function fmtDurationLong(seconds) {
  const s = Math.round(seconds);
  if (s < 60) return `${s} seconds`;
  const half = Math.round(s / 30) / 2;
  if (half === 1) return 'a minute';
  return `${Number.isInteger(half) ? half : `${Math.floor(half)}½`} minutes`;
}

/** A small count in words for prose ("seven"), digits beyond twelve. */
export function numWord(n) {
  const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  return Number.isInteger(n) && n >= 0 && n < WORDS.length ? WORDS[n] : String(n);
}

/** A day fraction as a clock time: 0.3 → "07:12". */
export function fmtClock(t) {
  const mins = Math.round((((t % 1) + 1) % 1) * 24 * 60);
  return `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/** A drop count: 2 → "2 ", [1, 2] → "1–2 ", 1 → "". */
function countPrefix(n) {
  if (Array.isArray(n)) return `${n[0]}–${n[1]} `;
  return n > 1 ? `${n} ` : '';
}

/** "Fuel ×2" style: a key's display name with its count when more than one. */
function nameTimes(k, n) {
  return n > 1 ? `${itemName(k)} ×${n}` : itemName(k);
}

/** @param {string} s */
function cap(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/**
 * Split marked-up text into runs: plain text, `*emphasis*` and `[Key]` key caps. An unmatched mark stays as text.
 * @param {string} text
 * @returns {Array<{ t: 'text'|'em'|'key', s: string }>}
 */
export function inlineParts(text) {
  /** @type {Array<{ t: 'text'|'em'|'key', s: string }>} */
  const out = [];
  const re = /\*([^*\n]+)\*|\[([^\]\n]{1,14})\]/g;
  let last = 0;
  for (let m; (m = re.exec(text)); ) {
    if (m.index > last) out.push({ t: 'text', s: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: 'em', s: m[1] } : { t: 'key', s: m[2] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ t: 'text', s: text.slice(last) });
  return out;
}

/** @param {string} text @returns {string} the text without its marks (what a reader sees) */
export function plainText(text) {
  return inlineParts(text).map((p) => p.s).join('');
}

// ---------------------------------------------------------------------------------------------------------------------
// Readers of the game's tables
// ---------------------------------------------------------------------------------------------------------------------

/** Every tool item, in ITEM_KEYS order. */
const TOOL_KEYS = ITEM_KEYS.filter((k) => ITEMS[k].kind === 'tool');

/**
 * The cheapest tool item that satisfies a requirement, written "Hammerstone+" when better ones of its kind exist ("+" =
 * that tool or any better one), plain for tier-0 kit and for the best of its kind.
 * @param {string} type @param {number} tier
 */
export function toolNeedLabel(type, tier) {
  const fits = TOOL_KEYS.filter((k) => ITEMS[k].tool?.type === type && /** @type {any} */ (ITEMS[k].tool).tier >= tier);
  if (fits.length === 0) return `${type} ${tier}`;
  fits.sort((a, b) => /** @type {any} */ (ITEMS[a].tool).tier - /** @type {any} */ (ITEMS[b].tool).tier);
  const best = fits[0];
  const better = fits.some((k) => /** @type {any} */ (ITEMS[k].tool).tier > /** @type {any} */ (ITEMS[best].tool).tier);
  return better ? `${itemName(best)}+` : itemName(best);
}

/** @param {{k?: string, tag?: string, n: number}} inp */
function inputText(inp) {
  return `${inp.n > 1 ? `${inp.n} ` : ''}${inputLabel(/** @type {any} */ (inp))}`;
}

/** A recipe's inputs: "2 Knapping Stone + Stick + 2 Cord". @param {import('./crafting.js').Recipe} rec */
export function recipeInputs(rec) {
  return rec.inputs.map(inputText).join(' + ');
}

/** Countable items whose prose plural is the name + 's' ("6 Sticks"); everything else is a mass noun ("9 Rock"). */
const COUNTABLE = /(Stick|Lump|Ingot|Brick|Rag|Chunk|Nugget|Gem|Pot|Bar)$/;
/** How a `#tag` reads in prose: [one, many]. */
const TAG_PROSE = Object.freeze({
  log: ['a log', 'logs'], planks: ['a plank', 'planks'], fuel: ['fuel', 'fuel'], tinder: ['tinder', 'tinder'],
  knapstone: ['a knapping stone', 'knapping stones'], sand: ['sand', 'sand'], wool: ['wool', 'wool'],
  cloth: ['a rag or a hide', 'rags or hides'], // §101
});

/** One recipe input in prose: "6 Sticks", "a log", "2 fuel". @param {{k?: string, tag?: string, n: number}} inp */
function proseInput(inp) {
  if (inp.tag !== undefined) {
    const [one, many] = TAG_PROSE[inp.tag] ?? [inputLabel(/** @type {any} */ (inp)), inputLabel(/** @type {any} */ (inp))];
    return inp.n > 1 ? `${inp.n} ${many}` : one;
  }
  const name = itemName(/** @type {string} */ (inp.k));
  if (inp.n <= 1) return name;
  return `${inp.n} ${COUNTABLE.test(name) ? `${name}s` : name}`;
}

/** "a, b and c" (or "a, b or c"). @param {string[]} parts @param {string} [word='and'] */
export function listJoin(parts, word = 'and') {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} ${word} ${parts[parts.length - 1]}`;
}

/** A recipe's inputs in prose: "2 Leather, 6 Plant Fibre and 6 Sticks". @param {import('./crafting.js').Recipe} rec */
export function recipeInputsProse(rec) {
  return listJoin(rec.inputs.map(proseInput));
}

/** A recipe's outputs: "Charcoal ×8", "Rag Bandage (+ Clay Pot back)". @param {import('./crafting.js').Recipe} rec */
export function recipeOutputs(rec) {
  const [first, ...rest] = rec.outputs;
  const extra = rest.map((o) => nameTimes(o.k, o.n)).join(', ');
  return nameTimes(first.k, first.n) + (extra ? ` (+ ${extra} back)` : '');
}

/** A recipe's tools: "Hammerstone+", "Crucible, Casting Mold", "" for none. @param {import('./crafting.js').Recipe} rec */
export function recipeTools(rec) {
  return rec.tools.map((t) => toolNeedLabel(t.type, t.tier)).join(', ');
}

/** "with a shovel", "with a knife in your pack", "otherwise". */
function conditionText(cond) {
  if (cond === null) return 'otherwise';
  if (cond === 'knifeInPack') return 'with a knife in your pack';
  return `with ${/^[aeiou]/.test(cond) ? 'an' : 'a'} ${cond}`;
}

/**
 * One drop: "1–2 Rock", "Flint (50 %, wild only)". `seen[key]` replaces a chance the game does not roll with what the
 * player sees instead ("Flint (if a dark nodule shows, wild only)").
 * @param {import('./harvest.js').DropItem} it @param {Readonly<Record<string, string>>|null} [seen]
 */
function dropText(it, seen = null) {
  const notes = [];
  if (it.p !== undefined) notes.push(seen && Object.hasOwn(seen, it.k) ? seen[it.k] : fmtPct(it.p));
  if (it.natural) notes.push('wild only');
  return `${countPrefix(it.n)}${itemName(it.k)}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/**
 * Loose Stones (CONTRACTS §70): the flint is not a roll but what the column shows (blocks.flintAt), so the gathering
 * table says how to tell instead of quoting FLINT_SHARE as a chance.
 */
export const FLINT_SEEN = Object.freeze({ flint: 'if a dark nodule shows' });

/**
 * Drop groups as text (§6.3's notation in words): each group gives at most one branch, the first whose condition holds.
 * `[[shovel → bush], [always → berries 2–4]]` → "with a shovel: Honeyberry Bush · 2–4 Honeyberries".
 * @param {ReadonlyArray<import('./harvest.js').DropGroup>} groups
 * @param {boolean} [prose=false] join the groups as a sentence ("2–3 Raw Pork, Rawhide and Pig Fat (60 %)")
 * @param {Readonly<Record<string, string>>|null} [seen=null] chances shown as what the player sees (dropText)
 * @returns {string} '' when nothing drops
 */
export function describeDrops(groups, prose = false, seen = null) {
  const parts = [];
  for (const group of groups) {
    const branches = group.map((br) => {
      const items = br.items.map((it) => dropText(it, seen)).join(' + ') || 'nothing';
      if (group.length === 1 && br.if === null) return items;
      return `${conditionText(br.if)}: ${items}`;
    });
    parts.push(branches.join('; '));
  }
  return prose ? listJoin(parts) : parts.join(' · ');
}

/** The first tool item of a type and tier (the "ages" columns), or null. */
function toolOf(type, tier) {
  return TOOL_KEYS.find((k) => ITEMS[k].tool?.type === type && ITEMS[k].tool?.tier === tier) ?? null;
}

/** Unique display names of the blocks whose rule needs exactly (tool, tier), ores first, then by block id. */
function blocksNeeding(tool, tier) {
  const ids = [];
  BLOCK_RULES.forEach((rule, id) => {
    if (rule && rule.tool === tool && rule.tier === tier) ids.push(id);
  });
  const names = [...new Set(ids.map((id) => getBlockDef(id).displayName))];
  const ore = names.filter((n) => / Ore$/.test(n));
  return [...ore, ...names.filter((n) => !/ Ore$/.test(n))];
}

/** Every (tool, tier) a block needs beyond bare hands, by tier then tool. @returns {Array<[string, number]>} */
function toolNeeds() {
  /** @type {Map<string, [string, number]>} */
  const seen = new Map();
  for (const rule of BLOCK_RULES) {
    if (rule && rule.tier > 0 && rule.tool) seen.set(`${rule.tool}:${rule.tier}`, [rule.tool, rule.tier]);
  }
  return [...seen.values()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
}

/** The chance of item `k` in a block's drops (first item found), or 0. */
function dropChance(blockId, k) {
  for (const group of ruleFor(blockId)?.drops ?? []) {
    for (const br of group) for (const it of br.items) if (it.k === k) return it.p ?? 1;
  }
  return 0;
}

/** What the Guide calls many of each spreading kind (spread.js SPREAD_KINDS); a kind without a word is its key and an s. */
export const SPREAD_WORDS = Object.freeze({
  carrot: 'wild carrots', onion: 'wild onions', tuber: 'wild tubers', honeyberry: 'honeyberry bushes', hazel: 'hazel thickets',
  crab_apple: 'crab apple bushes', healwort: 'healworts', prickly_pear: 'prickly pears', cattails: 'cattails',
  honeycap: 'honeycaps', frecklecap: 'frecklecaps',
  hemlock: 'hemlocks', nightshade: 'nightshade bushes', flax: 'flax', aloe: 'aloes', // §81
});

/** The soft maximum of every spreading kind, most first: "Ten: cattails", "Eight: wild carrots, wild onions or honeycaps". */
export function patchCaps() {
  /** @type {Map<number, string[]>} */
  const byCap = new Map();
  for (const k of SPREAD_KINDS) byCap.set(k.cap, [...(byCap.get(k.cap) ?? []), SPREAD_WORDS[k.key] ?? `${k.key.replace(/_/g, ' ')}s`]);
  return [...byCap].sort((a, b) => b[0] - a[0]).map(([n, names]) => `${cap(numWord(n))}: ${listJoin(names, 'or')}`);
}

/** The first recipe that outputs `k`. */
function recipeMaking(k) {
  return RECIPES.find((r) => r.outputs[0].k === k) ?? null;
}

/**
 * Landing speed after a fall of `cells`, from the real integrator (§2.4): semi-implicit Euler at MAX_SUBSTEP_DT, so after
 * n steps the speed is g·n·dt and the drop g·dt²·n(n+1)/2; the landing step is the first whose drop reaches `cells`.
 * @param {number} cells @returns {number} m/s
 */
export function fallSpeedForCells(cells) {
  const g = Math.abs(GRAVITY);
  const dt = MAX_SUBSTEP_DT;
  let n = 0;
  while ((g * dt * dt * n * (n + 1)) / 2 < cells) n++;
  return Math.min(g * n * dt, Math.abs(TERMINAL_VELOCITY));
}

/** The smallest whole drop (cells) that hurts, and the smallest that kills from full health. */
function fallThresholds() {
  let hurts = 0;
  let kills = 0;
  for (let d = 1; d < 200 && !kills; d++) {
    const hp = fallDamage(fallSpeedForCells(d));
    if (!hurts && hp > 0) hurts = d;
    if (hp >= RATES.NEW_HEALTH) kills = d;
  }
  return { hurts, kills };
}

// ---------------------------------------------------------------------------------------------------------------------
// Block constructors
// ---------------------------------------------------------------------------------------------------------------------

/** @param {string} text @returns {TextBlock} */
const h = (text) => ({ kind: 'h', text });
/** @param {string} text @returns {TextBlock} */
const p = (text) => ({ kind: 'p', text });
/** @param {string} text @returns {TextBlock} */
const tip = (text) => ({ kind: 'tip', text });
/** @param {string} text @returns {TextBlock} */
const warn = (text) => ({ kind: 'warn', text });
/** @param {string[]} items @returns {ListBlock} */
const steps = (items) => ({ kind: 'list', items, ordered: true });
/** @param {string[]} items @returns {ListBlock} */
const bullets = (items) => ({ kind: 'list', items, ordered: false });

/**
 * A table, split into even parts of at most TABLE_ROWS_PER_PAGE rows.
 * @param {{ id: string, caption: string, head: string[], rows: string[][], keys?: (string|number)[], source?: string|null }} t
 * @returns {TableBlock[]} one block per part (one page each)
 */
function table({ id, caption, head, rows, keys, source = null }) {
  const k = keys ?? rows.map((_, i) => i);
  const parts = Math.max(1, Math.ceil(rows.length / TABLE_ROWS_PER_PAGE));
  const base = Math.floor(rows.length / parts);
  const extra = rows.length - base * parts; // the first `extra` parts take one row more
  /** @type {TableBlock[]} */
  const out = [];
  let at = 0;
  for (let i = 0; i < parts; i++) {
    const n = base + (i < extra ? 1 : 0);
    out.push({
      kind: 'table', id, caption: parts > 1 ? `${caption} (${i + 1} of ${parts})` : caption, head,
      rows: rows.slice(at, at + n), keys: k.slice(at, at + n), source, part: i + 1, parts,
    });
    at += n;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The generated tables
// ---------------------------------------------------------------------------------------------------------------------

/** The first-day kit (§7.5), in making order; cord's count is whatever the rest of the kit needs. §94: the flint tools are
 * knapped at the Work Stump, so the stump is part of the kit. */
const KIT = ['cord', 'hammerstone', 'stone_axe', 'work_stump', 'flint_knife', 'flint_axe', 'flint_pick', 'fire_drill', 'campfire'];

/**
 * The first-day kit as rows and its totals: raw materials after cord is expanded into fibre (tinder counted as fibre), and
 * the seconds of making (at hand and at the Work Stump).
 */
export function firstDayKit() {
  const recs = KIT.map((id) => /** @type {import('./crafting.js').Recipe} */ (getRecipe(id)));
  let cords = 0;
  for (const rec of recs) for (const inp of rec.inputs) if ('k' in inp && inp.k === 'cord') cords += inp.n;
  /** @type {Map<string, number>} */
  const raw = new Map();
  const add = (k, n) => raw.set(k, (raw.get(k) ?? 0) + n);
  let seconds = 0;
  const rows = recs.map((rec) => {
    const times = rec.id === 'cord' ? cords : 1;
    seconds += rec.seconds * times;
    for (const inp of rec.inputs) {
      if ('k' in inp && inp.k === 'cord') continue; // counted through the cord row
      const key = 'tag' in inp ? (inp.tag === 'tinder' ? 'plant_fibre' : `#${inp.tag}`) : inp.k;
      add(key, inp.n * times);
    }
    const from = times > 1 ? rec.inputs.map((inp) => inputText({ ...inp, n: inp.n * times })).join(' + ') : recipeInputs(rec);
    return [nameTimes(rec.outputs[0].k, times), from, recipeTools(rec) || '—', `${rec.seconds * times} s`];
  });
  return { rows, keys: [...KIT], cords, seconds, rock: raw.get('rock') ?? 0, knapstone: raw.get('#knapstone') ?? 0,
    fibre: raw.get('plant_fibre') ?? 0, sticks: raw.get('stick') ?? 0 };
}

/** What your hands can gather on the first day, and how (generated from PICKABLE and BLOCK_RULES). */
const GATHER = [
  BLOCK.LOOSE_STONES, BLOCK.FALLEN_BRANCHES, BLOCK.TUSSOCK, BLOCK.GRAVEL, BLOCK.HONEYBERRY_BUSH, BLOCK.PRICKLY_PEAR,
  BLOCK.TUBER_PLANT, BLOCK.CATTAILS, BLOCK.OAK_LEAVES, BLOCK.SNOW_BLOCK,
];

function gatherTable() {
  const rows = GATHER.map((id) => {
    const rule = /** @type {import('./harvest.js').BlockRule} */ (ruleFor(id));
    const picked = Object.hasOwn(PICKABLE, id);
    const verb = Object.hasOwn(HAND_GATHER, id) ? HAND_GATHER[id] : 'break';
    const how = picked ? 'R, or hold LMB' : `hold LMB to ${verb} it${rule.tool ? ` (${/^[aeiou]/.test(rule.tool) ? 'an' : 'a'} ${rule.tool} is faster)` : ''}`;
    return [getBlockDef(id).displayName, how, describeDrops(picked ? PICKABLE[id].drops : rule.drops, false,
      id === BLOCK.LOOSE_STONES ? FLINT_SEEN : null)];
  });
  return table({ id: 'gather', caption: 'Gathering with bare hands', head: ['Find', 'Take it', 'You get'], rows, keys: GATHER,
    source: 'harvest' });
}

function kitTable() {
  const kit = firstDayKit();
  return table({ id: 'kit', caption: 'The first-day kit (the flint tools at the Work Stump)', head: ['Make', 'From', 'Tool', 'Time'], rows: kit.rows,
    keys: kit.keys, source: 'recipes' });
}

/** The pots you drink (food that gives the pot back), from ITEMS. */
function drinksTable() {
  const keys = ITEM_KEYS.filter((k) => ITEMS[k].food?.returns);
  const rows = keys.map((k) => {
    const f = /** @type {import('./types.js').FoodDef} */ (ITEMS[k].food);
    const risk = f.sick > 0 ? `poisons ${fmtPct(f.sick)}` : f.hydration < 0 ? 'salty' : 'safe';
    return [itemName(k), fmtSigned(f.hydration), fmtSigned(f.satiation), risk];
  });
  return table({ id: 'drinks', caption: 'Pots to drink (you keep the pot)', head: ['Pot', 'Hydration', 'Nourishment', 'Risk'],
    rows, keys, source: 'items' });
}

/** FIRE_TRANSFORMS of one spot kind. @param {'skewer'|'centre'|null} spot */
function fireTable(id, caption, spot) {
  const keys = Object.keys(FIRE_TRANSFORMS).filter((k) => spot === null || FIRE_TRANSFORMS[k].spot === spot);
  const rows = keys.map((k) => {
    const t = FIRE_TRANSFORMS[k];
    const row = [itemName(k), itemName(t.to), `${t.seconds} s`];
    if (spot === null) row.push(t.spot === 'skewer' ? 'a skewer' : 'the embers');
    return row;
  });
  const head = spot === null ? ['Put on', 'Becomes', 'Time', 'Where'] : ['Put in', 'Becomes', 'Time'];
  return table({ id, caption, head, rows, keys, source: 'fire' });
}

/** Every food, from ITEMS. */
function foodTable() {
  const keys = ITEM_KEYS.filter((k) => ITEMS[k].kind === 'food');
  const rows = keys.map((k) => {
    const f = /** @type {import('./types.js').FoodDef} */ (ITEMS[k].food);
    return [itemName(k), fmtSigned(f.satiation), fmtSigned(f.hydration), f.sick > 0 ? fmtPct(f.sick) : '—',
      f.spoilS ? `~${fmtDuration(f.spoilS)}` : 'keeps'];
  });
  return table({ id: 'food', caption: 'Food and drink', head: ['Food', 'Nourishment', 'Hydration', 'Poisons', 'Goes bad'],
    rows, keys, source: 'items' });
}

/** The distinct striking powers of the tools, ascending. */
export function toolPowers() {
  return [...new Set(TOOL_KEYS.map((k) => /** @type {any} */ (ITEMS[k].tool).power))].sort((x, y) => x - y);
}

/** Striking power: the tools grouped by their power (how many blows that makes is in the two blows tables). */
function powerTable() {
  /** @type {Map<number, string[]>} */
  const byPower = new Map();
  for (const k of TOOL_KEYS) {
    const power = /** @type {any} */ (ITEMS[k].tool).power;
    if (!byPower.has(power)) byPower.set(power, []);
    /** @type {string[]} */ (byPower.get(power)).push(k);
  }
  const rows = [['Bare hands (against zombies only)', String(toolPower(null))]];
  const keys = /** @type {(string|number)[]} */ (['hand']);
  for (const pw of toolPowers()) {
    const tools = /** @type {string[]} */ (byPower.get(pw));
    rows.push([pw === 1 ? `Every other tool (${tools.length})` : tools.map((k) => itemName(k)).join(', '), String(pw)]);
    keys.push(pw);
  }
  return table({ id: 'power', caption: 'The power of a blow', head: ['In your hand', 'Power'], rows, keys, source: 'items' });
}

/** What you hunt, the weakest first: the pig and every species of animals.js, with the health a blow's power comes off. */
export function huntTargets() {
  const list = [{ key: 'pig', name: 'Pig', points: PIG_HEALTH },
    ...ANIMAL_KINDS.map((k) => ({ key: /** @type {string} */ (k), name: SPECIES[k].name, points: SPECIES[k].health }))];
  return list.sort((x, y) => x.points - y.points);
}

/** The zombie kinds, with the points of power that knock each one out. */
export function zombieTargets() {
  return ZOMBIE_KINDS.map((k) => ({ key: /** @type {string} */ (k), name: cap(k), points: KIND_STATS[k].hits }));
}

/**
 * How many blows a target takes, by the power of the blow: ceil(points / power) for every tool power.
 * @param {string} id @param {string} caption @param {string[]} lead the first two column heads
 * @param {Array<{ key: string, name: string, points: number }>} targets @param {string} source
 */
function blowsTable(id, caption, lead, targets, source) {
  const powers = toolPowers();
  const rows = targets.map((t) => [t.name, String(t.points), ...powers.map((pw) => String(Math.ceil(t.points / pw)))]);
  return table({ id, caption, head: [...lead, ...powers.map((pw) => `Power ${pw}`)], rows, keys: targets.map((t) => t.key), source });
}

/** How a biome reads in prose: "plains", "snowy land", "snowy peaks". @param {number} id */
function biomeWord(id) {
  const name = (BIOME_NAMES[id] ?? '').replace(/_/g, ' ');
  return name === 'snowy' ? 'snowy land' : name;
}

/**
 * Where a species' herds appear: the biomes whose HERD_WEIGHTS give it a weight, the land where a herd is likeliest to be
 * of this kind first. @param {string} kind @returns {number[]} BIOME ids
 */
export function herdBiomes(kind) {
  const share = (/** @type {number} */ b) => {
    const w = /** @type {Record<string, number>} */ (HERD_WEIGHTS[b]);
    // v0.14 (§76 fauna): among the kinds of its own pool (herds and small game appear independently)
    const total = Object.keys(w).filter((k) => poolOf(k) === poolOf(kind)).reduce((sum, k) => sum + w[k], 0);
    return total > 0 ? (w[kind] ?? 0) / total : 0;
  };
  return Object.keys(HERD_WEIGHTS).map(Number).filter((b) => share(b) > 0).sort((x, y) => share(y) - share(x) || x - y);
}

/**
 * What a species comes to, in a few words: "pork, beef or mutton, raw or roast" when every key is a raw or roast meat,
 * else the foods' names ("Wild Tuber, Honeyberries, Tussock Grass or Cattail Root"). @param {ReadonlyArray<string>} lure
 */
export function lureText(lure) {
  if (lure.length > 0 && lure.every((k) => /^(raw|roast)_/.test(k))) {
    const meats = [...new Set(lure.map((k) => k.replace(/^(raw|roast)_/, '')))];
    return `${listJoin(meats, 'or')}, raw or roast`;
  }
  return listJoin(lure.map((k) => itemName(k)), 'or');
}

/** What R does to each animal (hand-written; a test checks every species has a line). `{tame}` is its feeds to tame. */
export const ANIMAL_R = Object.freeze({
  // §88: cattle, sheep and pigs are tamed like a horse
  pig: 'with its food, {tame} times: tame',
  cow: 'with its food, {tame} times: tame; a cow, with an empty Clay Pot: milk',
  sheep: 'with its food, {tame} times: tame; with a knife: shear',
  horse: 'with its food, {tame} times: tame; then ride',
  wolf: 'with its food, {tame} times: tame; then sit or follow',
  // v0.14 (§76 fauna): nothing — the game animals are only hunted
  deer: '—', rabbit: '—', pheasant: '—', turkey: '—', bear: '—', fish: '—',
});

/**
 * §88: where pigs live — the lands of populations.PIG_LANDS, the likeliest first. @returns {number[]} BIOME ids
 */
export function pigBiomes() {
  return Object.keys(PIG_LANDS).map(Number).sort((x, y) => PIG_LANDS[y] - PIG_LANDS[x] || x - y);
}

/** The animals: where they live (HERD_WEIGHTS; §88 PIG_LANDS), what a hunt gives (MOB_DROPS) and what R does. */
function animalsTable() {
  const rows = [['Pig', pigBiomes().map(biomeWord).join(', '), describeDrops(MOB_DROPS.pig, true), ANIMAL_R.pig.replace('{tame}', String(PIG_TAME))]];
  for (const k of ANIMAL_KINDS) {
    const sp = SPECIES[k];
    // v0.14 (§76 fauna): fish are not of a land — they live in the water (§88: streams and ponds)
    rows.push([sp.name, /** @type {*} */ (sp).water ? 'streams and ponds' : herdBiomes(k).map(biomeWord).join(', '), describeDrops(MOB_DROPS[k], true),
      (ANIMAL_R[k] ?? '—').replace('{tame}', String(sp.tame))]);
  }
  return table({ id: 'animals', caption: 'The animals', head: ['Animal', 'Where', 'Gives', 'Press R'], rows,
    keys: ['pig', ...ANIMAL_KINDS], source: 'animals' });
}

/** The blind arc at an animal's back as a share of the circle, in words (VIEW_HALF_ANGLE 120° leaves a third). */
function blindShare() {
  const share = 1 - VIEW_HALF_ANGLE / Math.PI;
  return Math.abs(share - 1 / 3) < 1e-9 ? 'third' : Math.abs(share - 1 / 4) < 1e-9 ? 'quarter' : Math.abs(share - 1 / 2) < 1e-9 ? 'half' : fmtPct(share);
}

/**
 * How near a walking, sneaking or sprinting player may come before it runs (SPECIES.notice, PIG_NOTICE × the factors),
 * and how near one who sneaks up from behind (v0.16: × BEHIND_NOTICE again).
 */
function waryTable() {
  const cells = (/** @type {number} */ n) => `${fmtNum(n, 1)} cells`;
  const row = (/** @type {string} */ name, /** @type {number} */ notice) => [name, cells(notice), cells(notice * SNEAK_NOTICE),
    cells(notice * SNEAK_NOTICE * BEHIND_NOTICE), cells(notice * SPRINT_NOTICE)];
  const kinds = ANIMAL_KINDS.filter((k) => !(/** @type {*} */ (SPECIES[k]).predator)); // v0.14: a bear does not run
  const rows = [row('Pig', PIG_NOTICE), ...kinds.map((k) => row(SPECIES[k].name, SPECIES[k].notice))];
  return table({ id: 'wary', caption: 'How near you can come before it runs', head: ['Animal', 'Walking', 'Sneaking', 'From behind', 'Sprinting'],
    rows, keys: ['pig', ...kinds], source: 'animals' });
}

/** A zombie kind's strike in HP, at night and in open daylight (they differ only for the alpha). @param {string} kind */
export function zombieStrike(kind) {
  const night = Math.round(ZOMBIE_DAMAGE * KIND_STATS[kind].damage);
  return { night, day: kind === 'alpha' ? Math.round(ZOMBIE_DAMAGE * DAY_ALPHA_DAMAGE) : night };
}

/** The zombie kinds at night, from KIND_STATS and CLIMB: pace, the power that knocks one out, its strike and its leap. */
function zombiesTable() {
  const cellsOf = (/** @type {number} */ n) => `${n} cell${n === 1 ? '' : 's'}`;
  const rows = ZOMBIE_KINDS.map((k) => {
    const st = KIND_STATS[k];
    const strike = zombieStrike(k);
    const climb = CLIMB[k];
    return [cap(k), `${fmtPct(st.chase * st.factor)} of your ${st.sprint ? 'sprint' : 'walk'}`, `${st.hits} power`,
      strike.day === strike.night ? `${strike.night} HP` : `${strike.night} HP (${strike.day} by day)`,
      climb.day === climb.night ? cellsOf(climb.night) : `${cellsOf(climb.night)} (${climb.day} by day)`];
  });
  return table({ id: 'zombies', caption: 'The three kinds of zombie, at night', head: ['Kind', 'Pace', 'Knock-out', 'Strike', 'Leaps'],
    rows, keys: [...ZOMBIE_KINDS], source: 'zombies' });
}

/**
 * The lights that keep zombies off (CONTRACTS §86), weakest first: every block that gives off block light
 * (light.LIGHT_EMISSION) and the lit Filament Lamp, whose light runs from LAMP_LIGHT_MIN to LAMP_LIGHT_MAX. Per light:
 * `min` / `max` its strength, `keep` how many cells off walkers and runners keep (the cells around it that are lit
 * ZOMBIE_DREAD_LIGHT or more; a campfire's safe zone if that is wider), `clear` the cells around it in which no zombie
 * comes up (lit ZOMBIE_SPAWN_LIGHT_MAX or more; a campfire's ZOMBIE_SPAWN_FIRE_CLEAR if that is wider) — both at `max`,
 * on open, level ground, where light falls by 1 a cell.
 * @returns {{ key: string, name: string, min: number, max: number, keep: number, clear: number }[]}
 */
export function zombieLights() {
  /** @type {{ key: string, name: string, min: number, max: number, fire: boolean }[]} */
  const lights = [];
  for (let id = 0; id < LIGHT_EMISSION.length; id++) {
    if (LIGHT_EMISSION[id] <= 0) continue;
    const def = getBlockDef(id);
    lights.push({ key: def.name, name: def.displayName, min: LIGHT_EMISSION[id], max: LIGHT_EMISSION[id], fire: id === BLOCK.CAMPFIRE });
  }
  const lamp = getBlockDef(BLOCK.FILAMENT_LAMP);
  lights.push({ key: lamp.name, name: `${lamp.displayName}, lit`, min: LAMP_LIGHT_MIN, max: LAMP_LIGHT_MAX, fire: false });
  lights.sort((a, b) => a.max - b.max || a.min - b.min);
  return lights.map(({ key, name, min, max, fire }) => ({
    key, name, min, max,
    keep: Math.max(0, max - ZOMBIE_DREAD_LIGHT, fire ? ZOMBIE_FIRE_FEAR : 0),
    clear: Math.max(0, max - ZOMBIE_SPAWN_LIGHT_MAX, fire ? ZOMBIE_SPAWN_FIRE_CLEAR : 0),
  }));
}

/** The lights and how far each keeps zombies off, from zombieLights(). */
function lightsTable() {
  const cellsOf = (/** @type {number} */ n) => `${n} cell${n === 1 ? '' : 's'}`;
  const lights = zombieLights();
  const rows = lights.map((l) => {
    const upTo = l.min === l.max ? '' : 'up to ';
    return [l.name, l.min === l.max ? String(l.max) : `${l.min} to ${l.max}`, `${upTo}${cellsOf(l.keep)} off`, `${upTo}${cellsOf(l.clear)}`];
  });
  return table({ id: 'lights', caption: 'What a light keeps off', head: ['Light', 'Strength', 'Walkers and runners keep', 'None comes up within'],
    rows, keys: lights.map((l) => l.key), source: 'zombies' });
}

/** What a throw does (looseItems.throwOf): stones, spears, and everything else (§100: the darts are retired). */
function throwsTable() {
  const spears = TOOL_KEYS.filter((k) => ITEMS[k].tool?.type === 'spear');
  const kinds = [
    { key: 'stone', what: STONE_KEYS.map((k) => itemName(k)).join(', '), sample: STONE_KEYS[0], after: 'pick it up and throw it again' },
    { key: 'spear', what: spears.map((k) => itemName(k)).join(', '), sample: spears[0], after: 'loses one use when it hits' },
    { key: 'chuck', what: 'Anything else', sample: 'stick', after: 'no harm done' },
  ].filter((t) => typeof t.sample === 'string');
  const rows = kinds.map((t) => {
    const th = throwOf(t.sample);
    return [t.what, `${th.speed} m/s`, String(th.power), t.after];
  });
  return table({ id: 'throws', caption: 'What a throw does', head: ['Thrown', 'Speed', 'Power', 'Afterwards'], rows,
    keys: kinds.map((t) => t.key), source: 'loose' });
}

/** §100: the bows (looseItems.BOWS, ITEMS): the full draw, the arrow's speed at it, the spread of the shots, the uses. */
function bowsTable() {
  const keys = TOOL_KEYS.filter((k) => ITEMS[k].tool?.type === 'bow');
  const rows = keys.map((k) => {
    const b = BOWS[k];
    return [itemName(k), `${fmtNum(b.drawS, 1)} s`, `${b.speed} m/s`, `${fmtNum(b.spreadDeg, 1)}°`, String(ITEMS[k].tool?.durability ?? 0)];
  });
  return table({ id: 'bows', caption: 'The bows', head: ['Bow', 'Full draw', 'Arrow speed', 'Spread', 'Shots'], rows, keys,
    source: 'loose' });
}

/** §100: the arrows (looseItems.ARROWS): the power of each head and how often it can be picked up again. */
function arrowsTable() {
  const rows = ARROW_KEYS.map((k) => [itemName(k), String(ARROWS[k].power), fmtPct(1 - hitBreakP(k)), fmtPct(1 - missBreakP(k))]);
  return table({ id: 'arrows', caption: 'Arrows', head: ['Arrow', 'Power', 'Kept after a hit', 'Kept after a miss'], rows,
    keys: [...ARROW_KEYS], source: 'loose' });
}

/** HEAT_SOURCES. */
function heatTable() {
  const when = { campfire: 'while it burns', kiln: 'while it works', bloomery: 'while it works', forge: 'while it works' };
  const name = { campfire: 'Campfire', kiln: 'Kiln', bloomery: 'Bloomery', forge: 'Forge' };
  const keys = Object.keys(HEAT_SOURCES);
  const rows = keys.map((k) => [name[k] ?? cap(k), `+${HEAT_SOURCES[k].heat} °C`, `${HEAT_SOURCES[k].radius} cells`, when[k] ?? '']);
  return table({ id: 'heat', caption: 'Heat you can stand beside', head: ['Source', 'At the source', 'Reaches', 'When'], rows, keys,
    source: 'climate' });
}

/** Clothing, from ITEMS (wear) and the recipes that make it. */
function clothesTable() {
  const keys = ITEM_KEYS.filter((k) => ITEMS[k].kind === 'wear');
  const rows = keys.map((k) => {
    const w = /** @type {import('./types.js').WearDef} */ (ITEMS[k].wear);
    const rec = recipeMaking(k);
    const made = rec ? `${STATION_NAMES[rec.station]}: ${recipeInputs(rec)}` : '—';
    return [itemName(k), cap(w.slot), w.insulation ? `+${w.insulation} °C` : '—', w.sunShade ? `halves the sun` : '—', made];
  });
  return table({ id: 'clothes', caption: 'Clothing', head: ['Wear', 'Slot', 'Warmth', 'Sun', 'Made at'], rows, keys,
    source: 'items' });
}

/** The body-temperature bands of §2.3, from RATES. */
export function temperatureBands() {
  const R = RATES;
  return [
    { label: 'Heatstroke', from: R.HEATSTROKE, to: Infinity, effect: `${fmtNum(R.HEATSTROKE_DPS)} HP/s, no sprinting, ${fmtPct(1 - R.SLOW_HEATSTROKE)} slower` },
    { label: 'Overheating', from: R.OVERHEATING, to: R.HEATSTROKE, effect: `${fmtNum(R.OVERHEAT_DPS)} HP/s, no sprinting, ${fmtPct(1 - R.SLOW_OVERHEATING)} slower` },
    { label: 'Hot', from: R.HOT, to: R.OVERHEATING, effect: 'no healing' },
    { label: 'Comfortable', from: R.CHILLED, to: R.HOT, effect: 'you heal' },
    { label: 'Chilled', from: R.COLD, to: R.CHILLED, effect: 'no healing' },
    { label: 'Cold', from: R.FREEZING, to: R.COLD, effect: `no sprinting, ${fmtPct(1 - R.SLOW_COLD)} slower` },
    { label: 'Freezing', from: R.HYPOTHERMIC, to: R.FREEZING, effect: `${fmtNum(R.FREEZING_DPS)} HP/s, no sprinting, ${fmtPct(1 - R.SLOW_FREEZING)} slower` },
    { label: 'Hypothermic', from: -Infinity, to: R.HYPOTHERMIC, effect: `${fmtNum(R.HYPOTHERMIA_DPS)} HP/s, no sprinting, ${fmtPct(1 - R.SLOW_HYPOTHERMIC)} slower` },
  ];
}

function bandsTable() {
  const bands = temperatureBands();
  const range = (b) => (b.to === Infinity ? `${fmtNum(b.from)} °C and up` : b.from === -Infinity ? `below ${fmtNum(b.to)} °C`
    : `${fmtNum(b.from)}–${fmtNum(b.to)} °C`);
  return table({ id: 'bands', caption: 'Your body temperature', head: ['Band', 'Body', 'What happens'],
    rows: bands.map((b) => [b.label, range(b), b.effect]), keys: bands.map((b) => b.label), source: 'vitals' });
}

/** Insulation of the three leather pieces (the "in leather" example). */
const LEATHER_I = ['leather_hood', 'leather_coat', 'hide_shoes'].reduce((s, k) => s + (getItem(k)?.wear?.insulation ?? 0), 0);

/**
 * The §3.4 worked examples as climate inputs: feet at height 64, unclothed unless named, standing still; snowy land
 * stands on snowy grass (the ground chill). handbook.test.js recomputes every row with climate.js.
 */
export const CLIMATE_EXAMPLES = Object.freeze([
  { id: 'plains-noon', where: 'Plains', when: '14:00', biome: BIOME.PLAINS, climateT: 0, time: 14 / 24, openSky: true },
  { id: 'plains-night', where: 'Plains', when: '02:00', biome: BIOME.PLAINS, climateT: 0, time: 2 / 24, openSky: true },
  { id: 'plains-roof', where: 'Plains, under a roof', when: '02:00', biome: BIOME.PLAINS, climateT: 0, time: 2 / 24, openSky: false },
  { id: 'desert-noon', where: 'Desert', when: '14:00', biome: BIOME.DESERT, climateT: 0.5, time: 14 / 24, openSky: true },
  { id: 'desert-sprint', where: 'Desert, sprinting', when: '14:00', biome: BIOME.DESERT, climateT: 0.5, time: 14 / 24, openSky: true,
    activityHeat: ACTIVITY_HEAT.sprint },
  { id: 'desert-night', where: 'Desert', when: '02:00', biome: BIOME.DESERT, climateT: 0.5, time: 2 / 24, openSky: true },
  { id: 'snowy-noon', where: 'Snowy land', when: '14:00', biome: BIOME.SNOWY, climateT: -0.6, time: 14 / 24, openSky: true, groundChill: true },
  { id: 'snowy-night', where: 'Snowy land', when: '02:00', biome: BIOME.SNOWY, climateT: -0.6, time: 2 / 24, openSky: true, groundChill: true },
  { id: 'snowy-leather', where: 'Snowy, in leather', when: '02:00', biome: BIOME.SNOWY, climateT: -0.6, time: 2 / 24, openSky: true,
    groundChill: true, insulation: LEATHER_I },
  { id: 'snowy-fire', where: 'Snowy, in leather, a campfire 1.5 cells away', when: '02:00', biome: BIOME.SNOWY, climateT: -0.6,
    time: 2 / 24, openSky: true, groundChill: true, insulation: LEATHER_I, fireDistance: 1.5 },
  { id: 'plains-water', where: 'Swimming in plains', when: 'any time', biome: BIOME.PLAINS, climateT: 0, time: 0.5, openSky: true, inWater: true },
  { id: 'snowy-water', where: 'Swimming in snowy land', when: 'any time', biome: BIOME.SNOWY, climateT: -0.6, time: 0.5, openSky: true,
    inWater: true },
  { id: 'plains-cave', where: 'A cave under plains', when: 'any time', biome: BIOME.PLAINS, climateT: 0, time: 0.5, openSky: false, underground: true },
  { id: 'snowy-cave', where: 'A cave under snowy land', when: 'any time', biome: BIOME.SNOWY, climateT: -0.6, time: 0.5, openSky: false,
    underground: true },
  { id: 'desert-cave', where: 'A cave under the desert', when: 'any time', biome: BIOME.DESERT, climateT: 0.5, time: 0.5, openSky: false,
    underground: true },
].map((e) => Object.freeze(e)));

/**
 * One worked example through climate.js: air, felt and the body temperature it drifts to.
 * @param {any} e a CLIMATE_EXAMPLES entry
 * @returns {{ air: number, felt: number, target: number, band: string|null }}
 */
export function climateExample(e) {
  const heat = e.fireDistance !== undefined
    ? heatAt([{ x: e.fireDistance, y: 0, z: 0, ...HEAT_SOURCES.campfire }], 0, 0, 0) : 0;
  const { air, felt } = feltTemperature({
    biome: e.biome, climateT: e.climateT, feetY: ALTITUDE_REF_Y, time: e.time, openSky: !!e.openSky,
    underground: !!e.underground, inWater: !!e.inWater, wet: 0, heat, groundChill: e.groundChill ? GROUND_CHILL : 0,
    insulation: e.insulation ?? 0, sunShade: 0, activityHeat: e.activityHeat ?? 0,
  });
  const target = bodyTarget(felt, !!e.inWater);
  return { air, felt, target, band: tempBand(target) };
}

function climateTable(id, caption, ids) {
  const list = CLIMATE_EXAMPLES.filter((e) => ids.includes(e.id));
  const rows = list.map((e) => {
    const c = climateExample(e);
    return [e.where, e.when, e.inWater ? `water ${fmtTemp(c.felt - 2)}` : fmtTemp(c.air), fmtTemp(c.felt),
      `${fmtTemp(c.target)}${c.band ? ` · ${c.band}` : ''}`];
  });
  return table({ id, caption, head: ['Where', 'When', 'Air', 'Felt', 'Body drifts to'], rows, keys: list.map((e) => e.id),
    source: 'climate' });
}

/** The ages: tiers 1..6 with their speed, tools and how long they last. */
function agesTable() {
  const tiers = [1, 2, 3, 4, 5, 6];
  const rows = tiers.map((t) => {
    const keys = TOOL_KEYS.filter((k) => ITEMS[k].tool?.tier === t);
    const d = keys.map((k) => /** @type {any} */ (ITEMS[k].tool).durability);
    const lo = Math.min(...d);
    const hi = Math.max(...d);
    return [cap(TIER_NAMES[t]), `×${fmtNum(TIER_SPEED[t])}`, keys.map((k) => itemName(k)).join(', '), lo === hi ? `${lo} uses` : `${lo}–${hi} uses`];
  });
  return table({ id: 'ages', caption: 'The ages of tools', head: ['Age', 'Dig speed', 'Tools', 'Lasts'], rows, keys: tiers,
    source: 'items' });
}

/** Which blocks need a tool of an age, from BLOCK_RULES. */
function needsTable() {
  const needs = toolNeeds();
  const rows = needs.map(([tool, tier]) => [`${cap(tool)}, ${TIER_NAMES[tier]} or better`, toolNeedLabel(tool, tier).replace(/\+$/, ''),
    blocksNeeding(tool, tier).join(', ')]);
  return table({ id: 'needs', caption: 'Blocks that need a tool', head: ['Needs', 'First such tool', 'Blocks'], rows,
    keys: needs.map(([tool, tier]) => `${tool}:${tier}`), source: 'harvest' });
}

/** Blocks shown in the break-time table. */
const BREAK_EXAMPLES = [BLOCK.DIRT, BLOCK.GRAVEL, BLOCK.CLAY, BLOCK.OAK_LOG, BLOCK.STONE, BLOCK.COAL_ORE, BLOCK.COPPER_ORE,
  BLOCK.TIN_ORE, BLOCK.IRON_ORE, BLOCK.OBSIDIAN];

/** The break time of block `id` with the right type of tool of `tier` (0 = the hand): seconds, Infinity, or null (no tool). */
export function exampleBreakSeconds(id, tier) {
  if (tier === 0) return breakSeconds(id, null);
  const rule = ruleFor(id);
  if (!rule || !rule.tool) return null;
  const key = toolOf(rule.tool, tier);
  return key ? breakSeconds(id, /** @type {any} */ (ITEMS[key].tool)) : null;
}

function breakTable() {
  const tiers = [0, 1, 2, 3, 4, 5, 6];
  const rows = BREAK_EXAMPLES.map((id) => [getBlockDef(id).displayName, ...tiers.map((t) => {
    const s = exampleBreakSeconds(id, t);
    return s === null ? '—' : s === Infinity ? '✕' : fmtNum(s);
  })]);
  return table({ id: 'break', caption: 'Seconds to break, with the right kind of tool', head: ['Block', 'Hand', 'Stone', 'Flint',
    'Copper', 'Bronze', 'Iron', 'Steel'], rows, keys: BREAK_EXAMPLES, source: 'harvest' });
}

/**
 * §99: how many blocks `id` a new tool of kind `type` and age `tier` breaks before it breaks itself (the last block
 * breaks it); null when there is no such tool, Infinity when it cannot break the block.
 * @param {number} id @param {string} type @param {number} tier @returns {number|null}
 */
export function blocksPerTool(id, type, tier) {
  const key = toolOf(type, tier);
  if (!key) return null;
  const t = /** @type {import('./types.js').ToolDef} */ (ITEMS[key].tool);
  const w = digWear(id, t);
  return w > 0 && Number.isFinite(breakSeconds(id, t)) ? Math.ceil(t.durability / w) : Infinity;
}

/** §99 hours of steady work, from rested, before you are Tired, working with a tool of `tier` (0 the hand). */
export function hoursToTired(tier) {
  return TIRED_AT / fatigueRate(WORK_ACTIVITY[tier]);
}

/** §99: what work costs at each age — the drain, the tiredness and how long the tools last. */
function workTable() {
  const tiers = [0, 1, 2, 3, 4, 5, 6];
  const lasts = (/** @type {number} */ id, /** @type {string} */ type, /** @type {number} */ t) => {
    const n = blocksPerTool(id, type, t);
    return n === null ? '—' : n === Infinity ? '✕' : String(n);
  };
  const rows = tiers.map((t) => [cap(TIER_NAMES[t]), `×${fmtNum(WORK_ACTIVITY[t])}`, `${fmtNum(hoursToTired(t), 0)} h`,
    lasts(BLOCK.OAK_LOG, 'axe', t), lasts(BLOCK.STONE, 'pick', t), lasts(BLOCK.DIRT, 'shovel', t)]);
  return table({ id: 'work', caption: 'Work, age by age', head: ['Age', 'Food and water', 'Tired after', 'Axe: logs',
    'Pick: stone', 'Shovel: dirt'], rows, keys: tiers, source: 'harvest' });
}

/** The workplaces: what builds each, and the heat it gives off while it works. */
function workplacesTable() {
  const ids = STATION_IDS.filter((s) => s !== 'hand');
  const rows = ids.map((s) => {
    const item = getBlockDef(STATION_BLOCKS[s]).name;
    const rec = /** @type {import('./crafting.js').Recipe} */ (recipeMaking(item));
    const tools = recipeTools(rec);
    const heat = HEAT_SOURCES[s] ? `+${HEAT_SOURCES[s].heat} °C, ${HEAT_SOURCES[s].radius} cells` : '—';
    return [STATION_NAMES[s], `${recipeInputs(rec)}${tools ? ` (${tools})` : ''}`, heat];
  });
  return table({ id: 'workplaces', caption: 'Workplaces', head: ['Workplace', 'Built from', 'Heat while working'],
    rows, keys: ids, source: 'recipes' });
}

/** Every recipe of one workplace, from RECIPES. */
function recipeTable(station) {
  const recs = RECIPES.filter((r) => r.station === station);
  const rows = recs.map((r) => [recipeOutputs(r), recipeInputs(r), recipeTools(r) || '—', `${r.seconds} s`]);
  const name = station === 'hand' ? 'Made at hand' : `At the ${STATION_NAMES[station]}`;
  return table({ id: `recipes-${station}`, caption: name, head: ['Makes', 'From', 'Tool', 'Time'], rows, keys: recs.map((r) => r.id),
    source: 'recipes' });
}

/** The status labels (§2.3) from RATES. */
function statusTable() {
  const R = RATES;
  const rows = [
    ['Hungry', `Nourishment below ${R.HUNGRY}`, 'no healing'],
    ['Starving', `Nourishment below ${R.STARVING}`, `no sprinting, ${fmtPct(1 - R.SLOW_STARVING)} slower; at 0, ${fmtNum(R.STARVE_DPS)} HP/s`],
    ['Thirsty', `Hydration below ${R.THIRSTY}`, 'no healing'],
    ['Parched', `Hydration below ${R.PARCHED}`, `no sprinting, ${fmtPct(1 - R.SLOW_PARCHED)} slower; at 0, ${fmtNum(R.THIRST_DPS)} HP/s`],
    ['Wounded', `Health below ${R.WOUNDED}`, `${fmtPct(1 - R.SLOW_WOUNDED)} slower`],
    ['Poisoned', 'after bad food or raw water', `${fmtNum(R.SICK_DPS)} HP/s (never below ${R.SICK_FLOOR}), no healing, hunger and thirst ×${fmtNum(R.SICK_FACTOR)}`],
    ['Wet', 'out of the water, or rained on', `feels ${WET_CHILL} °C colder until you dry`],
    ['Drowning', 'no breath, head under water', `${fmtNum(R.DROWN_DPS)} HP/s`],
    ['Smothering', 'no breath, buried', `${fmtNum(R.BURIED_DPS)} HP/s`],
  ];
  return table({ id: 'status', caption: 'The warning tags above your vitals', head: ['Tag', 'When', 'What it does'], rows,
    keys: rows.map((r) => r[0]), source: 'vitals' });
}

/** §87: the stages of tiredness, from the body's constants (vitals.js). */
function tiredTable() {
  const rows = [
    [FATIGUE_STAGES[1], `${TIRED_AT} hours`, 'nothing yet: this is your warning'],
    [FATIGUE_STAGES[2], `${EXHAUSTED_AT} hours`, 'your sight blurs; wounds stop healing by themselves'],
    [FATIGUE_STAGES[3], `${WEAK_AT} hours`, `also: ${fmtPct(1 - WEAK_MOVE)} slower on foot, digging ${fmtPct(1 - WEAK_DIG)} slower, strikes ${fmtPct(1 - WEAK_STRIKE)} softer`],
    [FATIGUE_STAGES[4], `${DELIRIOUS_AT} hours`, 'also: you hear and see things that are not there; your eyes fall shut for a moment'],
  ];
  return table({ id: 'tired', caption: 'How tired you are', head: ['Tag', 'Awake for', 'What it does'], rows,
    keys: rows.map((r) => r[0]), source: 'vitals' });
}

/** §87: where you can sleep and what an hour of sleep there gives, from sleep.SPOTS (only the spots this build has). */
function sleepSpotsTable() {
  const rows = SPOTS.map((s) => [s.name, `${s.recover} hours awake`, `${s.heal} HP`]);
  return table({ id: 'sleep-spots', caption: 'Where you can sleep', head: ['Sleep on', 'An hour takes off', 'An hour heals'], rows,
    keys: SPOTS.map((s) => s.key), source: 'sleep' });
}

/** §84: the lands of the rain table, in the order it lists them, with the name it gives each. */
export const RAIN_LANDS = Object.freeze([
  Object.freeze({ biome: BIOME.FOREST, name: 'Forest' }),
  Object.freeze({ biome: BIOME.MOUNTAINS, name: 'Mountains' }),
  Object.freeze({ biome: BIOME.PLAINS, name: 'Plains, beach and sea' }),
  Object.freeze({ biome: BIOME.SNOWY, name: 'Snowy land (as snow)' }),
  Object.freeze({ biome: BIOME.DESERT, name: 'Desert' }),
]);

/** §84: how much of the time it rains, by land and season (weather.RAIN_SHARE). */
function rainTable() {
  const share = (/** @type {number} */ v) => (v > 0 ? fmtPct(v) : 'never');
  const rows = RAIN_LANDS.map((l) => [l.name, share(RAIN_SHARE[l.biome].rains), share(RAIN_SHARE[l.biome].dry)]);
  return table({ id: 'rain', caption: 'How much of the time it rains', head: ['Land', 'In the rains', 'In the dry season'], rows,
    keys: RAIN_LANDS.map((l) => BIOME_NAMES[l.biome]), source: 'weather' });
}

/** The "Made from" cell of a healing item that has no recipe (§81: the Aloe Leaf). */
export const PICKED_WORDS = 'picked, not made';

/** Bandages and the Aloe Leaf (§81), from ITEMS (heal) and their recipes; a leaf has no recipe: it is picked. */
function bandageTable() {
  const keys = ITEM_KEYS.filter((k) => ITEMS[k].kind === 'heal');
  const rows = keys.map((k) => {
    const hl = /** @type {{hp: number, rate: number}} */ (ITEMS[k].heal);
    const rec = recipeMaking(k);
    return [itemName(k), `${hl.hp} HP`, `${fmtNum(hl.rate)} HP/s`, rec ? recipeInputs(rec) : PICKED_WORDS];
  });
  return table({ id: 'bandages', caption: 'Bandages and the Aloe Leaf', head: ['Dressing', 'Heals', 'Rate', 'Made from'], rows, keys, source: 'items' });
}

/** What hurts, how much and how to avoid it: every DAMAGE_CAUSES key but 'command' (the console). */
export const DANGER_NAMES = Object.freeze({
  fall: 'Falling', drown: 'Drowning', buried: 'Being buried', crush: 'Falling sand and gravel', fire: 'Campfire flames',
  zombie: 'Zombies', blast: 'Powder Kegs', log: 'Falling trees', blackhole: 'Black holes', starve: 'Starving',
  thirst: 'Thirst', cold: 'Cold', heat: 'Heat', sick: 'Poisoning', void: 'The void below the bedrock',
  bear: 'Bears', // v0.14 (§76 fauna)
});

/** How to avoid each danger (hand-written; a test checks every cause has one). */
const DANGER_AVOID = Object.freeze({
  fall: 'Climb down; land on snow, leaves, hay or wool; drop into deep water',
  drown: 'Surface before the Health cell\'s border goes dark',
  buried: 'Never dig straight up under sand or gravel',
  crush: 'Step back when you undermine sand or gravel: what falls into your cell lifts you and hurts',
  fire: 'Walk around the flames, not through them',
  zombie: 'Stay by a burning fire at night; fight back with a tool',
  blast: 'Keep well away from a burning keg',
  log: 'Stand to the side when a felled tree topples',
  blackhole: 'Keep away from its pull',
  starve: 'Eat before you are Hungry; keep salted pork',
  thirst: 'Drink at every pond; carry pots of boiled water',
  cold: 'Clothes, shelter, a fire; stay dry',
  heat: 'Shade, a straw hat, caves at noon; walk, don\'t sprint',
  sick: 'Boil water, cook meat; it passes',
  void: 'Do not dig through the bedrock\'s gaps',
  bear: 'Back away when it rears up and growls; do not strike one unless you mean to finish it', // v0.14 (§76 fauna)
});

function dangerTable() {
  const R = RATES;
  const { hurts, kills } = fallThresholds();
  const harm = {
    fall: `from ${hurts} cells up, rising fast; ${kills} cells kill`,
    drown: `${fmtNum(R.DROWN_DPS)} HP/s once ${BREATH_MAX_S} s of breath are gone`,
    buried: `${fmtNum(R.BURIED_DPS)} HP/s once your breath is gone`,
    crush: `${CRUSH_DAMAGE_PER_CELL} HP per cell it lifts you`,
    fire: `${FIRE_BURN_DAMAGE} HP per scorch`,
    zombie: `${zombieStrike('walker').night} HP a strike; an alpha ${zombieStrike('alpha').night}`,
    blast: `${R.KNOCK_K} HP per m/s it throws you beyond ${R.KNOCK_SAFE}`,
    log: `${R.KNOCK_K} HP per m/s it knocks you beyond ${R.KNOCK_SAFE}`,
    blackhole: 'death, and your belongings are lost',
    starve: `${fmtNum(R.STARVE_DPS)} HP/s at Nourishment 0`,
    thirst: `${fmtNum(R.THIRST_DPS)} HP/s at Hydration 0`,
    cold: `${fmtNum(R.FREEZING_DPS)} HP/s Freezing, ${fmtNum(R.HYPOTHERMIA_DPS)} Hypothermic`,
    heat: `${fmtNum(R.OVERHEAT_DPS)} HP/s Overheating, ${fmtNum(R.HEATSTROKE_DPS)} Heatstroke`,
    sick: `${fmtNum(R.SICK_DPS)} HP/s, never below ${R.SICK_FLOOR} HP`,
    void: 'death, and your belongings are lost',
    bear: `${BEAR_DAMAGE} HP a maul, and it throws you`, // v0.14 (§76 fauna)
  };
  const keys = DAMAGE_CAUSES.filter((c) => c !== 'command');
  const rows = keys.map((c) => [DANGER_NAMES[c] ?? cap(c), harm[c] ?? '', DANGER_AVOID[c] ?? '']);
  return table({ id: 'dangers', caption: 'Every danger', head: ['Danger', 'Harm', 'Avoid it'], rows, keys, source: 'vitals' });
}

/** Drops shown in the falling table (cells). */
export const FALL_EXAMPLES = Object.freeze([3, 4, 5, 6, 8, 10, 15, 20, 21, 22]);

function fallTable() {
  const rows = FALL_EXAMPLES.map((d) => {
    const v = fallSpeedForCells(d);
    const hp = fallDamage(v);
    return [String(d), `${fmtNum(v, 1)} m/s`, hp > 0 ? `${fmtNum(hp, 1)} HP` : 'none'];
  });
  return table({ id: 'fall', caption: 'Falls onto hard ground', head: ['Cells fallen', 'Landing speed', 'Health lost'], rows,
    keys: [...FALL_EXAMPLES], source: 'vitals' });
}

function softTable() {
  /** @type {Map<number, number[]>} */
  const byFactor = new Map();
  for (const [id, f] of Object.entries(SOFT_LANDING)) {
    if (!byFactor.has(f)) byFactor.set(f, []);
    /** @type {number[]} */ (byFactor.get(f)).push(Number(id));
  }
  const factors = [...byFactor.keys()].sort((a, b) => a - b);
  const rows = factors.map((f) => {
    const ids = /** @type {number[]} */ (byFactor.get(f));
    const wool = ids.filter((id) => getBlockDef(id).name.startsWith('wool_'));
    const names = ids.filter((id) => !wool.includes(id)).map((id) => getBlockDef(id).displayName);
    if (wool.length) names.push(wool.length > 1 ? 'Wool (any colour)' : getBlockDef(wool[0]).displayName);
    return [names.join(', '), fmtPct(f)];
  });
  return table({ id: 'soft', caption: 'Soft landings', head: ['Landing on', 'Damage taken'], rows, keys: factors, source: 'vitals' });
}

function wakeTable() {
  const R = RATES;
  const rows = [
    ['Health', String(R.NEW_HEALTH), String(R.WAKE_HEALTH)],
    ['Nourishment', String(R.NEW_SATIATION), `at least ${R.WAKE_MIN_STAT}`],
    ['Hydration', String(R.NEW_HYDRATION), `at least ${R.WAKE_MIN_STAT}`],
    ['Body temperature', fmtTemp(BODY_TEMP_NORMAL), fmtTemp(BODY_TEMP_NORMAL)],
    ['Breath', `${BREATH_MAX_S} s`, `${BREATH_MAX_S} s`],
  ];
  return table({ id: 'wake', caption: 'How you start', head: ['', 'A new life', 'On waking'], rows, keys: rows.map((r) => r[0]),
    source: 'vitals' });
}

// ---------------------------------------------------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------------------------------------------------

/** The ages figure: each tier and what a tool of that age newly opens (ores for picks, logs for the first axe, clay for the first shovel). */
function agesFigure() {
  const data = [0, 1, 2, 3, 4, 5, 6].map((t) => {
    /** @type {string[]} */
    let opens = [];
    if (t > 0) {
      for (const [tool, tier] of toolNeeds()) {
        if (tier !== t) continue;
        const names = blocksNeeding(tool, tier);
        // the metals of the ladder first (copper, tin, iron, gold), then the rest (coal, gems)
        const rank = (n) => {
          const i = ['copper', 'tin', 'iron', 'gold'].indexOf(n);
          return i < 0 ? 9 : i;
        };
        const ores = names.filter((n) => / Ore$/.test(n)).map((n) => n.replace(/ Ore$/, '').toLowerCase())
          .sort((a, b) => rank(a) - rank(b));
        if (tool === 'pick' && names.includes('Stone')) opens.push('stone');
        opens.push(...ores);
        if (tool === 'axe') opens.push('logs');
        if (tool === 'shovel' && names.includes('Clay')) opens.push('clay'); // §77: the first shovel opens clay
      }
    }
    if (t === 0) opens = ['dirt', 'plants', 'litter'];
    return { tier: t, name: cap(TIER_NAMES[t]), opens: opens.slice(0, 4) };
  });
  return { kind: 'figure', figure: 'ages', caption: 'Each age opens the next: what a tool of that age can first break', data };
}

function bandsFigure() {
  return { kind: 'figure', figure: 'bands', caption: 'Body temperature: 37 °C is home', data: temperatureBands()
    .map((b) => ({ label: b.label, from: b.from, to: b.to })) };
}

function fireFigure() {
  return { kind: 'figure', figure: 'fire-spots', caption: 'A campfire from above: six skewers on the corner stones, a pot in the embers',
    data: { skewers: SKEWER_SPOTS, embers: 1 } };
}

// ---------------------------------------------------------------------------------------------------------------------
// The chapters
// ---------------------------------------------------------------------------------------------------------------------

/** The simple circuit parts the Lab's devices are built on, made at the Workbench (§67, §94); a test checks each against RECIPES. */
export const ELEMENTARY_PARTS = Object.freeze(['knife_switch', 'push_button', 'terminal_board', 'voltaic_battery']);

/** The species as a crowd, for prose ("cattle, sheep, horses and wolves"); a test checks every species has a word. */
export const HERD_WORDS = Object.freeze({
  cow: 'cattle', sheep: 'sheep', horse: 'horses', wolf: 'wolves',
  // v0.14 (§76 fauna)
  deer: 'deer', rabbit: 'rabbits', pheasant: 'pheasants', turkey: 'wild turkeys', bear: 'bears', fish: 'fish',
});
/**
 * v0.14 (§76 fauna): the kinds the Animals chapter's PROSE was written about — the ones that come to food (cattle, sheep,
 * horses, wolves). The game animals (deer, rabbits, the birds, the bear, fish) are in the chapter's tables; their own
 * pages are still to be written, so the sentences below are not stretched over them.
 */
export const PROSE_KINDS = Object.freeze(ANIMAL_KINDS.filter((k) => SPECIES[k].lure.length > 0));

/** @returns {Chapter[]} */
function makeChapters() {
  const R = RATES;
  const hour = DAY_LENGTH_SECONDS / 24;
  const hourLine = hour === 60 ? 'One real minute is one game hour' : `One game hour is ${fmtDurationLong(hour)}`;
  const sunrise = fmtClock(SUNRISE_TIME);
  const sunset = fmtClock(SUNSET_TIME);
  const firstLight = realSecondsBetween(START_TIME, SUNSET_TIME);
  const nightLogs = Math.ceil(NIGHT_SECONDS / FUEL_LOG_S);
  const kit = firstDayKit();
  const food = (k) => /** @type {import('./types.js').FoodDef} */ (getItem(k)?.food);
  const rec = (id) => /** @type {import('./crafting.js').Recipe} */ (getRecipe(id));
  const plain = (/** @type {string} */ label) => label.replace(/\+$/, '');
  const satiationRest = 100 / R.SATIATION_DRAIN;
  const hydrationRest = 100 / R.HYDRATION_DRAIN;
  const busy = 1.5; // a day of walking and digging
  const dayFood = Math.round(R.SATIATION_DRAIN * busy * DAY_LENGTH_SECONDS);
  const dayWater = Math.round(R.HYDRATION_DRAIN * busy * DAY_LENGTH_SECONDS);
  const halves = (x) => {
    const v = Math.round(x * 2) / 2;
    return Number.isInteger(v) ? String(v) : `${Math.floor(v)}½`;
  };
  /** A stretch of real time as game days, in words. */
  const gameDays = (seconds) => {
    const d = seconds / DAY_LENGTH_SECONDS;
    if (d < 0.9) return 'less than a game day';
    if (d <= 1.1) return 'about a game day';
    if (d < 1.5) return 'a little over a game day';
    return `about ${halves(d)} game days`;
  };
  /** How often something happens on average, in game days: "about every 3 game days" (§83). */
  const everyGameDays = (seconds) => `about every ${halves(seconds / DAY_LENGTH_SECONDS)} game days`;
  // §80: the foods that are planted as they are (every `from` item of a crop that is not a seed), in CROPS order
  const plantedFoods = CROPS.flatMap((c) => c.from).filter((k) => !/_seeds$/.test(k)).map((k) => itemName(k));
  const dropCount = (/** @type {number|number[]} */ n) => (Array.isArray(n) ? `${n[0]}–${n[1]}` : String(n));
  // §81: what a pick of a block gives of item `k`, and what breaking it by hand gives
  const pickCount = (/** @type {number} */ id, /** @type {string} */ k) => dropCount(PICKABLE[id].drops.flat().flatMap((br) => br.items).find((it) => it.k === k)?.n ?? 0);
  const handCount = (/** @type {number} */ id, /** @type {string} */ k) => dropCount((ruleFor(id)?.drops ?? []).flat().filter((br) => br.if === null)
    .flatMap((br) => br.items).find((it) => it.k === k)?.n ?? 0);
  const aloeHeal = /** @type {{hp: number, rate: number, useS: number}} */ (getItem('aloe_leaf')?.heal);
  const fibreHeal = /** @type {{hp: number, rate: number, useS: number}} */ (getItem('fibre_bandage')?.heal);
  const greenware = rec('greenware_pot');
  const bronze = rec('bronze_ingot');
  const copperIn = bronze.inputs.find((i) => 'k' in i && i.k === 'copper_ingot')?.n ?? 0;
  const tinIn = bronze.inputs.find((i) => 'k' in i && i.k === 'tin_ingot')?.n ?? 0;
  const bronzeOut = bronze.outputs[0].n;
  const copperIngot = rec('copper_ingot');
  const charcoal = rec('charcoal');
  const hide = rec('sleeping_hide');
  const basket = rec('wicker_basket');
  const stump = rec('work_stump');
  const splitSticks = rec('split_sticks');
  const workbench = rec('workbench');
  const lab = rec('lab');
  const torch = rec('torch');
  const snare = rec('snare');
  /** How many of item `k` recipe `id` takes. */
  const takes = (id, k) => rec(id).inputs.find((i) => 'k' in i && i.k === k)?.n ?? 0;
  const flintOres = blocksNeeding('pick', 2).filter((n) => / Ore$/.test(n));
  const oresAt = (t) => blocksNeeding('pick', t).filter((n) => / Ore$/.test(n)).map((n) => n.toLowerCase()).join(' and ');
  const sticksFromLog = (splitSticks.outputs[0].n) * FUEL_STICK_S;
  const potSick = food('pot_water').sick;
  const milk = food('pot_milk');
  const rawSick = food('raw_pork').sick;
  const roastKeeps = (food('roast_pork').spoilS ?? 0) / (food('raw_pork').spoilS ?? 1);
  const stoneAxeBlows = Math.ceil(PIG_HEALTH / (getItem('stone_axe')?.tool?.power ?? 1));
  // animals
  const herdNames = listJoin(PROSE_KINDS.map((k) => HERD_WORDS[k] ?? `${SPECIES[k].name.toLowerCase()}s`));
  /** @type {Map<string, string[]>} herd sizes → the species that keep them */
  const bySize = new Map();
  for (const k of PROSE_KINDS) {
    const size = `${SPECIES[k].herd[0]}–${SPECIES[k].herd[1]}`;
    bySize.set(size, [...(bySize.get(size) ?? []), HERD_WORDS[k] ?? SPECIES[k].name.toLowerCase()]);
  }
  const herdSizes = [...bySize].map(([size, names]) => `${size} ${listJoin(names, 'or')}`).join(', ');
  const voices = listJoin(PROSE_KINDS.map((k) => `a ${SPECIES[k].voice}`), 'or');
  // v0.14 (§76 fauna): every kind that runs from you (not the bear), so the deer is named too
  // v0.16: a strike reaches as far as what is in the hand (survivalControl.STRIKE_REACH); the longest is the spear's
  const SR = STRIKE_REACH;
  const outOfReach = ANIMAL_KINDS.filter((k) => !(/** @type {*} */ (SPECIES[k]).predator) && SPECIES[k].notice * SNEAK_NOTICE > STRIKE_REACH_MAX)
    .map((k) => `the ${SPECIES[k].name.toLowerCase()}`);
  const reachTip = `A strike reaches only as far as what you hold: bare hands ${SR.hand} cells, a knife or a hammer ${SR.knife}, an axe, a pick or a shovel ${SR.axe}, a sword ${SR.sword}, a spear ${SR.spear}. Digging, placing and picking reach ${REACH} cells whatever you hold.`
    + (outOfReach.length
      ? ` Sneaking brings you within a spear's reach of every animal but ${listJoin(outOfReach)}.`
      : ' Sneaking brings you within a spear\'s reach of every animal.');
  const deerBehind = SPECIES.deer.notice * SNEAK_NOTICE * BEHIND_NOTICE;
  const deerTools = ['axe', 'sword', 'spear'].filter((k) => /** @type {Record<string, number>} */ (SR)[k] > deerBehind);
  const stalkTip = `A deer stalked from behind lets you come to ${fmtNum(deerBehind, 1)} cells: too far for bare hands (${SR.hand}) or a knife (${SR.knife}). It takes ${listJoin(deerTools.map((k) => (k === 'axe' ? 'an axe' : `a ${k}`)), 'or')}.`;
  /** @type {Map<string, string[]>} what they come to → who comes */
  const byLure = new Map();
  for (const k of PROSE_KINDS) {
    const what = lureText(SPECIES[k].lure);
    byLure.set(what, [...(byLure.get(what) ?? []), HERD_WORDS[k] ?? SPECIES[k].name.toLowerCase()]);
  }
  const lureLine = [...byLure].map(([what, who]) => `${listJoin(who)} come to ${what}`).join('; ');
  // §88: cattle, sheep and pigs are tamed too, all by the same number of feeds
  const tameAll = [SPECIES.horse.tame, SPECIES.wolf.tame, SPECIES.cow.tame, SPECIES.sheep.tame, PIG_TAME];
  const tameLine = tameAll.every((n) => n === SPECIES.horse.tame)
    ? `A horse, a wolf, a cow, a sheep or a pig is *tamed* by ${numWord(SPECIES.horse.tame)} feeds`
    : `A horse is *tamed* by ${numWord(SPECIES.horse.tame)} feeds, a wolf by ${numWord(SPECIES.wolf.tame)}, a cow by ${numWord(SPECIES.cow.tame)}, a sheep by ${numWord(SPECIES.sheep.tame)} and a pig by ${numWord(PIG_TAME)}`;
  const youngDays = (/** @type {string} */ k) => `${numWord(/** @type {Record<string, number>} */ (YOUTH_DAYS)[k])} day${/** @type {Record<string, number>} */ (YOUTH_DAYS)[k] === 1 ? '' : 's'}`;
  const wolfLands = listJoin(herdBiomes('wolf').map(biomeWord));
  const spearKey = TOOL_KEYS.find((k) => ITEMS[k].tool?.type === 'spear') ?? 'flint_spear';
  const rockThrow = throwOf(STONE_KEYS[0]);
  const spearThrow = throwOf(spearKey);
  // §100: the draw (hold Place), the bows and the arrows
  const drawTime = DRAW_FULL_S === 1 ? 'about a second' : `about ${fmtNum(DRAW_FULL_S)} seconds`;
  const fullPower = DRAW_POWER_FULL === 1 ? 'all its power' : `${fmtPct(DRAW_POWER_FULL)} of its power`;
  const crudeRec = rec('crude_bow');
  const staveRec = rec('bow_stave');
  const treatRec = rec('treated_stave');
  const recurveRec = rec('recurve_bow');
  const rodRec = rec('fishing_rod'); // §106
  const stoneArrowRec = rec('stone_arrow');
  const flintArrowRec = rec('flint_arrow');
  const castArrowRec = rec('copper_arrow');
  const shots = (/** @type {string} */ k) => getItem(k)?.tool?.durability ?? 0;
  /**
   * The words for what goes with the main part of a recipe ("2 Cord", "2 Rawhide and Cord").
   * @param {import('./crafting.js').Recipe} r @param {string} main
   */
  const besides = (r, main) => listJoin(r.inputs.filter((i) => !('k' in i) || i.k !== main).map(proseInput));
  const bestFirst = listJoin(ARROW_PREFERENCE.map((k) => ARROWS[k].head));
  /** §103: the Spyglass */
  const glassRec = rec(SPYGLASS_KEY);
  const zoomWords = listJoin(ZOOM_LEVELS.map(zoomLabel), 'or');
  const zoomSteps = ZOOM_LEVELS.map(zoomLabel).join(', '); // the tablet's Zoom button, a tap a power
  // zombies
  const alphaStrike = zombieStrike('alpha');
  const everySeconds = (/** @type {number} */ n) => (n === 1 ? 'every second' : `every ${n} seconds`);
  // zombies and light (§86): the brightest light a walker stands in (the edge of any glow); the light beside a Torch,
  // where the alpha stops; the first whole light level at which a zombie leaps only its day height; and how far apart
  // torches may stand with no gap that a walker would step into between them
  const atEdge = { glare: (ZOMBIE_DREAD_LIGHT - 1) / LIGHT_MAX };
  const byTorch = { glare: (TORCH_LIGHT - 1) / LIGHT_MAX };
  const climbLight = Math.ceil(GLARE_CLIMB * LIGHT_MAX);
  const torchEvery = 2 * (TORCH_LIGHT - ZOMBIE_DREAD_LIGHT) + 1;
  // the Lab (§94)
  // §111: the vehicles' recipes have a page of their own
  const devices = RECIPES.filter((r) => /** @type {string} */ (r.station) === 'lab' && !VEHICLE_ITEMS.includes(r.outputs[0].k))
    .map((r) => itemName(r.outputs[0].k));

  /** @type {Chapter[]} */
  const chapters = [];
  /** @param {string} id @param {string} title @param {string} short @param {string} icon @param {Block[][]} pages */
  const chapter = (id, title, short, icon, pages) => chapters.push({ id, title, short, icon, pages });

  // ---- 1. Your first day
  chapter('first-day', 'Your first day', 'Day one', 'sun', [
    [
      h('Welcome to the honeycomb'),
      p('In Survival you arrive with an empty pack and this book. Everything else you gather and make yourself: water from ponds, food from bushes and animals, tools knapped from flint, and fire from a drill and a pinch of dry fibre.'),
      p('Four things keep you alive: *Health*, *Nourishment*, *Hydration* and your *body temperature*. They sit beside your hotbar as hex cells. Your breath is the Health cell\'s border: it darkens edge by edge while your head is under water.'),
      p(`${hourLine}: ${fmtDurationLong(DAYTIME_SECONDS)} of daylight, from ${sunrise} to ${sunset}, and ${fmtDurationLong(NIGHT_SECONDS)} of dark. A new world begins at ${fmtClock(START_TIME)}, about ${Math.round(firstLight / 60)} minutes before the zombies come out.`),
      tip('This book never leaves you. Hold it and press [R], or right-click it in your pack, to read it. The *Guide* button on the title screen and in the pause menu shows the same pages.'),
    ],
    [
      h('Before dusk, step by step'),
      steps([
        'Pull *tussock grass* with your bare hands for Plant Fibre: hold the left mouse button on it until it breaks. Ten tussocks give about fifteen, enough for the first day.',
        'Look down. *Loose Stones* give Rock and *Fallen Branches* give Sticks: press [R] on them. For Flint, dig *gravel*: now and then a cell turns one up.',
        'Press [E] and pick a round rock for a *Hammerstone*: stone strikes stone. Twist *Cord*, then knap a *Stone Axe* head and lash it to a stick. Hand jobs carry on while you walk.',
        'With the Stone Axe in hand, lop leaves for more Sticks and fell a tree: logs need an axe.',
        'Shape a log into a *Work Stump* with the Stone Axe and set it down. On its flat top, knap your flint with the Hammerstone: a *Flint Knife*, a *Flint Axe* and a *Flint Pick*, your first way into stone.',
        'Make a *Fire Drill*, then build a *Campfire* beside fresh water. Raw water can poison: boil it once you have a pot.',
        `Eat honeyberries as you go. Pigs are shy: sneak up with [Shift], strike ${numWord(stoneAxeBlows)} times with the Stone Axe, and roast the pork.`,
        `Before sunset at ${sunset}, feed the fire a log and stay within ${ZOMBIE_FIRE_FEAR} cells of it.`,
      ]),
    ],
    [
      ...kitTable(),
      p(`In all: ${kit.rock} Rock, ${kit.knapstone} Flint, ${kit.fibre} Plant Fibre, ${kit.sticks} Sticks and a log for the stump, and ${kit.seconds} seconds of making.`),
      tip('A + after a tool means that tool or any better one of its kind. The flint shovel and spear can wait for day two.'),
    ],
    [
      ...gatherTable(),
      tip('*Wild only* means the block must lie where the world put it: one you placed yourself never gives the extra.'),
    ],
    [
      h('Your first night'),
      p(`Night lasts ${fmtDurationLong(NIGHT_SECONDS)}, from ${sunset} to ${sunrise}. A campfire gives warmth (+${HEAT_SOURCES.campfire.heat} °C at the flames, fading over ${HEAT_SOURCES.campfire.radius} cells), light, a place to cook, and a circle of safety: zombies keep ${ZOMBIE_FIRE_FEAR} cells away from a burning fire and never strike anyone inside it.`),
      p(`A fire built in Survival burns for ${fmtDurationLong(CAMPFIRE_FUEL_START_S)}, then goes cold. Feed it with [R]: a stick adds ${FUEL_STICK_S} seconds, a log ${fmtDurationLong(FUEL_LOG_S)}, up to ${fmtDurationLong(CAMPFIRE_FUEL_MAX_S)} in all. ${cap(numWord(nightLogs))} log${nightLogs === 1 ? ' carries' : 's carry'} a fire through the whole night.`),
      p('Plains nights are cool, not dangerous. In snowy land the night can kill: wear what you have and keep close to the fire.'),
      warn(`Morning does not burn the zombies away. A walker dozing in the light wakes if you come within ${WALKER_WAKE_RANGE} cells: look around before you leave the fire.`),
      // §84: a new world begins in the rains, but its first days are fair (weather.FAIR_START_DAYS)
      tip(`A new world begins in the rains, but the first ${numWord(FAIR_START_DAYS)} days stay fair. After that, rain puts out a fire under the open sky: set a block or two over your campfire as a roof. See *Seasons and rain*.`),
    ],
  ]);

  // ---- 2. Water
  chapter('water', 'Water', 'Water', 'drop', [
    [
      h('Fresh, tainted and salt'),
      p(`Water is your most urgent need. Hydration falls from full to nothing in ${fmtDurationLong(Math.round(hydrationRest / 60) * 60)} even at rest: faster when you work, faster still in the heat.`),
      p(`The sea is salt, and so is any lake too big to be a pool: water whose surface is more than ${BODY_MAX_CELLS} cells is sea. Inland, look before you drink: clear blue water is fresh, murky green-brown water is *tainted*. Most ponds are tainted: small hex-shaped pools ringed with cattails and loose stones, with clay at the bottom. In snowy land they freeze over.`),
      p('*Streams* always run fresh: narrow channels from a spring on higher ground down to the sea, a pond or a small pool.'),
      p(`Salt water makes thirst worse: your body spends more water getting rid of the salt than the sip gave you. A gulp of the sea costs ${-R.GULP_SALT} Hydration.`),
      tip('The hint under your crosshair names it, and says how much is left of a pool: *Fresh water · low*, *Tainted water · shallow*, *Sea water (salty)*.'),
    ],
    [
      h('Drinking'),
      p(`Look at water and press [R] to take a gulp, whatever you are holding: ${fmtSigned(R.GULP_FRESH)} Hydration, one gulp every ${GULP_GAP_S} s. With your head under water, [R] drinks where you are.`),
      p(`Raw water is a gamble. A gulp of fresh water poisons you ${fmtPct(R.GULP_FRESH_SICK)} of the time (ten gulps in a row: ${fmtPct(1 - (1 - R.GULP_FRESH_SICK) ** 10)}), a Pot of Water ${fmtPct(potSick)}. Tainted water is worse still: ${fmtPct(R.GULP_TAINTED_SICK)} a gulp, ${fmtPct(food('pot_tainted').sick)} a pot. Water boiled in the embers of a campfire is always safe.`),
      p(`When you are *Poisoned* your stomach turns at once: ${fmtSigned(R.POISON_THIRST)} Hydration and ${fmtSigned(R.POISON_HUNGER)} Nourishment. For the next ${R.SICK_S} seconds you do not heal, hunger and thirst come ${fmtNum(R.SICK_FACTOR)} times as fast, and you lose ${fmtNum(R.SICK_DPS)} HP a second, though never below ${R.SICK_FLOOR} HP. Every new dose adds its time on top.`),
      tip('Boil before you drink, and cook before you eat.'),
      warn('Water that flows out of a tainted pond is still tainted, though it looks clear.'),
    ],
    [
      h('Pots'),
      p(`A *Clay Pot* carries water. Shape a Greenware Pot from ${recipeInputsProse(greenware)} (dig clay at the bottom of a pond: it needs a shovel), then fire it in the embers of a campfire for ${FIRE_TRANSFORMS.greenware_pot.seconds} s, the oldest way of making pottery, or in a Kiln.`),
      p('With an empty Clay Pot in hand, [R] on water fills it with whatever that water is. Hold [RMB] to drink a pot; you keep the empty pot. A cow fills a pot too, with milk: see *Animals*.'),
      ...drinksTable(),
    ],
    [
      h('Boiling'),
      p('Put a pot into the embers at the centre of a burning campfire: press [R] with the pot in hand. Boiling kills what makes raw water bad for you.'),
      ...fireTable('embers', 'In the embers', 'centre'),
      p('Boiling never makes the sea drinkable, but the water leaves its salt behind: scrape the salt-crusted pot (a hand job) for Salt and your pot back. Salt keeps meat and tans hides.'),
      tip(`Snow and ice are fresh. Pack ${takes('pot_snow', 'snow')} Snow or ${takes('pot_snow_ice', 'ice_chunk')} Ice Chunks into a Clay Pot and boil it.`),
    ],
    [
      h('Water that stands'),
      p(`Fresh water does not keep. A *Pot of Water* left standing in your pack or a basket turns into a Pot of Tainted Water, on average after ${gameDays(food('pot_water').spoilS ?? 0)}. Boiled water keeps for good, and boiling a tainted pot makes it safe.`),
      p('So carry your water boiled, and know where the nearest stream is. Follow one uphill and you come to its spring; follow it down and it ends at the sea, a pond or a pool.'),
      tip('A stream stays fresh all the way across a beach. The sea is still salt.'),
    ],
    [
      h('Water runs out'),
      p('A pool is not endless. It stands at one of three depths: *full*, *low* or *shallow*. After shallow it is dry. Shallow water is ankle-deep: you walk through it.'),
      p(`Every gulp and every pot comes out of the pool you take it from. Each cell of a pool holds ${CELL_GULPS} gulps for each depth, and filling a pot takes ${POT_GULPS} gulps. A pond of seven cells gives about ${7 * CELL_GULPS} gulps before it drops a depth and about ${3 * 7 * CELL_GULPS} in all; a single cell gives about ${3 * CELL_GULPS}.`),
      p(`The sun dries a pool too. In dry weather it loses a depth ${everyGameDays(DRY_MEAN_S)}; under a roof or in a cave that takes ${numWord(ROOF_DRY_FACTOR)} times as long. Rain fills it again: a depth for about every ${fmtDurationLong(FILL_MEAN_S)} of hard rain, up to full. A dry pond takes water again in the rain, but it never grows larger than it was.`),
      p(`*Streams* dwindle the same way: full after rain, a trickle in dry weather, dry in a drought, all but the head. Without rain a stream loses a depth ${everyGameDays(STREAM_DRY_MEAN_S)}. Drinking does not lower a stream. The sea never runs out, and it is always salt.`),
      tip('A gulp of the water that flows out of a pool is taken from that pool.'),
    ],
    [
      h('Holding water'),
      p(`Water stays only where something holds it. Every side of every cell of a pool must be a solid block or more standing water. Dig away one block of a pond's bank, or the clay under it, and the pond runs out: it drops a depth every ${SPILL_STEP_S} seconds and is dry in ${3 * SPILL_STEP_S}. A plant or a torch in the gap does not hold it. A pool two cells deep drains from the top, down to the hole.`),
      p('Water with nothing under it falls until it lands. Water that flows away is lost: flowing water never becomes a pool again.'),
      p(`*Clay holds rain.* Dig a pit, floor it with Clay and leave it open to the sky. In the rain it takes its first water, shallow; then it fills like any pool. A basin can be many cells, up to ${BODY_MAX_CELLS}, if every cell lies on clay and every wall is whole.`),
      warn('Do not dig beside your water. Close a breach at once with any solid block: what ran out is gone, the rest holds.'),
    ],
    [
      // §89: the aquifer
      h('Where water comes from'),
      p('Rain does not all run away. Much of it soaks into the ground and sinks until it reaches rock, and fills every crack in it, as water fills a sponge. Rock full of water is an *aquifer*.'),
      p('Where the ground lets it, that water comes up again: at a *spring* and at the head of every *stream*. An aquifer lies under each of them, and under the middle of some clear ponds: dark wet rock with water in its cracks. No tool and no blast can break it.'),
      p(`A pool on an aquifer is fed from below. It is *full* in the rains and *low* in the dry season, and never dry: the sun takes it no lower, and drinking stops at shallow. Every game hour an aquifer gives enough water to raise ${numWord(AQUIFER_FLOW.rains)} cells by a depth in the rains and ${numWord(AQUIFER_FLOW.dry)} in the dry season. So a small basin fills fast and a big one slowly: a pond of seven cells gains a depth in about ${fmtDurationLong((7 * AQUIFER_HOUR_S) / AQUIFER_FLOW.rains)} in the rains, ${fmtDurationLong((7 * AQUIFER_HOUR_S) / AQUIFER_FLOW.dry)} in the dry season.`),
      tip('You cannot dig an aquifer, but you can build around one: a basin over it, every wall whole, fills by itself all year. That is the best place for a homestead.'),
    ],
    [
      h('Water from plants'),
      p(`Birch carries a sweet, watery sap. With an empty Clay Pot in hand and a knife in your pack, hold [R] on a birch log for ${TAP_HOLD_S} s to fill a *Pot of Birch Sap*: ${fmtSigned(food('pot_sap').hydration)} Hydration and a little Nourishment. Each log can be tapped once a day.`),
      p(`In the desert the prickly pear's fruit is water: ${fmtSigned(food('cactus_fruit').hydration)} Hydration each. Its fine spines must come off first: peel it with a knife in your pack, or singe it on a skewer for ${FIRE_TRANSFORMS.unpeeled_cactus_fruit.seconds} s.`),
      p(`Eating snow gives only ${fmtSigned(food('snow').hydration)} Hydration and chills you ${fmtNum(-(food('snow').temp ?? 0))} °C: melting it costs body heat. Melt it in a pot instead.`),
    ],
  ]);

  // ---- Seasons and rain (CONTRACTS §84), between Water and Food and fire
  const dryShowers = DRY_DAYS * SLOTS_PER_DAY * showerChance(BIOME.PLAINS, 'dry');
  chapter('seasons', 'Seasons and rain', 'Seasons', 'rain', [
    [
      h('The year'),
      p('In many parts of the world the year is not summer and winter but a *wet season* and a *dry season*. People, animals and plants there plan their whole year around water: they grow and gather while it rains, and store, travel or wait when it does not. This land is like that.'),
      p(`A year here is ${YEAR_DAYS} game days. *The rains* are its first ${RAINS_DAYS} days: showers come nearly every day. *The dry season* is the other ${DRY_DAYS}: rain is rare, and the land dries out. A new world begins on the first day of the rains, with ${numWord(FAIR_START_DAYS)} fair days before the first shower.`),
      p(`The line at the top of the screen tells you where in the year you are: *${calendarLine(RAINS_DAYS + 2)}*. While rain is falling it ends with the word *Rain*.`),
      tip(`On the last day of the rains the log warns you: "${SEASON_LINES.ending}"`),
    ],
    [
      ...rainTable(),
      p(`Rain comes in showers of ${numWord(SHOWER_MIN_S / hour)} to ${numWord(SHOWER_MAX_S / hour)} game hours. They start gently and end gently, and the sky turns grey while they last.`),
      p(`In the rains, outside the desert, ${numWord(RAINS_MAX_DRY_DAYS)} days never pass without a shower. In the dry season the plains get only ${numWord(Math.floor(dryShowers))} or ${numWord(Math.ceil(dryShowers))} showers in all, long ones, with many dry days between them.`),
    ],
    [
      h('What rain does'),
      p(`Rain falls on everything under the open sky. A *roof* stops it: any solid block overhead, glass too. Leaves are no roof: about a third of the rain (${fmtPct(LEAF_COVER)}) comes through a tree.`),
      bullets([
        `*It waters your crops.* A planted seed or a sprout that rain has fallen on counts as watered for ${gameDays(RAIN_WATERS_S).replace(/^about /, '')} afterwards, with no pond near. Its hint reads *watered by rain*.`,
        `*It puts out open fires.* A campfire under the open sky goes out in a downpour after about ${RAIN_DOUSE_MEAN_S} seconds, in a light rain later. It hisses, steams and leaves a cold fire pit to light again. A fire under a roof is safe.`,
        `*It makes you wet and cold.* In a downpour you are *Wet* through in ${RAIN_WET_S} seconds. Wet skin feels ${WET_CHILL} °C colder, and wet clothes keep only ${fmtPct(1 - WET_INSULATION_LOSS)} of their warmth. Under a roof you dry in ${fmtDurationLong(WET_DRY_S)}, beside a fire much faster.`,
      ]),
      tip('In snowy land it falls as snow. Snow wets nothing, waters nothing and puts out no fire.'),
    ],
    [
      h('Living with the seasons'),
      p('*Build a roof.* A few blocks over your campfire keep it burning through a wet night, and a roof over your own head keeps you dry and warm. Leave your field open to the sky: the rain waters it for you.'),
      p(`*Use the rains.* They are the time to plant. A seed on watered ground sprouts in ${gameDays(SPROUT_MEAN_S.watered)} and ${numWord(Math.round(SEED_TAKES.watered * 5))} in five take; on dry ground it is slow, and most fail.`),
      p(`*Get ready for the dry season.* When the log says the rains are ending, you have one day. Fill your pots and boil them: boiled water keeps. A field more than ${FARM_WATER_REACH} cells from fresh water will be dry ground until a shower passes.`),
      p('*Or move on.* People who live in such lands often travel with the water: to the river in the dry months, and home again with the rains. You can do the same.'),
      warn('Rain in the dry season is a gift, not a plan. Many days can pass between two showers.'),
    ],
    // §101: the wind drawn
    [
      h('The wind'),
      p('The wind turns slowly over the hours, rises and falls over the minutes, and comes in gusts of a few seconds. A shower brings it up. Everyone in the world feels the same wind.'),
      p('*The vane* at the top of the screen shows it. Its arrow points where the wind blows, as seen from where you look: pointing up, the wind is at your back; pointing down, it blows in your face. The stronger the wind, the bigger the arrow, and it shakes in a gust. In a calm it is only a dot. The words beside it say how strong it is and where it comes from.'),
      bullets([
        '*Rain leans with the wind,* and snow drifts far. Close behind a wall or a hill, on the side away from the wind, less rain falls.',
        '*Smoke drifts downwind.* On a calm day it rises straight up.',
        `*A Pennant* shows the wind where you set it. Make one by hand: ${rec('pennant').inputs.some((i) => 'tag' in i && i.tag === 'cloth') ? 'a rag or a hide' : 'a cloth'} lashed to a Stick with Cord. Its flag streams out in a breeze, flutters in the gusts and hangs limp in a calm.`,
      ]),
      p('With a *Compass* in your pack, an N on the dial shows where north lies.'), // §102
      tip('Animals smell you on the wind. Stalk them with the wind in your face.'),
    ],
  ]);

  // ---- 3. Food and fire
  chapter('food', 'Food and fire', 'Food', 'flame', [
    [
      h('Hunger'),
      p(`Nourishment falls from full to nothing in ${fmtDurationLong(Math.round(satiationRest / 60) * 60)} at rest, ${gameDays(satiationRest)}, and faster when you work or when the cold makes you burn more. Below ${R.REGEN_MIN_SATIATION} you stop healing; below ${R.HUNGRY} you are Hungry; at 0 you starve.`),
      p(`A busy game day of walking and digging costs about ${dayFood} Nourishment and ${dayWater} Hydration: ${halves(dayFood / food('roast_pork').satiation)} roast pork and ${halves(dayWater / food('pot_boiled').hydration)} pots of water.`),
      p('Hold [RMB] with food in hand to eat; the hex ring round the crosshair shows how long it takes. Keep holding to eat the next one.'),
    ],
    [
      h('Foraging'),
      p(`*Honeyberries* hang on low blue-green bushes: [R] picks a handful. A picked bush fruits again slowly: on average after ${gameDays(REGROW_MEAN_S)}.`),
      p(`*Wild tubers* grow as low leafy rosettes: a shovel digs up more of them. *Cattails* stand at pond edges: their roots are food, their leaves fibre. Oak leaves sometimes drop *acorns* (${fmtPct(dropChance(BLOCK.OAK_LEAVES, 'acorns'))}), spruce leaves *pine nuts* (${fmtPct(dropChance(BLOCK.SPRUCE_LEAVES, 'pine_nuts'))}).`),
      p(`Raw acorns are bitter with tannins and cost you water. Soak ${takes('leached_acorns', 'acorns')} in a Pot of Water to leach them, then roast them on a skewer.`),
      tip('A dug-up bush has to take root again: it is replanted bare and fruits only after it regrows.'),
    ],
    [
      h('Food in bunches'),
      p('Wild food grows in bunches, and there is not much of it. You may walk a long way and find nothing, then a whole patch: remember where it was, and do not strip it bare.'),
      p('*Honeycaps* grow in rings under forest trees and on cave floors: [R] picks them, and they roast well. Look before you eat. The *Frecklecap* grows among them and looks much the same: its cap is flatter and dotted with pale freckles, its stem thin, with a ring. It always poisons you, and roasting does not help.'),
      p('*Wild onions* and *wild carrots* grow in patches on the plains and at the forest\'s edge: small raw, better roasted, and a shovel digs up more. *Hazel thickets* give nuts that never go bad. *Crab apples* are sour and wet, and bake well. Thicket and bush regrow after picking.'),
      p('*Healwort* is rare: silver leaves under violet flower spikes. A leaf ends a poisoning at once; steeped in a Pot of Boiled Water it makes *Healwort Tea*, which cures and quenches. Pick it with [R] and it grows back. Pull it up and it is gone.'),
      tip('A shovel lifts a thicket, a bush or a Healwort whole: plant it by your camp.'),
    ],
    // §81: most plants are not food — two of them are poisonous look-alikes, two are worth having for something else
    [
      h('Know your plants'),
      p('Most plants are not food. Ferns, daisies and thistles feed nobody, and two plants that look like food poison you. Learn the pairs.'),
      p('*Hemlock* looks like the *Wild Carrot*: the same feathery leaves. A carrot has an orange crown at the soil and no flowers. Hemlock has flat white flower heads, purple blotches on its stem and a pale root.'),
      p('*Nightshade* looks like the *Honeyberry Bush*: the same low, dark bush. Honeyberries are long and pale blue. Nightshade berries are round, shiny and black, with small purple flowers among them.'),
      p(`A Hemlock Root or Nightshade Berries poison you every time, like the Frecklecap: you are Poisoned for ${R.SICK_S} seconds. Neither can be roasted. A leaf of *Healwort* ends the poisoning at once.`),
      p('In the newest worlds about half of what looks like a wild carrot is Hemlock, and Nightshade stands among the honeyberries, most of all in the forest.'),
      tip('The hint under your crosshair names the plant you are looking at. Read it before you pick.'),
      warn('Outdoors, never eat a wild plant unless a grown-up who knows plants says it is safe.'),
    ],
    [
      h('Plants worth knowing'),
      p(`*Flax* stands on the plains in small clumps: slender stems with sky-blue flowers. [R] pulls one up for ${pickCount(BLOCK.FLAX, 'plant_fibre')} Plant Fibre; a tussock pulled by hand gives ${handCount(BLOCK.TUSSOCK, 'plant_fibre')}. ${cap(numWord(takes('cord', 'plant_fibre')))} strands twist into a Cord, and cord binds every flint tool, the Fire Drill and the Snare.`),
      p(`*Aloe* grows in the desert: a rosette of thick, pointed leaves with pale teeth. [R] takes its ${pickCount(BLOCK.ALOE, 'aloe_leaf')} leaves and the plant with them. Hold [RMB] with an *Aloe Leaf* in hand: it heals ${aloeHeal.hp} HP at ${fmtNum(aloeHeal.rate)} HP a second and takes ${fmtNum(aloeHeal.useS)} s to put on. A Fibre Bandage heals ${fibreHeal.hp} HP, but it takes ${fmtNum(fibreHeal.useS)} s and has to be made first.`),
      p('Both seed themselves like the food plants, flax on grass or dirt and aloe on sand, so leave some standing. A shovel lifts either whole.'),
      p(`*Ferns* under the trees, and *meadow daisies* and *thistles* in the open, are simply part of the land: nothing on them is food. A fern pulled up by hand gives a strand of fibre ${fmtPct(FERN_FIBRE_P)} of the time.`),
      tip('Hemlock and Nightshade seed themselves too. Near your camp, dig them out before they spread.'),
    ],
    // §80: the plants spread from the ones left standing, and what you carry home can be planted
    [
      h('Leave some to seed'),
      p(`Wild plants seed their own kind. A plant left standing puts up a new one within ${numWord(SPREAD_STEP)} cells of itself. One that stands alone on open ground does it on average once in ${gameDays(SPREAD_MEAN_S)}.`),
      p(`The more of a kind stand together, the less room each finds. A patch is full, and seeds no more, when this many stand within ${numWord(SPREAD_RADIUS)} cells of each other:`),
      bullets(patchCaps()),
      p(`Pick a place clean and nothing is left to seed it. A plant does come up from nothing, but only once in ${gameDays(SPONTANEOUS_MEAN_S)} somewhere within ${SPREAD_RANGE} cells of you. Anything you harvest to the last one does not come back.`),
      p('Mushrooms spread in the shade: on grass or dirt under a tree, and on the stone floor of a cave. Every other plant needs open sky. A new bush, wild or planted, comes up bare and fruits later.'),
      tip('Take most of a patch and leave a few plants standing. They bring the rest back over the next days.'),
    ],
    [
      h('Planting'),
      p(`Press [R] with a seed in hand on the top of bare ground. A picked Wild Carrot or Wild Onion gives ${dropCount(SEED_DROPS.carrot.n)} seeds ${fmtPct(SEED_DROPS.carrot.p ?? 1)} of the time, a cut Healwort one seed ${fmtPct(SEED_DROPS.healwort.p ?? 1)} of the time. These are planted as they are: ${listJoin(plantedFoods)}. Mushrooms cannot be planted.`),
      p(`Most crops grow in ${soilWords(SOIL_EARTH)}. ${itemName('cactus_fruit')} grows in ${soilWords(cropOf('prickly_pear')?.soil ?? [])}, and ${itemName('cattail_root')} only with water within ${numWord(REED_WATER_REACH)} cell of it.`),
      p(`A seed needs water and light. Fresh water within ${numWord(FARM_WATER_REACH)} cells waters it, level with the soil or one step up or down: a stream, a clear pond, a channel you dig. Tainted water and the sea do not count. It must also see the sky: only leaves or glass may be above it.`),
      p(`Watered, a seed sprouts after ${gameDays(SPROUT_MEAN_S.watered)} on average and is grown ${gameDays(GROW_MEAN_S.watered)} later. Dry, that is ${gameDays(SPROUT_MEAN_S.dry)} and ${gameDays(GROW_MEAN_S.dry)}. Not every seed takes: ${fmtPct(SEED_TAKES.watered)} of the watered ones, ${fmtPct(SEED_TAKES.dry)} of the dry ones.`),
      tip('Look at what you planted: the hint says *watered*, *dry* or *needs open sky*.'),
      tip(`A seed dug out by hand comes back ${fmtPct(SEED_BACK_P)} of the time.`),
    ],
    [
      h('Meat and milk'),
      p('Meat is the richest food there is. Pigs, cattle, sheep, deer, rabbits, birds, fish and the bear give it; the chapter *Animals* tells how to come near them and what a hunt takes.'),
      p(`Raw meat feeds you little and poisons you ${fmtPct(rawSick)} of the time. Roast it on a skewer: Roast Mutton gives ${fmtSigned(food('roast_mutton').satiation)} Nourishment, Roast Pork ${fmtSigned(food('roast_pork').satiation)} and Roast Beef ${fmtSigned(food('roast_beef').satiation)}.`),
      p(`Milk is food and drink in one. A *Pot of Milk* gives ${fmtSigned(milk.satiation)} Nourishment and ${fmtSigned(milk.hydration)} Hydration, never poisons you, and leaves you the pot. Press [R] on a cow with an empty Clay Pot in hand.`),
      tip(`A cow has milk again ${fmtDurationLong(MILK_REGROW_S)} after you milked her.`),
    ],
    [
      h(`The ${numWord(SKEWER_SPOTS + 1)} fire spots`),
      p(`A campfire has ${numWord(SKEWER_SPOTS + 1)} spots: a green-wood skewer at each of its ${numWord(SKEWER_SPOTS)} corner stones, and the embers in the middle. Each skewer holds one piece of food, the embers one pot, and every spot cooks on its own timer.`),
      fireFigure(),
      bullets([
        '[R] with food in hand: onto the free skewer nearest you.',
        '[R] with a pot: into the embers.',
        '[R] with a stick or a log: feed the fire.',
        '[R] with anything else: take what is done (or everything, if nothing is).',
      ]),
    ],
    // v0.14 (§76): the wild food and the game meats made the fire table longer than a page, so each part takes its own, the
    // warning last
    ...fireTable('fire', 'What the fire does', null).map((t, i, all) => (i < all.length - 1 ? [t]
      : [t, warn(`Roast meat left on its skewer chars after another ${FIRE_TRANSFORMS.roast_pork.seconds} s. Take it off in time.`)])),
    [
      h('Fuel and the cold pit'),
      p(`A fire built in Survival starts with ${fmtDurationLong(CAMPFIRE_FUEL_START_S)} of fuel. A stick adds ${FUEL_STICK_S} seconds and a log ${fmtDurationLong(FUEL_LOG_S)}, up to ${fmtDurationLong(CAMPFIRE_FUEL_MAX_S)}.`),
      p(`When the fuel runs out the fire goes cold. A *Cold Fire Pit* gives no heat, no light and no safety; whatever was cooking waits on it. To relight it, hold [R] for ${RELIGHT_HOLD_S} s with a Fire Drill, a pinch of tinder and ${RELIGHT_STICKS} Sticks in your pack.`),
      p('Logs are fuel, not food for the fire: an open fire burns wood to ash. Charcoal comes from the slow, airless burn of a Kiln, and one lump from each cold pit you break.'),
      tip(`A log split into sticks gives ${sticksFromLog} s of fuel; burnt whole it gives ${FUEL_LOG_S} s.`),
      tip('Fires lit in Creative burn forever and need no feeding.'),
    ],
    // the food table takes its pages alone: beside a margin note its five columns are wider than the text column (play-test)
    ...foodTable().map((t) => [t]),
    [
      h('Spoilage and salt'),
      p(`Berries and meat go bad in your pack, in baskets and in your belongings. The more of one kind you carry, the sooner one of them turns: carry ten raw pork and one spoils about every ${fmtDurationLong((food('raw_pork').spoilS ?? 0) / 10)}.`),
      tip('Goes bad, in the table: the average time one item lasts. Carry fewer and each lasts longer.'),
      p('*Salted Pork* never spoils and needs no fire: rub Raw Pork with Salt, a hand job. Salt comes from boiling seawater.'),
      tip(`Roast meat keeps ${roastKeeps === 2 ? 'twice' : `${fmtNum(roastKeeps)} times`} as long as raw. Cook what you cannot eat today.`),
    ],
  ]);

  // ---- 4. Warm and cool
  chapter('warmth', 'Warm and cool', 'Warmth', 'thermo', [
    [
      h('Your body\'s heat'),
      p(`Your body likes to sit at ${BODY_TEMP_NORMAL} °C. What you *feel* (the air, the sun, a fire, your clothes, wet skin) pulls it up or down, and slowly: about ${Math.round(R.TAU_AWAY / 60)} minutes to drift away, quicker to come back. In water it changes about ${Math.round(1 / R.WATER_TAU)} times as fast.`),
      p(`Between ${COMFORT_LOW} and ${COMFORT_HIGH} °C felt, your body stays at ${BODY_TEMP_NORMAL} °C. Below ${COMFORT_LOW} °C it is pulled down, above ${COMFORT_HIGH} °C up.`),
      bandsFigure(),
    ],
    [
      h('What sets the air'),
      bullets([
        '*The land.* Deserts are hot and snowy lands cold; the sea evens out the coast.',
        `*The hour.* The warmest time is ${fmtClock(DIURNAL_PEAK_T)}, the coldest ${fmtClock(DIURNAL_PEAK_T + 0.5)}. Deserts swing ±${DIURNAL_AMPLITUDE[BIOME.DESERT]} °C over a day, plains ±${DIURNAL_AMPLITUDE[BIOME.PLAINS]}.`,
        `*Height.* The air cools by ${fmtNum(ALTITUDE_LAPSE)} °C for every cell above height ${ALTITUDE_REF_Y}.`,
        '*Caves* sit at the land\'s daily mean, day and night: a refuge from the desert noon, still freezing under snow.',
      ]),
      tip('The small arrow beside the body-temperature gauge shows which way you are drifting.'),
    ],
    [
      h('What you feel'),
      bullets([
        `*Sun:* up to +${SUN_HEAT} °C at noon under open sky. A straw hat halves it.`,
        `*Shelter:* +${SHELTER_HEAT} °C under a roof when the air is below ${SHELTER_BELOW} °C.`,
        `*Clothes:* their warmth counts in full below ${INSULATION_HOT_FROM} °C, and less in the heat.`,
        `*Work:* walking +${ACTIVITY_HEAT.walk}, digging +${ACTIVITY_HEAT.break}, swimming +${ACTIVITY_HEAT.swim}, sprinting +${ACTIVITY_HEAT.sprint}.`,
        `*Snow or ice underfoot:* ${fmtNum(GROUND_CHILL)} °C.`,
        `*Wet skin:* ${fmtNum(-WET_CHILL)} °C, and wet clothes keep only ${fmtPct(1 - WET_INSULATION_LOSS)} of their warmth.`,
      ]),
      ...heatTable(),
    ],
    [
      ...clothesTable(),
      p('Clothes add their warmth to what you feel. Leather is the warmest: a full set (hood, coat and shoes) turns a deadly snowy night into a merely cold one. In the desert, wear the straw hat and little else.'),
    ],
    [
      h('Wet and cold water'),
      p('Water draws heat from a body about 25 times faster than air of the same temperature. In water you feel the water, not the air, and your body follows it fast.'),
      p(`Out of the water you stay *Wet* for a while: about ${fmtDurationLong(WET_DRY_S)} in the shade, half that in the sun, much less beside a fire. Wet skin feels ${WET_CHILL} °C colder.`),
      warn('Swimming in snowy land is deadly: you start Freezing within half a minute.'),
    ],
    [
      ...climateTable('climate-open', 'Days and nights in the open (standing still, unclothed unless named)',
        ['plains-noon', 'plains-night', 'plains-roof', 'desert-noon', 'desert-sprint', 'desert-night', 'snowy-noon', 'snowy-night',
          'snowy-leather', 'snowy-fire']),
    ],
    [
      ...climateTable('climate-water', 'In water and underground', ['plains-water', 'snowy-water', 'plains-cave', 'snowy-cave', 'desert-cave']),
      p('A cave keeps the land\'s daily mean all day and all night: a cool refuge from the desert sun, and shelter from the worst of a snowy night.'),
    ],
    [
      ...bandsTable(),
      p(`You heal only while your body is between ${R.REGEN_TEMP_MIN} and ${R.REGEN_TEMP_MAX} °C. The cold also makes you hungrier, and the heat thirstier.`),
    ],
  ]);

  // ---- Sleep (CONTRACTS §87): after Warm and cool, with the body's other needs
  const bestSpot = SPOTS.reduce((a, b) => (b.recover > a.recover ? b : a), SPOTS[0]);
  const spotNames = listJoin(SPOTS.map((s) => `a ${s.name}`), 'or');
  chapter('sleep', 'Sleep', 'Sleep', 'moon', [
    [
      h('Why you sleep'),
      p('Every hour you are awake makes you one hour more tired. The reading beside your vitals counts them: *Awake 14 h*. Sleep takes the hours off again.'),
      ...tiredTable(),
      p('Each tag keeps what the ones before it do. A yawn now and then tells you that you are Tired.'),
      tip('What you see and hear when you have been awake too long cannot hurt you. Sleep, and it is gone.'),
    ],
    [
      h('Where to sleep'),
      p(`You sleep on ${spotNames}, never on bare ground. Look at it and press [R]. You can lie down once you have been awake ${SLEEP_MIN_FATIGUE} hours. It also becomes the place where you wake after dying.`),
      ...sleepSpotsTable(),
      p(`On a ${bestSpot.name}, ${TIRED_AT} hours awake are slept off in ${fmtNum(TIRED_AT / bestSpot.recover, 1)} hours, and about ${halves(24 / (1 + bestSpot.recover))} hours of sleep a day keep you from ever being Tired.`),
    ],
    [
      h('A night\'s sleep'),
      p(`Asleep, time runs fast: ${SLEEP_FULL_H} game hours pass in about ${Math.round((SLEEP_FULL_H * hour) / SLEEP_RATE)} seconds. The world goes on meanwhile. Fires burn down, food cooks and spoils, plants grow, pools dry and fill. Animals and zombies stand still until you wake. Nothing is made: your making lanes wait for you.`),
      p('You grow hungry and thirsty half as fast as when you rest awake. Sleep heals you for as long as it lasts, hungry or not, but not while you are Poisoned.'),
      p(`You wake by yourself once you are rested and have slept ${SLEEP_FULL_H} hours, or at sunrise if you are rested by then, and never later than after ${SLEEP_MAX_H} hours. So ${SLEEP_FULL_H} hours is the best night: it heals the most.`),
      p(`Any key or a click wakes you. So does anything that hurts you, and Nourishment or Hydration falling under ${R.STARVING}.`),
      warn(`You cannot lie down in water, on your horse, while a zombie within ${SLEEP_ZOMBIE_NEAR} cells is after you, while poison is still hurting you, or with Nourishment or Hydration under ${R.STARVING}.`),
    ],
    [
      h('The night comes for you'),
      p(`Asleep at night in a place that zombies can reach, every hour has a ${fmtPct(NIGHT_ATTACK_P)} chance that one or two come up out of the ground ${ATTACK_MIN} to ${ATTACK_MAX} cells away. You wake at once and read *${SLEEP_LINES.attack}* By day nothing comes.`),
      p(`Light helps. With light of ${LIGHT_GUARD_FULL} or more where you lie, a Torch or a burning campfire right beside you, the chance falls to ${fmtPct(nightAttackChance(LIGHT_GUARD_FULL))} an hour. Dimmer light helps less.`),
      p('They come up only where zombies ever do: on dark, untouched ground. Light the land round your camp, or build over it, and fewer places are left for them.'),
      warn('Light alone never makes you safe, and a campfire that burns out in the night stops helping. In the rain an open fire does not last.'),
    ],
    [
      h('A safe place to sleep'),
      p(`Only a *secure* place is safe: there, nothing ever comes. Look at your sleep spot. Its hint ends *${SLEEP_LINES.secure}*, or it tells you what is wrong:`),
      bullets([
        `*${SECURE_REASONS.open}*: there is a way out, so there is a way in. Close every gap within ${SECURE_RADIUS} cells. A wall must stand ${SECURE_RISE} cells high from the floor you sleep on, or reach a roof: the alpha leaps ${CLIMB.alpha.night}. Block the doorway behind you.`,
        `*${SECURE_REASONS.ground}*: bare, untouched ground inside your walls. Lay a floor over it, or keep it lit to ${ZOMBIE_SPAWN_LIGHT_MAX} or more.`,
        `*${SECURE_REASONS.big}*: more than ${SECURE_MAX_CELLS} open cells. Wall off a smaller room.`,
      ]),
      tip('A small hut with a floor, four walls and a roof is secure. So is a walled-off corner of a cave with a floor laid in it.'),
    ],
  ]);

  // ---- 5. Tools and the ages
  chapter('ages', 'Tools and the ages', 'Ages', 'pick', [
    [
      h('From stone to steel'),
      p('Every tool has a *kind* (axe, pick, shovel, knife, hammer, spear, sword) and an *age*. The right kind breaks its own blocks faster, a later age faster still and for longer, and some blocks need at least a certain age.'),
      agesFigure(),
      p('There is no stone pick: rock is too soft to cut rock. A *Flint Pick* is your first way into stone.'),
    ],
    [...agesTable(), p('Dig speed multiplies how fast the right kind of tool breaks its blocks; bare hands are ×1.')],
    [
      h('What gates what'),
      p('Each step of the ladder opens the next. The Making panel says under every tool what it is for.'),
      bullets([
        'Clay needs a shovel. The Wooden Shovel will do, and clay builds the Kiln.',
        'Coal needs a Flint Pick. Smelting and casting copper and bronze burn coal itself: charcoal will not do.',
        'Charcoal, burnt from logs in the Kiln, fires clay and is the only fuel for iron and steel.',
        'A copper pick mines tin, a bronze pick iron, an iron pick gold and a steel pick gems.',
      ]),
      p('Look for coal as black seams in cliff sides, stream banks and bare mountain rock.'),
    ],
    [
      h('Stone and flint'),
      p('The *Hammerstone* is a fist-sized cobble, the knapper\'s hammer: every flint tool is struck with it. The *Stone Axe* is a sharp-edged cobble lashed to a stick, your first axe: it fells trees and lops leaves for sticks.'),
      p(`*Flint* hides in *gravel*. Dig wild gravel, by hand or with a shovel, and about one cell in ${Math.round(1 / GRAVEL_FLINT_P)} (${fmtPct(GRAVEL_FLINT_P)}) turns up a Flint. Gravel you have put down yourself gives none. A few *Loose Stones* (${fmtPct(FLINT_SHARE)}) show a dark nodule and give one too.`),
      p('Flint, or obsidian (volcanic glass), knaps into a knife, an axe, a shovel, a spear and a pick. Each needs a stick and cord to haft it.'),
      p(`The Flint Pick breaks stone, ${flintOres.map((n) => n.toLowerCase()).join(', ')} and obsidian.`),
      tip('Obsidian is brittle: any pick that cuts stone breaks it. Gold wants an iron pick, and gems a steel one.'),
    ],
    [
      h('Light underground'),
      p('Daylight does not follow you down. A cave, a mine or a room closed in on every side is dark even at noon, and darker the farther you go from the open sky.'),
      p(`A burning *Campfire*, a *Torch* and a lit *Filament Lamp* shine by themselves. Their glow thins out cell by cell: a campfire's is gone ${CAMPFIRE_LIGHT} cells away, a Torch's ${TORCH_LIGHT}. Glowstone, a builder's block from Creative, shines brightest of all.`),
      p(`A Torch is made at hand from ${recipeInputsProse(torch)}, with a ${plain(recipeTools(torch))}. *Saltpetre* crusts on deep stone: ${fmtPct(dropChance(BLOCK.STONE, 'saltpetre'))} of the stone you mine ${DEEP_BELOW_SEA} cells or more below sea level gives some.`),
      tip('Take torches when you dig, and set one at every fork: you will find your way back.'),
      tip('A window of glass or a gap in the roof lets the daylight in.'),
    ],
    [
      h('Copper and bronze'),
      p(`Copper ore is streaked green with *malachite*. A Kiln smelts ${recipeInputsProse(copperIngot)} into a Copper Ingot. Tools are cast: a Crucible remelts the ingots and a Casting Mold shapes them, both fired from greenware in the Kiln.`),
      p(`A *Copper Pick* breaks ${oresAt(3)}: dark grains of *cassiterite*.`),
      p(`*Bronze* is copper hardened with tin: ${copperIn} Copper Ingots and ${tinIn} Tin Ingot make ${bronzeOut} Bronze Ingots, one part tin in ${copperIn + tinIn}, the classic tool bronze of the ancient world.`),
      p(`A *Bronze Pick* breaks ${oresAt(4)}.`),
    ],
    [
      h('Iron and steel'),
      p('Iron never melts in a kiln. A *Bloomery*, a tall brick stack blown with bellows, turns hematite and charcoal into an *iron bloom*: a spongy lump of iron and slag.'),
      p('Hammering the hot bloom drives the slag out: with a Bronze Hammer, the Bloomery makes *Wrought Iron*.'),
      p('The *Forge* works iron into tools with a Bronze Hammer. With an Iron Hammer it folds charcoal\'s carbon into wrought iron: *Steel*, the fastest and toughest of all.'),
      // §102: the Compass
      p(`The Forge also makes a *Compass*, an iron needle in a copper case under glass (${recipeInputsProse(rec('compass'))}). Carry it anywhere in your pack, and an N on the wind vane at the top of the screen shows where north lies.`),
      tip('Fuel means coal or charcoal, and coal is used first. Keep your charcoal: the Bloomery and the Forge burn nothing else.'),
    ],
    [...needsTable()],
    [
      ...breakTable(),
      p('✕ means that tool cannot break it at all; — means there is no tool of that kind in that age.'),
    ],
    [
      ...workTable(),
      p(`Work costs more with a cruder tool. *Food and water* is how much faster Nourishment and Hydration fall while you dig or chop (standing still is ×1). *Tired after* is the game hours of steady work, from rested, before you are Tired; a day without it takes ${TIRED_AT}. The last columns are the blocks a new tool breaks before it breaks itself.`),
    ],
    [
      h('Wear and hard work'),
      p(`A digging tool (an axe, shovel, pick, knife or hammer) wears with its work: the harder the block for the tool, the more uses it loses. A Stone Axe loses ${digWear(BLOCK.OAK_LOG, ITEMS.stone_axe.tool ?? null)} on a log, a Flint Axe ${digWear(BLOCK.OAK_LOG, ITEMS.flint_axe.tool ?? null)}; the Wooden Shovel ${digWear(BLOCK.DIRT, ITEMS.wooden_shovel.tool ?? null)} on dirt; leaves, plants and other quick work cost one. Every blow it lands costs one too, and a spear or sword wears only on its blows. The hex outline round its slot drains as it wears; at nothing, it breaks.`),
      p('A tool on a block that is not its own (a pick on dirt) is no faster than your hand and still loses a use. The kiln kit (fire drill, crucible, casting mold) wears only in the jobs that need it.'),
      p(`Digging by hand or with a stone tool is hard work: the status says *${HARD_WORK_LABEL}*, and you grow hungry, thirsty and tired fast. Each new age is a real relief.`),
      p('When a job needs a tool, the most worn one of the lowest good-enough age is used, so your best tools last.'),
      p(`Breaking a block with your head under water takes ${fmtNum(UNDERWATER_DIG_FACTOR)} times as long.`),
    ],
  ]);

  // ---- 6. Workplaces and making
  chapter('making', 'Workplaces and making', 'Making', 'anvil', [
    [
      h('Making things'),
      p('Press [E] to open your pack and *Making*. There is no crafting grid: the list shows what you can make from what you carry at the workplaces near you, the things you can make right now first. Recipes for workplaces you have not built are greyed out, so the list doubles as your road map.'),
      p('Search finds a recipe by its name, an input or a workplace. *Build tree* shows what to gather and build for each workplace, Work Stump to Lab; it grows as you go, showing the next steps. Colour is the workplace; a green ring is something you have, a gold one something you can make now. Click anything to find its recipes.'),
      p(`A workplace counts as near within ${STATION_RANGE} cells (and 2 up or down). Click *Make*, or *×5* for five of what stacks.`),
      p(`Each workplace (your hands, a Work Stump, a Kiln, a Bloomery, the Forge, the Workbench, the Lab) has its own *lane*, and all the lanes work at once. A job takes its inputs only when it finishes, so cancelling costs nothing. Up to ${MAX_CRAFT_JOBS} jobs wait in all.`),
      p(`Once started, a job keeps going while you stay within ${STATION_WORK_RANGE} cells of its workplace: tend the fire, fetch water or dig clay while the Kiln works.`),
    ],
    [
      ...workplacesTable(),
      p(`The Work Stump comes first: ${recipeInputsProse(stump)} and an axe. Flint is knapped into tools on it; it splits a log into ${splitSticks.outputs[0].n} sticks, cuts planks, works leather and makes both bows and the Spyglass. A Kiln, a Bloomery or the Forge at work is a warm place to stand.`),
    ],
    ...recipeTable('hand').map((t) => [t]),
    ...recipeTable('stump').map((t) => [t]),
    ...recipeTable('kiln').map((t) => [t]),
    [
      ...recipeTable('bloomery'),
      p('Sand alone melts at about 1 700 °C, far beyond any kiln. A flux lowers that, and at the Bloomery salt plays the part.'),
    ],
    ...recipeTable('forge').map((t) => [t]),
    [
      h('The Workbench'),
      p(`The *Workbench* comes after the Forge. It is built at hand from ${recipeInputsProse(workbench)}, with an ${plain(recipeTools(workbench))}: steel from the Forge, glass from the Bloomery, copper wire drawn at the Work Stump and tin smelted in the Kiln.`),
      p(`It is where circuits begin: the simple parts are made there, the ${listJoin(ELEMENTARY_PARTS.map((k) => itemName(k)))}. What a circuit burns up (fuse, powder, wire) is still made by hand and at the Work Stump.`),
    ],
    ...recipeTable('workbench').map((t) => [t]),
    [
      h('The Lab'),
      p(`The *Lab* comes last of all. It is built at the Workbench from ${recipeInputsProse(lab)}, with an ${plain(recipeTools(lab))}: glassware, a steel frame and a battery of its own.`),
      p(`It builds the clever devices on top of the simple parts: the ${listJoin(devices)}.`),
      tip('Every device at the Lab is built on a simple part from the Workbench, so make those first.'),
    ],
    ...recipeTable('lab').map((t) => [t]),
    [
      h('Vehicles'),
      p(`A *Humvee* (four seats, fast), a *Tank* and a *Helicopter* are steel from end to end: plate and track from the Forge, engines and guns from the Workbench, the big machines from the Lab. Hold one and press Place to stand it on the ground.`),
      p('Press [R] to get in or out, and the number keys to change seats. [W][A][S][D] drive; in the air [Space] climbs and [Shift] sinks. Alone, you drive from any seat.'),
      p(`The Tank and the Helicopter carry guns for a crew: left click fires the seat's gun, right click its second. A gun with a short crew loads more slowly. Guns use ${itemName('mg_belt')}s, ${itemName('tank_shell')}s and ${itemName('rocket')}s from your pack.`),
      p(`An engine burns fuel: [R] with a ${itemName('fuel_can')} fills half a tank, and [R] with a ${itemName('steel_plate')} mends a fifth of the hull. [Shift] and a click with a steel hammer packs a vehicle up again.`),
      tip('A hard landing, a wall at speed or the rotor in a tree costs hull. At nothing, it burns out.'),
    ],
    [
      h('Why these steps'),
      p(`*Charcoal* is wood baked without air: it burns hotter and cleaner than wood, which is why iron needs it. The Kiln bakes ${recipeInputsProse(charcoal)} into ${charcoal.outputs[0].n} Charcoal.`),
      p('*Green bricks* are raw clay; fired in the Kiln they become the bricks that build the Bloomery and the Forge.'),
      p('*Bellows* force air into the fire: without them no bloomery reaches the heat iron needs. They are made of leather at the Work Stump.'),
      p('*Leather* is rawhide tanned with fat or salt and worked with a knife.'),
    ],
  ]);

  // ---- A place to stay (CONTRACTS §85), between the workplaces and the animals
  const well = rec('well');
  const barrel = rec('rain_barrel');
  const perDay = (/** @type {number} */ mean) => Math.round(DAY_LENGTH_SECONDS / mean);
  const oneIn = (/** @type {number} */ chance) => numWord(Math.round(1 / chance));
  chapter('homestead', 'A place to stay', 'Home', 'home', [
    [
      h('Why the land moves you on'),
      p('This land does not keep you in one place for nothing. Left alone, it gives a little everywhere and never much in one spot.'),
      bullets([
        `*Water dries.* In dry weather a pond loses a depth ${everyGameDays(DRY_MEAN_S)} and a stream shrinks to a trickle at its head. Every gulp you take comes out of it too.`,
        `*Food comes back slowly.* A picked bush fruits again after ${gameDays(REGROW_MEAN_S)}. A patch you leave a few plants in gains one new plant ${everyGameDays(SPREAD_MEAN_S)}.`,
        '*Herds are few.* Hunt one and the next is a long walk away.',
      ]),
      p('So the easy way to live is to *move*: drink and gather where there is plenty, walk on when it runs low, and come back after the land has had days or weeks to recover. People have lived like that for most of history.'),
      p('To *stay* you must make a place give you what the land will not: a *homestead*. It takes work before it gives anything back.'),
    ],
    [
      h('What a homestead needs'),
      bullets([
        '*Water all year.* A spring if you are lucky, a well, rain barrels, a cistern: the next pages. Have more than one, for the dry season.',
        `*Food you grow.* A field within ${numWord(FARM_WATER_REACH)} cells of fresh water, or one you water yourself. See *Planting*.`,
        '*A fire under a roof.* Rain puts out an open fire. A block or two overhead keeps it burning.',
        '*Walls against the night.* A closed room, with light inside it. See *Dangers*.',
        `*A place to lie down.* A *Grass Bed* is ${recipeInputsProse(rec('grass_bed'))}, made by hand. A *Bed* is ${recipeInputsProse(rec('bed'))}, made at the Work Stump.`,
      ]),
      tip('Settle where two kinds of water are close together. Then build the rest around them.'),
    ],
    [
      h('Springs'),
      p('A *spring* is ground water coming up by itself. Rain that sank into the hills finds its way out again, often years later, at the foot of a slope or in a hollow. The ground has filtered it on the way, so spring water is clean: you can drink it as it is.'),
      p(`Look for a ring of wet stones round bright, clear water. Springs are rare: the nearest is usually ${SPRING_NEAREST_CELLS[0]} to ${SPRING_NEAREST_CELLS[1]} cells away. There are few in the desert and none on a beach.`),
      p(`Press [R] to drink: one draught is worth ${numWord(SPRING_DRAUGHT)} gulps (${fmtSigned(SPRING_DRAUGHT * R.GULP_FRESH)} Hydration) and never poisons you. With an empty Clay Pot in hand, [R] fills a *Pot of Spring Water*: ${fmtSigned(food('pot_spring').hydration)} Hydration, safe, and it keeps as boiled water does.`),
      p(`Then the spring is *drawn*: only a trickle is left. It wells up again after about ${fmtDurationLong(SPRING_MEAN_S)}, so it gives about ${numWord(perDay(SPRING_MEAN_S))} draws a game day, in the rains and in the dry season alike. That is one person's water and no more.`),
      tip('A spring cannot be dug out or moved: the rock runs deep. Build beside it.'),
    ],
    [
      h('The well'),
      p('A *well* is a hole dug down to the same ground water. What seeps into it has not come as far through the rock: well water is fresh but raw. Boil it.'),
      p(`Make a Well at the Work Stump, with a shovel in your pack: ${recipeInputsProse(well).replace(/ and Clay Pot$/, ' and a Clay Pot')}. Set it on grass, dirt, sand, gravel or clay. It is dug into the ground, so it cannot stand on rock.`),
      p(`[R] with an empty Clay Pot fills a Pot of Water. Without a pot, [R] drinks ${numWord(WELL_GULPS)} gulps, with the usual risk of raw water.`),
      p(`Then the well is *drawn* and the ground fills it again: after about ${fmtDurationLong(WELL_MEAN_S.rains)} in the rains and ${fmtDurationLong(WELL_MEAN_S.dry)} in the dry season. That is about ${numWord(perDay(WELL_MEAN_S.rains))} pots a game day in the rains and ${numWord(perDay(WELL_MEAN_S.dry))} in the dry season. In the desert it takes ${numWord(WELL_DESERT_FACTOR)} times as long.`),
      warn(`Wells share the water in the ground. Two wells within ${WELL_SHARE} cells of each other each fill half as fast, three a third as fast. A second well gives more only if it stands further away.`),
    ],
    [
      h('The rain barrel'),
      p('A *rain barrel* catches the rain and keeps it for the dry months.'),
      p(`Make one at the Work Stump from ${recipeInputsProse(barrel)}, and set it under the open sky. In hard rain it gains a pot about every ${fmtDurationLong(BARREL_FILL_MEAN_S)}, in light rain more slowly. Under leaves it gets about a third of the rain, under a roof none. It holds ${numWord(BARREL_POTS)} pots, and the sun takes nothing from it.`),
      p('[R] with an empty Clay Pot takes a Pot of Water out: fresh and raw, so boil it. [R] with a Pot of Water, a Pot of Boiled Water or a Pot of Spring Water pours it in.'),
      p(`Water in a barrel never goes bad. In a pot, fresh water turns tainted after ${gameDays(food('pot_water').spoilS ?? 0)}. So a row of full barrels is your store for the dry season: fill them from the well while it is quick.`),
      warn('Breaking a barrel spills what it holds. You get the barrel back, not the water.'),
      tip('Where it snows instead of raining, a barrel catches nothing.'),
    ],
    [
      h('The cistern'),
      p('A *cistern* is a pond you make. Water sinks through earth and sand, but not through clay: a pit floored with clay holds the rain.'),
      steps([
        `Dig clay with a shovel, at the bottom of a pond, and press it into Clay blocks: ${takes('clay', 'clay_lump')} Clay Lumps each, a hand job.`,
        'Dig a pit one cell deep, open to the sky.',
        'Lay Clay under every cell of it.',
        'See that every side of the pit is a solid block.',
        `Wait for rain. The pit takes its first water, shallow, then gains a depth for about every ${fmtDurationLong(FILL_MEAN_S)} of hard rain until it is full.`,
      ]),
      p(`From then on it is a pool like any other. Its water is fresh and raw. It waters crops within ${numWord(FARM_WATER_REACH)} cells. It is used up as you drink, it dries a depth ${everyGameDays(DRY_MEAN_S)} in dry weather, and it runs out through a gap in its side. Each cell holds about ${3 * CELL_GULPS} gulps when full: dig it wide.`),
    ],
    [
      h('Watering by hand'),
      p(`A crop wants fresh water within ${numWord(FARM_WATER_REACH)} cells, or rain. When it has neither, carry the water to it: [R] with a Pot of Water, a Pot of Boiled Water or a Pot of Spring Water on a planted seed or a sprout pours it on. You keep the pot.`),
      p(`One pot is worth ${HAND_WATER_S * 2 === DAY_LENGTH_SECONDS ? 'half a game day' : fmtDurationLong(HAND_WATER_S)} of watered growing, all at once. For a planted seed the wait is over on the spot one time in ${oneIn(handWaterChance(BLOCK.PLANTED_CARROT))}: it sprouts, as ${fmtPct(SEED_TAKES.watered)} of watered seeds do, or it fails. A sprout is grown on the spot one time in ${oneIn(handWaterChance(BLOCK.CARROT_SPROUT))}. If nothing shows, nothing is lost but the water: pour again, or wait.`),
      p('Tainted water and sea water will not do. Water cannot replace the sky either: a crop under a roof stays as it is, and a cattail must still stand beside water.'),
      tip('With a pot of water in hand the hint of a planted cell ends *R: water it*.'),
      tip('Water the seeds first. A seed on dry ground often fails; a sprout only grows slowly.'),
    ],
  ]);

  // ---- 7. Animals
  chapter('animals', 'Animals', 'Animals', 'hex', [
    [
      h('Shy herds'),
      p(`Pigs root about on the grass, and ${herdNames} roam the land in small herds: ${herdSizes}. They are shy. An animal that notices you runs, and the rest of its herd runs with it.`),
      p('Every animal lives somewhere. Walk away and it stays where it was; come back and it is still there. The land decides which kinds live where: the table shows where to look.'),
      p(`Listen as you walk. ${cap(voices)} means a herd is near, often before you can see it.`),
      tip('An animal you have tamed never runs away, cannot be hurt by your own blows, and is saved with your world.'),
    ],
    [
      ...animalsTable(),
      p('*Where* lists the lands it lives in, the likeliest first. *Gives* is what a hunt brings.'),
    ],
    // §88: populations, sexes and young, livestock
    [
      h('Animals come and go'),
      p(`The land is shared out in squares ${ZONE_SIZE} cells a side. Each square feeds only so many of each kind: a green valley with water feeds many, dry or stony land few, the sea none.`),
      p('New animals are born where animals live. A few animals have a few young. A place half full grows fastest. A full place has no room for more. Leave a male and a female, and in a few weeks there are many again.'),
      p(`Hunt a place empty and it stays empty for weeks. Now and then an animal wanders in from a square next to it, about one every ${WANDER_DAYS} days from each square that has ${WANDER_SOURCE_MIN} or more of its kind. One alone has no young: it takes two to start again.`),
      tip('Hunters leave the mothers and a few males, so that there is game again next year.'),
    ],
    [
      h('Male and female, young'),
      p('You can tell them apart. A bull is bigger than a cow, with a hump and wide horns. A ram has curled horns, a stag has antlers, a boar has tusks. A cock pheasant is copper and green with a long tail, the hen plain brown. A tom turkey fans his tail; the hen does not. Horses, wolves, rabbits, bears and fish look alike.'),
      p(`Young are born small and keep by their mother. They grow up in a few days: a rabbit in ${youngDays('rabbit')}, a lamb in ${youngDays('sheep')}, a calf in ${youngDays('cow')}, a bear cub in ${youngDays('bear')}. A young animal has no young, gives no milk or wool, and gives about half the meat.`),
      p(`A mother needs a male of her kind within ${MATE_RANGE} cells, and food and fresh water within ${FEED_RANGE}: grass or plants (wolves and bears need prey). After her young are born she rests about as long as they take to grow.`),
    ],
    [
      h('Getting close'),
      p(`How near you may come depends on how you move. *Sneak* with [Shift] and an animal notices you at only ${fmtPct(SNEAK_NOTICE)} of its usual distance. *Sprint* and it spots you from ${fmtPct(SPRINT_NOTICE - 1)} farther off.`),
      p(`An animal sees ahead and to both sides, but not behind: the ${blindShare()} of the circle at its back is blind. Sneak up from there and it notices you at ${fmtPct(BEHIND_NOTICE)} of the sneaking distance. Watch its head: when it turns, it sees you.`),
      ...waryTable(),
    ],
    // §100: stillness, cover and the wind
    [
      h('Keep still'),
      p('When an animal turns and sees you crouching, it does not bolt at once. It stops, turns to face you and stares. Freeze.'),
      p(`Keep still and it settles in about ${numWord(Math.round((SUSPECT_WATCH - SUSPECT_CALM) / SUSPECT_SETTLE))} seconds and goes back to grazing. Move while it stares and it is gone. The hint says so: *The Doe is watching you — keep still*.`),
      p('Every step it hears makes it warier, the more so the nearer you are. Creep while it looks away; freeze the moment it turns to face you.'),
    ],
    [
      h('Cover and the wind'),
      p(`An animal that cannot see you, behind a hill, a trunk, leaves or tall plants (bushes, cattails, tall grass), only hears and smells you, at ${fmtPct(COVER_NOTICE)} of the distance. Crouch behind a bush and you are hidden.`),
      p(`Your scent goes where the wind blows. Upwind of an animal, with the wind blowing from you to it, it smells you from up to ${fmtPct(SCENT_UPWIND)} farther off in a strong wind. Downwind it notices you up to ${fmtPct(SCENT_DOWNWIND)} nearer. Its scent works behind cover too.`),
      p('Stalking, the hint tells you the wind: *downwind of it* is good, *it can smell you* is not. Circle round until the wind is in your face.'),
    ],
    // v0.16: each tool has its own reach
    [
      h('How far you reach'),
      p(reachTip),
      p(stalkTip),
    ],
    [
      h('A treat in your hand'),
      p(`Better than stalking: hold out a food the animal likes. It will not run from you, and from ${LURE_RANGE} cells away it trots up and waits beside you. Just do not sprint.`),
      p(`${cap(lureLine)}. Pigs come to the same plants.`),
      p(`Then feed it with [R]. Cattle and sheep stay calm for ${FED_CALM_S} seconds after a mouthful, however close you stand. ${tameLine}.`),
    ],
    [
      h('Hunting'),
      p('Bare hands only shove an animal aside. Any tool in your hand wounds it: every blow takes the tool\'s *power* off the animal\'s health.'),
      ...powerTable(),
      p(`A wounded animal bolts, and its herd with it, for at least ${HIT_FLEE_S} seconds. Be quick.`),
    ],
    [
      ...blowsTable('blows-animals', 'Blows to bring an animal down', ['Animal', 'Health'], huntTargets(), 'animals'),
      p(`You can throw as well, with [G]: a rock counts ${rockThrow.power} and a ${itemName(spearKey)} ${spearThrow.power}. Farther off, a bow is the weapon (next pages).`),
      p('What an animal gives flies to you, like anything you dig. Rawhide becomes leather at the Work Stump: clothes, bellows and your Sleeping Hide.'),
    ],
    // §100: throwing harder by holding Place; the bows and the arrows of every age
    [
      h('Hold [RMB] to throw'),
      p(`With a spear in hand, hold [RMB] (the Place button on a tablet) to draw it back, and let go to throw. The longer you hold, the harder it flies, up to a full draw in ${drawTime}.`),
      p(`A quick tap only lobs it, at ${fmtPct(DRAW_SPEED_MIN)} of the speed and ${fmtPct(DRAW_POWER_MIN)} of the power. A full draw gives it ${fullPower} and throws it ${fmtPct(DRAW_SPEED_FULL - 1)} faster than [G] does.`),
      p('On a keyboard [G] still throws at once, with no draw: use it when an animal bolts and there is no time.'),
    ],
    [
      h('The bows'),
      p(`A bow shoots arrows farther and faster than anything you can throw. The *Crude Bow* is a *Sapling* strung with ${besides(crudeRec, 'sapling')} at the Work Stump, with a ${plain(recipeTools(crudeRec))}. Break leaves by hand for saplings: about one in ${numWord(Math.round(1 / SAPLING_LEAF_P))} gives one, and a hazel thicket picked with [R] now and then.`),
      p(`The *Recurve Bow* is faster, flatter and truer. Split ${numWord(staveRec.outputs[0].n)} *Bow Staves* from a log at the Work Stump, harden one in the Kiln for ${treatRec.seconds} seconds into a *Treated Stave*, then back it with ${besides(recurveRec, 'treated_stave')} at the Work Stump again, with a ${plain(recipeTools(recurveRec))}.`),
      ...bowsTable(),
    ],
    [
      h('Arrows'),
      p(`With a bow in hand, hold [RMB] to draw and let go to shoot. Every bow shoots every arrow, and takes the best in your pack: ${bestFirst}. Without one it will not draw.`),
      p(`Stone and flint arrows are made at hand, ${numWord(flintArrowRec.outputs[0].n)} at a time: a Stick, a Feather and a ${proseInput(/** @type {*} */ (stoneArrowRec.inputs[1]))} or a ${proseInput(/** @type {*} */ (flintArrowRec.inputs[1]))}, with a ${plain(recipeTools(flintArrowRec))}. Metal heads come ${numWord(castArrowRec.outputs[0].n)} at a time: copper and bronze cast at the Kiln, iron and steel forged at the Forge.`),
      ...arrowsTable(),
    ],
    [
      h('Arrows and wear'),
      p('An arrow that misses lies where it fell. Walk over to it and it comes back to your pack, ready to shoot again.'),
      p(`One that hits may break: a stone head ${fmtPct(hitBreakP(ARROW_KEYS[0]))} of the time, a steel one only ${fmtPct(hitBreakP(ARROW_KEYS[ARROW_KEYS.length - 1]))}. A miss can shatter a stone or flint head on rock; a metal one hardly ever. The better the head, the more you keep.`),
      p(`Every shot costs the bow one use: a new Crude Bow is good for ${shots('crude_bow')} shots, a Recurve Bow for ${shots('recurve_bow')}. The hex outline round its slot drains as it wears.`),
      tip('Thrown with [G], an arrow is only tossed: it does no harm without a bow.'),
    ],
    [
      h('Cattle and sheep'),
      p('Cattle and sheep give something again and again, wild or tame.'),
      p(`*Milk.* Press [R] on a cow with an empty Clay Pot in hand for a Pot of Milk: ${fmtSigned(milk.satiation)} Nourishment and ${fmtSigned(milk.hydration)} Hydration. She has more after ${fmtDurationLong(MILK_REGROW_S)}. A bull and a calf give none.`),
      p(`*Wool.* Press [R] on a sheep with a knife in your pack. Shearing gives ${SHEAR_WOOL[0]}–${SHEAR_WOOL[1]} ${itemName('wool_white')} and costs the knife one use; the fleece is back in ${fmtDurationLong(SHEAR_REGROW_S)}. A lamb has none yet. Wool is a soft block to build with and to land on.`),
      tip('Hunt them only when you need meat or hide.'),
    ],
    [
      h('Keeping animals'),
      p(`Cattle, sheep and pigs can be tamed like a horse: feed one ${numWord(SPECIES.cow.tame)} times. A tame animal never runs, follows you while you hold its food, and stays where you leave it.`),
      p(`Lead them into a pen. A wall two cells high holds them: they hop only one. Inside, they need food and fresh water within ${FEED_RANGE} cells: grass or plants, or a feed from your hand each day, and a pool, a trough of water or a rain barrel.`),
      p(`Then a tame cow and bull have calves, and the calves are tame too. A pen of ${TAME_CAP.cow} cattle, ${TAME_CAP.sheep} sheep or ${TAME_CAP.pig} pigs is full: the herd stops growing there.`),
      tip('A cow gives milk and a sheep wool again and again, and when the herd is big you can butcher one with a tool for its meat and hide. Keep a breeding pair: a herd at home feeds you without hunting.'),
    ],
    [
      h('Horses'),
      p(`A wild horse spots you from far off, and it outruns you. So bring it a treat: ${lureText(SPECIES.horse.lure)}. Feed it with [R], ${numWord(SPECIES.horse.tame)} times, and it trusts you for good.`),
      p(`Press [R] on your horse to get on. It goes where you look at ${fmtNum(RIDE_SCALE)} times your own pace, walking or sprinting, hops single steps by itself, and leaps a wall ${Math.floor(RIDE_LEAP)} cells high when you press [Space]. [Shift] gets you off.`),
      p(`A tame horse waits for you: it grazes within ${HOME_RANGE} cells of where you left it. If it is hurt, its food heals it.`),
    ],
    [
      h('Wolves'),
      p(`Wolves keep to ${wolfLands}, and a wild one runs from you like any other animal. It comes to ${lureText(SPECIES.wolf.lure)}. Feed it with [R], ${numWord(SPECIES.wolf.tame)} times, and it is yours.`),
      p(`Your wolf follows you, runs to keep up, and finds you again if it is left far behind. It goes for any zombie within ${WOLF_GUARD} cells and bites it: ${WOLF_BITE} power ${everySeconds(WOLF_BITE_S)}.`),
      p('Press [R] on your wolf to tell it to *sit* and wait, and [R] again to *follow*. Meat heals it when it is hurt.'),
      warn('A black hole swallows animals as it swallows everything else. Keep your horse and your wolf well away from one.'),
    ],
    [
      h('Snares'),
      p(`A *Snare* is a noose of cord on a bent stick, made at hand from ${recipeInputsProse(snare)}. Set it on the ground where animals walk.`),
      p(`A wild animal that steps into it, a pig too, is held fast for ${fmtDurationLong(TRAP_HOLD_S)}: time to walk up and feed it, shear it, milk it or hunt it. Then it pulls free, and nothing catches it again for ${TRAP_IMMUNE_S} seconds. The snare sets itself once more, without its bait.`),
      p(`Bait beats luck. Press [R] on a set snare with any food in hand: calm ${herdNames} within ${BAIT_RANGE} cells wander over to it. Keep well back, or you will scare them off.`),
      tip('Feed a snared horse or wolf until it is tame, and it steps out of the noose as your friend.'),
    ],
    [
      h('Deer and small game'),
      p(`*Deer* keep to forest and plains in herds of ${SPECIES.deer.herd[0]} to ${SPECIES.deer.herd[1]}. They are the wariest animal there is: sneaking brings you within reach only from straight behind, so stalk one, throw a spear, shoot it from afar with a bow, or set a snare. The males, the stags, carry antlers.`),
      p('*Rabbits* are small and quick and swerve as they run. A baited Snare is the easy way to catch one.'),
      p('*Pheasants* and *wild turkeys* feed on the ground. Come too close and a pheasant bursts into the air and flies off; a turkey glides a little way and runs.'),
      p('Birds give meat and *Feathers*. Every arrow takes a feather for its flight.'),
      p('Leave the birds in peace and the hens lay a *Ground Nest*. Press [R] on it for the eggs, and a hen lays in the empty nest again. The eggs never hatch. A raw egg can poison you: roast it.'),
    ],
    [
      h('Fish'),
      p('*Fish* live in streams and ponds and never leave the water. Look for a fin cutting the surface. They dart away when you come near: sneak.'),
      p(`A pond holds as many fish as its size allows: one for about every ${FISH_CELLS} cells of water, so a small pond has one at most. A pond fished out stays empty until a fish finds its way back.`),
      p('In shallow water, a stream or the edge of a pond, a *spear* catches one: thrust with it, or hold [RMB] to throw it. A thrown spear stays where it fell, so you wade in for it. In deeper water a startled fish dives out of a spear\'s reach.'),
      tip('Fish goes bad faster than any other meat. Roast it soon.'),
    ],
    [
      h('Fishing'),
      p(`A *Fishing Rod* reaches any water, from the bank. Make it at the Work Stump: a *Sapling* with ${besides(rodRec, 'sapling')}, and a ${plain(recipeTools(rodRec))}. Hold [RMB] to cast and let go: the longer you hold, the farther the float flies, up to about a dozen cells.`),
      p(`Then wait, and keep still. A fish nearby comes to the float and nibbles: the float twitches. When it goes right under, click [RMB] at once to hook the fish. Too soon and it swims off; a moment too late and it has the bait. Click with nothing biting to reel the float in. Each cast wears the rod once: it is good for ${shots('fishing_rod')} casts.`),
      tip('No bite for a long while? There may be no fish near the float. Try deeper water, or where you saw a fin.'),
    ],
    [
      h('The bear'),
      p('A *bear* lives alone, in forest, mountains and snowy land. It does not run from you.'),
      p(`When a bear rears up and growls, back away at once: it warns you for ${fmtNum(BEAR_WARN_S)} seconds. If you stay, come within ${fmtNum(BEAR_CHARGE_DIST)} cells of it, or hurt it, it charges, and it runs faster than you can sprint.`),
      p(`A maul costs ${BEAR_DAMAGE} HP and throws you. The bear gathers itself for a moment afterwards: that is your chance to run. It gives up after ${BEAR_CHASE_S} seconds, or once you are ${BEAR_GIVE_UP} cells away.`),
      p('Water deep enough to swim in, a burning campfire or a wall two cells high stops a charge.'),
      warn('Do not strike a bear unless you mean to finish it: one blow and it charges from any distance.'),
      tip(`A bear is the richest kill there is: ${describeDrops(MOB_DROPS.bear, true)}.`),
    ],
  ]);

  // ---- 8. Dangers
  chapter('dangers', 'Dangers', 'Dangers', 'hazard', [
    [
      h('Your body\'s warnings'),
      p('Small tags above your vitals warn you before you come to harm. Each pair shows only the worse one. Tiredness has four tags of its own: the chapter *Sleep* lists them.'),
      ...statusTable(),
    ],
    [
      h('Healing'),
      p(`You heal ${fmtNum(R.REGEN)} HP a second while Nourishment and Hydration are at least ${R.REGEN_MIN_SATIATION}, your body is between ${R.REGEN_TEMP_MIN} and ${R.REGEN_TEMP_MAX} °C, you are not Poisoned and you have breath. Each point healed costs ${fmtNum(R.REGEN_COST)} Nourishment. Stand still beside a burning campfire for ${R.REGEN_STILL_S} s and you heal twice as fast.`),
      ...bandageTable(),
      p('A bandage heals whatever your state, even while you are Poisoned. A rag from a zombie is not clean enough to bind a wound until it has been boiled: the Rag Bandage takes a Pot of Boiled Water. An Aloe Leaf, picked in the desert, works the same way.'),
    ],
    ...dangerTable().map((t) => [t]),
    [
      ...fallTable(),
      p('Water deep enough to swim in cushions any fall. Wading water does not.'),
    ],
    [
      ...softTable(),
      p('A soft block under your feet takes part of the blow: the softest one you land on counts.'),
      tip('Never dig straight down: the cave below may be deeper than you think.'),
    ],
    [
      h('Zombies'),
      p(`Zombies come up out of the ground only in the dark, from ${sunset} to ${sunrise}: one or two at a time, never nearer than ${ZOMBIE_SPAWN_MIN} cells. One that notices you within ${ZOMBIE_SIGHT} cells comes for you. Each strike costs ${ZOMBIE_DAMAGE} HP and knocks you back. A walker's arms hang until it has seen you, then come up in front.`),
      p(`They keep ${ZOMBIE_FIRE_FEAR} cells away from a burning campfire and never strike anyone inside that circle. None appears within ${ZOMBIE_SPAWN_FIRE_CLEAR} cells of a fire, or in a column you have built in.`),
      p(`A zombie never steps off a drop deeper than ${ZOMBIE_MAX_DROP} cells, and it gives up on anyone standing more than ${ZOMBIE_CHASE_MAX_RISE} cells above it.`),
      tip(`A wall ${CLIMB.walker.night + 1} cells high stops a walker. Runners and the alpha jump higher: the table tells how high.`),
    ],
    [
      h('Three kinds'),
      p(`Most zombies are *walkers*. About one in ${numWord(Math.round(1 / RUNNER_P))} is a *runner*: lean, quick, and easier to knock out.`),
      ...zombiesTable(),
      p(`The *alpha* is rare. When ${numWord(HORDE_SIZE)} or more zombies crowd within ${HORDE_RADIUS} cells of a runner, the runner may rise as the alpha (${fmtPct(ALPHA_CONVERT_P)} ${everySeconds(HORDE_CHECK_S)}; never more than ${numWord(ALPHA_MAX)} at a time). You will hear its deep call and see its amber eyes. Walkers within ${ALPHA_RALLY} cells of it hurry along at your own walking pace. So never let a crowd gather round a runner.`),
    ],
    [
      h('Zombies by day'),
      p('Sunlight does not burn zombies away. Out under the open sky it only weakens them:'),
      bullets([
        `*Walkers* go dormant and stand still, arms hanging. One wakes if you come within ${WALKER_WAKE_RANGE} cells, if you hit it (it stays awake for ${PROVOKE_S} seconds), or if an alpha is near.`,
        `*Runners* only shamble, at a walker's pace, and leap ${CLIMB.runner.day} cell${CLIMB.runner.day === 1 ? '' : 's'} instead of ${CLIMB.runner.night}.`,
        `*The alpha* slows to ${fmtPct(KIND_STATS.alpha.chase * DAY_ALPHA_FACTOR)} of your walk, strikes for ${alphaStrike.day} HP instead of ${alphaStrike.night}, and leaps ${CLIMB.alpha.day} cells instead of ${CLIMB.alpha.night}.`,
      ]),
      p(`A zombie with nobody to chase does not stay out long: after ${DAWN_BURROW_MIN_S} to ${DAWN_BURROW_MIN_S + DAWN_BURROW_RAND_S} seconds of daylight it burrows back into the ground. One that is chasing you stays until it loses you.`),
      warn('Shade keeps a zombie strong: under a tree or a roof it is as dangerous by day as at night.'),
    ],
    [
      h('Light keeps them off'),
      p('Zombies hate the light of a flame or a lamp. None comes up out of well-lit ground, and no walker or runner steps into strong light. Stand in that light yourself and they leave you alone: they do not even wait at its edge, unless you strike one.'),
      ...lightsTable(),
      p(`Light loses 1 of its strength with every cell. Walkers and runners will not step where it is ${ZOMBIE_DREAD_LIGHT} or more. None comes up where it is ${ZOMBIE_SPAWN_LIGHT_MAX} or more, and fewer the brighter the ground below that.`),
    ],
    [
      h('Weaker in the light'),
      p(`Light weakens a zombie too, the brighter the more. At the edge of a Torch's glow a walker is slowed to ${fmtPct(glareSpeed(atEdge))} of its pace and strikes for ${strikeDamage({ kind: 'walker', ...atEdge })} HP instead of ${strikeDamage({ kind: 'walker' })}. From light ${climbLight} up, runners and the alpha leap only as high as by day.`),
      p(`The *alpha* fears only light of ${ALPHA_DREAD_LIGHT} or more. It walks right up to a Torch, slowed to ${fmtPct(glareSpeed(byTorch))} of its pace and striking for ${strikeDamage({ kind: 'alpha', ...byTorch })} HP instead of ${strikeDamage({ kind: 'alpha' })}. A burning campfire still keeps it ${ZOMBIE_FIRE_FEAR} cells away.`),
      p(`A zombie with nobody to chase keeps off ground lit ${ZOMBIE_SHY_LIGHT} or more and wanders away into the dark.`),
      p(`*Making a home safe at night.* Give it a floor: none comes up in a column you have built in. A wall ${CLIMB.walker.night + 1} cells high stops walkers, ${CLIMB.runner.night + 1} runners and ${CLIMB.alpha.night + 1} the alpha. Stand a Torch every ${torchEvery} cells around the outside, and keep a campfire burning: nobody within ${ZOMBIE_FIRE_FEAR} cells of it is ever struck.`),
      warn('Light behind a wall does not count: a Torch protects only the side it shines on. A fire that has burned out protects nothing.'),
    ],
    [
      h('Fighting back'),
      p(`Every blow takes its power off a zombie, and bare hands count for ${toolPower(null)}. The powers of the tools are listed under *Animals*, in Hunting.`),
      ...blowsTable('blows-zombies', 'Blows to knock a zombie out', ['Zombie', 'Takes'], zombieTargets(), 'zombies'),
      p(`A thrown rock or spear counts as well, and so does an arrow; a tame wolf bites for ${WOLF_BITE}. A zombie you knock out may leave a ${describeDrops(MOB_DROPS.zombie, true)}; an alpha has ${numWord(KIND_STATS.alpha.drops)} chances at one.`),
    ],
  ]);

  // ---- 9. Death and waking
  chapter('death', 'Death and waking', 'Death', 'hide', [
    [
      h('When you fall'),
      p('When your health runs out, everything you carry and wear stays where you fell, in a hide bundle tied with a hex knot. A tall marker stick with a honey-coloured hex tag shows the place from about 20 cells away. The death screen tells you where: q, r and height.'),
      p('Walk back and press [R] on *Your Belongings* to take everything back; what does not fit stays inside. They never decay, though food in them still spoils.'),
      warn('Your belongings are lost for good if a black hole swallows you or you fall out beneath the bedrock.'),
      tip('This book stays with you through everything.'),
    ],
    [
      h('Waking'),
      ...wakeTable(),
      p('*Wake up* puts you back on your feet: on your Sleeping Hide if you have one, otherwise in green land (plains or forest) near the world\'s spawn, so a harsh land never kills you twice.'),
      p('Jobs in the making lanes are dropped when you die, but nothing is lost: inputs are only taken when a job finishes.'),
      tip('Your horse waits where you left it. A wolf that was following you finds you again.'),
    ],
    [
      h('The Sleeping Hide'),
      p(`A Sleeping Hide is a hide pegged out at six stakes. Make it at a Work Stump from ${recipeInputsProse(hide)}, with a ${plain(toolNeedLabel('knife', 2))}. Place it, then press [R] on it: from then on you wake there.`),
      p('It is a place to sleep as well (the chapter *Sleep* tells how), and it keeps your camp, your fire and your stores close when things go wrong.'),
      tip(`Keep spare food, a pot and tools in a Wicker Basket (${recipeInputsProse(basket)}; ${BASKET_SLOTS} slots) beside your hide.`),
    ],
  ]);

  // ---- 10. Controls
  chapter('controls', 'Controls', 'Keys', 'keys', [
    [
      ...table({ id: 'keys-move', caption: 'Moving', head: ['Key', 'Does'], rows: [
        ['W A S D', 'walk (arrow keys work too)'],
        ['Space', 'jump; swim up'],
        ['Shift', 'sneak: slow, low, and harder for animals to notice'],
        ['W W', 'double-tap and hold to sprint (hungry, thirsty work)'],
        ['Mouse', 'look around'],
        ['1–9, wheel', 'choose a hotbar slot'],
        ['Esc', 'pause (the Guide is there)'],
        ['T', 'the command console'],
        ['F3', 'the debug overlay'],
        ['M', 'sound on or off'],
        ['V', 'see yourself: through your own eyes, from behind, or from in front (the pause menu chooses who you are)'],
        ['Hold Z', 'look through a Spyglass you carry; the wheel brings it closer or farther'], // §103
      ] }),
    ],
    [
      ...table({ id: 'keys-hands', caption: 'Your hands', head: ['Key', 'Does'], rows: [
        ['Hold LMB', 'dig: a honey outline traces the cell'],
        ['LMB on a mob', 'strike (hold to keep striking)'],
        ['RMB', 'place the block in hand'],
        ['Hold RMB', 'eat, drink a pot, bandage; wear clothes; draw a bow or a spear; look through a Spyglass'],
        ['MMB', 'pick the hotbar slot holding that block'],
        ['R', 'use whatever you look at (next page)'],
        ['Q', 'drop one of what you hold (with Shift: the whole stack)'],
        ['G', 'throw one of what you hold where you look'],
        ['E', 'your pack and Making'],
      ] }),
      p('The ring round the crosshair fills while you dig, eat, tap a birch or relight a fire. Let go to stop.'),
    ],
    [
      h('[R] does the nearest useful thing'),
      steps([
        'An animal: feed it what it likes, milk a cow, shear a sheep, ride your horse, or tell your wolf to sit or follow.',
        'A snare: bait it with the food in your hand.',
        'A campfire: put food or a pot on, feed it, or take what is done.',
        'A cold fire pit: take what was left, or relight it.',
        'A ripe bush, a prickly pear, loose stones or branches: pick.',
        'A birch log, with an empty pot in hand: tap its sap.',
        'A basket: open it. Your Belongings: take them back.',
        'A Sleeping Hide: sleep, and wake here from now on.',
        'A workplace: open Making on its tab.',
        'Water: drink, or fill the empty pot in your hand.',
        'With the handbook in hand: read it.',
      ]),
    ],
    [
      h('Riding'),
      ...table({ id: 'keys-ride', caption: 'On your horse', head: ['Key', 'Does'], rows: [
        ['R', 'get on your tame horse'],
        ['Mouse', 'turn: the horse goes where you look'],
        ['W A S D', 'ride'],
        ['W W', 'double-tap and hold to gallop'],
        ['Space', `leap a wall ${Math.floor(RIDE_LEAP)} cells high`],
        ['Shift', 'get off'],
      ] }),
      p('A horse hops single steps by itself and swims. It waits where you get off.'),
    ],
    [
      h('Dropping and throwing'),
      p('[Q] drops one of the thing in your hand a step ahead of you; hold [Shift] as well and the whole stack goes. [G] throws one where the crosshair points.'),
      ...throwsTable(),
      p('Aim a little high: a throw sinks as it flies. This book can be neither dropped nor thrown.'),
      p('Hold [RMB] with a spear to draw it back and throw it harder; a bow shoots its arrows the same way (see *Animals*).'),
    ],
    // §103: the Spyglass
    [
      h('The Spyglass'),
      p(`A *Spyglass* is two bronze tubes and a glass lens, made at the Work Stump from ${recipeInputsProse(glassRec)} as soon as you have them. It works from anywhere in your pack.`),
      p(`Hold [Z] to look through it, or hold [RMB] with it in your hand. Everything looks ${numWord(ZOOM_DEFAULT)} times nearer and your look slows to match; scroll the wheel for ${zoomWords}. Let go to look up again.`),
      p(`To keep looking, type *zoom 4* in the console ([T]), on a server too: *zoom off*, [Esc] or opening a menu puts it down. On a tablet each tap of the *Zoom* button looks closer (${zoomSteps}), and one more puts it down.`),
      tip('Climb a hill and look out: a herd far off, ore in a distant cliff, the smoke of your own camp.'),
    ],
    [
      h('Things on the ground'),
      p('What you dig, pick or win does not land in your pack at once. It pops out, flies to you, and is yours when it reaches you. A block will not break while your pack has no room for what it gives: the hint says *Pack full*.'),
      p(`Walk within ${fmtNum(COLLECT_RADIUS)} cells of something lying loose and it comes to you, if you have room. A thing you dropped or threw waits until you have stepped away from it once, so it never hops straight back.`),
      p(`Nothing lies there for ever. After ${fmtDurationLong(LOOSE_DESPAWN_S)} on the ground a thing is gone; it blinks for its last ${LOOSE_BLINK_S} seconds to warn you. A burning campfire burns up whatever lands in it.`),
      tip('What you mean to keep belongs in a Wicker Basket, not on the ground.'),
    ],
    [
      h('The pack'),
      p(`Your pack has ${PACK_SLOTS} slots: the ${HOTBAR_SIZE}-slot hotbar strip and a rosette of ${PACK_SLOTS - HOTBAR_SIZE} round a centre hex that shows what you point at. On the left are the clothes you wear (head, body, feet) and the red discard hex.`),
      bullets([
        'Click: pick up a stack, or put it down.',
        'Right-click: pick up half, or put down one.',
        'Shift-click: move between the hotbar and the rosette, or into an open basket.',
        'Put a stack on the discard hex to destroy it.',
        'Right-click the handbook to read it.',
      ]),
      tip('New finds go to the hotbar first. The world keeps running while the pack is open.'),
    ],
  ]);

  // ---- 11. Creative and Survival
  chapter('modes', 'Creative and Survival', 'Modes', 'switch', [
    [
      h('Two ways to play'),
      p('Every world has its own mode. Switch it in the pause menu (*Mode: Creative | Survival*), or type “mode survival” in the console.'),
      p(`The first time a world enters Survival you start fresh: Health ${R.NEW_HEALTH}, Nourishment and Hydration ${R.NEW_SATIATION}, an empty pack and this book. If the land around you is harsh, the chat points you toward green land.`),
      p('Going back to Creative freezes your survival life exactly as it is, and it comes back unchanged next time. Nothing moves between the Creative hotbar and your pack, but the world is shared: what you build in Creative you can harvest in Survival.'),
    ],
    [
      h('Older worlds'),
      p('Worlds made before Survival have no wild plants, ponds, copper or tin. The first time you switch one to Survival you are asked to bring them in: they appear wherever the land is untouched, near your builds too. This cannot be undone.'),
      p('New worlds have them unless you untick *Survival resources* when you create the world.'),
      p('Streams, tainted ponds, food in bunches and coal seams are part of the land of new worlds only. A world made before them keeps its land: every pond in it is fresh. The newest worlds are leaner still: about one food patch in three is left. Only their land has Hemlock, Nightshade, flax, aloe, ferns, daisies and thistles from the start. The rules for things you carry, plant and hunt are the same everywhere.'),
      p('Natural springs rise only in the land of the very newest worlds, and only there does gravel lie in small beds, not as single cells scattered everywhere. Wells, rain barrels and cisterns work in every world.'),
    ],
    [
      h('Good to know'),
      bullets([
        'Fires lit in Creative burn forever; only Survival fires need fuel.',
        'In Creative, [R] tames a horse or a wolf at once, and your blows only shove an animal.',
        'The pause menu\'s Undo is off in Survival: it would hand back what you mined.',
        'Creative will not break a basket, your belongings or a fire that holds survival things.',
        'In the console, “vitals”, “pack” and “items” show your state.',
      ]),
      tip('The Guide is always on the title screen and in the pause menu, in both modes.'),
    ],
  ]);

  return chapters;
}

/** @template T @param {T} o @returns {T} o, deeply frozen */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

/** @type {readonly Chapter[]|null} */
let cached = null;

/**
 * The handbook's chapters, built once (deeply frozen; the same array every call).
 * @returns {readonly Chapter[]}
 */
export function buildChapters() {
  if (!cached) cached = deepFreeze(makeChapters());
  return cached;
}

/** @returns {string[]} the chapter ids, in order */
export function chapterIds() {
  return buildChapters().map((c) => c.id);
}

/**
 * Give the pack a handbook when it has none (§14.2: a new survival state, and every waking): into `preferSlot` when it is
 * empty, else the last empty slot. Works on a `Pack` (setSlot) or any `{ slots, version }`.
 * @param {{ slots: (ItemStack|null)[], wear?: (ItemStack|null)[], setSlot?: (i: number, s: ItemStack) => void,
 *   touch?: () => void, version?: number }} pack
 * @param {number} [preferSlot=8] the last hotbar slot
 * @returns {boolean} true when one was given; false when the pack already has one (or is full, or not a pack)
 */
export function ensureHandbook(pack, preferSlot = HOTBAR_SIZE - 1) {
  if (!pack || !Array.isArray(pack.slots)) return false;
  const slots = pack.slots;
  const has = (/** @type {any} */ s) => !!s && s.k === HANDBOOK_KEY;
  if (slots.some(has) || (Array.isArray(pack.wear) && pack.wear.some(has))) return false;
  let i = Number.isInteger(preferSlot) && preferSlot >= 0 && preferSlot < slots.length && !slots[preferSlot] ? preferSlot : -1;
  for (let j = slots.length - 1; i < 0 && j >= 0; j--) if (!slots[j]) i = j;
  if (i < 0) return false;
  /** @type {ItemStack} */
  const stack = { k: HANDBOOK_KEY, n: 1 };
  if (typeof pack.setSlot === 'function') pack.setSlot(i, stack);
  else {
    slots[i] = stack;
    if (typeof pack.touch === 'function') pack.touch();
    else if (typeof pack.version === 'number') pack.version++;
  }
  return true;
}

/** Everything a generated table may name as its `source`. */
export const TABLE_SOURCES = Object.freeze(['recipes', 'items', 'harvest', 'fire', 'climate', 'vitals', 'animals', 'zombies', 'loose',
  'weather', 'sleep']);

/** For tests: every block id the book's generated tables read (so a renamed block fails loudly). */
export const BOOK_BLOCKS = Object.freeze([...GATHER, ...BREAK_EXAMPLES, ...Object.values(STATION_BLOCKS)]);
