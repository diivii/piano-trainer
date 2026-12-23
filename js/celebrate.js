// Small rewards after a run: confetti, counting numbers, the profile's mascot,
// and a big show for a new level. Only transform and opacity are animated (cheap
// on the iPad; the show uses canvas), and nothing runs while playing: main.js
// calls clearConfetti() when a run ends or starts.

const COLORS = ['#ffd166', '#ff6b6b', '#4fa3ff', '#3fbf6f', '#c06be0', '#ff9f43'];
const PIECES = 70;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let confettiBox = null;

export function clearConfetti() {
  confettiBox?.remove();
  confettiBox = null;
}

// Falls for about two seconds. An open dialog covers the page, so pass it as
// parent to have the confetti in front of it.
export function confetti(parent = document.body) {
  if (reducedMotion() || confettiBox) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  confettiBox = box;
  parent.append(box);

  const { innerWidth: width, innerHeight: height } = window;
  const random = (min, max) => min + Math.random() * (max - min);
  for (let i = 0; i < PIECES; i++) {
    const bit = document.createElement('span');
    bit.style.background = COLORS[i % COLORS.length];
    bit.style.left = `${random(0, 100)}%`;
    box.append(bit);
    const drift = random(-0.12, 0.12) * width;
    const turn = random(-900, 900);
    bit.animate([
      { transform: 'translate(0, -20px) rotate(0deg)', opacity: 1 },
      { opacity: 1, offset: 0.75 },
      { transform: `translate(${drift}px, ${height * random(0.7, 1.05)}px) rotate(${turn}deg)`, opacity: 0 },
    ], { duration: random(1300, 2000), delay: random(0, 250), easing: 'cubic-bezier(0.2, 0.5, 0.6, 1)', fill: 'both' });
  }
  // A timer, not the animations' end: they stall when the dialog is closed early.
  setTimeout(() => confettiBox === box && clearConfetti(), 2400);
}

// ---- New level: confetti shot in from outside the screen, plus fireworks ----
// Hundreds of pieces, so drawn on two canvases instead of one element each:
// fireworks (on a darkened page) behind the card, confetti in front of it.

const SHOW_END = 5; // seconds until the page gets bright again; the last confetti falls a bit longer

