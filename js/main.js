import { MidiInput, KeyboardSimulator, noteName } from './midi-input.js';
import { KeyboardView } from './keyboard-view.js';
import { DebugPanel } from './debug-panel.js';
import { ScoreView, NOTE_COLOR, STAFF } from './score-view.js';
import { PracticeSession, firstPass } from './practice.js';
import { TempoSession, JUDGEMENT } from './tempo-practice.js';
import { Metronome } from './metronome.js';
import { Player, outputStats } from './player.js';
import { renderLibrary, renderGreeting } from './library-view.js';
import { saveBackup, restoreBackup, lastBackup } from './backup.js';
import * as storage from './storage.js';
import { runPoints, repeatFactor, levelInfo, stars, starText } from './levels.js';
import { RATING_VERSION, estimateDifficulty } from './difficulty.js';
import { CONTOUR_VERSION, melodyContour } from './contour.js';
import { loadRepoConfig, saveRepoConfig, syncRepo } from './repo-sync.js';
import { confetti, clearConfetti, levelUpShow, countUp, mascotMood } from './celebrate.js';
import { buildPlan, lapsNeeded, mistakesAllowed, STEP_KIND } from './learn-plan.js';

const $ = (id) => document.getElementById(id);

const midi = new MidiInput();
const keyboard = new KeyboardView($('keyboard'), midi);
const debug = new DebugPanel($('debug'));
const score = new ScoreView($('score'));
const metronome = new Metronome();
const player = new Player();
const settings = storage.loadSettings();

// ---- Live key display -------------------------------------------------------

// Which keys are physically down, and which are still sounding via the pedal.
const down = new Set();
const sustained = new Set();
let pedalDown = false;

function updateKeys(event) {
  switch (event.type) {
    case 'noteon':
      down.add(event.note);
      sustained.delete(event.note);
      keyboard.setKeyState(event.note, 'down');
      break;
    case 'noteoff':
      down.delete(event.note);
      if (pedalDown) {
        sustained.add(event.note);
        keyboard.setKeyState(event.note, 'sustained');
      } else {
        keyboard.setKeyState(event.note, null);
      }
      break;
    case 'pedal':
      pedalDown = event.down;
      if (!pedalDown) {
        for (const note of sustained) keyboard.setKeyState(note, null);
        sustained.clear();
      }
      break;
    default:
      return;
  }
  const notes = [...down].sort((a, b) => a - b);
  $('now-playing').textContent = notes.map(noteName).join(' ') + (pedalDown ? '  · Pedal' : '');
}

function updateMidiPill({ state, devices }) {
  const pill = $('midi-pill');
  const label = pill.querySelector('[data-pill-label]');
  if (devices?.length) {
    pill.dataset.state = 'on';
    label.textContent = devices.map((d) => d.name).join(', ');
  } else if (state === 'denied' || state === 'unsupported') {
    pill.dataset.state = 'error';
    label.textContent = 'MIDI nicht verfügbar';
  } else {
    pill.dataset.state = 'off';
    label.textContent = 'Kein Klavier';
  }
}

// ---- Settings controls --------------------------------------------------------

function syncControls() {
  for (const group of document.querySelectorAll('.segmented[data-setting]')) {
    for (const button of group.children) {
      button.classList.toggle('active', button.dataset.value === settings[group.dataset.setting]);
    }
  }
  for (const toggle of document.querySelectorAll('[data-toggle]')) {
    toggle.classList.toggle('active', Boolean(settings[toggle.dataset.toggle]));
  }
  $('tempo').value = settings.tempo;
  const tempoMode = settings.mode === 'tempo';
  $('practice-view').classList.toggle('mode-tempo', tempoMode);
  $(tempoMode ? 'tempo-toolbar' : 'tempo-panel').append($('tempo-field'));
  keyboard.setStrip(settings.keyboard === 'strip');
  $('keyboard').hidden = settings.keyboard === 'off'; // no keys, no hints: read the notes
  renderSettingsSummary();
}

// Settings that only change the display; everything else restarts the run.
const DISPLAY_ONLY = new Set(['hints', 'scale', 'pageScale', 'view', 'keyboard', 'sound']);

function setSetting(key, value) {
  settings[key] = value;
  storage.saveSettings(settings);
  if (key === 'learn' && !value && piece) {
    // Back to the whole piece, as before the learning plan.
    $('from-bar').value = firstBar();
    $('to-bar').value = lastBar();
    score.setSection(null);
  }
  syncControls();
  if (key === 'hints' || key === 'keyboard') {
    updateHints();
    renderStats();
  }
  if (key === 'view') applyScoreLayout();
  // In wait mode the tempo is only for listening: no need to restart the run.
  const keepRun = DISPLAY_ONLY.has(key) || (key === 'tempo' && settings.mode === 'wait' && !player.playing);
  if (!keepRun) startSession();
}

// "⚙ Takte 3–4 ↻" (looping) on the settings button, so the active section is always visible.
function renderSettingsSummary() {
  if (!piece) return;
  const { from, to } = currentSection();
  const whole = from === firstBar() && to === lastBar();
  const bars = whole ? 'Ganzes Stück' : from === to ? `Takt ${from}` : `Takte ${from}–${to}`;
  $('settings-summary').textContent = bars + (settings.loop && !settings.learn ? ' ↻' : '');
}

// ---- Settings popover ----

$('practice-settings-open').addEventListener('click', (e) => {
  e.stopPropagation();
  $('settings-panel').hidden = !$('settings-panel').hidden;
});
$('settings-panel').addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => ($('settings-panel').hidden = true));

$('keyboard-toggle').addEventListener('click', () =>
  setSetting('keyboard', { normal: 'strip', strip: 'off' }[settings.keyboard] ?? 'normal'));

// ---- Section (bar range) ----

// First and last bar number. A pickup (Auftakt) is bar 0, so the first bar isn't always 1.
const firstBar = () => piece?.measures[0]?.number ?? 1;
const lastBar = () => piece?.measures.at(-1)?.number ?? 1;

function currentSection() {
  const [min, max] = [firstBar(), lastBar()];
  const read = (id, fallback) => {
    const n = Math.round(Number($(id).value));
    return $(id).value === '' || !Number.isFinite(n) ? fallback : Math.min(max, Math.max(min, n));
  };
  let from = read('from-bar', min);
  let to = read('to-bar', max);
  if (from > to) [from, to] = [to, from];
  return { from, to };
}

function setSection(from, to, { loop } = {}) {
  $('from-bar').value = from;
  $('to-bar').value = to;
  if (loop !== undefined && loop !== settings.loop) {
    settings.loop = loop;
    storage.saveSettings(settings);
    syncControls();
  }
  applySection();
}

