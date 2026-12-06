// Caelancraft — harvesting in Survival: what each block needs and gives (BLOCK_RULES), break times, drops, picking and
// tapping with R, the regrowth of picked bushes, mob drops and tool power. Pure: every roll takes `random` ([0, 1)).
// See docs/DESIGN-survival.md §6 and §4.2–§4.3 (CONTRACTS §44 once merged).
//
// Drops are written as GROUPS. Each group gives at most one BRANCH: the first whose condition holds (a group whose only
// branch has a condition gives nothing when it fails). An item in a branch is a fixed count or an inclusive range, may
// have a chance `p`, and may be `natural`: given only when the cell had no edit before the break (main checks
// `!world.hasEdit(q, y, r)` BEFORE writing AIR). Conditions: the selected tool's type ('shovel', 'knife', 'axe', 'pick') or
// 'knifeInPack' (a knife of tier ≥ 2 anywhere in the pack).
import { REGROW_MEAN_S, MAX_REGROW_TRACKED, SEA_LEVEL } from './config.js';
import { BLOCK, BLOCK_COUNT, getBlockDef, FLINT_SHARE } from './blocks.js';
import { TIER_NAMES, TIER_SPEED, itemForBlock } from './items.js';
import { forEachEditedCell } from './coords.js';
import { CROPS, SEED_BACK_P } from './farming.js';

/** @typedef {import('./types.js').ItemStack} ItemStack */
/** @typedef {import('./types.js').ToolDef} ToolDef */

/**
 * @typedef {Object} DropItem
 * @property {string} k                 item key
 * @property {number|number[]} n      a count, or an inclusive [min, max] range rolled uniformly
 * @property {number} [p]               chance 0..1 (absent: always)
 * @property {boolean} [natural]        only from a cell that had no edit before the break
 * @property {boolean} [deep]           only from a cell at y ≤ SEA_LEVEL − DEEP_BELOW_SEA (v0.10: cave saltpetre)
 */
/** @typedef {{ if: string|null, items: DropItem[] }} DropBranch */
/** @typedef {DropBranch[]} DropGroup */
/**
 * @typedef {Object} BlockRule
 * @property {number} h            the hardness: seconds by bare hand (for a block that needs a tool, what the hand would take)
 * @property {string|null} tool    the preferred tool type ('shovel', 'axe', 'pick', 'knife'), null when none is faster
 * @property {number} tier         the minimum tier of that tool; 0 = bare hands allowed
 * @property {DropGroup[]} drops
 * @property {{ h: number, tool: string, tier: number, drops: DropGroup[] }} [alt]  a second tool that breaks it, with its own drops (§93)
 */
/**
 * @typedef {{ natural?: boolean, knifeInPack?: boolean, deep?: boolean, decided?: Record<string, boolean> }} DropContext
 * `deep`: isDeep(y) of the cell; `decided[key]`: a chance item's outcome fixed by the caller (not rolled: §70 flint)
 */

/** v0.14 (§76): the chance that digging a cell of wild gravel gives a Flint. */
export const GRAVEL_FLINT_P = 0.12;
/**
 * §80 farming: the seed a ripe plant also gives, picked with R or broken. A Wild Carrot and a Wild Onion give 1–2 of
 * their seeds half the time; a cut Healwort gives one of its seeds about one time in three.
 * @type {Readonly<Record<string, DropItem>>}
 */
export const SEED_DROPS = deepFreeze({
  carrot: drop('carrot_seeds', [1, 2], { p: 0.5 }),
  onion: drop('onion_seeds', [1, 2], { p: 0.5 }),
  healwort: drop('healwort_seeds', 1, { p: 0.35 }),
});
/** §81: the chance that a fern pulled up by hand gives a strand of Plant Fibre. */
export const FERN_FIBRE_P = 0.3;
/**
 * §100: the chance that untouched leaves broken with anything but an axe (by hand, with a knife) give a Sapling — a young
 * springy shoot, the Crude Bow's stave; and that picking a ripe hazel thicket with R gives one (its long straight rods).
 */
export const SAPLING_LEAF_P = 0.12;
export const SAPLING_HAZEL_P = 0.2;
/** Breaking with the head under water takes this many times longer (§6.1). */
export const UNDERWATER_DIG_FACTOR = 2.5;
/** No block breaks faster than this (s). */
export const MIN_BREAK_S = 0.05;
/** v0.10 (DESIGN-circuits §8.1): saltpetre crusts only on cave walls this far below sea level or deeper. */
export const DEEP_BELOW_SEA = 14;
/** @param {number} y @returns {boolean} a cell at this height counts as `deep` for drops */
export function isDeep(y) {
  return Number.isFinite(y) && y <= SEA_LEVEL - DEEP_BELOW_SEA;
}

const B = BLOCK;
/** Placeholder for the block's own item, resolved per id (`itemForBlock`). */
const SELF = '@self';

/**
 * @param {string} k @param {number|number[]} [n=1] a count or [min, max] @param {{p?: number, natural?: boolean}} [opts]
 * @returns {DropItem}
 */
function drop(k, n = 1, opts = {}) {
  return { k, n, ...opts };
}
/** A group that always gives these. @param {...DropItem} items @returns {DropGroup} */
function always(...items) {
  return [{ if: null, items }];
}
/** @param {string|null} cond @param {...DropItem} items @returns {DropBranch} */
function when(cond, ...items) {
  return { if: cond, items };
}
const SELF_DROPS = Object.freeze([always(drop(SELF))]);
const natural = { natural: true };

/** @type {(BlockRule|null)[]} */
const rules = new Array(BLOCK_COUNT).fill(null);

/**
 * @param {number[]} ids @param {number} h @param {string|null} tool @param {number} tier
 * @param {ReadonlyArray<DropGroup>} drops ('@self' becomes each id's own item)
 */
