// One victory-bubble effect per fighter class. Effects are stateless: every particle's
// position is a pure function of the elapsed time `t` (seconds) and a hash of its index,
// so nothing is stored between frames.
//
// An effect is `{ draw, offset?, bodyAlpha? }`:
//   draw({ ctx, t, box, color })  paints over the filled body, before the text. `box` is
//                                  the body rectangle { x, y, w, h, r } in canvas pixels.
//   offset(t) -> [dx, dy]         optional whole-bubble displacement (shake, rise).
//   bodyAlpha(t) -> number        optional body opacity (translucent ghosts).
// Accents are white or drawn outside the body: a stroke in the body's own colour would
// disappear against the fill.

const TAU = Math.PI * 2;

const hash = (i, salt = 0) => {
  const s = Math.sin((i + 1) * 12.9898 + (salt + 1) * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

// Looping progress in [0, 1) for particle i, completing one cycle every `period` seconds.
const cycle = (t, i, period, salt = 0) => (t / period + hash(i, salt)) % 1;

// Point on the rectangle's perimeter. u wraps and runs clockwise from the top-left corner.
function perimeter({ x, y, w, h }, u) {
  let p = (((u % 1) + 1) % 1) * 2 * (w + h);
  if (p < w) return [x + p, y];
  p -= w;
  if (p < h) return [x + w, y + p];
  p -= h;
  if (p < w) return [x + w - p, y + h];
  return [x, y + h - (p - w)];
}

// Scatters particles over time. `at(i, u)` gives the position for progress u in [0, 1).
function sprinkle({ ctx, t }, { n, period, salt = 0, size = 2, color, alpha = 1, at, paint }) {
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const u = cycle(t, i, period, salt);
    const [x, y] = at(i, u);
    const r = size * (0.4 + 0.6 * hash(i, salt + 1));
    ctx.globalAlpha = alpha * Math.sin(Math.PI * u);
    if (paint) {
      paint(ctx, x, y, r, i, u);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }
  }
}

// Ice Sword: crystal spikes fan out of each corner and glints twinkle around the rim.
function iceSword({ ctx, t, box }) {
  const corners = [
    [box.x, box.y, -1, -1],
    [box.x + box.w, box.y, 1, -1],
    [box.x, box.y + box.h, -1, 1],
    [box.x + box.w, box.y + box.h, 1, 1],
  ];
  ctx.fillStyle = "#e8f8ff";
  corners.forEach(([x, y, ox, oy], k) => {
    const len = 16 + 6 * Math.sin(t * 2 + k * 1.7);
    for (let s = -1; s <= 1; s++) {
      const a = Math.atan2(oy, ox) + s * 0.4;
      const reach = len * (s === 0 ? 1.4 : 1);
      const px = -Math.sin(a) * 3.5;
      const py = Math.cos(a) * 3.5;
      ctx.beginPath();
      ctx.moveTo(x + px, y + py);
      ctx.lineTo(x + Math.cos(a) * reach, y + Math.sin(a) * reach);
      ctx.lineTo(x - px, y - py);
      ctx.fill();
    }
  });
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < 6; i++) {
    const [gx, gy] = perimeter(box, hash(i, 1) + t * 0.03);
    ctx.globalAlpha = Math.max(0, Math.sin(t * 5 + i * 2));
    ctx.fillRect(gx - 0.6, gy - 7, 1.2, 14);
    ctx.fillRect(gx - 7, gy - 0.6, 14, 1.2);
  }
}

// Fireball: embers rise from the floor of the bubble and flicker.
function fireball({ ctx, t, box, color }) {
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  sprinkle({ ctx, t }, {
    n: 26,
    period: 1.7,
    size: 2.8,
    color: "#ffe08a",
    at: (i, u) => [box.x + hash(i, 2) * box.w + Math.sin(u * 8 + i) * 5, box.y + box.h - u * box.h * 1.1],
  });
}