function applySection() {
  leaveLearn();
  const { from, to } = currentSection();
  $('from-bar').value = from;
  $('to-bar').value = to;
  const whole = from === firstBar() && to === lastBar();
  score.setSection(whole ? null : { from, to });
  hideSectionChip();
  renderSettingsSummary();
  startSession();
}

for (const id of ['from-bar', 'to-bar']) $(id).addEventListener('change', applySection);
$('whole-piece').addEventListener('click', () => setSection(firstBar(), lastBar(), { loop: false }));

// Tapping bars in the music: first tap starts there, a second tap picks the
// end of a section to loop. A tap while a section is set starts a new one.
let pendingStart = null;

$('score').addEventListener('click', (e) => {
  if (!piece || e.target.closest('button') || !$('settings-panel').hidden) return;
  const bar = score.measureAt(e.clientX, e.clientY);
  if (bar === null) return;

  if (pendingStart === null) {
    leaveLearn();
    pendingStart = bar;
    $('from-bar').value = bar;
    $('to-bar').value = lastBar();
    score.setSection({ from: bar, to: bar, pending: true });
    showSectionChip(bar);
    renderSettingsSummary();
    startSession();
  } else {
    const [from, to] = [Math.min(pendingStart, bar), Math.max(pendingStart, bar)];
    pendingStart = null;
    setSection(from, to, { loop: true });
  }
});

function showSectionChip(bar) {
  const chip = $('section-chip');
  chip.replaceChildren(`Start bei Takt ${bar}. Tippe auf einen weiteren Takt, um einen Abschnitt zu wiederholen.`);
  const whole = document.createElement('button');
  whole.type = 'button';
  whole.textContent = 'Ganzes Stück';
  whole.addEventListener('click', (e) => {
    e.stopPropagation();
    pendingStart = null;
    setSection(firstBar(), lastBar(), { loop: false });
  });
  chip.append(whole);
  chip.hidden = false;
}

function hideSectionChip() {
  pendingStart = null;
  $('section-chip').hidden = true;
}

for (const group of document.querySelectorAll('.segmented[data-setting]')) {
  group.addEventListener('click', (e) => {
    const value = e.target.closest('button')?.dataset.value;
    if (value && value !== settings[group.dataset.setting]) setSetting(group.dataset.setting, value);
  });
}
for (const toggle of document.querySelectorAll('[data-toggle]')) {
  toggle.addEventListener('click', () => setSetting(toggle.dataset.toggle, !settings[toggle.dataset.toggle]));
}

const clampTempo = (bpm) => Math.min(240, Math.max(20, Math.round(bpm) || 60));
$('tempo').addEventListener('change', () => setSetting('tempo', clampTempo(Number($('tempo').value))));
$('tempo-down').addEventListener('click', () => setSetting('tempo', clampTempo(settings.tempo - 5)));
$('tempo-up').addEventListener('click', () => setSetting('tempo', clampTempo(settings.tempo + 5)));
$('zoom-in').addEventListener('click', () => changeZoom(0.1));
$('zoom-out').addEventListener('click', () => changeZoom(-0.1));
// Each view keeps its own size: 'scale' for the line, 'pageScale' for the page.
const scaleKey = () => (settings.view === 'page' ? 'pageScale' : 'scale');
function applyScoreLayout() {
  score.setLayout(settings.view, settings[scaleKey()]);
}
function changeZoom(delta) {
  score.setLayout(settings.view, score.scale + delta);
  setSetting(scaleKey(), score.scale);
}

$('focus').addEventListener('click', () => document.body.classList.add('focus'));
$('focus-exit').addEventListener('click', () => document.body.classList.remove('focus'));

// Buttons shouldn't keep focus: Space is the simulator's pedal.
document.addEventListener('click', (e) => e.target.closest('button')?.blur());

// ---- Library ------------------------------------------------------------------

let pieceRecord = null; // stored piece { id, title, content, ... }
let piece = null; // loaded score { title, measureCount, tempo, measures, steps }

// Keep the screen from dimming while a piece is open (Screen Wake Lock API;
// silently does nothing where it isn't supported). The browser drops the lock
// when the app goes to the background, so it's requested again on return.
let wakeLock = null;
let wantAwake = false;

async function keepAwake(on) {
  wantAwake = on;
  if (!on) {
    wakeLock?.release?.().catch?.(() => {});
    wakeLock = null;
    return;
  }
  if (wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
    wakeLock?.addEventListener?.('release', () => (wakeLock = null));
  } catch {
    wakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (wantAwake && document.visibilityState === 'visible') keepAwake(true);
});

async function showLibrary() {
  endSession();
  keepAwake(false);
  renderLevel();
  document.body.classList.remove('focus');
  $('practice-view').hidden = true;
  $('library-view').hidden = false;
  $('back').hidden = true;
  $('profile').disabled = false;
  $('app-title').textContent = 'Klaviertrainer';
  pieceRecord = null;
  piece = null;
  learn = null;

  const pieces = await storage.listPieces();
  const items = await Promise.all(pieces.map(async (p) => ({ piece: p, stats: await storage.pieceStats(p.id), learn: storage.learnProgress(p.id) })));
  renderGreeting($('greeting'), storage.currentProfile(), await storage.weekStats());
  renderLibrary($('library'), items, {
    onOpen: async (id) => openRecord(await storage.getPiece(id)),
    onDelete: async (p) => {
      await storage.deletePiece(p.id);
      showLibrary();
    },
    // Set by hand, the difficulty is kept (no automatic rating any more).
    onDifficulty: async (p, difficulty) => {
      await storage.savePiece({ ...p, difficulty, difficultyManual: true });
      showLibrary();
    },
  });
  rateNewPieces(pieces);

  // Nudge towards a backup once there's practice history worth keeping.
  const practiced = items.some((i) => i.stats);
  const last = lastBackup();
  const stale = !last || Date.now() - last > 14 * 86400000;
  $('backup-reminder').hidden = !(practiced && stale);
  $('backup-reminder-text').textContent = last
    ? `Letzte Sicherung am ${formatDate(last)}. Zeit für eine neue.`
    : 'Dein Fortschritt ist noch nicht gesichert.';
}

// ---- Backup -------------------------------------------------------------------

const formatDate = (t) => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });

function backupStatus(text) {
  $('backup-status').textContent = text;
  $('backup-status').hidden = false;
}

// ---- Settings: reset a profile's progress ----
// Behind a gear button and a collapsed section, and two taps, so it isn't hit by accident.

function resetLabel() {
  $('reset-progress').classList.remove('confirm');
  $('reset-progress').textContent = `Fortschritt von ${storage.currentProfile().name} löschen`;
}

