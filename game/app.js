"use strict";
/* Button & Brush — an original four-end curling game.
   Top-down sheet on canvas, plain physics: friction, late curl, elastic
   stone collisions, brushing that polishes the ice ahead of a sliding
   stone, an AI rival, hammer rules and proper end scoring.
   No libraries, no network, no assets — everything is drawn here. */

// ---------------------------------------------------------------- geometry
const W = 760, H = 880;
const CX = 380;                 // centre line x
const HOUSE_Y = 218;            // button (tee) y
const HOUSE_R = 150;            // 12-foot ring radius, px
const STONE_R = 17;
const HOG_Y = 438;              // far hog line
const BACK_Y = 62;              // back line
const HACK_Y = 798;             // delivery point
const SHEET_L = 76, SHEET_R = 684;
const FRICTION = 132;           // px/s^2 of ice drag
const BRUSH_FRICTION = 80;      // polished ice drag while brushing
const ENDS = 4, STONES_EACH = 8;

const canvas = document.getElementById("sheet");
const ctx = canvas.getContext("2d");
const $ = (id) => document.getElementById(id);

// Deterministic speckle for pebbled ice (same sheet every load).
function mulberry(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pebbles = [];
{
  const rnd = mulberry(20261230);
  for (let i = 0; i < 2600; i++) {
    pebbles.push({ x: SHEET_L + rnd() * (SHEET_R - SHEET_L), y: 30 + rnd() * 820,
                   r: 0.7 + rnd() * 1.7, a: 0.05 + rnd() * 0.13 });
  }
}

// ------------------------------------------------------------------- state
const YOU = "you", RIVAL = "rival";
let stones = [];        // {x,y,vx,vy,team,spin,angle,moving}
let trail = [];         // brush trail points {x,y}
let endIndex = 0;       // 0-based
let hammer = RIVAL;     // rival has hammer in end 1, so you throw first
let thrown = { you: 0, rival: 0 };
let endScores = { you: [], rival: [] };
let phase = "aim";      // aim | sliding | ai-think | banner | over
let aimAngle = -Math.PI / 2;   // radians, -PI/2 is straight up the sheet
let power = 0.42;              // 0..1 weight
let curl = 1;                  // -1 in-turn, 0 straight, 1 out-turn
let charging = false, chargeDir = 1;
let brushing = false;          // player brushing right now
let mouse = { x: CX, y: 300, inside: false };
let lastThrowTeam = null;
let message = "";
let demoMode = new URLSearchParams(location.search).get("demo");

function other(team) { return team === YOU ? RIVAL : YOU; }
function turnTeam() {
  // Non-hammer throws first; teams alternate until both are out of stones.
  const first = other(hammer);
  const total = thrown.you + thrown.rival;
  return total % 2 === 0 ? first : hammer;
}
function stonesLeft(team) { return STONES_EACH - thrown[team]; }
function movingStone() { return stones.find((s) => s.moving) || null; }

// ------------------------------------------------------------------- sound
let audio = null, soundOn = true, slideGain = null;
function ensureAudio() {
  if (audio || !soundOn) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    const len = audio.sampleRate * 1.2;
    const buf = audio.createBuffer(1, len, audio.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = audio.createBufferSource();
    src.buffer = buf; src.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 420;
    slideGain = audio.createGain(); slideGain.gain.value = 0;
    src.connect(filter).connect(slideGain).connect(audio.destination);
    src.start();
  } catch (e) { audio = null; }
}
function click(strength) {
  if (!audio || !soundOn) return;
  const t = audio.currentTime;
  const osc = audio.createOscillator(), g = audio.createGain();
  osc.type = "triangle"; osc.frequency.setValueAtTime(1900, t);
  osc.frequency.exponentialRampToValueAtTime(700, t + 0.07);
  g.gain.setValueAtTime(Math.min(0.5, strength), t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  osc.connect(g).connect(audio.destination);
  osc.start(t); osc.stop(t + 0.1);
}
function swish() {
  if (!audio || !soundOn) return;
  const t = audio.currentTime;
  const len = audio.sampleRate * 0.16;
  const buf = audio.createBuffer(1, len, audio.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audio.createBufferSource(); src.buffer = buf;
  const f = audio.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 2600;
  const g = audio.createGain(); g.gain.value = 0.12;
  src.connect(f).connect(g).connect(audio.destination);
  src.start(t);
}

// ------------------------------------------------------------------ throws
function speedForPower(p) { return 252 + 438 * Math.pow(p, 1.12); }
function powerForSpeed(v) { return Math.pow(Math.max(0, (v - 252) / 438), 1 / 1.12); }

function throwStone(team, angle, p, curlDir) {
  const v = speedForPower(p);
  const stone = {
    x: CX, y: HACK_Y,
    vx: Math.cos(angle) * v, vy: Math.sin(angle) * v,
    team, spin: curlDir, angle: 0, moving: true, brushed: false,
  };
  stones.push(stone);
  thrown[team]++;
  lastThrowTeam = team;
  phase = "sliding";
  trail = [];
  setMessage(team === YOU
    ? "Away it goes — sweep ahead of it to stretch the run!"
    : "The rival slides one down…");
  updatePanel();
  return stone;
}

function aiThrow() {
  // Pick a target: take out the shot stone if you hold it, else draw.
  const inHouse = stones.filter((s) => distToButton(s) <= HOUSE_R + STONE_R)
                        .sort((a, b) => distToButton(a) - distToButton(b));
  const shot = inHouse[0];
  let tx = CX + (Math.random() * 36 - 18), ty = HOUSE_Y + (Math.random() * 30 - 6);
  let takeout = false;
  if (shot && shot.team === YOU && Math.random() < 0.68) {
    tx = shot.x; ty = shot.y; takeout = true;
  } else if (shot && shot.team === RIVAL) {
    // Guard the shot stone.
    tx = shot.x + (Math.random() * 20 - 10); ty = shot.y + 118;
  }
  const dx = tx - CX, dy = ty - HACK_Y;
  const dist = Math.hypot(dx, dy);
  const curlDir = Math.random() < 0.5 ? -1 : 1;
  // Aim a touch wide of the target; curl brings it back late.
  let angle = Math.atan2(dy, dx) + curlDir * 0.016;
  angle += gauss() * 0.0055;
  let v = Math.sqrt(2 * FRICTION * dist);
  if (takeout) v *= 1.34; else v *= 1 + gauss() * 0.016;
  throwStone(RIVAL, angle, Math.min(1, powerForSpeed(v)), curlDir);
}
function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; }
function distToButton(s) { return Math.hypot(s.x - CX, s.y - HOUSE_Y); }

// ----------------------------------------------------------------- physics
function stepPhysics(dt) {
  const active = movingStone();
  const anyMoving = stones.some((s) => s.moving || Math.hypot(s.vx, s.vy) > 0.5);
  if (!anyMoving) return;

  // Is the player (or the AI) polishing the ice ahead of the stone?
  let brushActive = false;
  if (active) {
    if (active.team === YOU) {
      const nearMouse = mouse.inside &&
        Math.hypot(mouse.x - active.x, mouse.y - (active.y - 34)) < 92;
      brushActive = brushing || nearMouse;
    } else {
      // AI sweeps when its stone is dying short of the house.
      const speed = Math.hypot(active.vx, active.vy);
      brushActive = speed < 190 && active.y > HOUSE_Y + 40;
    }
    active.brushed = brushActive;
    if (brushActive) {
      trail.push({ x: active.x, y: active.y - 30 });
      if (trail.length > 420) trail.shift();
      if (Math.random() < dt * 7) swish();
    }
  }

  for (const s of stones) {
    const speed = Math.hypot(s.vx, s.vy);
    if (speed <= 0) continue;
    const drag = (s === active && brushActive) ? BRUSH_FRICTION : FRICTION;
    // Curl: lateral bend grows as the stone slows; brushing straightens it.
    if (s.spin !== 0 && speed > 12) {
      const bend = 30 * Math.max(0, 1 - speed / 330) * (brushActive && s === active ? 0.45 : 1);
      const px = -s.vy / speed, py = s.vx / speed; // perpendicular
      s.vx += px * s.spin * bend * dt;
      s.vy += py * s.spin * bend * dt;
    }
    const ns = Math.max(0, speed - drag * dt);
    if (ns === 0) { s.vx = 0; s.vy = 0; }
    else { s.vx *= ns / speed; s.vy *= ns / speed; }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.angle += s.spin * dt * (0.6 + speed / 240);
    // Side boards: gentle bounce, stones rarely leave sideways in curling.
    if (s.x < SHEET_L + STONE_R) { s.x = SHEET_L + STONE_R; s.vx = Math.abs(s.vx) * 0.55; }
    if (s.x > SHEET_R - STONE_R) { s.x = SHEET_R - STONE_R; s.vx = -Math.abs(s.vx) * 0.55; }
  }

  // Stone-on-stone: equal masses, near-elastic.
  for (let i = 0; i < stones.length; i++) {
    for (let j = i + 1; j < stones.length; j++) {
      const a = stones[i], b = stones[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy), min = STONE_R * 2;
      if (d === 0 || d >= min) continue;
      const nx = dx / d, ny = dy / d, overlap = (min - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const rel = rvx * nx + rvy * ny;
      if (rel < 0) {
        const impulse = -(1 + 0.92) * rel / 2;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        b.spin = a.spin * 0.4;
        click(Math.min(0.55, Math.abs(rel) / 520));
      }
    }
  }

  // Out of play: through the back, or a delivered stone that never
  // crossed the hog line once everything stops.
  stones = stones.filter((s) => s.y > BACK_Y - STONE_R - 26);

  if (slideGain) {
    const sp = active ? Math.hypot(active.vx, active.vy) : 0;
    slideGain.gain.value = soundOn ? Math.min(0.16, sp / 2600) : 0;
  }

  if (!stones.some((s) => Math.hypot(s.vx, s.vy) > 0.5)) settleThrow();
}

function settleThrow() {
  const active = movingStone();
  if (active) active.moving = false;
  if (slideGain) slideGain.gain.value = 0;
  // Hog-line rule for the stone just delivered.
  if (active && active.y > HOG_Y && thrown.you + thrown.rival > 0) {
    stones = stones.filter((s) => s !== active);
    setMessage("Hogged! That stone never crossed the hog line, so it comes off.");
  }
  if (stonesLeft(YOU) === 0 && stonesLeft(RIVAL) === 0) { finishEnd(); return; }
  if (turnTeam() === RIVAL) {
    phase = "ai-think";
    setMessage("Rival is reading the ice…");
    setTimeout(() => { if (phase === "ai-think") aiThrow(); }, 950);
  } else {
    phase = "aim";
    aimAngle = -Math.PI / 2;
    setMessage(shotSummary());
  }
  updatePanel();
}

function shotSummary() {
  const inHouse = stones.filter((s) => distToButton(s) <= HOUSE_R + STONE_R)
                        .sort((a, b) => distToButton(a) - distToButton(b));
  if (!inHouse.length) return "House is empty. Draw one onto the button.";
  const shot = inHouse[0];
  return shot.team === YOU
    ? "You hold shot rock. Guard it, or bury another one beside it."
    : "Rival holds shot rock. Take it out, or out-draw it.";
}

// ----------------------------------------------------------------- scoring
function scoreEnd() {
  const inHouse = stones.filter((s) => distToButton(s) <= HOUSE_R + STONE_R)
                        .sort((a, b) => distToButton(a) - distToButton(b));
  if (!inHouse.length) return { team: null, points: 0 };
  const winner = inHouse[0].team;
  const oppBest = inHouse.find((s) => s.team !== winner);
  const limit = oppBest ? distToButton(oppBest) : Infinity;
  const points = inHouse.filter((s) => s.team === winner && distToButton(s) < limit).length;
  return { team: winner, points };
}

function finishEnd() {
  const { team, points } = scoreEnd();
  endScores.you.push(team === YOU ? points : 0);
  endScores.rival.push(team === RIVAL ? points : 0);
  // Hammer passes to the team that did not score; blank end keeps it.
  if (team) hammer = other(team);
  phase = "banner";
  const last = endIndex === ENDS - 1;
  const totals = totalsNow();
  let title, text;
  if (team === null) {
    title = "Blank end";
    text = "Nobody scores. The hammer stays where it is.";
  } else {
    title = (team === YOU ? "You take " : "Rival takes ") + points +
            (points === 1 ? " point" : " points");
    text = "End " + (endIndex + 1) + " of " + ENDS + " done. Score — You " +
           totals.you + " · Rival " + totals.rival + ".";
  }
  if (last) {
    title = totals.you === totals.rival ? "Honours even"
          : totals.you > totals.rival ? "You win the match!" : "Rival wins the match";
    text += totals.you === totals.rival
      ? " A tied match — the button keeps its secrets."
      : " Final score — You " + totals.you + " · Rival " + totals.rival + ".";
    $("banner-btn").textContent = "Play again";
  } else {
    $("banner-btn").textContent = "Start end " + (endIndex + 2);
  }
  $("banner-title").textContent = title;
  $("banner-text").textContent = text;
  $("banner").hidden = false;
  setMessage(text);
  updatePanel();
}

function totalsNow() {
  return {
    you: endScores.you.reduce((a, b) => a + b, 0),
    rival: endScores.rival.reduce((a, b) => a + b, 0),
  };
}

function nextEnd() {
  $("banner").hidden = true;
  if (endIndex === ENDS - 1) { newMatch(); return; }
  endIndex++;
  stones = []; trail = [];
  thrown = { you: 0, rival: 0 };
  if (turnTeam() === RIVAL) {
    phase = "ai-think";
    setMessage("End " + (endIndex + 1) + ". Rival throws first…");
    setTimeout(() => { if (phase === "ai-think") aiThrow(); }, 900);
  } else {
    phase = "aim";
    setMessage("End " + (endIndex + 1) + ". Your stone — the house is yours to fill.");
  }
  updatePanel();
}

function newMatch() {
  endIndex = 0; hammer = RIVAL;
  stones = []; trail = [];
  thrown = { you: 0, rival: 0 };
  endScores = { you: [], rival: [] };
  phase = "aim"; aimAngle = -Math.PI / 2; power = 0.42; curl = 1;
  $("banner").hidden = true;
  setMessage("New match. You throw first; the rival holds the hammer.");
  updatePanel();
}

// ------------------------------------------------------------------- panel
function setMessage(text) {
  message = text;
  $("callout-text").textContent = text;
}
function updatePanel() {
  const fmt = (arr) => {
    const cells = [];
    for (let i = 0; i < ENDS; i++) cells.push(i < arr.length ? String(arr[i]) : "–");
    return cells.join(" ");
  };
  $("ends-you").textContent = fmt(endScores.you);
  $("ends-rival").textContent = fmt(endScores.rival);
  const totals = totalsNow();
  $("total-you").textContent = totals.you;
  $("total-rival").textContent = totals.rival;
  $("meta-end").textContent = "End " + (endIndex + 1) + " of " + ENDS;
  $("meta-hammer").textContent = "Hammer: " + (hammer === YOU ? "You" : "Rival");
  $("meta-stones").textContent =
    "Stones left — You " + stonesLeft(YOU) + " · Rival " + stonesLeft(RIVAL);
  $("power-fill").style.width = (power * 100).toFixed(1) + "%";
  $("power-tick").style.left = (power * 100).toFixed(1) + "%";
  for (const [id, v] of [["curl-left", -1], ["curl-none", 0], ["curl-right", 1]]) {
    $(id).classList.toggle("selected", curl === v);
  }
  const canThrow = phase === "aim" && turnTeam() === YOU;
  $("throw").disabled = !canThrow;
  $("brush").disabled = !(phase === "sliding" && movingStone() &&
                          movingStone().team === YOU);
}

// ------------------------------------------------------------------ drawing
function drawSheet() {
  // Boards and surround.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#8fb8dd"); bg.addColorStop(1, "#6f9cc4");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // Ice.
  const ice = ctx.createLinearGradient(0, 0, W, 0);
  ice.addColorStop(0, "#dceefb"); ice.addColorStop(0.5, "#f4faff");
  ice.addColorStop(1, "#d7e9f8");
  ctx.fillStyle = ice;
  ctx.fillRect(SHEET_L, 24, SHEET_R - SHEET_L, H - 48);
  // A soft sheen sweeping down the sheet.
  const sheen = ctx.createLinearGradient(0, 0, W, H);
  sheen.addColorStop(0, "rgba(255,255,255,0.35)");
  sheen.addColorStop(0.45, "rgba(255,255,255,0)");
  sheen.addColorStop(1, "rgba(140,180,220,0.18)");
  ctx.fillStyle = sheen;
  ctx.fillRect(SHEET_L, 24, SHEET_R - SHEET_L, H - 48);
  // Pebble.
  ctx.fillStyle = "#ffffff";
  for (const p of pebbles) {
    ctx.globalAlpha = p.a;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Sheet edge lines.
  ctx.strokeStyle = "rgba(40,90,140,0.55)"; ctx.lineWidth = 2;
  ctx.strokeRect(SHEET_L, 24, SHEET_R - SHEET_L, H - 48);

  // House rings: blue, white, red, white button.
  const ring = (r, colour) => {
    ctx.fillStyle = colour;
    ctx.beginPath(); ctx.arc(CX, HOUSE_Y, r, 0, Math.PI * 2); ctx.fill();
  };
  ring(HOUSE_R, "#2f6fb4");
  ring(HOUSE_R * 0.68, "#f7fbff");
  ring(HOUSE_R * 0.38, "#d92c1e");
  ring(17, "#f7fbff");
  ctx.strokeStyle = "rgba(30,70,115,0.35)"; ctx.lineWidth = 1.5;
  for (const r of [HOUSE_R, HOUSE_R * 0.68, HOUSE_R * 0.38, 17]) {
    ctx.beginPath(); ctx.arc(CX, HOUSE_Y, r, 0, Math.PI * 2); ctx.stroke();
  }

  // Lines: centre, tee, back, hog.
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(47,111,180,0.5)";
  ctx.beginPath(); ctx.moveTo(CX, 24); ctx.lineTo(CX, H - 24); ctx.stroke();
  ctx.strokeStyle = "rgba(47,111,180,0.65)";
  line(SHEET_L, HOUSE_Y, SHEET_R, HOUSE_Y);
  line(SHEET_L, BACK_Y, SHEET_R, BACK_Y);
  ctx.strokeStyle = "#d92c1e"; ctx.lineWidth = 7;
  line(SHEET_L, HOG_Y, SHEET_R, HOG_Y);
  ctx.fillStyle = "#b02014";
  ctx.font = "700 13px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("HOG LINE", SHEET_L + 10, HOG_Y - 12);
  ctx.fillStyle = "rgba(30,70,115,0.75)";
  ctx.fillText("BACK LINE", SHEET_L + 10, BACK_Y - 9);
  ctx.textAlign = "right";
  ctx.fillText("TEE LINE", SHEET_R - 10, HOUSE_Y - HOUSE_R - 12);

  // Hacks.
  ctx.fillStyle = "#33506e";
  roundRect(CX - 34, HACK_Y + 16, 26, 10, 4); ctx.fill();
  roundRect(CX + 8, HACK_Y + 16, 26, 10, 4); ctx.fill();
  ctx.fillStyle = "rgba(30,70,115,0.75)";
  ctx.textAlign = "center";
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.fillText("HACK", CX, HACK_Y + 44);

  // Distance ticks up the side.
  ctx.fillStyle = "rgba(30,70,115,0.55)";
  ctx.textAlign = "left";
  for (let i = 1; i <= 5; i++) {
    const y = HACK_Y - i * 116;
    ctx.fillRect(SHEET_L + 4, y, 12, 2);
  }
}
function line(x1, y1, x2, y2) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawTrail() {
  if (trail.length < 2) return;
  // Polished ice: a glossy swept band, bluer and darker than the pebbled
  // sheet around it, with bristle striping across the sweep.
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const [width, style] of [[48, "rgba(96,164,226,0.38)"],
                                [32, "rgba(70,146,218,0.42)"],
                                [16, "rgba(190,228,255,0.65)"]]) {
    ctx.strokeStyle = style; ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(trail[0].x, trail[0].y);
    for (const p of trail) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(38,102,168,0.55)"; ctx.lineWidth = 2.4;
  for (let i = 4; i < trail.length; i += 5) {
    const p = trail[i];
    ctx.beginPath(); ctx.moveTo(p.x - 18, p.y + 7); ctx.lineTo(p.x + 18, p.y - 7); ctx.stroke();
  }
  const head = trail[trail.length - 1];
  ctx.font = "800 13px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.lineWidth = 4; ctx.strokeStyle = "rgba(244,250,255,0.9)";
  ctx.strokeText("brush trail", head.x + 32, head.y + 4);
  ctx.fillStyle = "#17507e";
  ctx.fillText("brush trail", head.x + 32, head.y + 4);
}

function drawStone(s) {
  // Shadow.
  ctx.fillStyle = "rgba(20,50,85,0.3)";
  ctx.beginPath(); ctx.ellipse(s.x + 4, s.y + 6, STONE_R, STONE_R * 0.82, 0, 0, Math.PI * 2); ctx.fill();
  // Granite body.
  const g = ctx.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, STONE_R + 2);
  g.addColorStop(0, "#fdfdfd"); g.addColorStop(0.55, "#c9d2da"); g.addColorStop(1, "#7e8b96");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(50,65,80,0.6)"; ctx.lineWidth = 1.4; ctx.stroke();
  // Running band.
  ctx.strokeStyle = "rgba(90,105,120,0.55)"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R - 3.4, 0, Math.PI * 2); ctx.stroke();
  // Handle in team colour, rotated by spin.
  const colour = s.team === YOU ? "#d92c1e" : "#f2b705";
  const dark = s.team === YOU ? "#8f150c" : "#a87b00";
  ctx.save();
  ctx.translate(s.x, s.y); ctx.rotate(s.angle);
  ctx.fillStyle = colour;
  roundRect(-11, -4.5, 22, 9, 4.5); ctx.fill();
  ctx.fillStyle = dark;
  roundRect(-11, 1.5, 22, 3, 1.5); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  roundRect(-9, -3.6, 12, 2.6, 1.3); ctx.fill();
  ctx.restore();
  // Highlight.
  ctx.fillStyle = "rgba(255,255,255,0.65)";
  ctx.beginPath(); ctx.ellipse(s.x - 6, s.y - 8, 5, 3, -0.6, 0, Math.PI * 2); ctx.fill();
}

function drawBroom(x, y) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(-0.5);
  ctx.fillStyle = "#8a5a2b";
  ctx.fillRect(-2.5, -64, 5, 52);
  ctx.fillStyle = "#e8b23a";
  roundRect(-19, -14, 38, 15, 4); ctx.fill();
  ctx.strokeStyle = "rgba(120,80,10,0.8)"; ctx.lineWidth = 1.6;
  for (let i = -15; i <= 15; i += 5) line(i, -2, i - 3, 6);
  ctx.restore();
}

function predictedPath() {
  // Simulate the delivery to draw the aim curve (with curl).
  let x = CX, y = HACK_Y;
  const v = speedForPower(power);
  let vx = Math.cos(aimAngle) * v, vy = Math.sin(aimAngle) * v;
  const pts = [{ x, y }];
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 6; i++) {
    const speed = Math.hypot(vx, vy);
    if (speed < 4) break;
    if (curl !== 0 && speed > 12) {
      const bend = 30 * Math.max(0, 1 - speed / 330);
      vx += (-vy / speed) * curl * bend * dt;
      vy += (vx / speed) * curl * bend * dt;
    }
    const ns = Math.max(0, speed - FRICTION * dt);
    vx *= ns / speed; vy *= ns / speed;
    x += vx * dt; y += vy * dt;
    if (i % 4 === 0) pts.push({ x, y });
    if (y < BACK_Y - 30) break;
  }
  pts.push({ x, y });
  return pts;
}