function set(ids, h, tool, tier, drops) {
  for (const id of ids) {
    const self = itemForBlock(id);
    const resolved = drops.map((group) =>
      group.map((br) => ({
        if: br.if,
        items: br.items.map((it) => {
          if (it.k !== SELF) return { ...it };
          if (self === null) throw new Error(`harvest: block ${id} drops itself but has no item`);
          return { ...it, k: self };
        }),
      })),
    );
    rules[id] = { h, tool, tier, drops: resolved };
  }
}

/**
 * §93: a second way to break blocks `ids`, with another tool and its own time and drops (stone cut into bricks by a metal
 * hammer, where a pick breaks it into rocks). Set after the block's main rule.
 * @param {number[]} ids @param {number} h @param {string} tool @param {number} tier @param {ReadonlyArray<DropGroup>} drops
 */
function setAlt(ids, h, tool, tier, drops) {
  for (const id of ids) {
    const rule = rules[id];
    if (!rule) throw new Error(`harvest: block ${id} has no rule to add a second way to`);
    rules[id] = { ...rule, alt: { h, tool, tier, drops: drops.map((g) => g.map((br) => ({ if: br.if, items: br.items.map((it) => ({ ...it })) }))) } };
  }
}

// ---- §6.3, row by row ----
// §99: the land's own materials are real work — earth several seconds by hand, a log or a cell of rock many seconds even
// with the first tool that cuts it (CONTRACTS §99 tables the hardness and the seconds each age takes).
set([B.DIRT], 4.5, 'shovel', 0, SELF_DROPS);
set([B.GRASS_BLOCK], 5.0, 'shovel', 0, [[when('shovel', drop(SELF)), when(null, drop('dirt'), drop('plant_fibre', 1, { p: 0.2, ...natural }))]]);
set([B.SNOWY_GRASS], 5.0, 'shovel', 0, [[when('shovel', drop(SELF)), when(null, drop('dirt'), drop('snow', 1, natural))]]);
set([B.SAND, B.RED_SAND], 3.5, 'shovel', 0, SELF_DROPS);
// v0.14 (§76): digging WILD gravel sometimes turns up a Flint (GRAVEL_FLINT_P), with or without a shovel — this is where
// most flint comes from. Gravel you put down yourself, or that fell, gives none, so it cannot be dug over and over.
// FLINT_GRAVEL is v0.13's withdrawn block: the same rule (its gravel is plain gravel).
set([B.GRAVEL, B.FLINT_GRAVEL], 4.0, 'shovel', 0, [
  [when('shovel', drop('gravel')), when(null, drop('rock', 2))], always(drop('flint', 1, { p: GRAVEL_FLINT_P, ...natural })),
]);
// v0.14 (§77): clay needs a shovel (the Wooden Shovel will do): that is what the first shovel is for, and it gates the Kiln.
set([B.CLAY], 7.0, 'shovel', 1, [always(drop('clay_lump', 6))]);
set([B.SNOW_BLOCK], 2.0, 'shovel', 0, [always(drop('snow', 6))]);
set([B.ICE], 4.0, 'pick', 0, [[when('pick', drop('ice_chunk', 2)), when(null, drop('ice_chunk', 1))]]);
set([B.PACKED_ICE], 16, 'pick', 2, [always(drop('ice_chunk', 3))]);
set([B.LOOSE_STONES], 0.2, null, 0, [always(drop('rock', [1, 2])), always(drop('flint', 1, { p: FLINT_SHARE, ...natural }))]);
set([B.FALLEN_BRANCHES], 0.2, null, 0, [always(drop('stick', [2, 3]))]);
// Leaves: only an axe lops them (self, and a stick from untouched leaves); by hand they give nothing but the odd nut,
// and (§100) now and then a Sapling — the axe lops the shoot with the leaves, so it gives none.
const LOP = [when('axe', drop(SELF), drop('stick', 1, natural))];
const SAPLING = [when('axe'), when(null, drop('sapling', 1, { p: SAPLING_LEAF_P, ...natural }))];
set([B.OAK_LEAVES], 0.4, 'axe', 0, [LOP, always(drop('acorns', 1, { p: 0.08, ...natural })), SAPLING]);
set([B.SPRUCE_LEAVES], 0.4, 'axe', 0, [LOP, always(drop('pine_nuts', 1, { p: 0.08, ...natural })), SAPLING]);
set([B.BIRCH_LEAVES], 0.4, 'axe', 0, [LOP, SAPLING]);
// Wild plants: a shovel digs the plant up (its item places the picked variant, which must regrow).
set([B.HONEYBERRY_BUSH], 0.5, 'shovel', 0, [[when('shovel', drop('honeyberry_bush'))], always(drop('honeyberries', [2, 4])), always(drop('stick', [1, 2]))]);
set([B.HONEYBERRY_BUSH_BARE], 0.5, 'shovel', 0, [[when('shovel', drop('honeyberry_bush'))], always(drop('stick', [1, 2]))]);
set([B.PRICKLY_PEAR], 0.5, 'shovel', 0, [
  [when('shovel', drop('prickly_pear'))],
  [when('knifeInPack', drop('cactus_fruit', [1, 2])), when(null, drop('unpeeled_cactus_fruit', [1, 2]))],
]);
set([B.PRICKLY_PEAR_BARE], 0.5, 'shovel', 0, [[when('shovel', drop('prickly_pear'))]]);
set([B.TUSSOCK], 0.2, 'knife', 0, [[when('shovel', drop(SELF)), when('knife', drop('plant_fibre', [2, 3])), when(null, drop('plant_fibre', [1, 2]))]]);
set([B.CATTAILS], 0.3, 'knife', 0, [[
  when('shovel', drop(SELF)),
  when('knife', drop('plant_fibre', 3), drop('cattail_root', 1, { p: 0.5 })),
  when(null, drop('plant_fibre', 2), drop('cattail_root', 1, { p: 0.3 })),
]]);
set([B.TUBER_PLANT], 0.4, 'shovel', 0, [[
  when('shovel', drop('wild_tuber', [2, 3]), drop('plant_fibre', 1)),
  when(null, drop('wild_tuber', 1), drop('plant_fibre', 1)),
]]);
// v0.14 (§76 flora): the wild plants of generation 3. R picks each of them (PICKABLE below); breaking one by hand gives
// what a pick gives and destroys the plant. A shovel digs up more roots, and lifts a thicket, a bush or a Healwort whole
// (its item places the picked variant, which must regrow). Breaking a Healwort by hand is the mistake to avoid.
set([B.HONEYCAP_MUSHROOM], 0.2, null, 0, [always(drop('honeycap', [1, 2]))]);
set([B.FRECKLECAP_MUSHROOM], 0.2, null, 0, [always(drop('frecklecap', [1, 2]))]);
// §80: a ripe onion, carrot or Healwort also gives its seed (SEED_DROPS), however it is taken.
set([B.ONION_PLANT], 0.4, 'shovel', 0, [[when('shovel', drop('wild_onion', [2, 3])), when(null, drop('wild_onion', [1, 2]))], always(SEED_DROPS.onion)]);
set([B.CARROT_PLANT], 0.4, 'shovel', 0, [[when('shovel', drop('wild_carrot', [1, 2])), when(null, drop('wild_carrot', 1))], always(SEED_DROPS.carrot)]);
set([B.HAZEL_THICKET], 0.6, 'shovel', 0, [[when('shovel', drop('hazel_thicket'))], always(drop('hazelnuts', [1, 3])), always(drop('stick', [2, 3]))]);
set([B.HAZEL_THICKET_BARE], 0.6, 'shovel', 0, [[when('shovel', drop('hazel_thicket'))], always(drop('stick', [2, 3]))]);
set([B.CRAB_APPLE_BUSH], 0.6, 'shovel', 0, [[when('shovel', drop('crab_apple_bush'))], always(drop('crab_apple', [2, 3])), always(drop('stick', [1, 2]))]);
set([B.CRAB_APPLE_BUSH_BARE], 0.6, 'shovel', 0, [[when('shovel', drop('crab_apple_bush'))], always(drop('stick', [1, 2]))]);
set([B.HEALWORT_PLANT], 0.3, 'shovel', 0, [[when('shovel', drop('healwort_plant'))], always(drop('healwort', 1)), always(SEED_DROPS.healwort)]);
set([B.HEALWORT_PLANT_BARE], 0.3, 'shovel', 0, [[when('shovel', drop('healwort_plant'))]]);
// §81: the plants that are not food. A shovel lifts each of them whole. By hand, the greenery breaks at once and gives
// nothing (a fern now and then a strand of fibre); the four that R picks (PICKABLE below) give what a pick gives.
set([B.FERN], 0.2, 'shovel', 0, [[when('shovel', drop(SELF)), when(null, drop('plant_fibre', 1, { p: FERN_FIBRE_P }))]]);
set([B.MEADOW_DAISIES, B.THISTLE], 0.2, 'shovel', 0, [[when('shovel', drop(SELF))]]);
set([B.HEMLOCK], 0.4, 'shovel', 0, [[when('shovel', drop(SELF)), when(null, drop('hemlock_root', 1))]]);
// the Nightshade is the Honeyberry's rule with its own berries (its item places the picked bush, which must regrow)
set([B.NIGHTSHADE_BUSH], 0.5, 'shovel', 0, [[when('shovel', drop('nightshade_bush'))], always(drop('nightshade_berries', [2, 4])), always(drop('stick', [1, 2]))]);
set([B.NIGHTSHADE_BUSH_BARE], 0.5, 'shovel', 0, [[when('shovel', drop('nightshade_bush'))], always(drop('stick', [1, 2]))]);
set([B.FLAX], 0.3, 'shovel', 0, [[when('shovel', drop(SELF)), when(null, drop('plant_fibre', [3, 4]))]]);
set([B.ALOE], 0.3, 'shovel', 0, [[when('shovel', drop(SELF)), when(null, drop('aloe_leaf', [1, 2]))]]);
// Wood
set([B.OAK_LOG, B.SPRUCE_LOG], 24, 'axe', 1, SELF_DROPS);
set([B.BIRCH_LOG], 24, 'axe', 1, [always(drop(SELF)), always(drop('birch_bark', 1, { p: 0.5, ...natural }))]);
set([B.OAK_PLANKS, B.SPRUCE_PLANKS, B.BIRCH_PLANKS], 6.0, 'axe', 1, SELF_DROPS);
set([B.BOOKSHELF], 1.5, 'axe', 1, SELF_DROPS);
set([B.WORK_STUMP], 2.5, 'axe', 1, SELF_DROPS);
set([B.WORKBENCH], 3.0, 'axe', 1, SELF_DROPS); // v0.11 (CONTRACTS §67)
set([B.LAB], 3.0, 'axe', 1, SELF_DROPS); // §94
set([B.SNARE, B.SNARE_BAITED, B.SNARE_SPRUNG], 0.3, null, 0, SELF_DROPS); // §69: any state gives the Snare back
set([B.WICKER_BASKET], 0.8, 'axe', 0, SELF_DROPS); // + its contents (containers.js)
set([B.POWDER_KEG], 2.0, 'axe', 1, SELF_DROPS); // the BLAST_BARREL row, under its new name
set([B.PUMPKIN], 1.0, 'axe', 0, SELF_DROPS);
// Soft blocks a knife cuts
const WOOLS = [
  B.WOOL_WHITE, B.WOOL_RED, B.WOOL_ORANGE, B.WOOL_YELLOW, B.WOOL_LIME, B.WOOL_GREEN, B.WOOL_CYAN, B.WOOL_LIGHT_BLUE,
  B.WOOL_BLUE, B.WOOL_PURPLE, B.WOOL_MAGENTA, B.WOOL_PINK, B.WOOL_BROWN, B.WOOL_BLACK, B.WOOL_GRAY, B.WOOL_LIGHT_GRAY,
];
set([B.HAY_BALE, ...WOOLS, B.HONEYCOMB_BLOCK], 0.8, 'knife', 0, SELF_DROPS);
set([B.SLEEPING_HIDE], 0.5, 'knife', 0, SELF_DROPS);
// Containers and fires: their contents and fire spots are released by containers.js / cooking.js, not dropped here.
set([B.REMAINS], 0.3, null, 0, []);
set([B.CAMPFIRE], 0.5, null, 0, [always(drop('rock', 4))]);
set([B.FIRE_PIT], 0.5, null, 0, [always(drop('rock', 4)), always(drop('charcoal', 1))]);
set([B.GLASS], 0.5, null, 0, [always(drop('glass_shards', [1, 2]))]);
set([B.GLOWSTONE], 1.0, 'pick', 0, SELF_DROPS);
// §109: a Black Hole has no rule (unbreakable: only a Hawking Seed ends it). The seed and §110's Portal Generator:
set([B.HAWKING_SEED], 2.0, 'pick', 0, SELF_DROPS);
set([B.PORTAL_GENERATOR], 3.0, 'pick', 0, SELF_DROPS);
set([B.KILN], 3.0, 'pick', 0, SELF_DROPS);
set([B.BLOOMERY], 4.0, 'pick', 2, SELF_DROPS);
set([B.FORGE], 5.0, 'pick', 2, SELF_DROPS);
// Rock: no stone pick exists, so a flint pick is the first way in.
set([B.STONE], 24, 'pick', 2, [
  always(drop('rock', 2)),
  always(drop('saltpetre', 1, { p: 0.06, deep: true, ...natural })), // v0.10 (DESIGN-circuits §8.1): cave saltpetre
]);
// §93: a copper (or better) hammer dresses stone straight into building bricks: one or two per cell (a cell is 1.5 bricks).
setAlt([B.STONE], 32, 'hammer', 3, [always(drop('stone_bricks', [1, 2]))]);
set([B.COBBLESTONE, B.MOSSY_COBBLESTONE, B.STONE_BRICKS, B.MOSSY_STONE_BRICKS, B.BRICKS], 12, 'pick', 2, SELF_DROPS);
set([B.GRANITE, B.DIORITE, B.ANDESITE, B.SLATE], 28, 'pick', 2, SELF_DROPS);
set([B.SANDSTONE], 16, 'pick', 2, SELF_DROPS);
set([B.OBSIDIAN], 20, 'pick', 2, [always(drop('obsidian_shard', [2, 3]))]);
set([B.RUNE_BLOCK], 2.0, 'pick', 2, SELF_DROPS); // its script is lost, as today
// Ores
set([B.COAL_ORE], 28, 'pick', 2, [always(drop('coal', [1, 2])), always(drop('pyrite', 1, { p: 0.25, ...natural }))]);
set([B.COPPER_ORE], 32, 'pick', 2, [always(drop('malachite', [1, 2]))]);
set([B.TIN_ORE], 32, 'pick', 3, [always(drop('cassiterite', 1)), always(drop('cassiterite', 1, { p: 0.25 }))]);
set([B.IRON_ORE], 40, 'pick', 4, [always(drop('hematite', [1, 2]))]);
// v0.14 (§77): every pick opens something — flint: stone, coal, copper ore; copper: tin; bronze: iron; iron: gold;
// steel: gems.
set([B.GOLD_ORE], 40, 'pick', 5, [always(drop('gold_nugget', [1, 2]))]);
set([B.DIAMOND_ORE], 32, 'pick', 6, [always(drop('rough_gem', 1))]);
// Storage blocks come apart with any pick.
set([B.COAL_BLOCK], 16, 'pick', 2, SELF_DROPS);
set([B.COPPER_BLOCK, B.GOLD_BLOCK, B.DIAMOND_BLOCK], 20, 'pick', 2, SELF_DROPS);
set([B.IRON_BLOCK], 24, 'pick', 2, SELF_DROPS);
// v0.10 circuits (DESIGN-circuits §8.3): every part comes away whole. (A battery's charge is not carried yet: KNOWN-ISSUES.)
set([B.COPPER_WIRE, B.BROWN_WIRE, B.WHITE_WIRE, B.EARTH_WIRE, B.POWDER_FUSE], 0.2, null, 0, SELF_DROPS);
set([B.TORCH], 0.3, null, 0, SELF_DROPS);
set([B.TERMINAL_BOARD, B.RELAY, B.BLASTING_MACHINE, B.SPARK_TRANSMITTER, B.CLOCKWORK_TIMER, B.FILAMENT_LAMP], 1.0, 'axe', 0, SELF_DROPS);
set([B.VOLTAIC_BATTERY], 1.0, 'axe', 0, SELF_DROPS);
set([B.KNIFE_SWITCH, B.PUSH_BUTTON, B.ELECTRIC_BELL, B.IGNITER], 1.2, 'pick', 0, SELF_DROPS);
set([B.SELENIUM_PANEL, B.COHERER_RECEIVER], 0.6, null, 0, SELF_DROPS);
set([B.COLLAPSAR_CHARGE], 1.5, 'pick', 0, SELF_DROPS); // Creative-made only, but it can be taken up in Survival (§8.2)
// v0.14 (§76 fauna): a ground nest pulled apart by hand gives its dry grass — and fewer eggs than picking them with R
// (PICKABLE below), which also leaves the nest for the hen to lay in again.
set([B.GROUND_NEST], 0.3, null, 0, [always(drop('raw_egg', [1, 2])), always(drop('plant_fibre', 1))]);
set([B.GROUND_NEST_EMPTY], 0.3, null, 0, [always(drop('plant_fibre', 1))]);
// §80 farming: a planted seed dug out by hand comes back about half the time (SEED_BACK_P); a sprout gives nothing.
for (const crop of CROPS) {
  set([crop.planted], 0.3, null, 0, [always(drop(crop.back, 1, { p: SEED_BACK_P }))]);
  set([crop.sprout], 0.3, null, 0, []);
}
// §85: a place to stay. A well comes apart like the kiln and a barrel like a basket, each as its item whatever its
// state (items.SAME_ITEM): a drawn well is the Well, and a barrel's water spills and is gone. The beds lift at once.
set([B.WELL, B.WELL_DRAWN], 3.0, 'pick', 0, SELF_DROPS);
set([B.RAIN_BARREL, B.RAIN_BARREL_1, B.RAIN_BARREL_2, B.RAIN_BARREL_3], 1.5, 'axe', 0, SELF_DROPS);
set([B.GRASS_BED], 0.4, null, 0, SELF_DROPS);
set([B.BED], 1.5, 'axe', 0, SELF_DROPS);
set([B.PENNANT], 0.4, null, 0, SELF_DROPS); // §101: pulled up by hand
// BEDROCK, AIR and the water family keep the null rule: unbreakable. So do SPRING and SPRING_DRAWN (§85): a spring is
// the land's, and the rock it rises through runs deep (homestead.deepHint says so). And so does the AQUIFER (§89): the
// rock the ground's water rises through cannot be dug (homestead.deepHint says that too).