$('settings-open').addEventListener('click', () => {
  $('settings-dialog').querySelector('[data-reset-name]').textContent = storage.currentProfile().name;
  $('settings-dialog').querySelector('details').open = false;
  $('reset-status').hidden = true;
  resetLabel();
  const repo = loadRepoConfig();
  $('repo-name').value = repo.repo;
  $('repo-token').value = repo.token;
  repoStatus(repo.lastError
    ? `Letzter Abgleich fehlgeschlagen: ${repo.lastError}`
    : repo.lastSync ? `Zuletzt abgeglichen am ${formatDate(repo.lastSync)}.` : '');
  $('settings-dialog').showModal();
});
$('settings-close').addEventListener('click', () => $('settings-dialog').close());

let resetTimer = null;
$('reset-progress').addEventListener('click', async () => {
  const button = $('reset-progress');
  if (!button.classList.contains('confirm')) {
    button.classList.add('confirm');
    button.textContent = 'Wirklich löschen? Nochmal tippen';
    clearTimeout(resetTimer);
    resetTimer = setTimeout(resetLabel, 4000);
    return;
  }
  clearTimeout(resetTimer);
  const name = storage.currentProfile().name;
  const count = await storage.deleteRuns();
  resetLabel();
  $('reset-status').textContent = `${count} Übungsdurchgänge von ${name} gelöscht.`;
  $('reset-status').hidden = false;
  showLibrary();
});

// ---- Settings: pieces from a private GitHub repo (see repo-sync.js) ----

function repoStatus(text) {
  $('repo-status').textContent = text;
  $('repo-status').hidden = !text;
}

const piecesText = (n) => (n === 1 ? '1 neues Stück' : `${n} neue Stücke`);

$('repo-sync').addEventListener('click', async () => {
  const config = {
    ...loadRepoConfig(),
    repo: $('repo-name').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''),
    token: $('repo-token').value.trim(),
  };
  saveRepoConfig(config);
  if (!config.repo) return repoStatus('Kein Repo eingetragen: es wird nichts abgeglichen.');
  $('repo-sync').disabled = true;
  repoStatus('Wird abgeglichen…');
  try {
    repoStatus(`Abgeglichen: ${piecesText(await syncRepo(config))}.`);
    showLibrary();
  } catch (err) {
    repoStatus(`Abgleich fehlgeschlagen: ${err.message || err}`);
    saveRepoConfig({ ...loadRepoConfig(), lastError: err.message || String(err) });
  } finally {
    $('repo-sync').disabled = false;
  }
});

// On start, after the library shows; quietly, since the device may be offline.
async function syncRepoInBackground() {
  try {
    if (await syncRepo() && !$('library-view').hidden) showLibrary();
  } catch (err) {
    console.warn('Repo sync failed:', err);
    saveRepoConfig({ ...loadRepoConfig(), lastError: err.message || String(err) }); // shown in the settings
  }
}

function openBackupDialog() {
  const last = lastBackup();
  $('backup-last').textContent = last ? formatDate(last) : 'nie';
  $('backup-status').hidden = true;
  $('backup-dialog').showModal();
}
$('backup-open').addEventListener('click', () => {
  $('settings-dialog').close();
  openBackupDialog();
});
$('backup-remind').addEventListener('click', openBackupDialog);
$('backup-close').addEventListener('click', () => $('backup-dialog').close());

$('backup-export').addEventListener('click', () => exportBackup());

async function exportBackup() {
  try {
    const result = await saveBackup();
    if (!result) return;
    const what = `${result.pieces} Stücken und ${result.runs} Übungsdurchgängen`;
    backupStatus({
      shared: `Sicherung mit ${what} gespeichert.`,
      downloaded: `Sicherung mit ${what} heruntergeladen.`,
      copied: `Dateien speichern geht hier nicht, daher wurde die Sicherung (mit ${what}) in die Zwischenablage kopiert. Füge sie in eine Notiz ein, um sie aufzubewahren; „Aus Zwischenablage wiederherstellen“ liest sie wieder ein.`,
    }[result.how]);
    $('backup-last').textContent = formatDate(Date.now());
    if (!$('library-view').hidden) showLibrary(); // updates the backup reminder
  } catch (err) {
    backupStatus(`Sicherung fehlgeschlagen: ${err.message || err}`);
  }
}

async function restore(source) {
  try {
    const { pieces, runs } = await restoreBackup(source);
    backupStatus(`${pieces} Stücke und ${runs} neue Übungsdurchgänge wiederhergestellt.`);
    showLibrary();
  } catch (err) {
    backupStatus(`Wiederherstellen fehlgeschlagen: ${err.message || err}`);
  }
}

$('backup-file').addEventListener('change', () => {
  const file = $('backup-file').files[0];
  $('backup-file').value = '';
  if (file) restore(file);
});

$('backup-paste').addEventListener('click', async () => {
  try {
    restore(await navigator.clipboard.readText());
  } catch (err) {
    backupStatus(`Zwischenablage konnte nicht gelesen werden: ${err.message || err}`);
  }
});

// Pieces without a current rating (new imports, samples, or rated before
// RATING_VERSION changed; not ones set by hand) are rated in the background with a hidden score view, then the
// library is shown again with them in their section. The melody's outline for
// the card is made along the way (also for pieces that only lack that).
let rating = null;
const unrateable = new Set(); // failed to load; don't retry every time

function rateNewPieces(pieces) {
  const needsRating = (p) => !p.difficultyManual && p.difficultyVersion !== RATING_VERSION;
  const needsContour = (p) => p.contour?.version !== CONTOUR_VERSION;
  const todo = pieces.filter((p) => (needsRating(p) || needsContour(p)) && !unrateable.has(p.id));
  if (!todo.length || rating) return;
  rating = (async () => {
    const box = document.createElement('div');
    box.style.cssText = 'position: absolute; left: 0; top: 0; width: 800px; height: 600px; overflow: hidden; visibility: hidden;';
    box.setAttribute('aria-hidden', 'true');
    document.body.append(box);
    const view = new ScoreView(box);
    for (const p of todo) {
      // Loading a score is heavy: wait while someone is practicing.
      while ($('library-view').hidden) await new Promise((resolve) => setTimeout(resolve, 500));
      try {
        const loaded = await view.load(p.content);
        // Re-read: the piece may have changed or been deleted meanwhile.
        const stored = await storage.getPiece(p.id);
        if (!stored) continue;
        const update = { ...stored, contour: melodyContour(loaded) };
        if (needsRating(stored)) Object.assign(update, { difficulty: estimateDifficulty(loaded), difficultyVersion: RATING_VERSION });
        await storage.savePiece(update);
      } catch {
        unrateable.add(p.id);
      }
    }
    box.remove();
    rating = null;
    if (!$('library-view').hidden) showLibrary();
  })();
}

