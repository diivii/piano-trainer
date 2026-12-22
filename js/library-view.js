// The piece library: one card per stored piece with its practice stats,
// in sections by difficulty (easy first), below the last practiced ones.

import { DIFFICULTIES, DIFFICULTY_LABEL } from './difficulty.js';
import { stars, starText } from './levels.js';

const RECENT_COUNT = 3; // pieces under "Weiter üben"

function relativeDay(timestamp) {
  const days = Math.floor((startOfDay(Date.now()) - startOfDay(timestamp)) / 86400000);
  if (days <= 0) return 'heute';
  if (days === 1) return 'gestern';
  if (days < 30) return `vor ${days} Tagen`;
  return new Date(timestamp).toLocaleDateString('de-DE');
}

function startOfDay(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

// "Hallo Emil!" with the days practiced this week (see storage.weekStats()).
export function renderGreeting(container, profile, { days, today, runs }) {
  const count = days.filter(Boolean).length;
  const text = !count ? 'Diese Woche noch nicht geübt. Los geht’s!'
    : `Diese Woche an ${count} ${count === 1 ? 'Tag' : 'Tagen'} geübt · ${runs} ${runs === 1 ? 'Durchgang' : 'Durchgänge'}`;
  const week = el('div', 'week');
  week.setAttribute('aria-hidden', 'true'); // the text says it too
  week.append(...days.map((practiced, i) =>
    el('span', `${practiced ? 'done' : ''} ${i === today ? 'today' : ''}`.trim(), WEEKDAYS[i])));
  const words = el('div');
  words.append(el('h2', '', `Hallo ${profile.name}!`), el('p', 'hint', text));
  container.replaceChildren(words, week);
}

// items: [{ piece, stats, learn }]  (stats is null if never practiced, learn
// without a started learning plan)
export function renderLibrary(container, items, { onOpen, onDelete, onDifficulty }) {
  if (!items.length) {
    container.replaceChildren(el('p', 'empty', 'Noch keine Stücke. Importiere eine MusicXML-Datei unter „⚙ Einstellungen“.'));
    return;
  }

  // One column per difficulty (always all three, so they stay in place), plus
  // a full-width row for pieces still being rated. In each column, pieces not
  // played for the longest time come first: just practiced ones move to the
  // bottom, so the others get their turn.
  const groups = [[undefined, 'Wird eingestuft …'], ...DIFFICULTIES.map((d) => [d, DIFFICULTY_LABEL[d]])];
  const lastPlayed = (item) => item.stats?.lastPracticed ?? 0;
  const recent = items.filter((i) => i.stats).sort((a, b) => lastPlayed(b) - lastPlayed(a)).slice(0, RECENT_COUNT);
  const resume = el('section', 'library-section resume');
  resume.append(el('h3', 'library-section-title', 'Weiter üben'), el('div', 'library-cards'));
  resume.lastChild.append(...recent.map((item) => card(item, { onOpen })));
  container.replaceChildren(...(recent.length ? [resume] : []), ...groups.flatMap(([difficulty, label]) => {
    const group = items
      .filter((i) => i.piece.difficulty === difficulty)
      .sort((a, b) => lastPlayed(a) - lastPlayed(b)); // stable: unplayed keep their order
    if (!group.length && !difficulty) return [];
    const section = el('section', `library-section ${difficulty ?? 'unrated'}`);
    section.append(el('h3', 'library-section-title', label), el('div', 'library-cards'));
    section.lastChild.append(...group.map((item) => card(item, { onOpen, onDelete, onDifficulty })));
    if (!group.length) section.lastChild.append(el('p', 'hint', 'Noch keine Stücke.'));
    return [section];
  }));
}

// The melody's outline (see contour.js) as a soft line across the card.
function contourLine(points) {
  const svg = (tag, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const at = points.map(([x, y]) => [x, 96 - y * 0.92]); // room for the line's width
  const line = at.slice(1).reduce((path, [x, y], i) => {
    const middle = (at[i][0] + x) / 2;
    return `${path} C${middle} ${at[i][1]} ${middle} ${y} ${x} ${y}`;
  }, `M${at[0].join(' ')}`);
  const box = svg('svg', { class: 'contour', viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  box.append(
    svg('path', { class: 'contour-area', d: `${line} V100 H0 Z` }),
    svg('path', { class: 'contour-line', d: line, 'vector-effect': 'non-scaling-stroke' }),
  );
  return box;
}

// Without onDelete ("Weiter üben") it's a short card with no menu.
function card({ piece, stats, learn }, { onOpen, onDelete, onDifficulty }) {
  const node = el('div', 'piece-card');
  node.tabIndex = 0;
  node.addEventListener('click', () => onOpen(piece.id));
  node.addEventListener('keydown', (e) => e.key === 'Enter' && e.target === node && onOpen(piece.id));

  const body = el('div', 'card-body');
  if (piece.contour?.points.length) node.append(contourLine(piece.contour.points));
  node.append(body);

  body.append(el('h3', '', piece.title));
  if (piece.composer && onDelete) body.append(el('div', 'composer', piece.composer));
  const count = stars(stats?.bestAccuracy);
  const starsEl = el('div', `stars s${count}`, starText(count));
  starsEl.title = 'Sterne fürs ganze Stück mit beiden Händen: ab 70 %, 85 % und 95 %';

  if (stats?.troubleMeasures.length && onDelete) {
    body.append(el('div', 'trouble', `Üben: Takt ${stats.troubleMeasures.join(', ')}`));
  }

  const meta = el('div', 'meta');
  meta.append(starsEl);
  const stat = (label, value) => {
    const span = el('span', '', `${label} `);
    span.append(el('b', '', value));
    meta.append(span);
  };
  if (stats) {
    stat('Zuletzt', relativeDay(stats.lastPracticed));
    stat('Durchgänge', String(stats.runs));
    if (stats.bestAccuracy !== null) stat('Bestes', `${Math.round(stats.bestAccuracy * 100)} %`);
  } else {
    meta.append(el('span', '', 'Noch nicht geübt'));
  }
  if (learn) {
    const percent = Math.round(learn.progress * 100);
    const span = el('span', 'learned');
    const ring = el('span', 'ring');
    ring.style.setProperty('--percent', percent);
    const hand = { left: ' (links)', right: ' (rechts)' }[learn.hands] ?? '';
    span.append(ring, `Gelernt${hand} `, el('b', '', `${percent} %`));
    span.title = 'Fortschritt im Lernplan';
    meta.append(span);
  }
  body.append(meta);

  if (onDelete) addMenu(node, piece, { onDelete, onDifficulty });
  return node;
}

// The "⋯" menu: rarely needed things, so they aren't tapped by accident.
function addMenu(node, piece, { onDelete, onDifficulty }) {
  const open = el('button', 'menu-open icon-button', '⋯');
  open.type = 'button';
  open.setAttribute('aria-label', `Optionen für ${piece.title}`);
  open.setAttribute('aria-haspopup', 'true');
  const menu = el('div', 'popover card-menu');
  menu.hidden = true;
  open.addEventListener('click', (e) => {
    e.stopPropagation();
    const show = menu.hidden;
    closeMenus();
    menu.hidden = !show;
    if (show) menu.scrollIntoView({ block: 'nearest' });
  });
  menu.addEventListener('click', (e) => e.stopPropagation());

  const levels = el('div', 'segmented');
  for (const d of DIFFICULTIES) {
    const button = el('button', d === piece.difficulty ? 'active' : '', DIFFICULTY_LABEL[d]);
    button.type = 'button';
    button.addEventListener('click', () => onDifficulty(piece, d));
    levels.append(button);
  }

  // Two taps to delete (confirm() dialogs don't work in some iOS in-app browsers).
  const del = el('button', 'button danger', 'Stück löschen');
  del.type = 'button';
  del.addEventListener('click', () => {
    if (del.classList.contains('confirm')) {
      onDelete(piece);
      return;
    }
    del.classList.add('confirm');
    del.textContent = 'Wirklich löschen?';
    setTimeout(() => {
      del.classList.remove('confirm');
      del.textContent = 'Stück löschen';
    }, 3000);
  });

  menu.append(el('span', 'hint', 'Schwierigkeit'), levels, del);
  node.append(open, menu);
}

function closeMenus() {
  for (const menu of document.querySelectorAll('.card-menu')) menu.hidden = true;
}
document.addEventListener('click', closeMenus);