/** @template T @param {T} o @returns {T} */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

/** Index = block id (BLOCK_COUNT entries): the block's rule, or null when it cannot be broken in Survival. */
export const BLOCK_RULES = deepFreeze(rules);

/** @param {number} id @returns {BlockRule|null} */
export function ruleFor(id) {
  return Number.isInteger(id) && id >= 0 && id < BLOCK_RULES.length ? BLOCK_RULES[id] : null;
}

/**
 * Whether `tool` (the selected item's ToolDef, or null for the hand) may break block `id` at all (§6.1).
 * @param {number} id @param {ToolDef|null} tool
 */
export function canHarvest(id, tool) {
  return ruleWith(id, tool) !== null;
}

/**
 * The rule that `tool` breaks block `id` by: the block's own when it allows the tool, else its second way (§93: `alt`)
 * when that allows it, else null.
 * @param {number} id @param {ToolDef|null} tool
 * @returns {{ h: number, tool: string|null, tier: number, drops: ReadonlyArray<DropGroup> }|null}
 */
function ruleWith(id, tool) {
  const rule = ruleFor(id);
  if (!rule) return null;
  if (rule.tier === 0 || (!!tool && tool.type === rule.tool && tool.tier >= rule.tier)) return rule;
  const alt = /** @type {*} */ (rule).alt;
  if (alt && !!tool && tool.type === alt.tool && tool.tier >= alt.tier) return alt;
  return null;
}