async function openRecord(record) {
  keepAwake(true);
  // The score must be visible while rendering, or it gets laid out at zero width.
  $('library-view').hidden = true;
  $('practice-view').hidden = false;
  $('back').hidden = false;
  $('profile').disabled = true; // switch only in the library, so a run can't change owner
  $('app-title').textContent = record.title || 'Wird geladen…';
  hideMessage();

  try {
    piece = await score.load(record.content);
  } catch (err) {
    piece = null;
    showMessage(`Dieses Stück konnte nicht geladen werden: ${err.message || err}`, [{ label: 'Zurück zur Bibliothek', action: showLibrary }]);
    return false;
  }
  pieceRecord = record;
  for (const id of ['from-bar', 'to-bar']) Object.assign($(id), { min: firstBar(), max: lastBar() });
  $('from-bar').value = firstBar();
  $('to-bar').value = lastBar();
  $('score-tempo').textContent = `(Noten: ${piece.tempo})`;
  hideSectionChip();
  renderSettingsSummary();

  // Only show the part of the keyboard this piece uses, so the keys are bigger.
  const pitches = piece.steps.flatMap((s) => s.notes.map((n) => n.midi));
  if (pitches.length) keyboard.setRange(Math.min(...pitches), Math.max(...pitches));

  startSession();
  return true;
}

function newId() {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  if (!file) return;
  $('settings-dialog').close();
  const reader = new FileReader();
  reader.onload = async () => {
    const record = {
      id: newId(),
      title: file.name.replace(/\.(musicxml|xml|mxl)$/i, ''),
      content: reader.result,
      addedAt: Date.now(),
    };
    if (!(await openRecord(record))) return;
    if (piece.title !== 'Untitled') record.title = piece.title;
    record.composer = piece.composer;
    $('app-title').textContent = record.title;
    await storage.savePiece(record);
  };
  // Compressed MusicXML (.mxl) is a zip; the library expects it as a binary string.
  if (file.name.toLowerCase().endsWith('.mxl')) reader.readAsBinaryString(file);
  else reader.readAsText(file);
  $('file').value = '';
});

$('back').addEventListener('click', showLibrary);

// Built-in sample pieces (samples/index.json) are each added once, so they can
// be deleted like any other piece and new samples still show up later.
async function ensureSamples() {
  const key = 'piano-trainer.samples-added';
  const added = new Set(JSON.parse(localStorage.getItem(key) || '[]'));
  if (localStorage.getItem('piano-trainer.sample-added')) added.add('sample-ode-to-joy'); // older versions

  let index;
  try {
    index = await (await fetch('samples/index.json', { cache: 'no-cache' })).json();
  } catch {
    return; // offline: try again next time
  }
  // Listed easiest first; the library shows the newest first, so count down.
  const now = Date.now();
  for (const [i, sample] of index.entries()) {
    if (added.has(sample.id)) {
      // Keep built-in pieces up to date (e.g. translated titles), unless deleted.
      const stored = await storage.getPiece(sample.id);
      if (stored?.builtIn && (stored.title !== sample.title || stored.composer !== sample.composer)) {
        const content = await (await fetch(`samples/${sample.file}`, { cache: 'no-cache' })).text();
        await storage.savePiece({ ...stored, title: sample.title, composer: sample.composer, content });
      }
      continue;
    }
    const content = await (await fetch(`samples/${sample.file}`, { cache: 'no-cache' })).text();
    await storage.savePiece({
      id: sample.id,
      title: sample.title,
      composer: sample.composer,
      content,
      addedAt: now - i,
      builtIn: true,
    });
    added.add(sample.id);
  }
  localStorage.setItem(key, JSON.stringify([...added]));
}

// ---- Practice -----------------------------------------------------------------

let session = null;
let expected = new Set(); // notes the score wants next
let expectedLeft = new Set(); // ...of those, the left hand's (hinted in another color)
const shownHints = new Set(); // notes hinted at any time during the current step
const stepMistakes = new Set(); // wait mode: steps where a wrong note was played
let timers = [];

function practiceOptions() {
  const { from, to } = currentSection();
  return {
    hands: settings.hands,
    fromMeasure: from,
    toMeasure: to,
    fullPiece: from <= firstBar() && to >= lastBar(),
    loop: settings.learn || settings.loop, // the learning plan repeats each step
    tempo: settings.tempo,
    metronome: settings.metronome,
  };
}

function endSession() {
  clearConfetti();
  stopListening({ resume: false });
  if (!session) return;
  session.stop();
  // Looping sessions never "finish"; keep their result when leaving.
  // A level reached that way gets its celebration in a dialog.
  if (!session.finished && session.summary().laps > 0) recordRun(session.summary()).then(celebrateLevelUp);
  session = null;
  timers.forEach(clearTimeout);
  timers = [];
  $('feedback').hidden = true;
}