// parent: the open dialog, if there is one (it covers the page).
export function levelUpShow(parent = document.body) {
  clearConfetti();
  if (reducedMotion()) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const size = height / 800; // speeds were tuned for an iPad in landscape
  const random = (min, max) => min + Math.random() * (max - min);
  const color = () => COLORS[Math.floor(Math.random() * COLORS.length)];

  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  const layer = (className) => {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1.5, window.devicePixelRatio || 1); // enough for confetti, cheaper to fill
    canvas.className = `show ${className}`;
    canvas.width = width * scale;
    canvas.height = height * scale;
    box.append(canvas);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    return ctx;
  };
  const back = layer(parent === document.body ? 'show-back night' : 'show-back');
  const front = layer('show-front');
  confettiBox = box;
  parent.append(box);

  let bits = [];
  let sparks = [];
  let rockets = [];

  // Confetti from a point outside the screen, flying towards `angle`.
  const shoot = (x, y, angle, count) => {
    for (let i = 0; i < count; i++) {
      const a = angle + random(-0.3, 0.3);
      const v = random(900, 2700) * size;
      bits.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        turn: random(0, 6), spin: random(-9, 9), flutter: random(0, 6),
        w: random(8, 13), h: random(11, 18), round: Math.random() < 0.25, color: color(), life: random(3.2, 4.6),
      });
    }
  };
  const left = (count) => shoot(-30, height * 0.95, -1.05, count);
  const right = (count) => shoot(width + 30, height * 0.95, -Math.PI + 1.05, count);
  const below = (count) => {
    shoot(width * 0.3, height + 30, -1.75, count);
    shoot(width * 0.7, height + 30, -Math.PI + 1.75, count);
  };

  const rocket = (x, y) => rockets.push({ from: x + random(-40, 40), to: x, top: y, t: 0, x, y: height, color: color() });
  const burst = ({ x, y, color: main }) => {
    const second = color();
    const ring = Math.random() < 0.4;
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * 2 * Math.PI;
      const v = (ring ? random(310, 350) : random(80, 390)) * size;
      const life = random(0.9, 1.6);
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, color: i % 3 ? main : second, width: 3.2, life, max: life });
    }
  };

  const plan = [
    [0, () => { left(70); right(70); }],
    [1.1, () => left(45)],
    [1.4, () => right(45)],
    [3, () => { left(60); right(60); below(35); }],
    // Around the card in the middle.
    ...[[0.18, 0.26], [0.82, 0.2], [0.5, 0.12], [0.12, 0.45], [0.88, 0.42], [0.3, 0.14], [0.7, 0.16], [0.16, 0.22], [0.84, 0.26]]
      .map(([x, y], i) => [0.4 + i * 0.36, () => rocket(x * width, y * height)]),
    [SHOW_END, () => back.canvas.classList.add('out')],
  ].sort((a, b) => a[0] - b[0]);

  const move = (dt) => {
    const air = Math.exp(-2.1 * dt);
    for (const p of bits) {
      p.vx *= air;
      p.vy = p.vy * air + 650 * size * dt;
      p.flutter += dt * 6;
      p.x += (p.vx + Math.sin(p.flutter) * 32) * dt;
      p.y += p.vy * dt;
      p.turn += p.spin * dt;
      p.life -= dt;
    }
    const drag = Math.exp(-1.7 * dt);
    for (const p of sparks) {
      p.vx *= drag;
      p.vy = p.vy * drag + 110 * size * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    }
    for (const r of rockets) {
      r.t = Math.min(1, r.t + dt / 0.65);
      const up = 1 - (1 - r.t) ** 2;
      r.x = r.from + (r.to - r.from) * up;
      r.y = height + (r.top - height) * up;
      if (r.t < 1) sparks.push({ x: r.x, y: r.y, vx: random(-15, 15), vy: random(30, 90), color: '#ffd9a0', width: 2.2, life: 0.4, max: 0.4 });
      else burst(r);
    }
    rockets = rockets.filter((r) => r.t < 1);
    sparks = sparks.filter((p) => p.life > 0);
    bits = bits.filter((p) => p.life > 0 && (p.y < height + 40 || p.vy < 0));
  };

  const draw = () => {
    back.clearRect(0, 0, width, height);
    front.clearRect(0, 0, width, height);
    back.lineCap = 'round';
    for (const p of sparks) {
      back.globalAlpha = p.life / p.max;
      back.strokeStyle = p.color;
      back.lineWidth = p.width;
      back.beginPath();
      back.moveTo(p.x, p.y);
      back.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
      back.stroke();
    }
    for (const p of bits) {
      front.save();
      front.globalAlpha = Math.min(1, p.life * 1.6);
      front.fillStyle = p.color;
      front.translate(p.x, p.y);
      front.rotate(p.turn);
      front.scale(1, Math.cos(p.flutter)); // tumbles
      if (p.round) {
        front.beginPath();
        front.arc(0, 0, p.w / 2, 0, 2 * Math.PI);
        front.fill();
      } else {
        front.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      front.restore();
    }
  };

  let time = 0;
  let last = performance.now();
  const frame = (now) => {
    if (confettiBox !== box) return; // cleared: a run started, or the card is gone
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    time += dt;
    while (plan.length && plan[0][0] <= time) plan.shift()[1]();
    move(dt);
    draw();
    if (plan.length || bits.length || sparks.length || time < SHOW_END + 1) requestAnimationFrame(frame);
    else clearConfetti();
  };
  requestAnimationFrame(frame);
  // In case the browser slows the frames down: never leave the page dark.
  setTimeout(() => confettiBox === box && clearConfetti(), 10000);
}

// Counts the text node up from 0 to `to` percent.
export function countUp(textNode, to, ms = 700) {
  const show = (x) => (textNode.data = `${Math.round(x)}%`);
  if (reducedMotion()) return show(to);
  show(0);
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / ms));
    show(to * (1 - (1 - t) ** 3));
    if (t < 1 && textNode.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// How the mascot reacts to a run: [CSS class, what it says].
export function mascotMood(accuracy) {
  if (accuracy >= 0.95) return ['happy', 'Großartig!'];
  if (accuracy >= 0.85) return ['happy', 'Super gespielt!'];
  if (accuracy >= 0.7) return ['okay', 'Gut gemacht!'];
  return ['cheer', 'Dranbleiben, das wird!'];
}
