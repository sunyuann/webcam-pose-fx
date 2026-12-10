import {
  FaceDetector,
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0";
import { createDetector } from "./detect.js?v=18";
import { createSfx, flankSlots, playHuss } from "./effects.js?v=15";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const POSE_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const HAND_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const FACE_URL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

const FACE = "#3ddc97";
const HAND = "#5eb0ff";
const BODY = "#ffd84a";

const stage = document.querySelector("#stage");
const video = document.querySelector("#video");
const fx = document.querySelector("#fx");
const boxes = document.querySelector("#boxes");
const hint = document.querySelector("#hint");
const gate = document.querySelector("#gate");
const startBtn = document.querySelector("#start");
const statusEl = document.querySelector("#status");
const soundBtn = document.querySelector("#sound");
const boxCtx = boxes.getContext("2d");

const sfx = createSfx();
const detector = createDetector();
const sense = document.createElement("canvas");
const senseCtx = sense.getContext("2d", { alpha: false, desynchronized: true });
const SENSE_W = 384;
let senseSize = null;

let stream = null;
let running = false;
let starting = false;
let pose = null;
let hands = null;
let face = null;
let vision = null;
let poseCpu = false;
let rebuilding = false;
let mediaTs = 0;
let lastVideoTime = -1;
let cheered = false;
let wantBoxes = new URLSearchParams(location.search).get("boxes") === "1";
let boxPromise = null;
let boxDirty = false;
let lastFaceAt = 0;
let shownHands = null;
let shownFace = null;
let handHoldUntil = 0;
let lastHandAt = 0;
let detectSamples = 0;
let detectWindowAt = 0;

function frameRect() {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = fx.clientWidth;
  const ch = fx.clientHeight;
  if (!vw || !vh || !cw || !ch) return null;
  const scale = Math.max(cw / vw, ch / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  return { ox: (cw - dw) / 2, oy: (ch - dh) / 2, dw, dh };
}

function toLayer(landmark) {
  const rect = frameRect();
  if (!rect || !landmark) return null;
  return {
    x: rect.ox + (1 - landmark.x) * rect.dw,
    y: rect.oy + landmark.y * rect.dh,
  };
}

function normRectToLayer(nx, ny, nw, nh) {
  const a = toLayer({ x: nx, y: ny });
  const b = toLayer({ x: nx + nw, y: ny + nh });
  if (!a || !b) return null;
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  return { x: left, y: top, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

function pointsFor(landmarks) {
  if (!landmarks) return [];
  const pts = [0, 11, 12, 23, 24]
    .map((index) => landmarks[index])
    .filter((point) => point && (point.visibility ?? 1) > 0.25)
    .map(toLayer)
    .filter(Boolean);
  if (pts.length < 2) return [];
  return flankSlots({
    left: Math.min(...pts.map((point) => point.x)),
    right: Math.max(...pts.map((point) => point.x)),
    top: Math.min(...pts.map((point) => point.y)),
    bottom: Math.max(...pts.map((point) => point.y)),
  });
}

function boundsOf(points, pad) {
  if (points.length < 2) return null;
  let left = Math.min(...points.map((point) => point.x));
  let right = Math.max(...points.map((point) => point.x));
  let top = Math.min(...points.map((point) => point.y));
  let bottom = Math.max(...points.map((point) => point.y));
  const dx = (right - left) * pad;
  const dy = (bottom - top) * pad;
  left -= dx;
  right += dx;
  top -= dy;
  bottom += dy;
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

function visiblePoints(landmarks, indices) {
  if (!landmarks) return [];
  return indices
    .map((index) => landmarks[index])
    .filter((point) => point && (point.visibility ?? point.presence ?? 1) > 0.35)
    .map(toLayer)
    .filter(Boolean);
}

function faceFromDetector(result) {
  const box = result?.detections?.[0]?.boundingBox;
  if (!box || box.width <= 0 || box.height <= 0) return null;
  const pixel = box.width > 2 || box.height > 2 || box.originX > 2 || box.originY > 2;
  const vw = senseSize?.w || video.videoWidth || 1;
  const vh = senseSize?.h || video.videoHeight || 1;
  return normRectToLayer(
    pixel ? box.originX / vw : box.originX,
    pixel ? box.originY / vh : box.originY,
    pixel ? box.width / vw : box.width,
    pixel ? box.height / vh : box.height,
  );
}

function collectBoxes(landmarks, handResult, faceResult) {
  const items = [];
  const detectedFace = faceFromDetector(faceResult);
  if (detectedFace) {
    items.push({ ...detectedFace, label: "face", color: FACE });
  } else {
    const poseFace = boundsOf(visiblePoints(landmarks, [0, 2, 5, 7, 8, 9, 10]), 0.35);
    if (poseFace) {
      poseFace.y -= poseFace.h * 0.45;
      poseFace.h *= 1.9;
      items.push({ ...poseFace, label: "face", color: FACE });
    }
  }

  const body = boundsOf(visiblePoints(landmarks, [11, 12, 13, 14, 23, 24]), 0.12);
  if (body) items.push({ ...body, label: "body", color: BODY });

  (handResult?.landmarks ?? []).forEach((hand, index) => {
    const rect = boundsOf(hand.map(toLayer).filter(Boolean), 0.18);
    if (!rect) return;
    const name = handResult.handedness?.[index]?.[0]?.categoryName;
    items.push({ ...rect, label: name ? name.toLowerCase() : "hand", color: HAND });
  });
  return items;
}

function paint(items) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = boxes.clientWidth;
  const h = boxes.clientHeight;
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (boxes.width !== pw || boxes.height !== ph) {
    boxes.width = pw;
    boxes.height = ph;
  }
  boxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  boxCtx.clearRect(0, 0, w, h);
  if (!wantBoxes) return;
  boxCtx.lineWidth = 2;
  boxCtx.font = "600 13px Segoe UI, sans-serif";
  for (const item of items) {
    if (item.w < 12 || item.h < 12) continue;
    boxCtx.strokeStyle = item.color;
    boxCtx.strokeRect(item.x, item.y, item.w, item.h);
    const width = boxCtx.measureText(item.label).width;
    const labelY = item.y < 20 ? item.y + 18 : item.y - 6;
    boxCtx.fillStyle = "rgba(0,0,0,.55)";
    boxCtx.fillRect(item.x, labelY - 13, width + 8, 17);
    boxCtx.fillStyle = item.color;
    boxCtx.fillText(item.label, item.x + 4, labelY);
  }
}

function nextTs() {
  const now = performance.now();
  mediaTs = now <= mediaTs ? mediaTs + 1 : now;
  return mediaTs;
}

async function withDelegate(create) {
  try {
    return await create("GPU");
  } catch {
    return create("CPU");
  }
}

async function makePose(delegate) {
  return PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: POSE_URL, delegate },
    runningMode: "VIDEO",
    numPoses: 1,
  });
}

function loadBoxModels() {
  if (!vision) return null;
  if (!boxPromise) {
    boxPromise = (async () => {
      try {
        hands = await withDelegate((delegate) =>
          HandLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: HAND_URL, delegate },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.3,
            minHandPresenceConfidence: 0.3,
            minTrackingConfidence: 0.25,
          }),
        );
      } catch (error) {
        console.warn(error);
      }
      try {
        face = await withDelegate((delegate) =>
          FaceDetector.createFromOptions(vision, {
            baseOptions: { modelAssetPath: FACE_URL, delegate },
            runningMode: "VIDEO",
            minDetectionConfidence: 0.5,
          }),
        );
      } catch (error) {
        console.warn(error);
      }
    })();
  }
  return boxPromise;
}

