import { HandLandmarker, FilesetResolver } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

// ---------- hand tracking model (1 hand is enough) ----------
const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
const hands = await HandLandmarker.createFromOptions(vision, {
  baseOptions: {
    modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    delegate: 'GPU',
  },
  runningMode: 'VIDEO',
  numHands: 1,
});

// ---------- camera ----------
const video = document.getElementById('video');
video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
await video.play();

// ---------- full-screen canvas ----------
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
let W, H, vx, vy, vw, vh;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  W = innerWidth; H = innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
  vw = video.videoWidth * scale; vh = video.videoHeight * scale;
  vx = (W - vw) / 2; vy = (H - vh) / 2;
}
resize();
addEventListener('resize', resize);

const toScreen = p => [vx + (1 - p.x) * vw, vy + p.y * vh];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- emoji cache (for hearts etc.) ----------
const emojiCache = {};
function emojiImage(e) {
  if (!emojiCache[e]) {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    g.font = '76px serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(e, 48, 54);
    emojiCache[e] = c;
  }
  return emojiCache[e];
}

// ---------- your cat's photos ----------
// loads a picture; if the file is missing, uses the fallback instead
async function loadImg(src, fallback) {
  const img = new Image();
  img.src = src;
  try { await img.decode(); return img; } catch { return fallback; }
}
const chaseImg = await loadImg('cat.png');
const sleepImg = await loadImg('cat-sleep.png', chaseImg);
const happyImg = await loadImg('cat-happy.png', chaseImg);

// which way each photo faces: 1 = right, -1 = left
const PHOTO_FACING = { chase: 1, happy: 1, sleep: -1 };
const SLEEP_HEIGHT = 85;   // the sleeping photo is wide, so draw it a bit lower

// ---------- cat ----------
// state = 'chase' | 'crouch' | 'pounce' | 'bored'
const cat = { x: W / 2, y: H * 0.7, vx: 0, vy: 0, facing: -1,
              state: 'chase', stateStart: 0, lastPounce: 0, alertUntil: 0,
              bed: null, asleep: false };
const MAX_SPEED = 9;       // how fast the cat can run
const TURN = 0.12;         // how quickly it changes direction (higher = snappier)
const CAT_HEIGHT = 120;    // size of the cat on screen
const POUNCE_SPEED = 20;   // how hard it leaps
const CROUCH_TIME = 350;   // ms of butt-wiggling before the leap
const POUNCE_TIME = 350;   // ms the leap lasts
const BORED_AFTER = 3000;  // ms of a still laser before the cat gives up

function setState(s) {
  cat.state = s;
  cat.stateStart = performance.now();
}