// Duplicator: two echoes of the bubble drift beside it, out of step with the original.
function duplicator({ ctx, t, box, color }) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  [[1, 0.4], [2, 0.2]].forEach(([k, alpha]) => {
    const dx = Math.sin(t * 2) * 12 * k;
    const dy = 7 * k;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.roundRect(box.x + dx, box.y + dy, box.w, box.h, box.r);
    ctx.stroke();
  });
}

// Ghost: pale wisps rise above the bubble.
function ghost({ ctx, t, box, color }) {
  sprinkle({ ctx, t }, {
    n: 10,
    period: 2.8,
    size: 10,
    color,
    alpha: 0.25,
    at: (i, u) => [box.x + (0.1 + 0.8 * hash(i, 4)) * box.w + Math.sin(u * 6 + i) * 16, box.y - u * 80],
  });
}

// Alchemist: hollow bubbles of reagent rise through the liquid.
function alchemist({ ctx, t, box }) {
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.6;
  sprinkle({ ctx, t }, {
    n: 12,
    period: 2.2,
    size: 5,
    color: "#ffffff",
    alpha: 0.8,
    at: (i, u) => [box.x + hash(i, 5) * box.w, box.y + box.h - u * box.h],
    paint: (c, x, y, r) => {
      c.beginPath();
      c.arc(x, y, r + 2, 0, TAU);
      c.stroke();
    },
  });
}

// Assassin: one fast diagonal slash flashes across every 2.4 seconds.
function assassin({ ctx, t, box, color }) {
  const period = 2.4;
  const k = Math.floor(t / period);
  const p = (t % period) / period;
  if (p > 0.2) return;
  const f = p / 0.2;
  const y = box.y + box.h * (0.2 + 0.6 * hash(k, 8));
  const x0 = box.x - 40;
  const x1 = box.x + box.w + 40;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.5;
  ctx.globalAlpha = 1 - f;
  ctx.beginPath();
  ctx.moveTo(x0, y + 50);
  ctx.lineTo(x0 + (x1 - x0) * f, y + 50 - 100 * f);
  ctx.stroke();
}

// Mutant: the outline is a living membrane that wobbles at two frequencies.
function mutant({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  ctx.beginPath();
  for (let s = 0; s <= 120; s++) {
    const u = s / 120;
    const [x, y] = perimeter(box, u);
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy) || 1;
    const wob = Math.sin(u * TAU * 3 + t * 4) * 5 + Math.sin(u * TAU * 5 - t * 2.5) * 3;
    const px = x + (dx / len) * wob;
    const py = y + (dy / len) * wob;
    if (s === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.5;
  ctx.globalAlpha = 0.85;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.stroke();
}

// Knight: a polished sheen sweeps across the plate, with rivets in each corner.
function knight({ ctx, t, box }) {
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, box.r);
  ctx.clip();
  const x = box.x - 120 + (box.w + 240) * ((t % 3) / 3);
  const shine = ctx.createLinearGradient(x - 60, 0, x + 60, 0);
  shine.addColorStop(0, "rgba(255,255,255,0)");
  shine.addColorStop(0.5, "rgba(255,255,255,0.55)");
  shine.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = shine;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.fillStyle = "#ffffff";
  ctx.globalAlpha = 0.7;
  [
    [box.x + 12, box.y + 12],
    [box.x + box.w - 12, box.y + 12],
    [box.x + 12, box.y + box.h - 12],
    [box.x + box.w - 12, box.y + box.h - 12],
  ].forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, TAU);
    ctx.fill();
  });
}

// Solar Beam: slowly turning rays radiate from the centre.
function solarBeam({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const reach = Math.hypot(box.w, box.h);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.28;
  for (let k = 0; k < 14; k++) {
    const a = t * 0.35 + (k * TAU) / 14;
    const len = reach * (0.8 + 0.2 * Math.sin(t * 3 + k));
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a - 0.05) * len, cy + Math.sin(a - 0.05) * len);
    ctx.lineTo(cx + Math.cos(a + 0.05) * len, cy + Math.sin(a + 0.05) * len);
    ctx.fill();
  }
}

