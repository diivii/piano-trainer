// Small rewards after a run: confetti, counting numbers, the profile's mascot.
// Only transform and opacity are animated (cheap on the iPad), and nothing runs
// while playing: main.js calls clearConfetti() when a run starts.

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
