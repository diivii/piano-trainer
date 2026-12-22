// The melody's outline: how the pitch goes up and down at the start of a piece.
// Drawn behind its library card, so every piece looks different. No display code.

import { firstPass } from './practice.js';

// Bump when the outline changes, so stored ones are redone.
export const CONTOUR_VERSION = 1;

const NOTES = 32; // more would be too dense for a card
const MIN_RANGE = 7; // semitones; keeps a melody of few notes from looking wild

// { version, points: [[x, y], …] }, both 0–100 (x = time, y = pitch, up is higher).
export function melodyContour(piece) {
  const melody = [];
  for (const step of firstPass(piece.steps)) {
    const right = step.notes.filter((n) => n.staff === 0); // the upper staff has the melody
    if (right.length) melody.push([step.time, Math.max(...right.map((n) => n.midi))]);
    if (melody.length === NOTES) break;
  }
  if (melody.length < 2) return { version: CONTOUR_VERSION, points: [] };
  const start = melody[0][0];
  const length = melody.at(-1)[0] - start || 1;
  const pitches = melody.map(([, midi]) => midi);
  const [low, high] = [Math.min(...pitches), Math.max(...pitches)];
  const range = Math.max(MIN_RANGE, high - low);
  const bottom = (low + high - range) / 2;
  return {
    version: CONTOUR_VERSION,
    points: melody.map(([time, midi]) =>
      [((time - start) / length) * 100, ((midi - bottom) / range) * 100].map((v) => Math.round(v * 10) / 10)),
  };
}