// Berserker: white speed lines burst outward while the bubble shakes.
function berserker({ ctx, t, box }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  ctx.strokeStyle = "#ffffff";
  ctx.lineCap = "round";
  ctx.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    const u = cycle(t, i, 0.7, 10);
    const a = hash(i, 11) * TAU;
    const r0 = 60 + 220 * u;
    const r1 = r0 + 24 + 30 * hash(i, 12);
    ctx.globalAlpha = 0.5 * Math.sin(Math.PI * u);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.6);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.6);
    ctx.stroke();
  }
}

// Spider: silk spokes and rings at the top corners, and a spider dangling on a thread.
function spider({ ctx, t, box }) {
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  [
    [box.x, box.y, -1, -1],
    [box.x + box.w, box.y, 1, -1],
  ].forEach(([x, y, ox, oy]) => {
    const base = Math.atan2(oy, ox);
    for (let s = -2; s <= 2; s++) {
      const a = base + s * 0.28;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * 46, y + Math.sin(a) * 46);
      ctx.stroke();
    }
    [14, 28, 42].forEach((r) => {
      ctx.beginPath();
      ctx.arc(x, y, r, base - 0.6, base + 0.6);
      ctx.stroke();
    });
  });
  const thx = box.x + box.w / 2;
  const dropY = box.y + 4 + 18 * (0.5 + 0.5 * Math.sin(t * 1.3));
  ctx.globalAlpha = 0.8;
  ctx.beginPath();
  ctx.moveTo(thx, 0);
  ctx.lineTo(thx, dropY);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(thx, dropY + 4, 4, 0, TAU);
  ctx.fill();
}

// Tunneler: dirt clods hop along the floor of the bubble.
function tunneler({ ctx, t, box }) {
  sprinkle({ ctx, t }, {
    n: 16,
    period: 1.5,
    size: 3,
    color: "#8a6a45",
    alpha: 0.95,
    at: (i, u) => [box.x + hash(i, 3) * box.w + (u - 0.5) * 30, box.y + box.h - 240 * u * (1 - u)],
  });
}

// Tornado: three arcs whirl around the bubble at different speeds.
function tornado({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  for (let k = 0; k < 3; k++) {
    const rx = box.w / 2 + 24 + k * 14;
    const ry = box.h / 2 + 12 + k * 10;
    const start = t * (3.2 - k * 0.8) + k * 2.1;
    ctx.globalAlpha = 0.9 - k * 0.25;
    ctx.lineWidth = 3.5 - k;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, start, start + 1.7);
    ctx.stroke();
  }
}

// Meteor: flaming streaks fall diagonally across the bubble.
function meteor({ ctx, t, box, color }) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  for (let i = 0; i < 6; i++) {
    const u = cycle(t, i, 1.5, 33);
    const hx = box.x + box.w + 30 - u * (box.w + 120);
    const hy = box.y - 20 + hash(i, 34) * 30 + u * (box.h + 60);
    ctx.globalAlpha = Math.sin(Math.PI * u);
    ctx.beginPath();
    ctx.moveTo(hx + 30, hy - 22);
    ctx.lineTo(hx, hy);
    ctx.stroke();
  }
}