async function loadModels() {
  try {
    vision = await FilesetResolver.forVisionTasks(WASM);
    try {
      pose = await makePose("GPU");
    } catch {
      pose = await makePose("CPU");
      poseCpu = true;
    }
    if (wantBoxes) loadBoxModels();
  } catch (error) {
    console.error(error);
    statusEl.textContent = "Couldn’t download the recognizer. Check your connection and refresh.";
    gate.classList.add("show");
  }
}

function senseFrame() {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return video;
  if (vw <= SENSE_W) {
    senseSize = { w: vw, h: vh };
    return video;
  }
  const w = SENSE_W;
  const h = Math.max(1, Math.round((vh * w) / vw));
  if (sense.width !== w || sense.height !== h) {
    sense.width = w;
    sense.height = h;
  }
  senseSize = { w, h };
  senseCtx.drawImage(video, 0, 0, w, h);
  return sense;
}

function detectSafe(model, ts, source) {
  if (!model) return null;
  try {
    return model.detectForVideo(source, ts);
  } catch (error) {
    console.warn(error);
    return null;
  }
}

function noteDetectRate() {
  detectSamples += 1;
  const now = performance.now();
  if (!detectWindowAt) detectWindowAt = now;
  const span = now - detectWindowAt;
  if (span < 1000) return;
  const hz = Math.round((detectSamples * 1000) / span);
  detectSamples = 0;
  detectWindowAt = now;
  const settings = video.srcObject?.getVideoTracks?.()[0]?.getSettings?.() || {};
  const size = settings.width && settings.height ? `${settings.width}×${settings.height} · ` : "";
  document.title = `Camera ${size}${hz} fps`;
}

function scheduleFrame() {
  if (!running) return;
  if (typeof video.requestVideoFrameCallback === "function") {
    video.requestVideoFrameCallback(() => {
      step();
      scheduleFrame();
    });
    return;
  }
  requestAnimationFrame(() => {
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) step();
    scheduleFrame();
  });
}

