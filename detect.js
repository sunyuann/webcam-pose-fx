// Live pose checks for a handful of moves a webcam can actually tell apart.
// Huss is the alternating fist pump: one hand up while the other is down,
// then they swap. Each swap is another HUSS, with no limit.

const ORDER = ["huss", "dab", "jump", "heart", "peace", "lockedin", "wave", "handsup"];

const HOLD_MS = {
  huss: 0,
  dab: 240,
  jump: 0,
  heart: 280,
  peace: 200,
  lockedin: 200,
  wave: 0,
  handsup: 320,
};

const COOLDOWN_MS = 1700;

export function countReversals(values, minDelta) {
  let reversals = 0;
  let dir = 0;
  let anchor = null;
  for (const value of values) {
    if (value == null || Number.isNaN(value)) continue;
    if (anchor == null) {
      anchor = value;
      continue;
    }
    const delta = value - anchor;
    if (Math.abs(delta) < minDelta) continue;
    const next = delta > 0 ? 1 : -1;
    if (dir !== 0 && next !== dir) reversals += 1;
    dir = next;
    anchor = value;
  }
  return reversals;
}

function span(values) {
  let min = Infinity;
  let max = -Infinity;
  let n = 0;
  for (const value of values) {
    if (value == null || Number.isNaN(value)) continue;
    n += 1;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (n < 2) return 0;
  return max - min;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function angle(a, b, c) {
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (mag < 1e-5) return 0;
  const cos = Math.min(1, Math.max(-1, (abx * cbx + aby * cby) / mag));
  return (Math.acos(cos) * 180) / Math.PI;
}

function correct(landmarks, aspect) {
  return landmarks.map((point) => ({
    x: point.x * aspect,
    y: point.y,
    visibility: point.visibility ?? point.presence ?? 1,
  }));
}

function bodyScale(lm) {
  const shoulder = dist(lm[11], lm[12]);
  let scale = shoulder;
  if (lm[23].visibility >= 0.35 && lm[24].visibility >= 0.35) {
    const midShoulder = { x: (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2 };
    const midHip = { x: (lm[23].x + lm[24].x) / 2, y: (lm[23].y + lm[24].y) / 2 };
    scale = Math.max(shoulder, dist(midShoulder, midHip) * 0.62);
  }
  return Math.max(scale, 0.05);
}

function needCount(strictness, hz = 30) {
  let count = 4;
  if (strictness <= 0.85) count = 3;
  if (strictness >= 1.15) count = 5;
  // A slow camera only catches the peaks, so two clear pumps are enough.
  if (hz < 14) count = Math.min(count, 3);
  if (hz < 8) count = Math.min(count, 2);
  return count;
}

function rateHz(hist, now) {
  const start = now - 1000;
  let n = 0;
  let first = null;
  let last = null;
  for (const sample of hist) {
    if (sample.t < start) continue;
    n += 1;
    if (first == null) first = sample.t;
    last = sample.t;
  }
  if (n < 3 || last === first) return 30;
  return ((n - 1) * 1000) / (last - first);
}

function dabSide(lm, bent, ext, scale) {
  const nose = lm[0];
  const bS = lm[bent.s];
  const bE = lm[bent.e];
  const bW = lm[bent.w];
  const eS = lm[ext.s];
  const eE = lm[ext.e];
  const eW = lm[ext.w];
  if ([bE, bW, eE, eW, nose].some((point) => point.visibility < 0.35)) {
    return { score: 0, bits: [] };
  }
  const center = (lm[11].x + lm[12].x) / 2;
  const bits = [
    angle(bS, bE, bW) < 115,
    angle(eS, eE, eW) > 145,
    dist(bE, nose) < scale * 1.25 && bE.y < bS.y + scale * 0.25,
    dist(eW, eS) > scale * 1.05,
    Math.abs(eW.x - center) > Math.abs(bW.x - center) + scale * 0.12,
    dist(nose, bE) + scale * 0.02 < dist(nose, eE),
    bE.y < nose.y + scale * 0.85,
  ];
  return { score: bits.filter(Boolean).length / bits.length, bits };
}

function bestDab(lm, scale) {
  const left = dabSide(lm, { s: 11, e: 13, w: 15 }, { s: 12, e: 14, w: 16 }, scale);
  const right = dabSide(lm, { s: 12, e: 14, w: 16 }, { s: 11, e: 13, w: 15 }, scale);
  return left.score >= right.score ? left : right;
}

function heartPose(lm, scale, still) {
  const lw = lm[15];
  const rw = lm[16];
  const le = lm[13];
  const re = lm[14];
  if ([lw, rw, le, re].some((point) => point.visibility < 0.35)) {
    return { ok: false, progress: 0 };
  }
  const close = dist(lw, rw) < scale * 0.8;
  const elbowsOut = dist(le, re) > dist(lw, rw) + scale * 0.18;
  const top = Math.min(lm[11].y, lm[12].y) - scale * 0.08;
  const hips = lm[23].visibility >= 0.35 && lm[24].visibility >= 0.35;
  const bottom = hips ? (lm[23].y + lm[24].y) / 2 + scale * 0.1 : top + scale * 1.8;
  const midY = (lw.y + rw.y) / 2;
  const bits = [close, elbowsOut, midY > top && midY < bottom, still];
  return { ok: bits.every(Boolean), progress: bits.filter(Boolean).length / bits.length };
}

function handsFormHeart(hands, aspect) {
  if (!hands || hands.length < 2) return false;
  const a = hands[0];
  const b = hands[1];
  if (!a?.[8] || !b?.[8] || !a?.[4] || !b?.[4] || !a?.[0] || !a?.[9]) return false;
  const ax = aspect > 0.2 ? aspect : 1;
  const p = (point) => ({ x: point.x * ax, y: point.y });
  const palm = Math.max(dist(p(a[0]), p(a[9])), 0.03);
  const thumbs = dist(p(a[4]), p(b[4]));
  const indexes = dist(p(a[8]), p(b[8]));
  const up = p(a[8]).y < p(a[4]).y - palm * 0.15 && p(b[8]).y < p(b[4]).y - palm * 0.15;
  return thumbs < palm * 1.25 && indexes < palm * 1.25 && up;
}

export function readHands(result, aspect = 1) {
  const out = { victory: 0, thumb: 0, heartShape: false };
  if (!result) return out;
  for (const categories of result.gestures ?? []) {
    for (const category of categories ?? []) {
      const name = category.categoryName || category.category_name;
      const score = category.score ?? 0;
      if (name === "Victory") out.victory = Math.max(out.victory, score);
      if (name === "Thumb_Up") out.thumb = Math.max(out.thumb, score);
    }
  }
  out.heartShape = handsFormHeart(result.landmarks, aspect);
  return out;
}

function windowValues(hist, now, ms, key) {
  const start = now - ms;
  const values = [];
  for (const sample of hist) {
    if (sample.t >= start) values.push(sample[key]);
  }
  return values;
}

function atOrBefore(hist, t) {
  let best = null;
  for (const sample of hist) {
    if (sample.t <= t) best = sample;
    else break;
  }
  return best;
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

export function createDetector() {
  const hist = [];
  const since = Object.create(null);
  const latched = Object.create(null);
  const cool = Object.create(null);
  const sticky = { huss: false, wave: false };
  let misses = 0;
  let hussDir = 0;
  let hussBeats = 0;
  let hussLast = 0;
  let hussRecentUntil = 0;
  let smoothL = null;
  let smoothR = null;
  let smoothAt = 0;

  function ready(id, on, now, strictness) {
    if (!on) {
      since[id] = null;
      latched[id] = false;
      return false;
    }
    if (since[id] == null) since[id] = now;
    if (latched[id]) return false;
    if (now < (cool[id] || 0)) return false;
    if (now - since[id] < HOLD_MS[id] * strictness) return false;
    return true;
  }

  function clearHold() {
    hist.length = 0;
    for (const id of ORDER) {
      since[id] = null;
      latched[id] = false;
    }
    sticky.huss = false;
    sticky.wave = false;
    hussDir = 0;
    hussBeats = 0;
    hussLast = 0;
    hussRecentUntil = 0;
    smoothL = null;
    smoothR = null;
    smoothAt = 0;
  }

  // Wrist plus elbow. The wrist alone jumps around during a fast swap.
  function armY(lm, wrist, elbow) {
    const w = lm[wrist];
    const e = lm[elbow];
    const wv = w?.visibility ?? 0;
    const ev = e?.visibility ?? 0;
    if (wv >= 0.2 && ev >= 0.2) return w.y * 0.72 + e.y * 0.28;
    if (wv >= 0.1) return w.y;
    if (ev >= 0.1) return e.y;
    return null;
  }

  function rememberArms(lm, now) {
    const rawL = armY(lm, 15, 13);
    const rawR = armY(lm, 16, 14);
    if (rawL == null || rawR == null) {
      if (now - smoothAt > 240) {
        smoothL = null;
        smoothR = null;
      }
      return;
    }
    smoothL = smoothL == null ? rawL : smoothL * 0.3 + rawL * 0.7;
    smoothR = smoothR == null ? rawR : smoothR * 0.3 + rawR * 0.7;
    smoothAt = now;
  }

  function armThen(now, wantAge) {
    let best = null;
    let bestDist = Infinity;
    const maxAge = wantAge + 100;
    for (let i = hist.length - 2; i >= 0; i--) {
      const sample = hist[i];
      const age = now - sample.t;
      if (age < 60) continue;
      if (age > maxAge) break;
      if (sample.ayL == null || sample.ayR == null) continue;
      const dist = Math.abs(age - wantAge);
      if (dist < bestDist) {
        bestDist = dist;
        best = sample;
      }
    }
    return best;
  }

  // One HUSS each time the hands swap: one forearm up, the other down.
  // A short window catches a snap. A longer one catches a slower raise.
  // It keeps going for as long as the swaps do.
  function hussBeat(scale, now, strictness) {
    const cur = hist[hist.length - 1];
    if (!cur || cur.ayL == null || cur.ayR == null) {
      if (!hussLast || now - hussLast > 700) hussDir = 0;
      return null;
    }
    const minAmp = Math.min(0.04, Math.max(0.026, scale * 0.04)) * strictness;
    let dL = 0;
    let dR = 0;
    let found = false;
    for (const age of [130, 260, 420]) {
      const prev = armThen(now, age);
      if (!prev) continue;
      const left = cur.ayL - prev.ayL;
      const right = cur.ayR - prev.ayR;
      if (left * right < 0 && Math.abs(left) >= minAmp && Math.abs(right) >= minAmp) {
        dL = left;
        dR = right;
        found = true;
        break;
      }
    }
    if (!found) return null;
    const sign = dL > 0 ? 1 : -1;
    if (sign === hussDir) return null;
    hussDir = sign;
    if (now - hussLast > 900) hussBeats = 0;
    const beat = hussBeats % 3;
    hussBeats += 1;
    hussLast = now;
    hussRecentUntil = now + 700;
    return beat;
  }

  return {
    update(landmarks, hands, now, options) {
      const aspect = options?.aspect > 0.2 ? options.aspect : 1;
      const strictness = Math.min(1.6, Math.max(0.6, options?.strictness || 1));
      const progress = {
        huss: 0,
        dab: 0,
        jump: 0,
        heart: 0,
        peace: 0,
        lockedin: 0,
        wave: 0,
        handsup: 0,
      };
      const blank = (person) => ({
        trigger: null,
        progress,
        closest: null,
        debug: { person, scale: 0, yL: 0, yR: 0, xL: 0, xR: 0, knee: 0, dab: 0, bits: "" },
      });

      const present =
        landmarks &&
        landmarks.length >= 29 &&
        (landmarks[0].visibility ?? landmarks[0].presence ?? 1) >= 0.45 &&
        (landmarks[11].visibility ?? landmarks[11].presence ?? 1) >= 0.45 &&
        (landmarks[12].visibility ?? landmarks[12].presence ?? 1) >= 0.45;

      if (!present) {
        misses += 1;
        if (misses > 8) clearHold();
        return blank(false);
      }
      misses = 0;

      const lm = correct(landmarks, aspect);
      const scale = bodyScale(lm);
      const seen = (point) => point.visibility >= 0.35;
      const hips = lm[23].visibility >= 0.35 && lm[24].visibility >= 0.35;
      const knees = hips && seen(lm[25]) && seen(lm[26]);
      rememberArms(lm, now);
      hist.push({
        t: now,
        lwx: seen(lm[15]) ? lm[15].x : null,
        lwy: seen(lm[15]) ? lm[15].y : null,
        rwx: seen(lm[16]) ? lm[16].x : null,
        rwy: seen(lm[16]) ? lm[16].y : null,
        ayL: smoothL,
        ayR: smoothR,
        knee: knees ? lm[25].y - lm[26].y : null,
        sy: (lm[11].y + lm[12].y) / 2,
        lsy: lm[11].y,
        rsy: lm[12].y,
        hy: hips ? (lm[23].y + lm[24].y) / 2 : null,
        scale,
      });
      const cut = now - 1500;
      while (hist.length && hist[0].t < cut) hist.shift();

      const hussMs = 1100;
      const minY = scale * 0.12 * strictness;
      const minX = scale * 0.32 * strictness;
      const minK = scale * 0.22 * strictness;
      const lwy = windowValues(hist, now, hussMs, "lwy");
      const rwy = windowValues(hist, now, hussMs, "rwy");
      const yL = countReversals(lwy, minY);
      const yR = countReversals(rwy, minY);
      const xL = countReversals(windowValues(hist, now, hussMs, "lwx"), minX);
      const xR = countReversals(windowValues(hist, now, hussMs, "rwx"), minX);
      const knee = countReversals(windowValues(hist, now, hussMs, "knee"), minK);
      const count = needCount(strictness, rateHz(hist, now));
      const beat = hussBeat(scale, now, strictness);
      sticky.huss = now < hussRecentUntil;

      const dab = bestDab(lm, scale);
      const dabNeed = strictness >= 1.15 ? 0.99 : 0.85;

      const sample = hist[hist.length - 1];
      const old = atOrBefore(hist, now - 160);
      let jumpRise = 0;
      let jumpOk = false;
      const jumpThresh = scale * 0.22 * strictness;
      if (old && hips && old.hy != null && sample.hy != null && now - old.t >= 120) {
        const shoulderRise = old.sy - sample.sy;
        const hipRise = old.hy - sample.hy;
        const leftRise = old.lsy - sample.lsy;
        const rightRise = old.rsy - sample.rsy;
        jumpRise = Math.min(shoulderRise, hipRise);
        const balanced = Math.abs(leftRise - rightRise) < scale * 0.28;
        const stableSize = sample.scale < old.scale * 1.22;
        jumpOk =
          jumpRise > jumpThresh &&
          balanced &&
          stableSize &&
          leftRise > 0 &&
          rightRise > 0 &&
          yL < 3 &&
          yR < 3 &&
          knee < 3;
      }

      const calmLimit = scale * 0.22 * strictness;
      const calm =
        span(windowValues(hist, now, 240, "lwx")) < calmLimit &&
        span(windowValues(hist, now, 240, "lwy")) < calmLimit &&
        span(windowValues(hist, now, 240, "rwx")) < calmLimit &&
        span(windowValues(hist, now, 240, "rwy")) < calmLimit;
      const stillHeart =
        span(windowValues(hist, now, 240, "lwx")) < minX * 0.85 &&
        span(windowValues(hist, now, 240, "lwy")) < minY * 1.4 &&
        span(windowValues(hist, now, 240, "rwx")) < minX * 0.85 &&
        span(windowValues(hist, now, 240, "rwy")) < minY * 1.4;
      const heart = heartPose(lm, scale, stillHeart);
      const heartShape = !!hands?.heartShape;

      const line = lm[0].y - scale * 0.08;
      const armsUp = seen(lm[15]) && seen(lm[16]) && lm[15].y < line && lm[16].y < line;

      const quietL =
        span(windowValues(hist, now, 900, "lwx")) < minX &&
        span(windowValues(hist, now, 900, "lwy")) < minY;
      const quietR =
        span(windowValues(hist, now, 900, "rwx")) < minX &&
        span(windowValues(hist, now, 900, "rwy")) < minY;
      const raisedL = seen(lm[15]) && seen(lm[13]) && lm[15].y < lm[13].y;
      const raisedR = seen(lm[16]) && seen(lm[14]) && lm[16].y < lm[14].y;
      const waveL = raisedL && xL >= count && xL > yL + 1 && quietR;
      const waveR = raisedR && xR >= count && xR > yR + 1 && quietL;
      if (waveL || waveR) sticky.wave = true;
      else if (xL < 2 && xR < 2) sticky.wave = false;

      const victory = hands?.victory ?? 0;
      const thumb = hands?.thumb ?? 0;

      progress.huss = beat == null ? 0 : 1;
      progress.dab = dab.score;
      progress.jump = hips ? Math.max(0, Math.min(1, jumpRise / jumpThresh)) : 0;
      progress.heart = heartShape ? 1 : heart.progress;
      progress.peace = heartShape ? 0 : Math.min(1, victory);
      progress.lockedin = sticky.huss ? 0 : Math.min(1, thumb);
      let waveP = 0;
      if (quietR && raisedL) waveP = Math.max(waveP, xL / count);
      if (quietL && raisedR) waveP = Math.max(waveP, xR / count);
      progress.wave = Math.min(1, waveP);
      if (armsUp) {
        const overL = (line - lm[15].y) / (scale * 0.45);
        const overR = (line - lm[16].y) / (scale * 0.45);
        progress.handsup = Math.max(0, Math.min(1, Math.min(overL, overR)));
      }

      const active = {
        huss: beat != null,
        dab: dab.score >= dabNeed,
        jump: jumpOk,
        heart: heartShape || heart.ok,
        peace: victory >= 0.62 && !heartShape,
        lockedin: thumb >= 0.62 && !sticky.huss && yL < 2 && yR < 2,
        wave: sticky.wave,
        handsup: armsUp && calm,
      };

      let suppress = false;
      let winner = null;
      for (const id of ORDER) {
        const on = active[id] && !suppress;
        if (ready(id, on, now, strictness) && !winner) winner = id;
        if (active[id]) suppress = true;
      }
      if (winner) {
        latched[winner] = true;
        cool[winner] = now + (winner === "huss" ? 0 : COOLDOWN_MS);
      }

      let closest = null;
      let closestP = 0.55;
      for (const id of ORDER) {
        if (latched[id]) continue;
        if (progress[id] >= closestP) {
          closest = id;
          closestP = progress[id];
        }
      }

      return {
        trigger: winner,
        hussBeat: winner === "huss" ? beat : null,
        progress,
        closest,
        debug: {
          person: true,
          scale: round(scale),
          yL,
          yR,
          xL,
          xR,
          knee,
          dab: round(dab.score),
          bits: (dab.bits || []).map((bit) => (bit ? "1" : "0")).join(""),
          jump: round(progress.jump),
        },
      };
    },
  };
}