function startSession() {
  endSession();
  if (!piece) return;
  hideMessage();
  $('results').hidden = true;
  score.clearColors();
  stepMistakes.clear();
  expected = new Set();
  shownHints.clear();
  updateHints();
  setupLearn();

  const options = practiceOptions();
  const callbacks = {
    onStep: (step, required) => {
      score.moveTo(step.index);
      expected = required;
      shownHints.clear();
      const right = new Set(step.notes.filter((n) => n.staff !== STAFF.LEFT).map((n) => n.midi));
      expectedLeft = new Set(step.notes.filter((n) => n.staff === STAFF.LEFT && !right.has(n.midi)).map((n) => n.midi));
      updateHints();
      renderStats();
    },
    onCorrect: (note, step) => {
      countHelp(note);
      keyboard.markHit(note);
      score.colorNote(step.index, note, stepMistakes.has(step.index) ? NOTE_COLOR.OK : NOTE_COLOR.GOOD);
    },
    onWrong: (note, step) => {
      keyboard.flashWrong(note);
      if (session.mode === 'wait') {
        stepMistakes.add(step.index);
        for (const n of session.required(step)) {
          if (!session.hit.has(n)) score.colorNote(step.index, n, NOTE_COLOR.BAD);
        }
      } else {
        flash('wrong', 'Falscher Ton');
      }
      renderStats();
    },
    onJudge: (step, note, judgement, dt) => {
      countHelp(note);
      const color = { [JUDGEMENT.ON_TIME]: NOTE_COLOR.GOOD, [JUDGEMENT.MISSED]: NOTE_COLOR.BAD }[judgement] ?? NOTE_COLOR.OK;
      score.colorNote(step.index, note, color);
      const labels = { [JUDGEMENT.ON_TIME]: 'Im Takt', [JUDGEMENT.EARLY]: 'Zu früh', [JUDGEMENT.LATE]: 'Zu spät', [JUDGEMENT.MISSED]: 'Verpasst' };
      flash(judgement, dt === null ? labels[judgement] : `${labels[judgement]} ${dt > 0 ? '+' : ''}${Math.round(dt)} ms`);
      renderStats();
    },
    onCountIn: (beats, beatMs, t0) => {
      for (let b = 0; b < beats; b++) {
        const at = t0 - (beats - b) * beatMs - performance.now();
        timers.push(setTimeout(() => flash('count', String(b + 1), beatMs * 0.9), at));
      }
    },
    onLap: (summary) => {
      score.clearColors();
      stepMistakes.clear();
      if (learn && !learn.finished) return learnLap(summary);
      showMessage(`Runde ${summary.laps}: ${formatSummary(summary)}`);
      timers.push(setTimeout(hideMessage, 3000));
    },
    onFinish: async (summary) => {
      expected = new Set();
      updateHints();
      score.hideCursor();
      renderStats();
      const options = session.options;
      const previousBest = await bestAccuracy(options, summary.mode);
      const starsBefore = stars((await storage.pieceStats(pieceRecord.id))?.bestAccuracy);
      const earned = await recordRun(summary);
      showResults(summary, options, previousBest, earned, starsBefore);
    },
  };

  if (settings.mode === 'tempo') {
    session = new TempoSession(piece, options, callbacks, metronome);
    score.moveTo(session.steps[0]?.index ?? 0);
    $('restart').disabled = true; // the message has the start button
    showMessage(`Tempo-Modus mit ${settings.tempo} BPM: Tippe auf Start und spiele nach dem Einzählen mit.`, [
      { label: 'Start', primary: true, action: beginTempo },
    ]);
  } else {
    // Learning steps play repeated bars once; only the whole piece goes through the repeats.
    const steps = learn && learn.step.kind !== STEP_KIND.WHOLE ? firstPass(piece.steps) : piece.steps;
    session = new PracticeSession(steps, options, callbacks);
    $('restart').disabled = false;
    session.start();
  }
  session.options = options;
  renderStats();
}

function beginTempo() {
  if (!session || session.mode !== 'tempo') return;
  metronome.unlock(); // must happen inside the tap for iOS to allow sound
  hideMessage();
  $('restart').disabled = false;
  session.start();
}

function restart() {
  if (session?.mode === 'tempo' && !session.timer && !session.finished && session.startedAt === undefined) {
    beginTempo();
    return;
  }
  startSession();
  if (settings.mode === 'tempo') beginTempo();
}

$('restart').addEventListener('click', restart);
$('focus-restart').addEventListener('click', restart);

// ---- Learning plan: the piece part by part (see learn-plan.js) ----
// Each step repeats until it was played well lapsNeeded() times in a row, then
// the next one starts. Progress is kept per profile, piece and hand selection.

let learn = null; // { pieceId, hands, plan, state: { done, streak }, index, step, finished, base }

// Choosing bars by hand ends the learning plan.
function leaveLearn() {
  if (!settings.learn) return;
  settings.learn = false;
  storage.saveSettings(settings);
  syncControls();
}

// Picks the current step and selects its bars; called at the start of every session.
function setupLearn() {
  if (!settings.learn || !piece || !pieceRecord) {
    learn = null;
    $('learn-bar').hidden = true;
    return;
  }
  if (learn?.pieceId !== pieceRecord.id || learn.hands !== settings.hands) {
    learn = { pieceId: pieceRecord.id, hands: settings.hands, plan: buildPlan(piece, settings.hands) };
  }
  const { steps } = learn.plan;
  if (!steps.length) {
    learn = null;
    $('learn-bar').hidden = true;
    return;
  }
  learn.state = storage.loadLearn(learn.pieceId, learn.hands);
  const done = new Set(learn.state.done);
  const next = steps.findIndex((s) => !done.has(s.key));
  learn.finished = next < 0;
  learn.index = learn.finished ? steps.length : next;
  learn.step = steps[Math.min(learn.index, steps.length - 1)]; // when finished: the whole piece
  learn.base = null;
  saveLearn(); // the progress shown in the library
  $('from-bar').value = learn.step.from;
  $('to-bar').value = learn.step.to;
  score.setSection(learn.step.kind === STEP_KIND.WHOLE ? null : { from: learn.step.from, to: learn.step.to });
  hideSectionChip();
  renderSettingsSummary();
  renderLearn();
}

function renderLearn() {
  const { plan, step, index, finished, state } = learn;
  const total = plan.steps.length;
  $('learn-bar').hidden = false;
  $('learn-count').textContent = finished ? `${total}/${total}` : `${index + 1}/${total}`;
  $('learn-step').textContent = finished ? 'Lernplan geschafft! 🎉' : step.label;
  $('learn-step').className = finished ? 'learn-done' : '';
  $('learn-bars').textContent = step.from === step.to ? `Takt ${step.from}` : `Takte ${step.from}–${step.to}`;
  const needed = lapsNeeded(step);
  $('learn-laps').textContent = finished ? '' : '●'.repeat(Math.min(state.streak, needed)) + '○'.repeat(Math.max(0, needed - state.streak));
  $('learn-laps').title = `${needed}× hintereinander fast fehlerfrei`;
  $('learn-prev').disabled = index === 0;
  $('learn-next').disabled = finished;

  // One cell per bar: known (repeats), learned, current step, still to learn.
  const done = new Set(state.done);
  const learned = new Set(plan.steps.filter((s) => s.kind === STEP_KIND.LEARN && done.has(s.key)).flatMap((s) =>
    plan.bars.slice(s.first, s.last + 1).map((b) => b.part)));
  $('learn-map').replaceChildren(...plan.bars.map((bar, i) => {
    const cell = document.createElement('span');
    const prev = plan.bars[i - 1];
    if (prev && prev.part !== bar.part && !(prev.known && bar.known)) cell.classList.add('gap');
    if (!finished && i >= step.first && i <= step.last) cell.classList.add('current');
    else if (bar.known) cell.classList.add('known');
    else if (finished || learned.has(bar.part)) cell.classList.add('done');
    cell.title = `Takt ${bar.number}${bar.known ? ' (Wiederholung)' : bar.part ? ` · Teil ${bar.part}` : ''}`;
    return cell;
  }));
}

