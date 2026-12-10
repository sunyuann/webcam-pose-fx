import { MOVES } from "./moves.js";

const ROTS = [-7, 6, -3];
const SIZES = [72, 104, 64];

// Three stickers just outside the body: one by each shoulder, then one a little lower.
export function flankSlots(box, count = 3) {
  const span = Math.max(box.right - box.left, 70);
  const gap = Math.max(130, span * 0.55);
  const head = box.top;
  const slots = [
    { x: box.left - gap, y: head - span * 0.02, dx: -14 },
    { x: box.right + gap, y: head + span * 0.08, dx: 14 },
    { x: box.left - gap * 0.72, y: head + span * 0.28, dx: -10 },
  ];
  return slots.slice(0, count);
}

function placeSticker(point, layer, size) {
  const w = layer.clientWidth || 640;
  const h = layer.clientHeight || 360;
  const half = size * 1.7;
  const x = Math.min(w - half, Math.max(half, point.x));
  const y = Math.min(h - size * 0.7, Math.max(size * 0.6, point.y));
  return { x, y, dx: point.dx ?? (x < w / 2 ? -14 : 14) };
}

export function createSfx() {
  let ctx = null;
  let muted = false;

  function ac() {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function pop(t, freq) {
    const audio = ac();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.7, t + 0.12);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.22, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.18);
  }

  return {
    resume() {
      try {
        ac();
      } catch {
        /* autoplay rules or no audio device */
      }
    },
    toggle() {
      muted = !muted;
      return muted;
    },
    huss(index = 0) {
      if (muted) return;
      let audio;
      try {
        audio = ac();
      } catch {
        return;
      }
      pop(audio.currentTime, [196, 164, 138][index % 3]);
    },
  };
}

export function playHuss(layer, points, sfx, beat = 0) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const words = MOVES.find((move) => move.id === "huss")?.words ?? ["HUSS!", "HUSS!", "HUSS!"];
  const index = ((beat % 3) + 3) % 3;
  const w = layer.clientWidth || 640;
  const h = layer.clientHeight || 360;
  const raw = points?.length
    ? points
    : flankSlots({ left: w * 0.38, right: w * 0.62, top: h * 0.28, bottom: h * 0.72 }, 3);
  const source = raw[index] || raw[raw.length - 1];
  const spot = placeSticker(source, layer, SIZES[index]);
  const el = document.createElement("b");
  el.className = "sticker";
  el.textContent = words[index] || "HUSS!";
  el.style.left = `${spot.x}px`;
  el.style.top = `${spot.y}px`;
  el.style.setProperty("--rot", `${ROTS[index]}deg`);
  el.style.setProperty("--dx", `${spot.dx}px`);
  el.style.setProperty("--delay", "0s");
  el.style.setProperty("--size", `${SIZES[index]}px`);
  layer.appendChild(el);
  sfx?.huss(index);
  setTimeout(() => el.remove(), reduce ? 700 : 900);
}