// Black Hole: debris spirals inward toward the centre.
function blackHole({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const reach = box.w / 2 + 20;
  ctx.fillStyle = color;
  for (let i = 0; i < 28; i++) {
    const u = cycle(t, i, 2.6, 27);
    const r = (1 - u) * reach;
    const a = hash(i, 28) * TAU + u * 7;
    ctx.globalAlpha = Math.sin(Math.PI * u);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.55, 2 + 2 * hash(i, 29), 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.3 + 0.2 * Math.sin(t * 2);
  ctx.beginPath();
  ctx.ellipse(cx, cy, reach, reach * 0.55, 0, 0, TAU);
  ctx.stroke();
}

// Striker: targeting brackets close in on the bubble, lock red, then snap open.
function striker({ ctx, t, box }) {
  const gap = 34 - 18 * (0.5 + 0.5 * Math.sin(t * 2.2));
  ctx.strokeStyle = gap < 18 ? "#ff3b3b" : "#ffffff";
  ctx.lineWidth = 3;
  ctx.lineCap = "square";
  ctx.globalAlpha = 1;
  [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ].forEach(([ox, oy]) => {
    const cornerX = ox < 0 ? box.x : box.x + box.w;
    const cornerY = oy < 0 ? box.y : box.y + box.h;
    const px = cornerX + ox * gap;
    const py = cornerY + oy * gap;
    ctx.beginPath();
    ctx.moveTo(px - ox * 18, py);
    ctx.lineTo(px, py);
    ctx.lineTo(px, py - oy * 18);
    ctx.stroke();
  });
}

// Reaper: a pale scythe arc sweeps across, and souls drift upward.
function reaper({ ctx, t, box, color }) {
  const p = (t % 3.2) / 3.2;
  if (p < 0.5) {
    const k = p / 0.5;
    const start = -Math.PI * 0.75 + k * Math.PI * 0.9;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.globalAlpha = Math.sin(Math.PI * k);
    ctx.beginPath();
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w * 0.56, box.h * 0.9, 0, start, start + 0.6);
    ctx.stroke();
  }
  sprinkle({ ctx, t }, {
    n: 8,
    period: 3.2,
    salt: 30,
    size: 3,
    color,
    alpha: 0.6,
    at: (i, u) => [box.x + hash(i, 31) * box.w + Math.sin(u * 6 + i) * 10, box.y + box.h - u * (box.h + 40)],
  });
}

// Vampire: blood drips from the bottom edge while a red glow pulses around the rim.
function vampire({ ctx, t, box }) {
  const blood = "#8e0f1f";
  ctx.strokeStyle = "rgba(255,32,64,0.5)";
  ctx.lineWidth = 2;
  ctx.shadowColor = "#ff2040";
  ctx.shadowBlur = 18 + 10 * Math.sin(t * 2);
  ctx.beginPath();
  ctx.roundRect(box.x - 4, box.y - 4, box.w + 8, box.h + 8, box.r + 4);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = blood;
  ctx.fillStyle = blood;
  ctx.lineCap = "round";
  ctx.lineWidth = 3;
  const floor = box.y + box.h;
  for (let i = 0; i < 7; i++) {
    const x = box.x + (0.08 + (0.84 * (i + 0.5)) / 7) * box.w;
    const len = 6 + 34 * cycle(t, i, 3.2, 32);
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.moveTo(x, floor - 2);
    ctx.lineTo(x, floor + len);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, floor + len, 3.5, 0, TAU);
    ctx.fill();
  }
}

// Mahoraga: a ring of ticks turns around the bubble like a wheel.
function mahoraga({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rx = box.w / 2 + 30;
  const ry = box.h / 2 + 26;
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = 3;
  for (let k = 0; k < 8; k++) {
    const a = -t * 0.7 + (k * TAU) / 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (rx - 8), cy + Math.sin(a) * (ry - 8));
    ctx.lineTo(cx + Math.cos(a) * (rx + 8), cy + Math.sin(a) * (ry + 8));
    ctx.stroke();
  }
}

// Snake: a serpent slithers around the rim, its head leading.
function snake({ ctx, t, box, color }) {
  const segments = 16;
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  for (let s = 0; s < segments; s++) {
    const [x, y] = perimeter(box, t / 5 - s * 0.012);
    const k = 1 - s / segments;
    ctx.globalAlpha = 0.25 + 0.75 * k;
    ctx.beginPath();
    ctx.arc(x, y, 1.5 + 4 * k, 0, TAU);
    ctx.fill();
  }
}