function saveLearn() {
  const { steps } = learn.plan;
  const done = new Set(learn.state.done);
  learn.state.progress = steps.filter((s) => done.has(s.key)).length / steps.length;
  storage.saveLearn(learn.pieceId, learn.hands, learn.state);
}

// After each lap: count it if it was nearly free of mistakes (in tempo mode
// also mostly on time); enough good laps in a row finish the step.
function learnLap(summary) {
  const now = { correct: summary.correct, wrong: summary.wrong, missed: summary.missed ?? 0, onTime: summary.onTime ?? 0 };
  const base = learn.base ?? { correct: 0, wrong: 0, missed: 0, onTime: 0 };
  learn.base = now;
  const lap = Object.fromEntries(Object.keys(now).map((k) => [k, now[k] - base[k]]));
  const mistakes = lap.wrong + lap.missed;
  const onTime = summary.mode !== 'tempo' || !lap.correct || lap.onTime / lap.correct >= 0.6;
  const good = mistakes <= mistakesAllowed(lap.correct + lap.missed) && onTime;

  const { step, state } = learn;
  const needed = lapsNeeded(step);
  state.streak = good ? state.streak + 1 : 0;

  if (state.streak >= needed) {
    state.done = [...new Set([...state.done, step.key])];
    state.streak = 0;
    saveLearn();
    const next = learn.plan.steps[learn.index + 1];
    showMessage(next
      ? `Geschafft! Als Nächstes: ${next.label} (${next.from === next.to ? `Takt ${next.from}` : `Takte ${next.from}–${next.to}`}).`
      : 'Geschafft! Du hast das ganze Stück gelernt. 🎉');
    if (!next) confetti();
    timers.push(setTimeout(startSession, 2200)); // ends this session (saving its run) and starts the next step
    renderLearn();
    return;
  }

  saveLearn();
  renderLearn();
  const left = needed - state.streak;
  let text;
  if (!good) text = mistakes ? `${mistakes} Fehler. Nochmal: ${needed}× hintereinander fast fehlerfrei.` : 'Noch nicht ganz im Takt. Nochmal!';
  else text = `Gut! Noch ${left}× so.`;
  showMessage(text);
  timers.push(setTimeout(hideMessage, 2500));
}

$('learn-next').addEventListener('click', () => {
  if (!learn || learn.finished) return;
  learn.state.done = [...new Set([...learn.state.done, learn.step.key])];
  learn.state.streak = 0;
  saveLearn();
  startSession();
});

$('learn-prev').addEventListener('click', () => {
  if (!learn || learn.index === 0) return;
  const back = learn.plan.steps[learn.index - 1];
  learn.state.done = learn.state.done.filter((key) => key !== back.key);
  learn.state.streak = 0;
  saveLearn();
  startSession();
});

// ---- Listening: play the piece (or the selected bars / hand) once ----

function startListening() {
  if (!piece) return;
  endSession(); // no judging while the piece plays
  hideMessage();
  $('results').hidden = true;
  player.unlock(); // inside the tap, so iOS allows sound

  let output = null;
  if (settings.sound === 'piano') {
    output = midi.pianoOutput();
    if (!output) flash('info', 'Kein Klavier verbunden – Wiedergabe über das iPad', 2500);
  }

  const { from, to } = currentSection();
  score.clearColors();
  player.play(piece, { hands: settings.hands, fromMeasure: from, toMeasure: to, tempo: settings.tempo }, output, {
    onStep: (step) => score.moveTo(step.index),
    onNotes: (notes) => keyboard.setPlaying(notes),
    onEnd: () => stopListening(),
  });
  $('listen').textContent = '■ Stopp';
  $('listen').classList.add('active');
  $('focus-listen').textContent = '■';
}

// resume: start a practice run again afterwards (not when leaving the piece).
function stopListening({ resume = true } = {}) {
  const wasActive = $('listen').classList.contains('active');
  player.stop();
  keyboard.setPlaying(new Set());
  $('listen').textContent = '▶ Anhören';
  $('listen').classList.remove('active');
  $('focus-listen').textContent = '▶';
  if (wasActive && resume) startSession();
}

for (const id of ['listen', 'focus-listen']) {
  $(id).addEventListener('click', () => (player.playing ? stopListening() : startListening()));
}

const hintsVisible = () => settings.hints && settings.keyboard !== 'off';

function updateHints() {
  keyboard.setExpected(settings.hints ? expected : new Set(), expectedLeft);
  if (hintsVisible()) for (const note of expected) shownHints.add(note);
}

// Notes played (or missed) with the key hint in view earn no points: levels are
// for reading the notes. Hiding the hint just before playing doesn't help.
function countHelp(note) {
  if (hintsVisible() || shownHints.has(note)) session.helped = (session.helped ?? 0) + 1;
}

// Saves the run with its points. Returns { points, factor, helped, before, after }
// (helped: 'all' | 'some' | null, notes played with key hints; total points
// before and after) for the results card.
async function recordRun(summary) {
  if (!pieceRecord || !session || summary.correct + summary.wrong + (summary.missed ?? 0) === 0) return null;
  // Taken now: when leaving the piece, these are cleared while this still runs.
  const o = session.options;
  const pieceId = pieceRecord.id;
  const pieceTempo = piece?.tempo;
  const notes = summary.correct + (summary.missed ?? 0); // every note of the run (all laps)
  const helpedNotes = session.helped ?? 0;
  const helped = !helpedNotes ? null : helpedNotes >= notes ? 'all' : 'some';
  const today = new Date().setHours(0, 0, 0, 0);
  // Runs without points (with key hints) don't make later ones worth less.
  const runsToday = (await storage.listRuns(pieceId)).filter((r) => r.date >= today && r.points !== 0).length;
  const points = runPoints({
    notes: notes - helpedNotes,
    accuracy: summary.accuracy,
    mode: summary.mode,
    tempo: o.tempo,
    pieceTempo,
    runsToday,
  });
  const before = await storage.totalPoints();
  await storage.saveRun({
    pieceId,
    date: Date.now(),
    mode: summary.mode,
    hands: o.hands,
    fromMeasure: o.fromMeasure,
    toMeasure: o.toMeasure,
    fullPiece: o.fullPiece,
    accuracy: summary.accuracy,
    wrong: summary.wrong,
    seconds: summary.seconds,
    laps: summary.laps,
    completed: true,
    mistakesByMeasure: summary.mistakesByMeasure,
    tempo: summary.mode === 'tempo' ? o.tempo : null,
    points,
  });
  renderLevel();
  return { points, factor: repeatFactor(runsToday), helped, before, after: before + points };
}

