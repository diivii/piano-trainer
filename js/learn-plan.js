// Learning plan: splits a piece into small parts and orders the practice steps
// (learn a part, join it to the one before, link sections, whole piece).
// No display code; works on the loaded score's steps and measures.
//
// - Bars that repeat earlier material (same notes at the same positions, at
//   least SIMILAR of them, in a run of 2+ bars) count as known. Known runs of
//   SKIP_MIN+ bars are skipped; shorter ones stay in the parts.
// - What's left forms sections (A, B, C…), split into parts of 1, 2 or 4 bars
//   depending on how many notes the bars have.
// - Steps per section: learn A1, learn A2, join A1–A2, learn A3, join A2–A3, …,
//   the whole section, then the transitions into and out of it. Last step:
//   the whole piece.

import { requiredNotes, firstPass } from './practice.js';

const SIMILAR = 0.85; // share of notes two bars need in common to count as the same
const SKIP_MIN = 4; // shortest run of known bars that is skipped
const PART_NOTES = 48; // a part is at most about this many notes (weighted, see below)
const LINK_BARS = 2; // bars before/after a section in its transition steps

export const STEP_KIND = { LEARN: 'learn', JOIN: 'join', SECTION: 'section', LINK: 'link', WHOLE: 'whole' };

// Laps in a row a step must be played well, by its length in bars.
export const lapsNeeded = (step) => (step.bars > 16 ? 1 : step.bars > 8 ? 2 : 3);

// Mistakes a lap may have and still count as good (1, or 1 per 40 notes).
export const mistakesAllowed = (notes) => Math.max(1, Math.floor(notes / 40));