function updateCat() {
  const now = performance.now();
  const t = now - cat.stateStart;          // time in the current state

  // boredom: go to bed / wake up
  if (bored && cat.state !== 'bored') {
    setState('bored');
    cat.bed = { x: cat.x < W / 2 ? 70 : W - 70, y: H - 70 };   // nearest bottom corner
  }
  if (!bored && cat.state === 'bored') {
    setState('chase');
    cat.alertUntil = now + 700;            // show ❗ when it wakes up
  }
  cat.asleep = false;

  if (cat.state === 'bored') {
    // walk slowly to the corner, then sleep there
    const bx = cat.bed.x - cat.x, by = cat.bed.y - cat.y;
    const bd = Math.hypot(bx, by);
    if (bd > 12) {
      const s = Math.min(4, bd * 0.08);    // sleepy walk
      cat.vx += (bx / bd * s - cat.vx) * 0.1;
      cat.vy += (by / bd * s - cat.vy) * 0.1;
    } else {
      cat.vx *= 0.7; cat.vy *= 0.7;
      cat.asleep = true;
    }

  } else if (!laser) {
    cat.vx *= 0.9; cat.vy *= 0.9;          // no laser → slow down and stop
    if (cat.state !== 'chase') setState('chase');

  } else {
    const dx = laser.x - cat.x, dy = laser.y - cat.y;
    const dist = Math.hypot(dx, dy) || 1;

    if (cat.state === 'chase') {
      const speed = Math.min(MAX_SPEED, dist * 0.08);   // slows down as it gets close
      cat.vx += (dx / dist * speed - cat.vx) * TURN;     // steer toward it
      cat.vy += (dy / dist * speed - cat.vy) * TURN;
      // close enough (but not on top of it) and not pounced recently → get ready
      if (dist < 170 && dist > 50 && now - cat.lastPounce > 1500) setState('crouch');

    } else if (cat.state === 'crouch') {
      cat.vx *= 0.8; cat.vy *= 0.8;          // freeze...
      if (t > CROUCH_TIME) {                 // ...then LEAP
        cat.vx = dx / dist * POUNCE_SPEED;
        cat.vy = dy / dist * POUNCE_SPEED;
        cat.lastPounce = now;
        setState('pounce');
      }

    } else if (cat.state === 'pounce') {
      cat.vx *= 0.94; cat.vy *= 0.94;        // slide out of the leap
      if (t > POUNCE_TIME) setState('chase');
    }
  }

  cat.x = clamp(cat.x + cat.vx, 40, W - 40);  // move, but stay on screen
  cat.y = clamp(cat.y + cat.vy, 60, H - 60);

  if (cat.vx > 0.3) cat.facing = 1;           // remember which way it faces
  if (cat.vx < -0.3) cat.facing = -1;
}

function drawCat() {
  const now = performance.now();
  const t = now - cat.stateStart;
  const speed = Math.hypot(cat.vx, cat.vy);
  const pose = cat.asleep ? 'sleep' : caught ? 'happy' : 'chase';      // pick the picture
  const img = { chase: chaseImg, happy: happyImg, sleep: sleepImg }[pose];
  const h = pose === 'sleep' ? SLEEP_HEIGHT : CAT_HEIGHT;
  const w = h * img.width / img.height;         // keep the photo's shape

  let sx = 1, sy = 1, rot = 0, lift = 0;
  let bob = Math.sin(now / 70) * Math.min(speed, 4);   // bounces while running

  if (cat.state === 'crouch') {                 // low and wide, butt wiggle
    sx = 1.08; sy = 0.82;
    rot = Math.sin(now / 35) * 0.06;
    bob = 0;
  } else if (cat.state === 'pounce') {          // stretched out, jumping in an arc
    const p = clamp(t / POUNCE_TIME, 0, 1);
    lift = Math.sin(p * Math.PI) * 40;
    sx = 1.15; sy = 0.92;
    bob = 0;
  } else if (cat.asleep) {                      // slow breathing
    sy = 1 + Math.sin(now / 600) * 0.025;
    bob = 0;
  } else if (caught) {                          // happy wiggle
    rot = Math.sin(now / 60) * 0.08;
  }

  ctx.save();
  // anchor at the cat's feet, so squashing keeps it on the ground
  ctx.translate(cat.x, cat.y + h / 2 + bob - lift);
  ctx.rotate(rot);
  ctx.scale(cat.facing * PHOTO_FACING[pose] * sx, sy);   // flip so the photo faces where it's going
  ctx.drawImage(img, -w / 2, -h, w, h);
  ctx.restore();

  // little icons above the head
  const headY = cat.y - h / 2 - 22 - lift;
  if (cat.asleep) {
    const z = Math.sin(now / 400) * 4;
    ctx.drawImage(emojiImage('💤'), cat.x + 20, headY - 10 + z, 32, 32);
  }
  if (now < cat.alertUntil) {
    ctx.drawImage(emojiImage('❗'), cat.x - 14, headY - 20, 28, 28);
  }
}

// ---------- hearts ----------
const hearts = [];
let lastHeart = 0;