/**
 * Seconds to break block `id` (§6.1): `max(0.05, h / speed) × (underwater ? 2.5 : 1)`, speed = TIER_SPEED[tier] with
 * the rule's tool type, else 1. Infinity when it cannot be broken (null rule, or the tier requirement is not met).
 * @param {number} id @param {ToolDef|null} tool @param {boolean} [underwater] player.headInWater
 */
export function breakSeconds(id, tool, underwater = false) {
  const rule = ruleWith(id, tool);
  if (rule === null) return Infinity;
  const speed = tool && tool.type === rule.tool ? TIER_SPEED[tool.tier] : 1;
  return Math.max(MIN_BREAK_S, rule.h / speed) * (underwater ? UNDERWATER_DIG_FACTOR : 1);
}

/**
 * The target hint for a block that needs a better tool (§6.1): `Iron Ore · needs a bronze pick or better`.
 * @param {number} id @returns {string|null} null when bare hands may break it (or nothing can)
 */
export function harvestHint(id) {
  const rule = ruleFor(id);
  if (!rule || rule.tier === 0) return null;
  return `${getBlockDef(id).displayName} · needs ${withArticle(gateToolName(/** @type {string} */ (rule.tool), rule.tier))} or better`;
}

// ---- §99: work costs time, food, water and the tool ------------------------------------------------------------------

