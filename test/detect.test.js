import { countReversals, createDetector, readHands } from "../detect.js";
import { flankSlots } from "../effects.js";

let failed = 0;

function assert(cond, msg, extra) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", msg, extra ?? "");
  } else {
    console.log("ok", msg);
  }
}

function base() {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
  lm[0] = { x: 0.5, y: 0.22, visibility: 1 };
  lm[11] = { x: 0.4, y: 0.36, visibility: 1 };
  lm[12] = { x: 0.6, y: 0.36, visibility: 1 };
  lm[13] = { x: 0.36, y: 0.52, visibility: 1 };
  lm[14] = { x: 0.64, y: 0.52, visibility: 1 };
  lm[15] = { x: 0.38, y: 0.68, visibility: 1 };
  lm[16] = { x: 0.62, y: 0.68, visibility: 1 };
  lm[23] = { x: 0.43, y: 0.66, visibility: 1 };
  lm[24] = { x: 0.57, y: 0.66, visibility: 1 };
  lm[25] = { x: 0.44, y: 0.82, visibility: 1 };
  lm[26] = { x: 0.56, y: 0.82, visibility: 1 };
  lm[27] = { x: 0.44, y: 0.95, visibility: 1 };
  lm[28] = { x: 0.56, y: 0.95, visibility: 1 };
  return lm;
}

const NONE = { victory: 0, thumb: 0, heartShape: false };

function run(det, steps) {
  const hits = [];
  let last = null;
  for (const step of steps) {
    last = det.update(step.lm(), step.hands ?? NONE, step.t, {
      aspect: step.aspect ?? 1,
      strictness: 1,
    });
    if (last.trigger) hits.push({ t: step.t, id: last.trigger });
  }
  return { hits, last };
}

function frames(ms, dt, pose, extra = {}) {
  const steps = [];
  for (let t = 0; t <= ms; t += dt) steps.push({ t, lm: () => pose(t), ...extra });
  return steps;
}

const sine = [];
for (let i = 0; i <= 30; i += 1) sine.push(Math.sin((i / 30) * Math.PI * 2 * 3));
const reversals = countReversals(sine, 0.4);
assert(reversals >= 4 && reversals <= 8, `sine reversals ${reversals}`);
assert(countReversals([0, 1, 2, 3], 0.2) === 0, "one direction is not a reversal");
assert(countReversals([0, 0.01, -0.01, 0], 0.05) === 0, "jitter is ignored");

const victory = readHands({
  gestures: [[{ categoryName: "Victory", score: 0.91 }, { categoryName: "Thumb_Up", score: 0.2 }]],
  landmarks: [],
});
assert(victory.victory === 0.91 && victory.thumb === 0.2 && victory.heartShape === false, "reads a peace sign");

function fakeHand(map) {
  const pts = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
  for (const [key, point] of Object.entries(map)) pts[Number(key)] = point;
  return pts;
}
const heartHands = readHands({
  gestures: [],
  landmarks: [
    fakeHand({ 0: { x: 0.42, y: 0.62 }, 4: { x: 0.48, y: 0.5 }, 8: { x: 0.49, y: 0.38 }, 9: { x: 0.42, y: 0.5 } }),
    fakeHand({ 0: { x: 0.58, y: 0.62 }, 4: { x: 0.52, y: 0.5 }, 8: { x: 0.51, y: 0.38 }, 9: { x: 0.58, y: 0.5 } }),
  ],
});
assert(heartHands.heartShape === true, "two hands make a heart");
const apart = readHands({
  gestures: [],
  landmarks: [
    fakeHand({ 0: { x: 0.2, y: 0.6 }, 4: { x: 0.2, y: 0.5 }, 8: { x: 0.2, y: 0.4 }, 9: { x: 0.2, y: 0.5 } }),
    fakeHand({ 0: { x: 0.8, y: 0.6 }, 4: { x: 0.8, y: 0.5 }, 8: { x: 0.8, y: 0.4 }, 9: { x: 0.8, y: 0.5 } }),
  ],
});
assert(apart.heartShape === false, "hands far apart are not a heart");