function drawAim() {
  if (phase !== "aim" || turnTeam() !== YOU) return;
  const pts = predictedPath();
  ctx.strokeStyle = "rgba(217,44,30,0.85)";
  ctx.lineWidth = 3; ctx.setLineDash([9, 8]); ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  ctx.setLineDash([]);
  const end = pts[pts.length - 1];
  // Ghost stone where it would stop.
  ctx.globalAlpha = 0.45;
  drawStone({ x: end.x, y: end.y, team: YOU, angle: 0 });
  ctx.globalAlpha = 1;
  // Delivery stone in the hack.
  drawStone({ x: CX, y: HACK_Y, team: YOU, angle: curl * 0.5 });
  ctx.fillStyle = "#8f150c";
  ctx.font = "700 13px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("your stone — aim, then slide", CX, HACK_Y - 34);
}

function draw() {
  drawSheet();
  drawTrail();
  drawAim();
  for (const s of stones) drawStone(s);
  const active = movingStone();
  if (active && active.brushed) drawBroom(active.x + 26, active.y - 40);
  else if (phase === "sliding" && active && active.team === YOU && mouse.inside) {
    drawBroom(mouse.x, mouse.y);
  }
  // Shot-rock marker.
  const inHouse = stones.filter((s) => distToButton(s) <= HOUSE_R + STONE_R)
                        .sort((a, b) => distToButton(a) - distToButton(b));
  if (inHouse.length && phase !== "sliding") {
    const s = inHouse[0];
    ctx.strokeStyle = "#ffc93c"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R + 6, 0, Math.PI * 2); ctx.stroke();
    ctx.font = "800 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    const labelW = ctx.measureText("SHOT").width + 12;
    ctx.fillStyle = "#ffc93c";
    roundRect(s.x - labelW / 2, s.y - STONE_R - 26, labelW, 16, 8); ctx.fill();
    ctx.fillStyle = "#4a3200";
    ctx.fillText("SHOT", s.x, s.y - STONE_R - 14);
  }
}