// Laser Beam: a bright line scans up and down across the bubble.
function laser({ ctx, t, box, color }) {
  const y = box.y - 8 + (box.h + 16) * (0.5 + 0.5 * Math.sin(t * 2.2));
  const x0 = box.x - 14;
  const x1 = box.x + box.w + 14;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.strokeStyle = color;
  ctx.lineWidth = 7;
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.8;
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
}

// Ninja: smoke rolls off each corner, and a shuriken spins at the top-right.
function ninja({ ctx, t, box }) {
  ctx.fillStyle = "#c9ced6";
  [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x, box.y + box.h],
    [box.x + box.w, box.y + box.h],
  ].forEach(([x, y], k) => {
    for (let p = 0; p < 3; p++) {
      const idx = k * 3 + p;
      const u = cycle(t, idx, 1.8, 13);
      ctx.globalAlpha = 0.4 * (1 - u);
      ctx.beginPath();
      ctx.arc(x + (hash(idx, 14) - 0.5) * 20, y + (hash(idx, 15) - 0.5) * 20, 6 + 14 * u, 0, TAU);
      ctx.fill();
    }
  });
  const sx = box.x + box.w + 14;
  const sy = box.y - 10;
  const spin = t * 7;
  ctx.fillStyle = "#ffffff";
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = spin + (k * Math.PI) / 4;
    const r = k % 2 === 0 ? 11 : 3.5;
    ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

// Spearman: a spear thrusts in from the left, holds, and withdraws.
function spearman({ ctx, t, box }) {
  const p = (t % 2.2) / 2.2;
  const thrust = p < 0.4 ? p / 0.4 : p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
  const tipX = box.x - 60 + thrust * 160;
  const y = box.y + box.h / 2;
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 3.5;
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  ctx.moveTo(tipX - 150, y);
  ctx.lineTo(tipX - 6, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tipX + 4, y);
  ctx.lineTo(tipX - 8, y - 7);
  ctx.lineTo(tipX - 8, y + 7);
  ctx.closePath();
  ctx.fill();
}

// Gunner: tracer rounds stream across the bubble, with a muzzle flash on each shot.
function gunner({ ctx, t, box }) {
  ctx.shadowColor = "#ffd54a";
  ctx.shadowBlur = 8;
  ctx.strokeStyle = "#ffe9a8";
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.9;
  for (let i = 0; i < 5; i++) {
    const u = cycle(t, i, 0.9, 16);
    const y = box.y + box.h * (0.15 + 0.7 * hash(i, 17));
    const x = box.x - 60 + (box.w + 120) * u;
    ctx.beginPath();
    ctx.moveTo(x - 36, y);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  const flash = (t % 0.9) / 0.9;
  if (flash < 0.12) {
    ctx.fillStyle = "#ffe9a8";
    ctx.globalAlpha = 1 - flash / 0.12;
    ctx.beginPath();
    ctx.arc(box.x - 16, box.y + box.h / 2, 14 * (1 - flash / 0.12) + 4, 0, TAU);
    ctx.fill();
  }
}

// Samurai: cherry petals drift down, and a curved blade slash cuts across every 3 seconds.
function samurai({ ctx, t, box }) {
  sprinkle({ ctx, t }, {
    n: 14,
    period: 4.2,
    size: 4,
    color: "#ffd6e0",
    alpha: 0.9,
    at: (i, u) => [box.x + hash(i, 18) * box.w + Math.sin(u * TAU * 2 + i) * 14, box.y - 16 + u * (box.h + 40)],
    paint: (c, x, y, r, i, u) => {
      c.beginPath();
      c.ellipse(x, y, r * 1.6, r * 0.8, u * TAU * 2 + i, 0, TAU);
      c.fill();
    },
  });
  const p = (t % 3) / 3;
  if (p < 0.2) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.globalAlpha = 1 - p / 0.2;
    ctx.beginPath();
    ctx.moveTo(box.x - 10, box.y + box.h * 0.8);
    ctx.quadraticCurveTo(box.x + box.w * 0.5, box.y - 40, box.x + box.w + 10, box.y + box.h * 0.2);
    ctx.stroke();
  }
}