{
  const { hits } = run(createDetector(), frames(1500, 50, () => base()));
  assert(hits.length === 0, "standing still fires nothing", JSON.stringify(hits));
}

function pumpPose(t) {
  const lm = base();
  const y = 0.52 + Math.sin((t / 1000) * Math.PI * 2 * 3.4) * 0.09;
  lm[13] = { x: 0.32, y: 0.5, visibility: 1 };
  lm[14] = { x: 0.68, y: 0.5, visibility: 1 };
  lm[15] = { x: 0.42, y, visibility: 1 };
  lm[16] = { x: 0.58, y: y + 0.01, visibility: 1 };
  return lm;
}

function altPose(t) {
  const lm = base();
  const s = Math.sin((t / 1000) * Math.PI * 2 * 3.2);
  lm[15] = { x: 0.4, y: 0.55 + s * 0.11, visibility: 1 };
  lm[16] = { x: 0.6, y: 0.55 - s * 0.11, visibility: 1 };
  return lm;
}

{
  const { hits, last } = run(createDetector(), frames(1400, 33, altPose));
  assert(hits.length >= 6 && hits.every((hit) => hit.id === "huss"), "each hand swap is another huss", JSON.stringify({ hits, debug: last.debug }));
  assert(hits[0].t < 200, "the first huss shows on the first swap", JSON.stringify(hits[0]));
}

{
  const { hits } = run(createDetector(), frames(1400, 33, pumpPose));
  assert(!hits.some((hit) => hit.id === "huss"), "both hands moving the same way is not huss", JSON.stringify(hits));
}

function smallSwap(t) {
  const lm = base();
  const s = Math.sin((t / 1000) * Math.PI * 2 * 2.2) * 0.05;
  lm[13] = { ...lm[13], y: lm[13].y + s };
  lm[14] = { ...lm[14], y: lm[14].y - s };
  lm[15] = { ...lm[15], y: lm[15].y + s };
  lm[16] = { ...lm[16], y: lm[16].y - s };
  return lm;
}

{
  const { hits } = run(createDetector(), frames(1600, 33, smallSwap, { aspect: 16 / 9 }));
  assert(hits.some((hit) => hit.id === "huss"), "a smaller hand swap still counts", JSON.stringify(hits));
}

function oppJitter(t) {
  const lm = base();
  const j = Math.sin((t / 1000) * Math.PI * 2 * 5) * 0.01;
  lm[15] = { ...lm[15], y: lm[15].y + j };
  lm[16] = { ...lm[16], y: lm[16].y - j };
  return lm;
}

{
  const { hits } = run(createDetector(), frames(1600, 33, oppJitter, { aspect: 16 / 9 }));
  assert(!hits.some((hit) => hit.id === "huss"), "tiny opposite jitter is not huss", JSON.stringify(hits));
}

function rightHandOnly(t) {
  const lm = base();
  const y = 0.52 + Math.sin((t / 1000) * Math.PI * 2 * 3.4) * 0.14;
  lm[14] = { x: 0.68, y: 0.5, visibility: 1 };
  lm[16] = { x: 0.58, y, visibility: 1 };
  return lm;
}

{
  const { hits } = run(createDetector(), frames(1400, 33, rightHandOnly));
  assert(hits.length === 0, "one hand pumping is not huss", JSON.stringify(hits));
}

function jitterPose(t) {
  const lm = base();
  const j = Math.sin((t / 1000) * Math.PI * 2 * 4) * 0.012;
  lm[15] = { ...lm[15], y: lm[15].y + j };
  lm[16] = { ...lm[16], y: lm[16].y + j };
  return lm;
}

{
  const { hits } = run(createDetector(), frames(1600, 33, jitterPose));
  assert(hits.length === 0, "tiny motion is not huss", JSON.stringify(hits));
}