// -------------------------------------------------------------------- loop
let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - lastT) / 1000);
  lastT = now;
  if (charging && phase === "aim") {
    power += chargeDir * dt * 0.55;
    if (power >= 1) { power = 1; chargeDir = -1; }
    if (power <= 0.04) { power = 0.04; chargeDir = 1; }
    updatePanel();
  }
  // Demo boards are posed stills; live games step the physics every frame.
  if (phase === "sliding" && !demoMode) stepPhysics(dt);
  draw();
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------- input
function canvasPos(evt) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (evt.clientX - r.left) * (W / r.width),
    y: (evt.clientY - r.top) * (H / r.height),
  };
}
canvas.addEventListener("pointermove", (evt) => {
  const p = canvasPos(evt);
  mouse = { x: p.x, y: p.y, inside: true };
  if (phase === "aim" && turnTeam() === YOU && !charging) {
    // Aim from the hack toward the pointer, clamped to a sane cone.
    let a = Math.atan2(p.y - HACK_Y, p.x - CX);
    const straight = -Math.PI / 2;
    a = Math.max(straight - 0.24, Math.min(straight + 0.24, a));
    aimAngle = a;
  }
});
canvas.addEventListener("pointerleave", () => { mouse.inside = false; });
canvas.addEventListener("pointerdown", (evt) => {
  ensureAudio();
  if (phase === "aim" && turnTeam() === YOU) {
    charging = true; chargeDir = 1; power = 0.08;
  } else if (phase === "sliding") {
    brushing = true;
  }
});
window.addEventListener("pointerup", () => {
  if (charging) {
    charging = false;
    if (phase === "aim" && turnTeam() === YOU) throwStone(YOU, aimAngle, power, curl);
  }
  brushing = false;
});
window.addEventListener("keydown", (evt) => {
  ensureAudio();
  const k = evt.key.toLowerCase();
  if (k === "arrowleft" || k === "a") aimAngle = Math.max(-Math.PI / 2 - 0.24, aimAngle - 0.008);
  if (k === "arrowright" || k === "d") aimAngle = Math.min(-Math.PI / 2 + 0.24, aimAngle + 0.008);
  if (k === "q") { curl = -1; updatePanel(); }
  if (k === "e") { curl = 1; updatePanel(); }
  if (k === "s") brushing = true;
  if (evt.code === "Space") {
    evt.preventDefault();
    if (!evt.repeat && phase === "aim" && turnTeam() === YOU) {
      charging = true; chargeDir = 1; power = 0.08;
    }
  }
});
window.addEventListener("keyup", (evt) => {
  if (evt.key.toLowerCase() === "s") brushing = false;
  if (evt.code === "Space" && charging) {
    charging = false;
    if (phase === "aim" && turnTeam() === YOU) throwStone(YOU, aimAngle, power, curl);
  }
});