/** A digging tool loses this many uses per second of the work it does (at its own speed), rounded, at least 1 a block. */
export const WEAR_PER_WORK_S = 0.75;
/** The target hint calls breaking slow beyond this many seconds, by hand or with a stone tool (tier ≤ SLOW_TIER_MAX). */
export const SLOW_HINT_S = 3;
/** The best tier the target hint still calls slow: the stone age. Flint is the first clearly better tool. */
export const SLOW_TIER_MAX = 1;
/** How the hint says what the right tool does. */
const TOOL_VERB = Object.freeze({ shovel: 'digs', axe: 'chops', pick: 'breaks', knife: 'cuts', hammer: 'breaks' });

/**
 * §99: the tier of the tool doing the work of breaking block `id` — the tool's tier when it is the block's own tool (the
 * rule's, or that of the second way it breaks by), else 0: a bare hand, or a tool that does not help, works like the
 * hand. 0 too when it cannot break the block at all. Main hands it to the body (SurvivalEnv.workTier).
 * @param {number} id @param {ToolDef|null} tool @returns {number}
 */
export function workTier(id, tool) {
  const rule = ruleWith(id, tool);
  return rule && tool && tool.type === rule.tool ? tool.tier : 0;
}

/**
 * §99: the uses a digging tool (DIG_TOOL_TYPES) loses on breaking block `id`. The block's own tool loses them in
 * proportion to the block's hardness over its speed, `max(1, round(WEAR_PER_WORK_S × h / TIER_SPEED[tier]))`; any other
 * digging tool takes the knocks without speeding the work, 1; a hand, a tool that never digs, or a block the tool cannot
 * break, 0.
 * @param {number} id @param {ToolDef|null} tool @returns {number}
 */