function swayPose(t) {
  const lm = base();
  const y = Math.sin((t / 1000) * Math.PI * 2 * 1.4) * 0.1;
  for (const index of [0, 11, 12, 13, 14, 15, 16, 23, 24]) {
    lm[index] = { ...lm[index], y: lm[index].y + y };
  }
  return lm;
}

{
  const { hits } = run(createDetector(), frames(1600, 33, swayPose, { aspect: 16 / 9 }));
  assert(!hits.some((hit) => hit.id === "huss"), "the whole body bobbing is not huss", JSON.stringify(hits));
}

function altWithBounce(t) {
  const lm = altPose(t);
  const y = Math.sin((t / 1000) * Math.PI * 2 * 3.2) * 0.03;
  lm[11] = { ...lm[11], y: lm[11].y + y };
  lm[12] = { ...lm[12], y: lm[12].y + y };
  return lm;
}

{
  const { hits } = run(createDetector(), frames(1400, 33, altWithBounce, { aspect: 16 / 9 }));
  assert(hits.some((hit) => hit.id === "huss"), "a swap still counts when the shoulders bounce", JSON.stringify(hits));
}

{
  const { hits, last } = run(createDetector(), frames(1800, 200, altPose));
  assert(hits.some((hit) => hit.id === "huss"), "a slow camera still catches huss", JSON.stringify(last.debug));
}

{
  const { hits } = run(createDetector(), frames(1800, 200, () => base()));
  assert(hits.length === 0, "a slow still frame stays quiet", JSON.stringify(hits));
}

{
  const { hits, last } = run(createDetector(), frames(1400, 33, altPose, { aspect: 16 / 9 }));
  assert(hits.some((hit) => hit.id === "huss"), "huss still lands on a widescreen camera", JSON.stringify(last.debug));
}

function runPose(t) {
  const lm = base();
  const s = Math.sin((t / 1000) * Math.PI * 2 * 3.2);
  lm[25] = { ...lm[25], y: 0.82 + s * 0.09 };
  lm[26] = { ...lm[26], y: 0.82 - s * 0.09 };
  return lm;
}

{
  const { hits, last } = run(createDetector(), frames(1400, 33, runPose));
  assert(!hits.some((hit) => hit.id === "huss"), "knees alone are not huss", JSON.stringify(last.debug));
}

{
  const det = createDetector();
  const steps = frames(1400, 33, altPose);
  let armed = false;
  const hits = [];
  let last = null;
  for (const step of steps) {
    const hands = armed ? { victory: 0, thumb: 0.95, heartShape: false } : NONE;
    last = det.update(step.lm(), hands, step.t, { aspect: 1, strictness: 1 });
    if (last.trigger) {
      hits.push(last.trigger);
      if (last.trigger === "huss") armed = true;
    }
  }
  assert(hits.includes("huss") && !hits.includes("lockedin"), "a thumbs-up during huss does not double up", JSON.stringify(hits));
}

function dabPose() {
  const lm = base();
  lm[0] = { x: 0.48, y: 0.26, visibility: 1 };
  lm[11] = { x: 0.42, y: 0.38, visibility: 1 };
  lm[12] = { x: 0.62, y: 0.38, visibility: 1 };
  lm[13] = { x: 0.5, y: 0.24, visibility: 1 };
  lm[15] = { x: 0.44, y: 0.34, visibility: 1 };
  lm[14] = { x: 0.78, y: 0.42, visibility: 1 };
  lm[16] = { x: 0.96, y: 0.5, visibility: 1 };
  return lm;
}

{
  const { hits, last } = run(createDetector(), frames(800, 50, () => dabPose()));
  assert(hits.length === 1 && hits[0].id === "dab", "dab fires once", JSON.stringify({ hits, debug: last.debug }));
}