$("throw").addEventListener("click", () => {
  ensureAudio();
  if (phase === "aim" && turnTeam() === YOU) throwStone(YOU, aimAngle, power, curl);
});
$("brush").addEventListener("pointerdown", () => { ensureAudio(); brushing = true; });
$("brush").addEventListener("pointerup", () => { brushing = false; });
$("brush").addEventListener("pointerleave", () => { brushing = false; });
$("new-match").addEventListener("click", newMatch);
$("banner-btn").addEventListener("click", nextEnd);
$("sound").addEventListener("click", () => {
  soundOn = !soundOn;
  $("sound").textContent = "Sound: " + (soundOn ? "on" : "off");
  $("sound").setAttribute("aria-pressed", String(soundOn));
  if (soundOn) ensureAudio();
  if (slideGain && !soundOn) slideGain.gain.value = 0;
});
for (const [id, v] of [["curl-left", -1], ["curl-none", 0], ["curl-right", 1]]) {
  $(id).addEventListener("click", () => { curl = v; updatePanel(); });
}
$("power-wrap").addEventListener("pointerdown", (evt) => {
  const r = $("power-wrap").getBoundingClientRect();
  power = Math.max(0.04, Math.min(1, (evt.clientX - r.left) / r.width));
  updatePanel();
});