function step() {
  if (!running || video.readyState < 2) return;
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  if (!pose || rebuilding) return;

  const ts = nextTs();
  const frame = senseFrame();
  let poseResult = null;
  try {
    poseResult = pose.detectForVideo(frame, ts);
  } catch (error) {
    console.warn(error);
    if (!poseCpu) {
      rebuilding = true;
      makePose("CPU")
        .then((next) => {
          pose?.close?.();
          pose = next;
          poseCpu = true;
        })
        .catch((err) => console.error(err))
        .finally(() => {
          rebuilding = false;
        });
    }
    return;
  }

  const landmarks = poseResult?.landmarks?.[0] ?? null;
  // Pose is the Huss signal, so it stays on every camera frame.
  // Hand boxes are a debug overlay and only sample often enough to stay visible.
  const now = performance.now();
  if (wantBoxes && hands && now - lastHandAt > 90) {
    lastHandAt = now;
    const next = detectSafe(hands, ts, frame);
    const found = next?.landmarks?.some((hand) => hand?.length);
    if (found) {
      shownHands = next;
      handHoldUntil = now + 200;
    } else if (now > handHoldUntil) {
      shownHands = next;
    }
  }
  if (wantBoxes && face && performance.now() - lastFaceAt > 200) {
    lastFaceAt = performance.now();
    shownFace = detectSafe(face, ts, frame) ?? shownFace;
  }
  if (wantBoxes) {
    boxDirty = true;
    paint(collectBoxes(landmarks, shownHands, shownFace));
  } else if (boxDirty) {
    boxDirty = false;
    paint([]);
  }

  noteDetectRate();
  const result = detector.update(landmarks, null, ts, {
    aspect: video.videoWidth / Math.max(1, video.videoHeight),
    strictness: 1,
  });

  if (!cheered) {
    hint.hidden = false;
    hint.textContent = result.debug?.person ? "One up, one down" : "Step into frame";
  }

  if (result.trigger !== "huss") return;
  playHuss(fx, pointsFor(landmarks), sfx, result.hussBeat ?? 0);
  cheered = true;
  hint.hidden = true;
}

async function openStream() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: "user",
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 60 },
    },
  });
  const track = stream.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() || {};
  const maxW = caps.width?.max || 0;
  const maxH = caps.height?.max || 0;
  const maxFps = caps.frameRate?.max || 30;
  const fps = Math.min(60, maxFps);
  const currentFps = () => track.getSettings?.().frameRate || 0;
  if (maxW >= 1920 && maxH >= 1080) {
    try {
      await track.applyConstraints({
        width: { exact: 1920 },
        height: { exact: 1080 },
        frameRate: { ideal: fps },
      });
    } catch {
      try {
        await track.applyConstraints({
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: fps },
        });
      } catch {
        /* the camera stays on the mode it already opened */
      }
    }
  } else {
    try {
      await track.applyConstraints({ frameRate: { ideal: fps } });
    } catch {
      /* the camera stays on the mode it already opened */
    }
  }
  // 1080p is often capped at 30. If the camera can do 60, take that mode.
  if (currentFps() < 45 && maxFps >= 50) {
    try {
      await track.applyConstraints({
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60 },
      });
    } catch {
      /* keep the sharper mode */
    }
    if (currentFps() < 45 && maxW >= 1920 && maxH >= 1080) {
      try {
        await track.applyConstraints({
          width: { exact: 1920 },
          height: { exact: 1080 },
          frameRate: { ideal: 30 },
        });
      } catch {
        /* keep whichever mode stuck */
      }
    }
  }
  return { stream, maxW, maxH };
}

function failCamera(message) {
  statusEl.textContent = message;
  gate.classList.add("show");
}

async function startCamera() {
  if (running || starting) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    failCamera("This window can’t open a camera.");
    return;
  }
  starting = true;
  sfx.resume();
  let opened = null;
  const pending = setTimeout(() => {
    statusEl.textContent = "Allow the camera";
    gate.classList.add("show");
  }, 400);
  try {
    opened = await openStream();
    stream = opened.stream;
  } catch (error) {
    const name = error?.name;
    failCamera(
      name === "NotFoundError"
        ? "No camera found."
        : name === "NotReadableError"
          ? "The camera is being used by another app."
          : "Allow the camera for this window.",
    );
    return;
  } finally {
    clearTimeout(pending);
    starting = false;
  }
  const track = stream.getVideoTracks()[0];
  if (track) track.contentHint = "detail";
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    failCamera("The camera didn’t start.");
    stopCamera();
    return;
  }
  running = true;
  statusEl.textContent = "";
  gate.classList.remove("show");
  stage.classList.add("is-live");
  soundBtn.hidden = false;
  hint.hidden = false;
  detectSamples = 0;
  detectWindowAt = 0;
  scheduleFrame();
}

function stopCamera() {
  running = false;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  stage.classList.remove("is-live");
  soundBtn.hidden = true;
  hint.hidden = true;
  lastVideoTime = -1;
  paint([]);
}

startBtn.addEventListener("click", () => {
  if (!running) startCamera();
});

soundBtn.addEventListener("click", () => {
  sfx.resume();
  const muted = sfx.toggle();
  soundBtn.setAttribute("aria-pressed", String(muted));
  soundBtn.setAttribute("aria-label", muted ? "Sound off" : "Sound on");
});

window.addEventListener("keydown", (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key !== "b" && event.key !== "B") return;
  wantBoxes = !wantBoxes;
  if (wantBoxes) loadBoxModels();
  else paint([]);
});

if (location.protocol === "file:") {
  failCamera("Launch Camera.cmd in this folder.");
} else {
  loadModels();
  startCamera();
}