function heartPose() {
  const lm = base();
  lm[13] = { x: 0.3, y: 0.5, visibility: 1 };
  lm[14] = { x: 0.7, y: 0.5, visibility: 1 };
  lm[15] = { x: 0.48, y: 0.5, visibility: 1 };
  lm[16] = { x: 0.52, y: 0.5, visibility: 1 };
  return lm;
}

{
  const det = createDetector();
  const hits = [];
  let last = null;
  for (let t = 0; t <= 4200; t += 50) {
    const lm = t < 1000 || t >= 2400 ? heartPose() : base();
    last = det.update(lm, NONE, t, { aspect: 1, strictness: 1 });
    if (last.trigger) hits.push({ t, id: last.trigger });
  }
  const hearts = hits.filter((hit) => hit.id === "heart");
  assert(hearts.length === 2, "heart fires, releases, then fires again", JSON.stringify(hits));
}

{
  const { hits } = run(
    createDetector(),
    frames(700, 50, () => base(), { hands: { victory: 0.9, thumb: 0, heartShape: true } }),
  );
  assert(hits.length === 1 && hits[0].id === "heart", "a finger heart beats a peace sign", JSON.stringify(hits));
}

function wavePose(t) {
  const lm = base();
  const s = Math.sin((t / 1000) * Math.PI * 2 * 3.2);
  lm[13] = { x: 0.34, y: 0.44, visibility: 1 };
  lm[15] = { x: 0.28 + s * 0.12, y: 0.3, visibility: 1 };
  return lm;
}

{
  const { hits, last } = run(createDetector(), frames(1400, 33, wavePose));
  assert(hits.length >= 1 && hits.every((hit) => hit.id === "wave"), "one-hand wave is a wave", JSON.stringify({ hits, debug: last.debug }));
}

function handsUpPose() {
  const lm = base();
  lm[13] = { x: 0.36, y: 0.18, visibility: 1 };
  lm[14] = { x: 0.64, y: 0.18, visibility: 1 };
  lm[15] = { x: 0.34, y: 0.06, visibility: 1 };
  lm[16] = { x: 0.66, y: 0.06, visibility: 1 };
  return lm;
}

{
  const { hits, last } = run(createDetector(), frames(900, 50, () => handsUpPose()));
  assert(hits.length === 1 && hits[0].id === "handsup", "hands overhead fire once", JSON.stringify({ hits, debug: last.debug }));
}

{
  const det = createDetector();
  const hits = [];
  for (let t = 0; t <= 900; t += 50) {
    const lm = base();
    if (t >= 450) {
      for (const index of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) lm[index].y -= 0.16;
    }
    const result = det.update(lm, NONE, t, { aspect: 1, strictness: 1 });
    if (result.trigger) hits.push({ t, id: result.trigger });
  }
  assert(hits.length === 1 && hits[0].id === "jump" && hits[0].t >= 450, "a jump fires once", JSON.stringify(hits));
}

{
  const { hits } = run(
    createDetector(),
    frames(700, 50, () => base(), { hands: { victory: 0.9, thumb: 0, heartShape: false } }),
  );
  assert(hits.length === 1 && hits[0].id === "peace", "peace sign fires once", JSON.stringify(hits));
}

{
  const { hits } = run(
    createDetector(),
    frames(700, 50, () => base(), { hands: { victory: 0, thumb: 0.9, heartShape: false } }),
  );
  assert(hits.length === 1 && hits[0].id === "lockedin", "thumbs up is locked in", JSON.stringify(hits));
}

{
  const box = { left: 300, right: 520, top: 70, bottom: 280 };
  const slots = flankSlots(box, 3);
  assert(slots.length === 3, "three bursts around the body");
  assert(slots[0].x < box.left - 40 && slots[2].x < box.left - 40, "left bursts stay off the body", JSON.stringify(slots));
  assert(slots[1].x > box.right + 40, "right burst stays off the body", JSON.stringify(slots));
  assert(flankSlots(box, 2).length === 2, "other moves use both sides");
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