export function digWear(id, tool) {
  if (!tool || !DIG_TOOL_TYPES.has(tool.type)) return 0;
  const rule = ruleWith(id, tool);
  if (!rule) return 0;
  if (tool.type !== rule.tool) return 1;
  return Math.max(1, Math.round((WEAR_PER_WORK_S * rule.h) / TIER_SPEED[tool.tier]));
}

/**
 * §99: the target hint that names slow work, or null. By hand (or with a tool that does not help) on a block its own tool
 * would speed: `Dirt · slow by hand — a shovel digs much faster` (`Dirt · slow — …` with another item in hand); with the
 * block's own tool of the stone age: `Oak Log · slow with a stone axe`. Only beyond SLOW_HINT_S, so the quick blocks
 * (plants, leaves, litter) never nag. Null when the tool cannot break it (harvestHint says what can).
 * @param {number} id @param {ToolDef|null} tool @returns {string|null}
 */
export function slowHint(id, tool) {
  const rule = ruleWith(id, tool);
  if (!rule || !rule.tool || !(breakSeconds(id, tool) > SLOW_HINT_S)) return null;
  const name = getBlockDef(id).displayName;
  if (!tool || tool.type !== rule.tool) {
    const verb = Object.hasOwn(TOOL_VERB, rule.tool) ? TOOL_VERB[/** @type {keyof typeof TOOL_VERB} */ (rule.tool)] : 'works';
    return `${name} · slow${tool ? '' : ' by hand'} — ${withArticle(rule.tool)} ${verb} much faster`;
  }
  return tool.tier <= SLOW_TIER_MAX ? `${name} · slow with ${withArticle(gateToolName(rule.tool, tool.tier))}` : null;
}

/**
 * What to call the least tool of `type` that reaches `tier`: the tier's name and the type ("bronze pick"), except where
 * the real tool is named otherwise — the tier-1 shovel is the Wooden Shovel (§77).
 * @param {string} type @param {number} tier @returns {string}
 */
export function gateToolName(type, tier) {
  if (type === 'shovel' && tier === 1) return 'wooden shovel';
  return `${TIER_NAMES[tier]} ${type}`;
}