export function buildPlan(piece, hands) {
  const measures = piece.measures;
  const n = measures.length;
  if (!n) return { steps: [], bars: [] };
  const index = new Map(measures.map((m, i) => [m.number, i]));

  // Per bar: the notes to play as "position:pitch" tokens, plus a weight for
  // the part size (each chord counts as one, its extra notes a quarter).
  const tokens = measures.map(() => new Set());
  const weight = new Array(n).fill(0);
  for (const step of firstPass(piece.steps)) {
    const i = index.get(step.measure);
    if (i === undefined) continue;
    const notes = [...requiredNotes(step, hands)];
    if (!notes.length) continue;
    const at = Math.round((step.time - measures[i].start) * 1024);
    for (const midi of notes) tokens[i].add(`${at}:${midi}`);
    weight[i] += 1 + 0.25 * (notes.length - 1);
  }
  const empty = (i) => tokens[i].size === 0;
  const same = (a, b) => {
    if (empty(a) || empty(b)) return false;
    let common = 0;
    for (const t of tokens[a]) if (tokens[b].has(t)) common++;
    return common / Math.max(tokens[a].size, tokens[b].size) >= SIMILAR;
  };

  // known[i]: bar i repeats an earlier bar, as part of a run of 2+ repeated bars.
  const known = new Array(n).fill(false);
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < i && !known[i]; j++) {
      if (same(i, j) && ((j > 0 && same(i - 1, j - 1)) || (i + 1 < n && same(i + 1, j + 1)))) known[i] = true;
    }
  }
  // Bars with nothing to play (for this hand) need no learning either.
  const skip = known.map((k, i) => k || empty(i));
  // Only long runs are skipped; a few repeated or empty bars stay inside their part.
  for (let i = 0; i < n;) {
    if (!skip[i]) { i++; continue; }
    let j = i;
    while (j < n && skip[j]) j++;
    if (j - i < SKIP_MIN) for (let k = i; k < j; k++) skip[k] = false;
    i = j;
  }
  // A single new bar between skipped ones (often a different last bar) is
  // learned together with the three bars before it.
  for (let i = 0; i < n; i++) {
    if (skip[i] || (i > 0 && !skip[i - 1]) || (i + 1 < n && !skip[i + 1])) continue;
    for (let k = Math.max(0, i - 3); k < i; k++) skip[k] = false;
    if (i === 0) for (let k = 1; k < Math.min(n, 4); k++) skip[k] = false;
  }

  // Sections: runs of bars that aren't skipped.
  const sections = [];
  for (let i = 0; i < n;) {
    if (skip[i]) { i++; continue; }
    let j = i;
    while (j < n && !skip[j]) j++;
    sections.push({ first: i, last: j - 1 });
    i = j;
  }

  const pickup = isPickup(measures[0]);
  const steps = [];
  const bars = measures.map((m, i) => ({ number: m.number, known: skip[i], part: null }));
  const add = (kind, first, last, label) => steps.push({ kind, first, last, label });

  sections.forEach((section, s) => {
    const letter = String.fromCharCode(65 + (s % 26));
    const parts = splitSection(section, weight, pickup).map(([first, last], k) => ({ first, last, name: `${letter}${k + 1}` }));
    for (const p of parts) for (let i = p.first; i <= p.last; i++) bars[i].part = p.name;

    // After the 2nd, 4th, 8th… part, join it with the 1, 3, 7… parts before it
    // (pairs, then pairs of pairs), so the joined stretches double in length.
    parts.forEach((p, k) => {
      add(STEP_KIND.LEARN, p.first, p.last, `Neu: Teil ${p.name}`);
      for (let w = 2; w <= parts.length && (k + 1) % w === 0; w *= 2) {
        const from = parts[k + 1 - w];
        add(STEP_KIND.JOIN, from.first, p.last, w === 2 ? `Verbinden: ${from.name} und ${p.name}` : `Verbinden: ${from.name} bis ${p.name}`);
      }
    });
    if (parts.length > 2) add(STEP_KIND.SECTION, section.first, section.last, `Verbinden: Abschnitt ${letter}`);

    // Into and out of the section, from/to the (known) bars around it.
    const before = Math.max(0, section.first - LINK_BARS);
    const after = Math.min(n - 1, section.last + LINK_BARS);
    if (parts.length === 1 || section.last - section.first < 8) {
      if (before < section.first || after > section.last) add(STEP_KIND.LINK, before, after, `Übergänge: Abschnitt ${letter}`);
    } else {
      if (before < section.first) add(STEP_KIND.LINK, before, parts[0].last, `Übergang zu Abschnitt ${letter}`);
      if (after > section.last) add(STEP_KIND.LINK, parts.at(-1).first, after, `Übergang nach Abschnitt ${letter}`);
    }
  });
  add(STEP_KIND.WHOLE, 0, n - 1, 'Ganzes Stück');

  // Drop steps with the same bars as an earlier one; the whole piece keeps its name.
  const seen = new Map();
  for (const step of steps) {
    const key = `${step.first}-${step.last}`;
    if (step.kind === STEP_KIND.WHOLE && seen.has(key)) Object.assign(seen.get(key), { kind: step.kind, label: step.label });
    if (!seen.has(key)) seen.set(key, step);
  }
  return {
    bars,
    steps: [...seen.values()].filter((s) => tokensIn(tokens, s.first, s.last) > 0).map((s) => {
      const from = measures[s.first].number;
      const to = measures[s.last].number;
      const counted = s.last - s.first + 1 - (pickup && s.first === 0 ? 1 : 0);
      return {
        ...s,
        key: `${from}-${to}`,
        from,
        to,
        bars: counted,
        notes: tokensIn(tokens, s.first, s.last),
      };
    }),
  };
}

function tokensIn(tokens, first, last) {
  let count = 0;
  for (let i = first; i <= last; i++) count += tokens[i].size;
  return count;
}

// A first bar shorter than its time signature is a pickup (Auftakt).
function isPickup(m) {
  return Boolean(m) && m.duration < m.beats / m.beatType - 1e-6;
}

// Splits a section into groups of 4 bars; a group with more than PART_NOTES is
// halved (and halved again), so busy passages get shorter parts. A pickup is
// added to the part after it; a single bar left at the end joins the part
// before when that doesn't make it too busy.
function splitSection({ first, last }, weight, pickup) {
  const start = pickup && first === 0 ? 1 : first;
  if (start > last) return [[first, last]];
  const sum = (a, b) => weight.slice(a, b + 1).reduce((x, y) => x + y, 0);
  const parts = [];
  const split = (a, b) => {
    if (a === b || sum(a, b) <= PART_NOTES) return parts.push([a, b]);
    const mid = a + Math.ceil((b - a + 1) / 2) - 1;
    split(a, mid);
    split(mid + 1, b);
  };
  for (let i = start; i <= last; i += 4) split(i, Math.min(last, i + 3));

  const tail = parts.at(-1);
  const prev = parts.at(-2);
  if (prev && tail[0] === tail[1] && prev[1] - prev[0] < 3 && sum(prev[0], tail[1]) <= PART_NOTES * 1.25) {
    parts.pop();
    prev[1] = tail[1];
  }
  parts[0][0] = first;
  return parts;
}