// Grappler: a hook shoots out from the bottom-left corner on a chain, then reels back in.
function grappler({ ctx, t, box }) {
  const p = (t % 2.4) / 2.4;
  const ext = p < 0.5 ? p * 2 : (1 - p) * 2;
  const ax = box.x + 30;
  const ay = box.y + box.h;
  const tx = ax - 20 * ext;
  const ty = ay + 46 * ext;
  const angle = Math.atan2(ty - ay, tx - ax);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.95;
  for (let k = 1; k <= 5; k++) {
    const f = k / 6;
    ctx.beginPath();
    ctx.ellipse(ax + (tx - ax) * f, ay + (ty - ay) * f, 4, 2.2, angle, 0, TAU);
    ctx.stroke();
  }
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(tx, ty, 4.5, 0, TAU);
  ctx.fill();
}

// Mine Layer: mines sit along the rim, arming and blinking, with a pulse ring on each.
function mineLayer({ ctx, t, box }) {
  for (let i = 0; i < 8; i++) {
    const [x, y] = perimeter(box, (i + 0.5) / 8);
    const armed = Math.sin(t * 6 + i * 1.3) > -0.2;
    ctx.globalAlpha = armed ? 1 : 0.35;
    ctx.fillStyle = "#1b1b22";
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ff3b3b";
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, TAU);
    ctx.fill();
    const pulse = (t * 1.2 + i * 0.17) % 1;
    ctx.strokeStyle = "#ff3b3b";
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = (1 - pulse) * 0.7;
    ctx.beginPath();
    ctx.arc(x, y, 4 + 14 * pulse, 0, TAU);
    ctx.stroke();
  }
}

// Gambler: gold coins flip and hop along the floor of the bubble.
function gambler({ ctx, t, box }) {
  [0.1, 0.25, 0.75, 0.9].forEach((frac, i) => {
    const x = box.x + box.w * frac;
    const y = box.y + box.h + 14 - 6 * Math.abs(Math.sin(t * 2.4 + i * 1.1));
    const flip = Math.cos(t * 5 + i);
    ctx.fillStyle = "#ffd54a";
    ctx.strokeStyle = "#7a5a00";
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(1.5, 9 * Math.abs(flip)), 9, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
  });
}

// Dragon: flames lick up from the bottom edge.
function dragon({ ctx, t, box }) {
  const base = box.y + box.h;
  const n = 14;
  ctx.shadowColor = "#ff6a00";
  ctx.shadowBlur = 10;
  ctx.fillStyle = "#ff7a1a";
  for (let k = 0; k < n; k++) {
    const x = box.x + ((k + 0.5) / n) * box.w;
    const h = 26 * (0.6 + 0.4 * Math.sin(t * 9 + k * 1.7));
    const tipX = x + Math.sin(t * 7 + k) * 4;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(x - 9, base);
    ctx.quadraticCurveTo(x - 4, base - h * 0.5, tipX, base - h);
    ctx.quadraticCurveTo(x + 4, base - h * 0.5, x + 9, base);
    ctx.fill();
  }
}