// Best accuracy of earlier completed runs with the same mode, hands and bars.
async function bestAccuracy(options, mode) {
  if (!pieceRecord) return null;
  const runs = (await storage.listRuns(pieceRecord.id)).filter((r) =>
    r.completed && r.mode === mode && r.hands === options.hands
    && r.fromMeasure === options.fromMeasure && r.toMeasure === options.toMeasure);
  return runs.length ? Math.max(...runs.map((r) => r.accuracy)) : null;
}

// ---- Results card ----

function showResults(summary, options, previousBest, earned, starsBefore = 0) {
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, action, primary = false) => {
    const b = el('button', primary ? 'primary' : '', label);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
  };

  const pct = (x) => `${Math.round(x * 100)}%`;
  const { fromMeasure: from, toMeasure: to } = options;
  const section = options.fullPiece ? 'Ganzes Stück' : from === to ? `Takt ${from}` : `Takte ${from}–${to}`;
  const hands = { both: 'beide Hände', right: 'rechte Hand', left: 'linke Hand' }[options.hands];
  const mode = summary.mode === 'tempo' ? ` · ${options.tempo} BPM` : '';

  const card = $('results');
  card.replaceChildren();
  card.append(el('div', 'results-head', `${section} · ${hands}${mode}`));

  const [mood, saying] = mascotMood(summary.accuracy);
  const top = el('div', 'results-top');
  const big = el('div', 'results-big', pct(summary.accuracy));
  countUp(big.firstChild, summary.accuracy * 100);
  big.append(el('small', '', ' richtig'));
  const scoreBox = el('div');
  scoreBox.append(big, el('div', 'results-saying', saying));
  top.append(el('div', `mascot ${mood}`, storage.currentProfile().icon), scoreBox);
  card.append(top);

  // Stars count for the whole piece with both hands (see levels.js).
  if (options.fullPiece && options.hands === 'both') {
    const count = stars(summary.accuracy);
    const row = el('div', 'results-stars');
    row.append(...[...starText(count)].map((star, i) => {
      const span = el('span', i < count ? 'pop' : '', star);
      span.style.animationDelay = `${0.5 + i * 0.25}s`; // one after the other
      return span;
    }));
    if (count === 3) timers.push(setTimeout(confetti, 1200));
    if (count > starsBefore) row.append(el('small', '', count - starsBefore === 1 ? 'Neuer Stern!' : 'Neue Sterne!'));
    card.append(row);
  }

  let compare;
  if (previousBest === null) compare = ['', 'Erster Durchgang mit diesen Einstellungen'];
  else if (summary.accuracy > previousBest) compare = ['up', `Neue Bestleistung! Bisher: ${pct(previousBest)}`];
  else if (summary.accuracy === previousBest) compare = ['', `So gut wie deine Bestleistung (${pct(previousBest)})`];
  else compare = ['', `Deine Bestleistung: ${pct(previousBest)}`];
  card.append(el('div', `results-compare ${compare[0]}`, compare[1]));

  const details = [`Zeit ${formatTime(summary.seconds)}`, `${summary.wrong} ${summary.wrong === 1 ? 'falscher Ton' : 'falsche Töne'}`];
  if (summary.mode === 'tempo') {
    details.push(`${summary.missed} verpasst`, `${pct(summary.timing)} im Takt`);
    if (summary.early) details.push(`${summary.early} zu früh`);
    if (summary.late) details.push(`${summary.late} zu spät`);
  }
  card.append(el('div', 'results-details', details.join(' · ')));

  if (earned) card.append(levelProgress(earned));

  const trouble = summary.troubleMeasures.slice(0, 3);
  if (trouble.length) {
    const row = el('div', 'results-trouble');
    row.append(el('span', '', 'Üben:'));
    for (const t of trouble) {
      row.append(button(`Takt ${t.measure} →`, () => setSection(t.measure, t.measure, { loop: true })));
    }
    card.append(row);
  } else {
    card.append(el('div', 'results-details', 'Keine Fehler, super gemacht!'));
  }

  const actions = el('div', 'actions');
  actions.append(button('Nochmal', restart, true), button('Bibliothek', showLibrary));
  card.append(actions);
  card.hidden = false;
}

// ---- Level ----

function setBar(bar, info, instant = false) {
  bar.classList.toggle('instant', instant);
  bar.firstElementChild.style.width = `${(100 * info.points) / info.needed}%`;
  if (instant) void bar.offsetWidth; // apply now, so the next change animates
}

async function renderLevel() {
  const info = levelInfo(await storage.totalPoints());
  $('level').querySelector('[data-level-label]').textContent = `Level ${info.level}`;
  $('level').title = `${info.points} von ${info.needed} Punkten bis Level ${info.level + 1}`;
  setBar($('level').querySelector('.level-bar'), info);
}

// "+90 Punkte" and a bar that fills up from before to after the run. On a new
// level the bar fills to the end, "Level 4!" pops up and the jingle plays.
function levelProgress({ points, factor, helped, before, after }) {
  const box = document.createElement('div');
  box.className = 'results-level';
  const pointsLine = document.createElement('div');
  pointsLine.className = 'results-points';
  pointsLine.textContent = `+${points} Punkte`;
  const reasons = [];
  if (helped) reasons.push(helped === 'all' ? 'mit Tastenhilfe gespielt' : 'nur Töne ohne Tastenhilfe zählen');
  if (factor < 1 && helped !== 'all') reasons.push('heute schon oft gespielt');
  if (reasons.length) {
    const note = document.createElement('small');
    note.textContent = ` (${reasons.join(', ')})`;
    pointsLine.append(note);
  }
  const row = document.createElement('div');
  row.className = 'results-level-row';
  const label = document.createElement('span');
  const count = document.createElement('span');
  row.append(label, count);
  const bar = document.createElement('span');
  bar.className = 'level-bar';
  bar.append(document.createElement('span'));
  box.append(pointsLine, row, bar);

  const start = levelInfo(before);
  const end = levelInfo(after);
  const show = (info) => {
    label.textContent = `Level ${info.level}`;
    count.textContent = `${info.points} / ${info.needed}`;
  };
  show(start);
  setBar(bar, start, true);
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));
  if (end.level === start.level) {
    later(300, () => { show(end); setBar(bar, end); });
  } else {
    later(300, () => setBar(bar, { points: 1, needed: 1 }));
    later(1300, () => {
      show(end);
      setBar(bar, { points: 0, needed: 1 }, true);
      setBar(bar, end);
      const up = document.createElement('div');
      up.className = 'level-up';
      up.textContent = `Level ${end.level}! 🎉`;
      box.prepend(up);
      box.append(backupButton());
      levelUpShow();
      playJingle();
    });
  }
  return box;
}