/** "a bronze pick", "an iron hammer". @param {string} noun */
export function withArticle(noun) {
  return `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;
}

/** Tool types that wear on a block they break (§6.1 step 6); a spear or sword wears only on blows, the kiln kit never digs. */
export const DIG_TOOL_TYPES = Object.freeze(new Set(['axe', 'shovel', 'pick', 'knife', 'hammer']));

/**
 * The bare-hand gathering targets the Handbook names that R does NOT pick (§6.2: tussock, cattails, the tuber plant,
 * gravel, clay): their crosshair hint tells a new player to hold the left mouse button, the way the neighbouring loose
 * stones say `R: pick`. The verb is the Handbook's: plants are pulled, ground is dug.
 * @type {Readonly<Record<number, string>>}
 */
export const HAND_GATHER = Object.freeze({
  [B.TUSSOCK]: 'pull', [B.CATTAILS]: 'pull', [B.TUBER_PLANT]: 'pull', [B.GRAVEL]: 'dig', [B.FLINT_GRAVEL]: 'dig',
});

/**
 * The target hint for a bare-hand gathering target that is broken, not picked (§6.1): `Tussock Grass · hold LMB: pull`,
 * `Gravel · hold LMB: dig`. Null for every other block (ordinary digging has no hint, as in Creative).
 * @param {number} id @returns {string|null}
 */
export function handGatherHint(id) {
  if (!Number.isInteger(id) || !Object.hasOwn(HAND_GATHER, id)) return null;
  return `${getBlockDef(id).displayName} · hold LMB: ${HAND_GATHER[id]}`;
}

/** @param {string|null} cond @param {ToolDef|null} tool @param {DropContext} ctx */
function holds(cond, tool, ctx) {
  if (cond === null) return true;
  if (cond === 'knifeInPack') return !!ctx.knifeInPack;
  return !!tool && tool.type === cond;
}

/** @param {number|number[]} n @param {() => number} random */
function rollCount(n, random) {
  if (typeof n === 'number') return n;
  const [a, b] = n;
  return Math.min(b, a + Math.floor(random() * (b - a + 1)));
}

/**
 * Roll drop groups. Per item: skipped (no roll) when `natural` and the cell was edited; then one roll for `p`; then one
 * for a range. Aggregated by key, in order of first appearance.
 * @param {ReadonlyArray<DropGroup>} groups @param {ToolDef|null} tool @param {DropContext} ctx @param {() => number} random
 * @returns {ItemStack[]}
 */
export function rollGroups(groups, tool, ctx, random) {
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const group of groups) {
    const br = group.find((b) => holds(b.if, tool, ctx));
    if (!br) continue;
    for (const it of br.items) {
      if (it.natural && !ctx.natural) continue;
      if (it.deep && !ctx.deep) continue;
      // A chance the caller has already decided (`ctx.decided[key]`: the flint the player can see in loose stones, §70)
      // is not rolled again.
      const decided = ctx.decided && Object.hasOwn(ctx.decided, it.k) ? ctx.decided[it.k] : undefined;
      if (it.p !== undefined && (decided !== undefined ? !decided : !(random() < it.p))) continue;
      const n = rollCount(it.n, random);
      if (n > 0) out.set(it.k, (out.get(it.k) ?? 0) + n);
    }
  }
  return [...out].map(([k, n]) => ({ k, n }));
}

/**
 * What breaking block `id` gives (§6.3). `ctx.natural` must be computed before the break (`!world.hasEdit`).
 * @param {number} id @param {ToolDef|null} tool the selected tool (null: hand)
 * @param {DropContext} ctx @param {() => number} random
 * @returns {ItemStack[]} by key; empty when the block cannot be harvested with that tool
 */
export function rollDrops(id, tool, ctx, random) {
  const rule = ruleWith(id, tool);
  if (rule === null) return [];
  return rollGroups(rule.drops, tool, ctx ?? {}, random);
}

// ---- Picking with R (§6.4) ----

/**
 * Block id → what R does to it: the block it becomes and the drop groups (§6.4).
 * @type {Readonly<Record<number, { to: number, drops: DropGroup[] }>>}
 */
export const PICKABLE = deepFreeze({
  [B.HONEYBERRY_BUSH]: { to: B.HONEYBERRY_BUSH_BARE, drops: [always(drop('honeyberries', [2, 4]))] },
  [B.PRICKLY_PEAR]: {
    to: B.PRICKLY_PEAR_BARE,
    drops: [[when('knifeInPack', drop('cactus_fruit', [1, 2])), when(null, drop('unpeeled_cactus_fruit', [1, 2]))]],
  },
  [B.LOOSE_STONES]: { to: B.AIR, drops: [always(drop('rock', [1, 2])), always(drop('flint', 1, { p: FLINT_SHARE, ...natural }))] },
  [B.FALLEN_BRANCHES]: { to: B.AIR, drops: [always(drop('stick', [2, 3]))] },
  // v0.14 (§76 flora): mushrooms and roots come away whole; a thicket, a bush and a Healwort stay, picked, and regrow
  [B.HONEYCAP_MUSHROOM]: { to: B.AIR, drops: [always(drop('honeycap', [1, 2]))] },
  [B.FRECKLECAP_MUSHROOM]: { to: B.AIR, drops: [always(drop('frecklecap', [1, 2]))] },
  [B.ONION_PLANT]: { to: B.AIR, drops: [always(drop('wild_onion', [1, 2])), always(SEED_DROPS.onion)] },
  [B.CARROT_PLANT]: { to: B.AIR, drops: [always(drop('wild_carrot', 1)), always(SEED_DROPS.carrot)] },
  // §100: and now and then one of its straight springy shoots, a Sapling
  [B.HAZEL_THICKET]: { to: B.HAZEL_THICKET_BARE, drops: [always(drop('hazelnuts', [1, 3])), always(drop('sapling', 1, { p: SAPLING_HAZEL_P }))] },
  [B.CRAB_APPLE_BUSH]: { to: B.CRAB_APPLE_BUSH_BARE, drops: [always(drop('crab_apple', [2, 3]))] },
  [B.HEALWORT_PLANT]: { to: B.HEALWORT_PLANT_BARE, drops: [always(drop('healwort', 1)), always(SEED_DROPS.healwort)] },
  // §81: the two look-alikes are picked exactly as the plants they imitate (a root comes away, a bush stays and
  // regrows); flax is pulled for its fibre and an aloe for its leaves
  [B.HEMLOCK]: { to: B.AIR, drops: [always(drop('hemlock_root', 1))] },
  [B.NIGHTSHADE_BUSH]: { to: B.NIGHTSHADE_BUSH_BARE, drops: [always(drop('nightshade_berries', [2, 4]))] },
  [B.FLAX]: { to: B.AIR, drops: [always(drop('plant_fibre', [3, 4]))] },
  [B.ALOE]: { to: B.AIR, drops: [always(drop('aloe_leaf', [1, 2]))] },
  // v0.14 (§76 fauna): the eggs of a ground nest (and now and then a feather); the nest stays, empty
  [B.GROUND_NEST]: { to: B.GROUND_NEST_EMPTY, drops: [always(drop('raw_egg', [1, 3])), always(drop('feather', 1, { p: 0.5 }))] },
});

/** @param {number} id @returns {boolean} R picks it */
export function isPickable(id) {
  return Number.isInteger(id) && Object.hasOwn(PICKABLE, id);
}

/**
 * R on a ripe bush, a prickly pear or ground litter (§6.4). Main checks `pack.canGive(drops)`, writes `to` with
 * playerSetBlock, then adds the drops.
 * @param {number} id @param {DropContext} ctx @param {() => number} random
 * @returns {{ to: number, drops: ItemStack[] }|null}
 */
export function pick(id, ctx, random) {
  if (!isPickable(id)) return null;
  const p = PICKABLE[id];
  return { to: p.to, drops: rollGroups(p.drops, null, ctx ?? {}, random) };
}

// ---- Tapping birch sap (§4.2) ----

/**
 * R held on a BIRCH_LOG with an empty clay pot selected and a knife (tier ≥ 2) in the pack.
 * @param {number} id @param {string|null} selectedKey @param {boolean} knifeInPack
 * @returns {{ gives: 'pot_sap', takes: 'clay_pot', wears: 'knife' }|null}
 */
export function tap(id, selectedKey, knifeInPack) {
  if (id !== B.BIRCH_LOG || selectedKey !== 'clay_pot' || !knifeInPack) return null;
  return { gives: 'pot_sap', takes: 'clay_pot', wears: 'knife' };
}

/** Which birch cells were tapped on which game day (each once per day). Not saved. */
export class Tapped {
  constructor() {
    /** @type {Map<string, number>} "q,y,r" → day */
    this.days = new Map();
  }

  /** @param {string} key "q,y,r" @param {number} day the game day @returns {boolean} not yet tapped that day */
  canTap(key, day) {
    return this.days.get(key) !== day;
  }

  /** Remember a tap (and forget taps from other days, which no longer matter). @param {string} key @param {number} day */
  mark(key, day) {
    for (const [k, d] of this.days) if (d !== day) this.days.delete(k);
    this.days.set(key, day);
  }

  clear() {
    this.days.clear();
  }
}

// ---- Regrowth (§6.5) ----

/** Picked variant → the ripe block it regrows into. @type {Readonly<Record<number, number>>} */
export const RIPE_OF = Object.freeze({
  [B.HONEYBERRY_BUSH_BARE]: B.HONEYBERRY_BUSH,
  [B.PRICKLY_PEAR_BARE]: B.PRICKLY_PEAR,
  // v0.14 (§76 flora)
  [B.HAZEL_THICKET_BARE]: B.HAZEL_THICKET,
  [B.CRAB_APPLE_BUSH_BARE]: B.CRAB_APPLE_BUSH,
  [B.HEALWORT_PLANT_BARE]: B.HEALWORT_PLANT,
  // §81
  [B.NIGHTSHADE_BUSH_BARE]: B.NIGHTSHADE_BUSH,
});
/** The picked ids Regrowth tracks (every key of RIPE_OF). */
const BARE_IDS = Object.freeze(Object.keys(RIPE_OF).map(Number));

/** @param {number} id @returns {number} the ripe id a picked block regrows into, or −1 */
export function ripeOf(id) {
  return Number.isInteger(id) && Object.hasOwn(RIPE_OF, id) ? RIPE_OF[id] : -1;
}

/** @typedef {{ q: number, y: number, r: number, id: number }} RegrowCell  `id` = the ripe block to write */

/**
 * Tracks picked bushes and pears (at most MAX_REGROW_TRACKED). Main feeds it World.onBlockChange and `loadFromEdits`, and
 * while Survival is active calls `step(1, random, isLoadedCell)` once per second; it writes each returned cell's ripe id
 * lazily (`world.setBlock(q, y, r, id, true)`), which prunes the edit of a wild bush.
 */
export class Regrowth {
  constructor() {
    /** @type {Map<string, RegrowCell>} "q,y,r" → the cell and the ripe id */
    this.cells = new Map();
  }

  get size() {
    return this.cells.size;
  }

  /** @returns {boolean} */
  has(q, y, r) {
    return this.cells.has(`${q},${y},${r}`);
  }

  /** Track a picked cell (no-op when full or already tracked). @param {number} id the picked block id @returns {boolean} tracked */
  track(q, y, r, id) {
    const ripe = ripeOf(id);
    if (ripe < 0) return false;
    const key = `${q},${y},${r}`;
    if (this.cells.has(key)) {
      this.cells.set(key, { q, y, r, id: ripe });
      return true;
    }
    if (this.cells.size >= MAX_REGROW_TRACKED) return false;
    this.cells.set(key, { q, y, r, id: ripe });
    return true;
  }

  /** @returns {boolean} whether it was tracked */
  untrack(q, y, r) {
    return this.cells.delete(`${q},${y},${r}`);
  }

  /** World.onBlockChange. */
  onBlockChange(q, y, r, _prev, next) {
    if (ripeOf(next) >= 0) this.track(q, y, r, next);
    else this.untrack(q, y, r);
  }

  /** Track every picked cell recorded in World.edits (worldgen never emits one, so they are always edits). */
  loadFromEdits(edits) {
    this.clear();
    for (const id of BARE_IDS) forEachEditedCell(edits, id, (q, y, r) => this.track(q, y, r, id));
  }

  clear() {
    this.cells.clear();
  }

  /**
   * Each tracked cell in a loaded chunk regrows with probability `min(1, dt / REGROW_MEAN_S)` (one `random()` per such
   * cell, in tracking order); cells in unloaded chunks are frozen (no roll). Regrown cells stop being tracked.
   * @param {number} dt @param {() => number} random @param {(q: number, r: number) => boolean} isLoadedCell
   * @returns {RegrowCell[]} the cells to write
   */
  step(dt, random, isLoadedCell) {
    /** @type {RegrowCell[]} */
    const out = [];
    if (!(dt > 0)) return out;
    const p = Math.min(1, dt / REGROW_MEAN_S);
    for (const [key, c] of this.cells) {
      if (!isLoadedCell(c.q, c.r)) continue;
      if (random() < p) {
        out.push(c);
        this.cells.delete(key);
      }
    }
    return out;
  }
}

// ---- Mobs (§4.3, §6.3) ----

/** What a mob killed (pig) or knocked out (zombie) by the player gives, straight into the pack. */
export const MOB_DROPS = deepFreeze({
  pig: [always(drop('raw_pork', [2, 3])), always(drop('rawhide', 1)), always(drop('pig_fat', 1, { p: 0.6 }))],
  // v0.11 (CONTRACTS §69)
  cow: [always(drop('raw_beef', [3, 5])), always(drop('rawhide', [1, 2]))],
  sheep: [always(drop('raw_mutton', [1, 2])), always(drop('wool_white', [1, 2]))],
  horse: [always(drop('rawhide', [1, 2]))],
  wolf: [always(drop('rawhide', 1))],
  zombie: [always(drop('grave_rag', 1, { p: 0.5 }))],
  // v0.14 (§76 fauna): venison and a hide; a rabbit is one small meal (and sometimes a skin); the birds give meat and
  // feathers; a fish is a fish; the bear is the big reward
  deer: [always(drop('raw_venison', [2, 3])), always(drop('rawhide', 1))],
  rabbit: [always(drop('raw_rabbit', 1)), always(drop('rawhide', 1, { p: 0.4 }))],
  pheasant: [always(drop('raw_fowl', 1)), always(drop('feather', [2, 4]))],
  turkey: [always(drop('raw_fowl', [2, 3])), always(drop('feather', [2, 4]))],
  bear: [always(drop('raw_bear', [6, 8])), always(drop('rawhide', [2, 3]))],
  fish: [always(drop('raw_fish', 1))],
});

/** @param {string} kind 'pig', 'zombie' or an animals.js kind @param {() => number} random @returns {ItemStack[]} */
export function rollMobDrops(kind, random) {
  const groups = Object.hasOwn(MOB_DROPS, kind) ? MOB_DROPS[kind] : null;
  return groups ? rollGroups(groups, null, {}, random) : [];
}

/**
 * Damage one hit deals a mob (§5.1): the held tool's power; bare hands (or a non-tool item) deal 1. Pigs are only shoved
 * by bare hands (survivalControl.strikeKind).
 * @param {ToolDef|null} tool
 */
export function toolPower(tool) {
  return tool ? tool.power : 1;
}