// Mimic: the outline copies other shapes in turn (a rounded box, an oval, a diamond).
function mimic({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const shape = Math.floor(t / 1.2) % 3;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.globalAlpha = 0.45 + 0.4 * Math.sin(((t % 1.2) / 1.2) * Math.PI);
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  if (shape === 0) {
    ctx.roundRect(box.x - 14, box.y - 14, box.w + 28, box.h + 28, box.r + 14);
  } else if (shape === 1) {
    ctx.ellipse(cx, cy, box.w / 2 + 14, box.h / 2 + 14, 0, 0, TAU);
  } else {
    ctx.moveTo(cx, box.y - 14);
    ctx.lineTo(box.x + box.w + 14, cy);
    ctx.lineTo(cx, box.y + box.h + 14);
    ctx.lineTo(box.x - 14, cy);
    ctx.closePath();
  }
  ctx.stroke();
}

// Yeti: snow is piled along the top edge and keeps falling.
function yeti({ ctx, t, box }) {
  ctx.fillStyle = "#ffffff";
  ctx.globalAlpha = 0.95;
  for (let k = 0; k < 12; k++) {
    const x = box.x + ((k + 0.5) / 12) * box.w;
    const r = 6 + 4 * hash(k, 22);
    ctx.beginPath();
    ctx.arc(x, box.y + 2, r, Math.PI, 0);
    ctx.fill();
  }
  sprinkle({ ctx, t }, {
    n: 36,
    period: 5,
    salt: 23,
    size: 1.8,
    color: "#ffffff",
    alpha: 0.85,
    at: (i, u) => [box.x - 20 + hash(i, 24) * (box.w + 40) + Math.sin(u * TAU + i) * 10, box.y - 16 + u * (box.h + 40)],
  });
}

// Summoner: six summon slots around the bubble light up in turn, each with a burst.
function summoner({ ctx, t, box, color }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rx = box.w / 2 + 22;
  const ry = box.h / 2 + 18;
  const active = Math.floor(t * 2) % 6;
  const f = (t * 2) % 1;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  for (let k = 0; k < 6; k++) {
    const a = (k * TAU) / 6 - Math.PI / 2;
    const x = cx + Math.cos(a) * rx;
    const y = cy + Math.sin(a) * ry;
    ctx.globalAlpha = k === active ? 1 : 0.3;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, TAU);
    ctx.fill();
    if (k === active) {
      ctx.globalAlpha = 1 - f;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 4 + 16 * f, 0, TAU);
      ctx.stroke();
    }
  }
}

// Fallback for any class without its own effect: plain sparkles.
function sparkle({ ctx, t, box }) {
  sprinkle({ ctx, t }, {
    n: 12,
    period: 2,
    size: 2,
    color: "#ffffff",
    at: (i, u) => [box.x + hash(i, 35) * box.w, box.y + hash(i, 36) * box.h + u * 6],
  });
}

const DEFAULT_EFFECT = { draw: sparkle };

export const VICTORY_EFFECTS = {
  "Ice Sword": { draw: iceSword },
  "Fireball": { draw: fireball },
  "Duplicator": { draw: duplicator },
  "Ghost": { draw: ghost, bodyAlpha: (t) => 0.6 + 0.4 * Math.sin(t * 3) },
  "Alchemist": { draw: alchemist },
  "Assassin": { draw: assassin },
  "Mutant": { draw: mutant },
  "Knight": { draw: knight },
  "Solar Beam": { draw: solarBeam },
  "Berserker": { draw: berserker, offset: (t) => [Math.sin(t * 61) * 2.2, Math.cos(t * 47) * 1.6] },
  "Spider": { draw: spider },
  "Tunneler": { draw: tunneler, offset: (t) => [0, (1 - Math.min(1, t / 0.7)) ** 3 * 40] },
  "Tornado": { draw: tornado },
  "Meteor": { draw: meteor },
  "Black Hole": { draw: blackHole },
  "Striker": { draw: striker },
  "Reaper": { draw: reaper },
  "Vampire": { draw: vampire },
  "Mahoraga": { draw: mahoraga },
  "Snake": { draw: snake },
  "Laser Beam": { draw: laser },
  "Ninja": { draw: ninja },
  "Spearman": { draw: spearman },
  "Gunner": { draw: gunner },
  "Samurai": { draw: samurai },
  "Grappler": { draw: grappler },
  "Mine Layer": { draw: mineLayer },
  "Gambler": { draw: gambler },
  "Dragon": { draw: dragon },
  "Mimic": { draw: mimic },
  "Yeti": { draw: yeti },
  "Summoner": { draw: summoner },
};

export function effectFor(name) {
  return VICTORY_EFFECTS[name] ?? DEFAULT_EFFECT;
}