// After a new level: one tap saves a backup (iOS only allows saving files
// from a tap, so this can't happen automatically).
function backupButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button';
  button.textContent = 'Sicherung speichern';
  button.addEventListener('click', () => {
    openBackupDialog();
    exportBackup();
  });
  return button;
}

// For runs without a results card (a looped section left with "Bibliothek").
function celebrateLevelUp(earned) {
  if (!earned) return;
  const end = levelInfo(earned.after);
  if (end.level === levelInfo(earned.before).level) return;
  $('level-dialog-title').textContent = `Level ${end.level}! 🎉`;
  $('level-dialog-text').textContent = `+${earned.points} Punkte. Speichere jetzt eine Sicherung, damit dein Fortschritt nicht verloren geht.`;
  $('level-dialog-mascot').textContent = storage.currentProfile().icon;
  $('level-dialog').showModal();
  levelUpShow($('level-dialog'));
  playJingle();
}
$('level-dialog').addEventListener('close', clearConfetti);
$('level-close').addEventListener('click', () => $('level-dialog').close());
$('level-backup').addEventListener('click', () => {
  $('level-dialog').close();
  openBackupDialog();
  exportBackup();
});

function playJingle() {
  const output = settings.sound === 'piano' ? midi.pianoOutput() : null;
  player.playJingle(output);
}

// iOS only allows sound after a tap; the jingle comes after playing on the
// piano, so get the audio ready on any tap before that.
document.addEventListener('pointerdown', () => player.unlock());

// Safari only shows :active (the button press effect) with a touch listener present.
document.addEventListener('touchstart', () => {}, { passive: true });

// ---- Stats & messages ---------------------------------------------------------

function formatTime(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatSummary(s) {
  const trouble = s.troubleMeasures.slice(0, 3).map((t) => `Takt ${t.measure}`);
  const timing = s.mode === 'tempo' ? ` ${Math.round(s.timing * 100)} % im Takt.` : '';
  return `${Math.round(s.accuracy * 100)} % richtig, ${s.wrong} ${s.wrong === 1 ? 'falscher Ton' : 'falsche Töne'}${s.mode === 'tempo' ? `, ${s.missed} verpasst` : ''}, ${formatTime(s.seconds)}.${timing}`
    + (trouble.length ? ` Üben: ${trouble.join(', ')}.` : ' Keine Fehler!');
}

function renderStats() {
  if (!session) return;
  const s = session.summary();
  // Only the essentials while playing; the results card has the details.
  const items = s.mode === 'tempo'
    ? [['good', 'Im Takt', s.onTime], ['bad', 'Fehler', s.missed + s.wrong]]
    : [['good', 'Richtig', s.correct], ['bad', 'Fehler', s.wrong]];
  if (session.loop && !learn) items.push(['', 'Runden', s.laps]);
  if (hintsVisible()) items.push(['', 'Mit Tastenhilfe:', 'keine Punkte']);

  $('stats').replaceChildren(
    ...items.map(([cls, label, value]) => {
      const span = document.createElement('span');
      span.className = cls;
      span.append(`${label} `);
      const b = document.createElement('b');
      b.textContent = value;
      span.append(b);
      return span;
    }),
  );
  $('progress-bar').style.width = `${s.progress * 100}%`;
}

setInterval(() => session && !session.finished && renderStats(), 250);

function flash(kind, text, ms = 700) {
  const box = $('feedback');
  box.className = `feedback ${kind}`;
  box.textContent = text;
  box.hidden = false;
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => (box.hidden = true), ms);
}

function showMessage(text, actions = []) {
  const box = $('message');
  const p = document.createElement('div');
  p.textContent = text;
  box.replaceChildren(p);
  if (actions.length) {
    const row = document.createElement('div');
    row.className = 'actions';
    for (const { label, primary, action } of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      if (primary) button.className = 'primary';
      button.addEventListener('click', action);
      row.append(button);
    }
    box.append(row);
  }
  box.hidden = false;
}

function hideMessage() {
  $('message').hidden = true;
}

// ---- Input --------------------------------------------------------------------

midi.on((event) => {
  if (event.type === 'status') updateMidiPill(event);
  debug.handle(event);
  updateKeys(event);
  session?.handle(event);
});

const simulator = new KeyboardSimulator(midi, {
  onOctaveChange: (base) => {
    $('sim-octave').textContent = `${noteName(base)}–${noteName(base + 17)}`;
    keyboard.setOctaveMarker(base);
  },
});
simulator.onOctaveChange(simulator.baseNote);

$('midi-pill').addEventListener('click', () => $('midi-dialog').showModal());

// ---- Profiles ----
// Tapping the profile button switches to the next person: their settings and
// practice history are loaded, the shared pieces stay.

function renderProfile() {
  const profile = storage.currentProfile();
  const button = $('profile');
  button.querySelector('[data-profile-icon]').textContent = profile.icon;
  button.querySelector('[data-profile-name]').textContent = profile.name;
  document.body.dataset.profile = profile.id;
  const next = storage.PROFILES[(storage.PROFILES.indexOf(profile) + 1) % storage.PROFILES.length];
  button.title = `Wechseln zu ${next.name}`;
  button.setAttribute('aria-label', `${profile.name} übt. Tippen, um zu ${next.name} zu wechseln.`);
  return next;
}

$('profile').addEventListener('click', async () => {
  storage.setProfile(renderProfile().id);
  Object.assign(settings, storage.loadSettings());
  renderProfile();
  syncControls();
  applyScoreLayout();
  const button = $('profile');
  button.classList.remove('bump');
  void button.offsetWidth; // restart the animation
  button.classList.add('bump');
  await showLibrary();
});
setInterval(() => {
  if (!$('midi-dialog').open) return;
  const out = outputStats;
  const sent = `to piano: ${out.port ?? '(nothing played yet)'}, sent ${out.sent}, errors ${out.errors}${out.lastError ? ` (${out.lastError})` : ''}`;
  $('midi-diagnostics').textContent = `App-Version: ${window.appVersion ?? '?'}\n${midi.status.diagnostics ?? 'Noch kein MIDI-Zugriff.'}\n${sent}`;
}, 500);
$('midi-close').addEventListener('click', () => $('midi-dialog').close());
$('connect').addEventListener('click', () => midi.connect());

// ---- Start --------------------------------------------------------------------

// Handle for debugging from the browser console (e.g. replaying recorded input).
window.pianoTrainer = {
  midi, score, storage, settings, player,
  get piece() { return piece; },
  get session() { return session; },
};

renderProfile();
syncControls();
applyScoreLayout();
midi.connect();
storage.requestPersistence();
await ensureSamples();
await showLibrary();
syncRepoInBackground();