function spawnHeart(x, y) {
  hearts.push({ x, y, born: performance.now(), drift: (Math.random() - 0.5) * 1.5 });
}

function drawHearts() {
  const now = performance.now();
  for (let k = hearts.length - 1; k >= 0; k--) {
    const h = hearts[k];
    const age = (now - h.born) / 1000;
    if (age > 1.5) { hearts.splice(k, 1); continue; }   // gone after 1.5 s
    const x = h.x + h.drift * age * 40 + Math.sin(age * 6) * 6;  // wiggle sideways
    const y = h.y - age * 70;                              // float up
    ctx.globalAlpha = 1 - age / 1.5;                       // fade out
    ctx.drawImage(emojiImage('💕'), x - 14, y - 14, 28, 28);
    ctx.globalAlpha = 1;
  }
}

// ---------- catching ----------
let caught = false;
let catches = 0;

function checkCatch() {
  if (!laser || cat.state === 'bored') { caught = false; return; }
  const dist = Math.hypot(laser.x - cat.x, laser.y - cat.y);

  if (!caught && dist < 45) {          // just caught it!
    caught = true;
    catches++;
    if (cat.state === 'pounce') {      // pounce catch = burst of hearts
      for (let i = 0; i < 6; i++) spawnHeart(cat.x + (Math.random() - 0.5) * 50, cat.y - CAT_HEIGHT / 2);
    }
  } else if (caught && dist > 80) {    // laser escaped
    caught = false;
  }

  if (caught && performance.now() - lastHeart > 150) {   // a heart every 0.15 s
    spawnHeart(cat.x, cat.y - CAT_HEIGHT / 2);
    lastHeart = performance.now();
  }
}

function drawScore() {
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'white';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 6;
  ctx.fillText(`🐾 Catches: ${catches}`, 20, 40);
  ctx.shadowBlur = 0;
}

// ---------- laser dot ----------
let laser = null;   // { x, y } or null when no hand

// boredom tracking: where the laser was last "really" moved, and when
let anchor = null;
let stillSince = 0;
let bored = false;

function updateBoredom() {
  const now = performance.now();
  if (!laser) { anchor = null; bored = now - stillSince > BORED_AFTER; return; }   // no hand for a while → sleepy too
  if (!anchor || Math.hypot(laser.x - anchor.x, laser.y - anchor.y) > 30) {
    anchor = { x: laser.x, y: laser.y };   // laser moved a real amount → reset timer
    stillSince = now;
  }
  bored = now - stillSince > BORED_AFTER;
}

function drawLaser(x, y) {
  // glowing dot: white centre → red → fades out
  const g = ctx.createRadialGradient(x, y, 0, x, y, 18);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,40,40,1)');
  g.addColorStop(1, 'rgba(255,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, 18, 0, Math.PI * 2);
  ctx.fill();
}

// ---------- main loop ----------
let lastVideoTime = -1;
let result = { landmarks: [] };

function loop() {
  // 1. camera
  ctx.save();
  ctx.translate(W, 0); ctx.scale(-1, 1);
  ctx.drawImage(video, vx, vy, vw, vh);
  ctx.restore();

  // 2. hand tracking
  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    result = hands.detectForVideo(video, performance.now());
  }

  // 3. laser follows your index fingertip (point 8), smoothed
  const hand = result.landmarks[0];
  if (hand) {
    const [tx, ty] = toScreen(hand[8]);
    if (!laser) laser = { x: tx, y: ty };
    laser.x += (tx - laser.x) * 0.5;   // glide toward finger = no jitter
    laser.y += (ty - laser.y) * 0.5;
  } else {
    laser = null;                      // hand gone → laser off
  }

  // 4. cat brain, catching, drawing
  updateBoredom();
  updateCat();
  checkCatch();
  drawCat();
  drawHearts();
  if (laser) drawLaser(laser.x, laser.y);
  drawScore();

  requestAnimationFrame(loop);
}
loop();