// ------------------------------------------------------------- demo scenes
// ?demo=mid|aim|end|title sets up a readable board for screenshots and
// for anyone who wants to see the sheet dressed before playing.
function place(team, x, y, angle) {
  stones.push({ x, y, vx: 0, vy: 0, team, spin: 0, angle: angle || 0,
                moving: false, brushed: false });
}
function setupDemo(kind) {
  if (kind === "title") {
    endScores = { you: [], rival: [] };
    setMessage("Four ends, sixteen stones an end. You throw first — good curling!");
    return;
  }
  // A lived-in third end: two ends scored (4–3), hammer with you.
  endIndex = 2; hammer = YOU;
  endScores = { you: [2, 2], rival: [0, 3] };
  thrown = { you: 5, rival: 5 };
  place(RIVAL, CX + 58, HOUSE_Y - 44, 0.7);    // yellow, top right of house
  place(YOU, CX - 66, HOUSE_Y + 30, -0.4);     // red, left in the 8-foot
  place(RIVAL, CX + 22, HOUSE_Y + 96, 1.9);    // yellow guard-ish, front
  place(YOU, CX - 18, HOUSE_Y - 96, 0.2);      // red behind the tee
  place(RIVAL, CX - 118, HOUSE_Y - 18, -1.2);  // yellow on the 12-foot edge
  place(YOU, CX + 96, HOUSE_Y + 58, 2.6);      // red right side
  if (kind === "mid") {
    // Your sixth stone, sliding in with the sweepers on it.
    const s = { x: CX - 30, y: HOUSE_Y + 196, vx: 0, vy: 0, team: YOU,
                spin: 1, angle: 0.9, moving: true, brushed: true };
    stones.push(s);
    thrown.you = 6;
    phase = "sliding";
    // The brush trail it has polished so far, bending with the curl.
    trail = [];
    for (let i = 0; i <= 26; i++) {
      const t = i / 26;
      trail.push({
        x: CX + 14 - 44 * t * t,
        y: HOG_Y + 128 - t * (HOG_Y + 128 - (HOUSE_Y + 168)),
      });
    }
    setMessage("Sweep! Your stone is curling toward the button — brush trail and all.");
  } else if (kind === "aim") {
    thrown = { you: 5, rival: 6 };
    phase = "aim";
    aimAngle = -Math.PI / 2 + 0.045;
    power = 0.34; curl = -1;
    setMessage("Your stone. The dashed line is the predicted curl — hold Space for weight.");
  } else if (kind === "end") {
    thrown = { you: 8, rival: 8 };
    place(YOU, CX + 8, HOUSE_Y - 12, 0.5);     // red on the button: shot rock
    phase = "banner";
    $("banner-title").textContent = "You take 2 points";
    $("banner-text").textContent =
      "End 3 of 4 done. Score — You 6 · Rival 3. Hammer passes to the rival.";
    $("banner-btn").textContent = "Start end 4";
    $("banner").hidden = false;
    endScores = { you: [2, 2, 2], rival: [0, 3, 0] };
    hammer = RIVAL; // you scored, so the hammer passes over
    setMessage("End 3 done: two reds closer than the best yellow.");
  }
}

if (demoMode) setupDemo(demoMode);
else setMessage("Your stone. Aim with the mouse or ← →, hold Space to charge, release to slide.");
updatePanel();
requestAnimationFrame(frame);
