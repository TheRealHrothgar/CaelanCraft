// Caelancraft — the vehicles' sounds as data (circuitSounds' recipe format; PURE). See src/CONTRACTS.md §111.6.
// The loops run while the player is aboard (or near a crewed vehicle), steered by speed. Everything is soft: no shrill tops.

export const VEHICLE_LOOPS = Object.freeze({
  humvee: Object.freeze({ dur: 2, gain: 0.32, layers: [
    { type: 'saw', f0: 46, lp: 300, gain: 0.7, decay: 2 }, { type: 'tri', f0: 92, gain: 0.35, decay: 2 },
    { type: 'noise', f0: 0, bp: 260, q: 0.8, gain: 0.3, decay: 2 },
  ] }),
  tank: Object.freeze({ dur: 2, gain: 0.36, layers: [
    { type: 'saw', f0: 34, lp: 220, gain: 0.8, decay: 2 }, { type: 'tri', f0: 68, gain: 0.4, decay: 2 },
    { type: 'sine', f0: 136, gain: 0.2, decay: 2 }, { type: 'noise', f0: 0, bp: 500, q: 0.6, gain: 0.25, decay: 2, lfoHz: 9, lfoDepth: 0.7 },
  ] }),
  helicopter: Object.freeze({ dur: 2, gain: 0.38, layers: [
    { type: 'noise', f0: 0, lp: 420, gain: 0.9, decay: 2, lfoHz: 11, lfoDepth: 1.3 }, { type: 'sine', f0: 74, gain: 0.4, decay: 2, lfoHz: 11, lfoDepth: 1 },
    { type: 'tri', f0: 148, gain: 0.12, decay: 2 },
  ] }),
});

export const VEHICLE_SOUNDS = Object.freeze({
  mg: Object.freeze({ dur: 0.12, gain: 0.3, vary: 0.06, spare: 10, layers: [
    { type: 'noise', f0: 0, bp: [1500, 500], q: 0.8, gain: 0.9, decay: 0.08 }, { type: 'sine', f0: 190, f1: 90, gain: 0.5, decay: 0.07 },
  ] }),
  hmg: Object.freeze({ dur: 0.2, gain: 0.42, vary: 0.06, spare: 8, layers: [
    { type: 'noise', f0: 0, bp: [1000, 260], q: 0.8, gain: 0.9, decay: 0.14 }, { type: 'sine', f0: 140, f1: 62, gain: 0.7, decay: 0.13 },
  ] }),
  cannon: Object.freeze({ dur: 0.9, gain: 0.7, layers: [
    { type: 'noise', f0: 0, lp: [1800, 160], gain: 1, decay: 0.6 }, { type: 'sine', f0: 120, f1: 38, gain: 0.9, decay: 0.7 },
    { type: 'noise', f0: 0, bp: 300, q: 0.6, gain: 0.4, delay: 0.1, decay: 0.7 },
  ] }),
  rocket: Object.freeze({ dur: 0.8, gain: 0.4, layers: [
    { type: 'noise', f0: 0, bp: [700, 1800], q: 0.7, gain: 0.9, attack: 0.03, decay: 0.7 }, { type: 'sine', f0: 160, f1: 90, gain: 0.3, decay: 0.4 },
  ] }),
  clunk: Object.freeze({ dur: 0.2, gain: 0.4, layers: [
    { type: 'sine', f0: 320, f1: 140, gain: 0.6, decay: 0.12 }, { type: 'noise', f0: 0, lp: 1400, gain: 0.5, decay: 0.08 },
  ] }),
  crash: Object.freeze({ dur: 0.5, gain: 0.5, layers: [
    { type: 'noise', f0: 0, lp: [1400, 200], gain: 0.9, decay: 0.4 }, { type: 'sine', f0: 150, f1: 50, gain: 0.6, decay: 0.3 },
  ] }),
  empty: Object.freeze({ dur: 0.08, gain: 0.3, layers: [{ type: 'square', f0: 900, lp: 1600, gain: 0.4, decay: 0.03 }] }),
});
