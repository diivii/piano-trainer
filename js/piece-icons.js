// A symbol and a color for each piece, so it can be recognized without reading.
// Picked by words in the title; other pieces get a music symbol and a color
// that always stays the same for that piece. Only emoji from before 2020, so
// older iPads have them.

// [words in the title, symbol, hue]. The first match wins.
const ICONS = [
  [/lamm|lamb/i, '🐑', 95],
  [/funkel|twinkle|stern|star/i, '⭐', 45],
  [/bruder jakob|fr[eè]re jacques|glocke|bell tower/i, '🔔', 40],
  [/mondschein|moonlight|clair de lune/i, '🌕', 230],
  [/au clair de la lune|\bmond\b|\bmoon\b/i, '🌙', 245],
  [/jingle|schlitten/i, '🛷', 0],
  [/stille nacht|silent night|weihnacht|christmas|tannenbaum/i, '🎄', 140],
  [/freude|joy/i, '😊', 50],
  [/entchen|\bente|duck/i, '🦆', 195],
  [/hänschen/i, '🎒', 25],
  [/birthday|geburtstag/i, '🎂', 330],
  [/kanon|canon/i, '🎻', 20],
  [/saints/i, '🎺', 42],
  [/gymnop[ée]die/i, '🏛️', 210],
  [/bergkönig|mountain king/i, '🏔️', 265],
  [/wiegenlied|lullaby|guten abend/i, '😴', 235],
  [/neuen welt|new world/i, '⛵', 200],
  [/morgen|morning/i, '🌅', 22],
  [/nachtmusik/i, '🌃', 250],
  [/elise/i, '💌', 345],
  [/landmann|farmer/i, '🌾', 60],
  [/menuett|minuet/i, '💃', 320],
  [/walzer|waltz|\bvalse/i, '🩰', 310],
  [/musette/i, '🍃', 110],
  [/gnossienne/i, '🏺', 15],
  [/arabesque/i, '🌀', 175],
  [/pr[äé]lud/i, '🌊', 205],
  [/sonat/i, '🎩', 280],
  [/melodie|melody/i, '🐦', 185],
  [/katze|\bcat\b/i, '🐱', 30],
  [/regen|\brain/i, '🌧️', 210],
  [/schnee|snow|winter/i, '❄️', 200],
  [/frühling|spring|blume|flower/i, '🌸', 335],
  [/sommer|summer|sonne|\bsun\b/i, '☀️', 45],
  [/liebe|\blove/i, '❤️', 350],
  [/traum|träum|dream/i, '💭', 260],
  [/marsch|march/i, '🥁', 10],
];
const OTHER = ['🎵', '🎶', '🎼', '🎹'];

export function pieceIcon({ title = '', id = '' }) {
  const match = ICONS.find(([words]) => words.test(title));
  if (match) return { symbol: match[1], hue: match[2] };
  let hash = 0;
  for (const c of title || id) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
  return { symbol: OTHER[hash % OTHER.length], hue: (hash >>> 4) % 360 };
}
