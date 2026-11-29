// Simple decorative patterns painted inside each fighter's body outline.
//
// Painters draw in body-local unit space: the origin is the fighter's centre and
// the collision radius is 1. drawBodyPattern scales the context to the real radius,
// so a pattern grows and shrinks with its body. The caller clips to the body shape
// first, so painters may draw past the edge without spilling out.

const TAU = Math.PI * 2;

// Set while a body is painted and cleared afterwards. Every pattern shape is drawn
// in the body's outline colour (the game keeps each class to one body colour, and
// BodyPatterns.test.js enforces it), so a pattern can only be told apart from the
// body as a change in TONE. The authored colours are therefore a tonal map:
//
//   dark  -> opaque outline colour   (drawn densest, reads as structure)
//   mid   -> medium
//   light -> translucent             (lets the lit body through - a highlight)
//
// A light/dark alternating pattern survives as a real tonal alternation, which is
// what keeps every emblem legible after its hues have collapsed into one colour.
let ink = null;

const parseInk = color => {
    const hex = /^#([0-9a-f]{6})$/i.exec(color);
    if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16));
    return color.match(/\d+/g).slice(0, 3).map(Number);
};

const luminance = color => {
    const [r, g, b] = color.match(/\d+/g)?.slice(0, 3).map(Number) ?? [255, 255, 255];
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

const INK_MIN = 0.12;
const INK_SPAN = 0.86;

// Bright authored colours are laid on faintly and dark ones densely, so a painter's
// light/dark sections keep their relationship. Authored alpha only modulates it.
const inkAlpha = color => {
    const authored = Number(/([\d.]+)\)\s*$/.exec(color)?.[1] ?? 1);
    return Math.max(INK_MIN, (1 - luminance(color)) * INK_SPAN) * (0.45 + authored * 0.55);
};

const recolor = color => (ink ? `rgba(${ink.join(", ")}, ${inkAlpha(color).toFixed(2)})` : color);

const fillPath = (ctx, color) => {
    ctx.fillStyle = recolor(color);
    ctx.fill();
};

const strokePath = (ctx, color, width) => {
    ctx.strokeStyle = recolor(color);
    ctx.lineWidth = width;
    ctx.stroke();
};

const trace = (ctx, points, closed = true) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    if (closed) ctx.closePath();
};

// Base wash over the whole body so the design covers the full silhouette. It is
// deliberately faint: the body gradient runs white -> outline colour -> black, so
// the outer half of every body is already dark. A faint wash keeps that gradient
// intact, and the dense strokes of the pattern then stand out across the whole
// disc instead of only where the gradient happens to be dark.
const BASE_ALPHA = 0.14;
const WASH_DARKEN = 0.3;

const tint = (ctx, color) => {
    const [r, g, b] = color.match(/\d+/g).map(Number).map(v => Math.round(v * WASH_DARKEN));
    ctx.fillStyle = ink
        ? `rgba(${ink.join(", ")}, ${BASE_ALPHA})`
        : `rgba(${r}, ${g}, ${b}, ${BASE_ALPHA})`;
    ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
};

const dot = (ctx, x, y, r, color) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    fillPath(ctx, color);
};

// A soft radial pool of light. The outer colour is transparent in the authored
// palette, so the gradient fades out into the body instead of ending on a hard disc.
const glow = (ctx, x, y, r, inner, outer) => {
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, recolor(inner));
    grad.addColorStop(1, recolor(outer));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
};



const hexPoints = (cx, cy, r) => Array.from({ length: 6 }, (_, k) => [
    cx + Math.cos((k * Math.PI) / 3) * r,
    cy + Math.sin((k * Math.PI) / 3) * r
]);

const diamondPoints = (cx, cy, halfWidth, halfHeight) => [
    [cx, cy - halfHeight],
    [cx + halfWidth, cy],
    [cx, cy + halfHeight],
    [cx - halfWidth, cy]
];

const chamferPlate = (ctx, x, y, halfW, halfH, cut) => trace(ctx, [
    [x - halfW + cut, y - halfH],
    [x + halfW - cut, y - halfH],
    [x + halfW, y - halfH + cut],
    [x + halfW, y + halfH - cut],
    [x + halfW - cut, y + halfH],
    [x - halfW + cut, y + halfH],
    [x - halfW, y + halfH - cut],
    [x - halfW, y - halfH + cut]
]);

const heart = (ctx, x, y, size) => {
    ctx.beginPath();
    ctx.moveTo(x, y + size * 0.5);
    ctx.bezierCurveTo(x - size, y, x - size * 0.5, y - size, x, y - size * 0.35);
    ctx.bezierCurveTo(x + size * 0.5, y - size, x + size, y, x, y + size * 0.5);
    ctx.closePath();
};

// Rows of cells where every other row is offset by half a cell.
const staggeredGrid = (rows, cols, cellX, cellY, draw) => {
    for (let row = -rows; row <= rows; row++) {
        for (let col = -cols; col <= cols; col++) {
            const offset = row % 2 ? cellX / 2 : 0;
            draw(col * cellX + offset, row * cellY, row + col);
        }
    }
};

// Parallel lines at `angle`; with a spacing below the line width they cover the body.
const hatch = (ctx, angle, spacing, color, width) => {
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    for (let i = -6; i <= 6; i++) {
        ctx.moveTo(-2, i * spacing);
        ctx.lineTo(2, i * spacing);
    }
    strokePath(ctx, color, width);
    ctx.restore();
};

// Flat-topped honeycomb centred on the origin. (i - j) mod 3 never matches across an edge.
const hexGrid = (radius, draw) => {
    const ax = 1.5 * radius;
    const ay = (Math.sqrt(3) * radius) / 2;
    const by = Math.sqrt(3) * radius;
    for (let j = -6; j <= 6; j++) {
        for (let i = -6; i <= 6; i++) {
            const x = i * ax;
            const y = i * ay + j * by;
            if (Math.hypot(x, y) <= 1.6) draw(x, y, (((i - j) % 3) + 3) % 3);
        }
    }
};

const smoothTrace = (ctx, points) => {
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n = points.length;
    const start = mid(points[n - 1], points[0]);
    ctx.beginPath();
    ctx.moveTo(start[0], start[1]);
    points.forEach((p, i) => {
        const m = mid(p, points[(i + 1) % n]);
        ctx.quadraticCurveTo(p[0], p[1], m[0], m[1]);
    });
    ctx.closePath();
};

const blobPoints = (cx, cy, r, phase) => Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * TAU;
    const k = 1 + 0.22 * Math.sin(3 * a + phase) + 0.1 * Math.cos(5 * a - phase);
    return [cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k];
});

// Deterministic pseudo-random in 0..1, so the "scattered" details land in the same
// place on every frame instead of shimmering.
const noise = n => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
};

// Point at polar (a, r) about (cx, cy).
const polar = (cx, cy, a, r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];

// Applies `draw` to a context rotated to `angle`, so a row of shapes can be
// drawn "pointing along" any direction.
const withRotation = (ctx, angle, draw) => {
    ctx.save();
    ctx.rotate(angle);
    draw();
    ctx.restore();
};

// Rings of points radiating outward, `count` more of them per ring so the gaps stay
// even: a full-body lattice of nodes for the web, network and orbit patterns.
const radialNodes = (rings, count, step) => {
    const nodes = [];
    for (let ring = 0; ring < rings; ring++) {
        const r = step * (ring + 1);
        const n = count + ring * 2;
        const offset = ring * Math.PI / n;
        for (let k = 0; k < n; k++) {
            const [x, y] = polar(0, 0, offset + (k / n) * TAU, r);
            nodes.push({ x, y, ring, a: offset + (k / n) * TAU, r });
        }
    }
    return nodes;
};

// A pointed crystal shard radiating from (x, y) along `angle`.
const shard = (ctx, x, y, angle, length, halfWidth, color, edge = "rgba(255, 255, 255, 0.8)") => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    trace(ctx, [
        [0, -halfWidth],
        [length * 0.55, -halfWidth * 0.55],
        [length, 0],
        [length * 0.55, halfWidth * 0.55],
        [0, halfWidth]
    ]);
    fillPath(ctx, color);
    strokePath(ctx, edge, 0.03);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(length * 0.9, 0);
    strokePath(ctx, "rgba(255, 255, 255, 0.45)", 0.018);
    ctx.restore();
};

// A tapering spiral ribbon: `turns` revolutions from radius r0 out to r1, `width`
// at the centre narrowing to a third of that at the rim.
const spiralBand = (ctx, cx, cy, phase, turns, r0, r1, width, color) => {
    const steps = Math.max(30, Math.ceil(turns * 28));
    const outer = [];
    const inner = [];
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = phase + t * turns * TAU;
        const r = r0 + (r1 - r0) * t;
        const w = width * (0.35 + 0.65 * t);
        outer.push(polar(cx, cy, a, r + w));
        inner.push(polar(cx, cy, a, r - w));
    }
    trace(ctx, [...outer, ...inner.reverse()]);
    fillPath(ctx, color);
};

// A teardrop flame whose base sits at (bx, by) and whose tip points along `direction`.
const flame = (ctx, bx, by, direction, length, width, color) => {
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(direction);
    ctx.beginPath();
    ctx.moveTo(0, -width);
    ctx.bezierCurveTo(length * 0.4, -width * 1.2, length * 0.75, -width * 0.2, length, 0);
    ctx.bezierCurveTo(length * 0.7, width * 0.5, length * 0.35, width * 1.1, 0, width);
    ctx.closePath();
    fillPath(ctx, color);
    ctx.restore();
};

// A band between two radii, i.e. one ring segment of the disc.
const arcBand = (ctx, cx, cy, r0, r1, a0, a1, color) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r1, a0, a1);
    ctx.arc(cx, cy, r0, a1, a0, true);
    ctx.closePath();
    fillPath(ctx, color);
};

// A zigzag line from (x0, y0) to (x1, y1) whose interior points wobble sideways.
const jagged = (x0, y0, x1, y1, steps, amp, seed) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len;
    const ny = dx / len;
    return Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps;
        const side = i === 0 || i === steps ? 0 : Math.sin(seed * 7.3 + i * 2.9) * amp;
        return [x0 + dx * t + nx * side, y0 + dy * t + ny * side];
    });
};

// Every painter below follows the same shape: `tint` washes the whole silhouette,
// then a repeating motif is laid over the full -1..1 disc so the body reads as a
// finished emblem instead of a plain gradient between a few scattered shapes.
// Light colours are used for interiors and darker ones for borders, so the
// design stays legible once the outline colour tints the whole pattern.
const PAINTERS = {
    "Ice Sword": ctx => {
        tint(ctx, "rgba(40, 110, 170, 0.92)");
        // Shattered pane: triangular facets radiating from the centre...
        const facets = 9;
        for (let k = 0; k < facets; k++) {
            const a0 = (k / facets) * TAU + 0.18;
            const a1 = ((k + 1) / facets) * TAU + 0.18;
            const mid = (a0 + a1) / 2;
            trace(ctx, [[0, 0], polar(0, 0, a0, 1.25), polar(0, 0, mid, 1.05), polar(0, 0, a1, 1.25)]);
            fillPath(ctx, k % 2 ? "rgba(190, 235, 255, 0.55)" : "rgba(110, 190, 240, 0.55)");
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(...polar(0, 0, a0, 1.2));
            strokePath(ctx, "rgba(255, 255, 255, 0.85)", 0.035);
        }
        // ...crossed by thin fracture lines that run across several facets.
        for (let k = 0; k < facets; k++) {
            const a = (k / facets) * TAU + 0.6;
            const start = polar(0, 0, a, 0.25 + 0.15 * noise(k));
            const bend = polar(0, 0, a + 0.25, 0.62);
            const end = polar(0, 0, a + 0.1, 1.12);
            trace(ctx, [start, bend, end], false);
            strokePath(ctx, "rgba(225, 248, 255, 0.7)", 0.022);
        }
        // Crystalline shards pointing in every direction, layered over the facets.
        for (let k = 0; k < 11; k++) {
            const a = (k / 11) * TAU + 0.1;
            shard(ctx, ...polar(0, 0, a, 0.15 + 0.3 * noise(k + 4)), a, 0.55 + 0.25 * noise(k + 9), 0.11,
                k % 2 ? "rgba(235, 250, 255, 0.85)" : "rgba(150, 215, 250, 0.85)");
        }
        dot(ctx, 0, 0, 0.12, "rgba(255, 255, 255, 0.9)");
    },

    Fireball: ctx => {
        tint(ctx, "rgba(140, 45, 5, 0.9)");
        // Three counter-twisting rings of layered flame tongues fill the disc. The
        // middle fires are drawn first at full strength, then the outer ring is
        // darkened, so the flames overlap in depth order rather than as equal blobs.
        const ringsOf = [
            { count: 7, radius: 0.8, length: 0.5, width: 0.15, streak: "rgba(255, 215, 120, 1)", body: "rgba(70, 18, 2, 1)", twist: 0.9 },
            { count: 8, radius: 0.52, length: 0.76, width: 0.2, streak: "rgba(255, 250, 220, 1)", body: "rgba(120, 32, 4, 1)", twist: 0.45 },
            { count: 8, radius: 0.24, length: 0.9, width: 0.22, streak: "rgba(255, 255, 245, 1)", body: "rgba(255, 170, 60, 1)", twist: 0 }
        ];
        ringsOf.forEach(({ count, radius, length, width, streak, body, twist }) => {
            for (let k = 0; k < count; k++) {
                const a = (k / count) * TAU + twist;
                const [x, y] = polar(0, 0, a, radius);
                flame(ctx, x, y, a + 0.8, length, width, body);
                // A bright inner flame per tongue, offset toward its base.
                flame(ctx, ...polar(0, 0, a, radius + 0.06), a + 0.8, length * 0.55, width * 0.42, streak);
            }
        });
        // Curved streaks in the gaps between the tongues.
        for (let k = 0; k < 12; k++) {
            const a = (k / 12) * TAU + 0.2;
            ctx.beginPath();
            ctx.arc(0, 0, 0.4 + 0.45 * noise(k), a, a + 0.75);
            strokePath(ctx, "rgba(255, 245, 200, 1)", 0.04);
        }
        dot(ctx, 0, 0, 0.1, "rgba(255, 255, 240, 1)");
    },

    Duplicator: ctx => {
        tint(ctx, "rgba(120, 120, 150, 0.92)");
        // Clusters of shrinking copies: each cluster is one body that has split into
        // smaller echoes of itself, pointing away from where it split.
        const fills = ["rgba(235, 238, 255, 0.9)", "rgba(190, 196, 235, 0.85)", "rgba(150, 156, 205, 0.8)", "rgba(112, 118, 170, 0.75)"];
        const clusters = [[0, 0], [0.7, 0.45], [-0.65, 0.55], [0.55, -0.7], [-0.6, -0.55], [0, 0.85], [0, -0.9], [0.92, -0.1], [-0.95, 0.05]];
        clusters.forEach(([cx, cy], c) => {
            const toward = Math.atan2(cy, cx);
            for (let i = 0; i < 4; i++) {
                const r = 0.3 - i * 0.06;
                const [x, y] = i === 0 ? [cx, cy] : polar(cx, cy, toward + i * 0.9, i * (r + 0.06));
                ctx.beginPath();
                ctx.arc(x, y, r, 0, TAU);
                fillPath(ctx, fills[(i + c) % 4]);
                strokePath(ctx, "rgba(60, 65, 100, 0.55)", 0.028);
                if (i > 0) dot(ctx, x - r * 0.25, y - r * 0.3, r * 0.22, "rgba(255, 255, 255, 0.7)");
            }
        });
    },

    Ghost: ctx => {
        tint(ctx, "rgba(150, 165, 195, 0.9)");
        // Soft overlapping wisps: dark rounded streams drifting across a pale body,
        // each one fading out at both ends so the edges stay soft.
        for (let k = 0; k < 6; k++) {
            const x0 = -0.9 + k * 0.36;
            const points = [];
            for (let i = 0; i <= 16; i++) {
                const y = -1.2 + i * 0.15;
                points.push([x0 + Math.sin(y * 3.4 + k * 1.3) * 0.2, y]);
            }
            // Tapering stream: a fat middle and thin ends, drawn as stacked strokes.
            [0.3, 0.24, 0.18].forEach((width, i) => {
                trace(ctx, points, false);
                strokePath(ctx, i === 1 ? "rgba(40, 48, 70, 0.9)" : "rgba(70, 82, 110, 0.85)", width);
            });
        }
        // Bright pale curls between the streams: the vapour's lit edges.
        for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            for (let i = 0; i <= 30; i++) {
                const t = i / 30;
                const [x, y] = polar(0, 0, k * (TAU / 4) + t * 2.1, 0.2 + t * 0.85);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            strokePath(ctx, "rgba(255, 255, 255, 0.95)", 0.05);
        }
        dot(ctx, 0, 0, 0.14, "rgba(255, 255, 255, 0.95)");
    },

    Alchemist: ctx => {
        tint(ctx, "rgba(50, 20, 75, 0.92)");
        // Concentric bands of brew spiralling out from the centre. Each band is
        // bright or dark in turn, so the swirl still reads once every colour has
        // been reduced to the body's ink.
        const shades = [
            "rgba(255, 255, 255, 1)",
            "rgba(25, 8, 40, 1)",
            "rgba(240, 235, 255, 1)",
            "rgba(40, 14, 60, 1)",
            "rgba(255, 255, 255, 1)",
            "rgba(30, 10, 45, 1)"
        ];
        shades.forEach((color, k) => {
            arcBand(ctx, 0, 0, k * 0.17, (k + 1) * 0.19, k * 0.9, k * 0.9 + TAU * 1.08, color);
        });
        // Thin spiral highlights winding through the bands.
        for (let k = 0; k < 2; k++) {
            ctx.beginPath();
            for (let i = 0; i <= 60; i++) {
                const t = i / 60;
                const [x, y] = polar(0, 0, k * Math.PI + t * TAU * 1.6, 0.1 + t * 0.98);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.035);
        }
        // Scattered ingredient specks, sized unevenly like bubbles.
        for (let k = 0; k < 26; k++) {
            const [x, y] = polar(0, 0, noise(k) * TAU, 0.12 + 0.95 * noise(k + 31));
            dot(ctx, x, y, 0.03 + 0.04 * noise(k + 7), k % 4 ? "rgba(255, 255, 255, 1)" : "rgba(0, 0, 0, 1)");
        }
    },

    Assassin: ctx => {
        tint(ctx, "rgba(20, 20, 30, 0.92)");
        // Crossing diagonal slashes at several angles: the body itself is a blade
        // mark. Wide dark lanes with a bright edge on one side of each slash, so the
        // crossings read as sharp blades rather than a hatching pattern.
        [
            { from: [-1.3, -0.45], to: [1.3, 0.85] },
            { from: [-1.3, 0.35], to: [1.3, -0.95] },
            { from: [-1.3, -0.15], to: [1.3, 1.05] },
            { from: [-1.3, 0.95], to: [1.3, -0.25] },
            { from: [-1.3, -0.95], to: [1.3, 0.05] }
        ].forEach(({ from, to }, k) => {
            trace(ctx, [from, to], false);
            strokePath(ctx, "rgba(10, 10, 16, 1)", 0.24);
            trace(ctx, [[from[0], from[1] + 0.09], [to[0], to[1] + 0.09]], false);
            strokePath(ctx, k % 2 ? "rgba(160, 168, 220, 1)" : "rgba(255, 255, 255, 1)", 0.035);
        });
        // A storm-grey glint across the centre where the blades cross.
        glow(ctx, 0, 0, 0.34, "rgba(235, 240, 255, 1)", "rgba(140, 150, 200, 0)");
    },

    Mutant: ctx => {
        tint(ctx, "rgba(25, 75, 55, 0.92)");
        // Uneven organic patches, roughly cell-sized, in two shells around the core.
        // Position, size and colour all drift, so no two patches match.
        const palette = [
            "rgba(255, 255, 255, 1)",
            "rgba(38, 30, 20, 1)",
            "rgba(240, 230, 190, 1)",
            "rgba(70, 60, 40, 1)",
            "rgba(255, 250, 235, 1)",
            "rgba(20, 16, 10, 1)"
        ];
        for (let k = 0; k < 26; k++) {
            const a = (k / 26) * TAU + 0.35 * noise(k);
            const shell = k % 3 === 0 ? 0.35 : 0.62 + 0.38 * noise(k + 5);
            const [x, y] = polar(0, 0, a, shell);
            const r = 0.24 + 0.2 * noise(k + 13);
            smoothTrace(ctx, blobPoints(x, y, r, k * 1.7 + noise(k) * 3));
            fillPath(ctx, palette[k % palette.length]);
            strokePath(ctx, "rgba(235, 255, 235, 0.55)", 0.035);
        }
        // Curved borders that wander across the patches, tying them into one organism.
        for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            for (let i = 0; i <= 40; i++) {
                const t = i / 40;
                const [x, y] = polar(0, 0, k * 1.4 + t * 2.2 + Math.sin(t * 6 + k) * 0.35, 0.2 + t * 0.95);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            strokePath(ctx, "rgba(225, 255, 235, 0.6)", 0.045);
        }
        // A nucleus, so the centre does not read as a hole.
        smoothTrace(ctx, blobPoints(0, 0, 0.26, 1.2));
        fillPath(ctx, "rgba(235, 255, 160, 0.85)");
        strokePath(ctx, "rgba(40, 90, 60, 0.7)", 0.035);
    },

    Knight: ctx => {
        tint(ctx, "rgba(60, 68, 85, 0.9)");
        // Interlocking rows of armour plates: pale plates on a dark body, each with a
        // heavy dark border, an inset bevel line and two rivets. The offset rows lock
        // together like a cuirass.
        staggeredGrid(3, 3, 0.48, 0.38, (x, y, parity) => {
            chamferPlate(ctx, x, y, 0.27, 0.21, 0.09);
            fillPath(ctx, parity % 2 ? "rgba(255, 255, 255, 1)" : "rgba(185, 195, 215, 1)");
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.05);
            chamferPlate(ctx, x, y, 0.17, 0.12, 0.06);
            strokePath(ctx, "rgba(0, 0, 0, 0.75)", 0.022);
            dot(ctx, x - 0.15, y, 0.03, "rgba(0, 0, 0, 0.9)");
            dot(ctx, x + 0.15, y, 0.03, "rgba(0, 0, 0, 0.9)");
        });
    },

    "Solar Beam": ctx => {
        tint(ctx, "rgba(120, 70, 10, 0.9)");
        // Rays radiating from a bright core, drawn dark and wide first then pale, so
        // the sun's spokes stand out against the body rather than melting into it.
        for (let k = 0; k < 16; k++) {
            const a = (k / 16) * TAU;
            const bend = k % 2 ? 0.35 : -0.28;
            const path = [
                polar(0, 0, a, 0.3),
                polar(0, 0, a + bend * 0.5, 0.7),
                polar(0, 0, a + bend * 0.22, 1.2)
            ];
            ctx.beginPath();
            ctx.moveTo(...path[0]);
            ctx.quadraticCurveTo(...path[1], ...path[2]);
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.14);
            ctx.beginPath();
            ctx.moveTo(...path[0]);
            ctx.quadraticCurveTo(...path[1], ...path[2]);
            strokePath(ctx, k % 2 ? "rgba(255, 255, 255, 1)" : "rgba(220, 205, 170, 1)", 0.075);
        }
        // Rings of light between the rays keep the outer disc filled.
        for (const r of [0.55, 0.88]) {
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, TAU);
            strokePath(ctx, "rgba(255, 255, 255, 0.85)", 0.03);
        }
        glow(ctx, 0, 0, 0.4, "rgba(255, 255, 255, 1)", "rgba(255, 230, 140, 0)");
    },

    Berserker: ctx => {
        tint(ctx, "rgba(60, 4, 10, 0.92)");
        // Jagged streaks crossing in every direction. Dark streaks go down first as
        // wide lanes, then the bright serrated core of each one lands on top, so the
        // crossing reads under a single ink colour.
        for (let pass = 0; pass < 2; pass++) {
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI + 0.12;
                const [x0, y0] = polar(0, 0, a + Math.PI, 1.35);
                const [x1, y1] = polar(0, 0, a, 1.35);
                const points = jagged(x0, y0, x1, y1, 9, 0.15, k + pass * 3);
                trace(ctx, points, false);
                strokePath(ctx, pass === 0
                    ? "rgba(90, 6, 14, 1)"
                    : "rgba(255, 255, 255, 1)", pass === 0 ? 0.46 : 0.1);
            }
        }
    },

    Spider: ctx => {
        tint(ctx, "rgba(25, 25, 32, 0.92)");
        // Uneven rings: each radius wanders, so the web looks hand-spun.
        const spokes = 11;
        const rings = [0.2, 0.38, 0.56, 0.74, 0.92, 1.1];
        const ringPoint = (ring, spoke) => {
            const a = (spoke / spokes) * TAU;
            return polar(0, 0, a, rings[ring] * (1 + 0.09 * Math.sin(spoke * 1.7 + ring * 2.3)));
        };
        // Wedge shading: alternate spokes are dark, which shades the web's cells
        // so the pale strands below have something to stand out against.
        for (let k = 0; k < spokes; k += 2) {
            const a0 = (k / spokes) * TAU;
            const a1 = ((k + 1) / spokes) * TAU;
            arcBand(ctx, 0, 0, 0, 1.25, a0, a1, "rgba(0, 0, 0, 1)");
        }
        // Radar-trace strands: curved connectors and spokes drawn in bright ink.
        for (let ring = 1; ring < rings.length; ring++) {
            ctx.beginPath();
            for (let k = 0; k < spokes; k++) {
                const from = ringPoint(ring, k);
                const to = ringPoint(ring, (k + 1) % spokes);
                const mid = polar(0, 0, ((k + 0.5) / spokes) * TAU, rings[ring] * 0.83);
                ctx.moveTo(...from);
                ctx.quadraticCurveTo(...mid, ...to);
            }
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.045);
        }
        for (let k = 0; k < spokes; k++) {
            const points = rings.map((_, ring) => ringPoint(ring, k));
            trace(ctx, [[0, 0], ...points], false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.05);
        }
        // Dew-like beads where strands meet.
        rings.forEach((_, ring) => {
            for (let k = 0; k < spokes; k += 2) dot(ctx, ...ringPoint(ring, k), 0.035, "rgba(255, 255, 255, 1)");
        });
    },

    Tunneler: ctx => {
        tint(ctx, "rgba(80, 50, 28, 0.92)");
        // Broken, off-centre rings. Each tunnel mouth is a dark disc with a pale
        // rubble rim; the mouths overlap, so the body reads as layered shafts.
        const walls = [
            { cx: 0.02, cy: 0.04, r: 0.26 },
            { cx: 0.38, cy: 0.2, r: 0.2 },
            { cx: -0.36, cy: -0.22, r: 0.22 },
            { cx: 0.16, cy: -0.44, r: 0.18 },
            { cx: -0.18, cy: 0.46, r: 0.18 },
            { cx: 0.5, cy: -0.3, r: 0.15 },
            { cx: -0.52, cy: 0.28, r: 0.15 }
        ];
        walls.forEach(({ cx, cy, r }, w) => {
            // Pale packed-earth rim, broken into uneven stones.
            const stones = 8 + (w % 2);
            for (let k = 0; k < stones; k++) {
                const a0 = (k / stones) * TAU + w * 0.7;
                arcBand(ctx, cx, cy, r, r + 0.1 + 0.04 * noise(w * 9 + k), a0 + 0.03, a0 + TAU / stones - 0.05,
                    k % 2 ? "rgba(255, 218, 150, 1)" : "rgba(205, 160, 100, 1)");
            }
            // The shaft itself: a near-black mouth.
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, TAU);
            fillPath(ctx, "rgba(12, 6, 2, 1)");
            // A faint floor crescent so the hole looks deep, not flat.
            ctx.beginPath();
            ctx.arc(cx, cy + r * 0.35, r * 0.55, Math.PI * 0.1, Math.PI * 0.9);
            strokePath(ctx, "rgba(255, 205, 140, 0.55)", 0.035);
        });
        // Loose stones scattered through the debris.
        for (let k = 0; k < 20; k++) {
            const [x, y] = polar(0, 0, noise(k + 3) * TAU, 0.15 + 0.85 * noise(k + 50));
            dot(ctx, x, y, 0.025 + 0.03 * noise(k + 11), k % 3 ? "rgba(255, 225, 170, 0.95)" : "rgba(18, 9, 3, 1)");
        }
    },

    Tornado: ctx => {
        tint(ctx, "rgba(30, 70, 105, 0.92)");
        // Bands sweep around the centre while their radius falls, so the whole disc
        // spirals inward and narrows toward the right - a funnel seen end-on. Dark
        // and light bands alternate so the twist is legible under the recolour.
        const bands = [
            { color: "rgba(245, 252, 255, 1)", width: 0.06, phase: 0, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(20, 48, 78, 1)", width: 0.1, phase: 0.35, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(225, 245, 255, 1)", width: 0.06, phase: 0.7, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(14, 38, 64, 1)", width: 0.11, phase: 1.05, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(235, 250, 255, 1)", width: 0.05, phase: 1.4, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(20, 48, 78, 1)", width: 0.1, phase: 1.75, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(240, 252, 255, 1)", width: 0.05, phase: 2.1, turns: 2.1, from: 1.3, to: 0.5 },
            { color: "rgba(14, 38, 64, 1)", width: 0.11, phase: 2.45, turns: 2.1, from: 1.3, to: 0.5 }
        ];
        bands.forEach(({ color, width, phase, turns, from, to }) => {
            const samples = 110;
            const outer = [];
            const inner = [];
            for (let i = 0; i <= samples; i++) {
                const t = i / samples;
                const a = phase + t * turns * TAU;
                const r = from + (to - from) * t;
                const w = width * (0.35 + 0.65 * t);
                outer.push(polar(0.12, 0, a, r + w));
                inner.push(polar(0.12, 0, a, r - w));
            }
            trace(ctx, [...outer, ...inner.reverse()]);
            fillPath(ctx, color);
        });
        // The funnel's eye.
        glow(ctx, 0.32, 0, 0.34, "rgba(255, 255, 255, 0.95)", "rgba(120, 200, 255, 0)");
    },

    Meteor: ctx => {
        glow(ctx, 0.1, 0.1, 1.15, "rgba(255, 195, 110, 0.85)", "rgba(90, 20, 6, 0.5)");
        // Flowing streaks across the whole disc, all sharing one direction, dark
        // lanes between pale ones.
        for (let k = 0; k < 8; k++) {
            const offset = -1.05 + k * 0.3;
            const start = [-1.35, offset + 0.25];
            const end = [1.35, offset - 0.95];
            const control = [0.05, offset - 0.35];
            ctx.beginPath();
            ctx.moveTo(...start);
            ctx.quadraticCurveTo(...control, ...end);
            strokePath(ctx, k % 2 ? "rgba(255, 150, 45, 1)" : "rgba(95, 22, 8, 1)", 0.2);
            ctx.beginPath();
            ctx.moveTo(...start);
            ctx.quadraticCurveTo(...control, ...end);
            strokePath(ctx, "rgba(255, 240, 200, 1)", 0.04);
        }
        // Glowing fragments breaking off the passing rock.
        for (let k = 0; k < 16; k++) {
            const [x, y] = polar(0, 0, noise(k) * TAU, 0.12 + 0.92 * noise(k + 40));
            glow(ctx, x, y, 0.1 + 0.08 * noise(k + 9), "rgba(255, 245, 190, 1)", "rgba(255, 150, 40, 0)");
            dot(ctx, x, y, 0.03 + 0.025 * noise(k + 21), "rgba(255, 255, 250, 1)");
        }
    },

    "Black Hole": ctx => {
        tint(ctx, "rgba(30, 8, 60, 0.55)");
        const cx = 0.26;
        const cy = 0.18;
        // The halo: a bright disc in the outline ink, so it stands out of the wash.
        glow(ctx, cx, cy, 1.35, "rgba(190, 130, 255, 1)", "rgba(90, 35, 170, 0.85)");
        // Distorted bands spiralling inward toward the core, with dark gaps between
        // them so each arm is a separate ribbon rather than a smeared disc.
        for (let j = 0; j < 5; j++) {
            const arm = (j / 5) * TAU;
            const outer = [];
            const inner = [];
            for (let i = 0; i <= 64; i++) {
                const t = i / 64;
                const a = arm + t * TAU * 1.5;
                const r = (1.34 - t * 1.22) * (1 + 0.11 * Math.sin(4 * a + j));
                const w = 0.09 * t + 0.015;
                outer.push(polar(cx, cy, a, r + w));
                inner.push(polar(cx, cy, a, r - w));
            }
            trace(ctx, [...outer, ...inner.reverse()]);
            fillPath(ctx, "rgba(255, 255, 255, 1)");
            trace(ctx, outer, false);
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.02);
        }
        // Thin rings threading the spiral.
        [0.55, 0.85, 1.12].forEach(r => {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, TAU);
            strokePath(ctx, "rgba(255, 255, 255, 0.95)", 0.025);
        });
        // The event horizon: a black pit at the spiral's centre.
        glow(ctx, cx, cy, 0.48, "rgba(0, 0, 0, 1)", "rgba(0, 0, 0, 0.9)");
    },

    Striker: ctx => {
        tint(ctx, "rgba(70, 80, 95, 0.92)");
        // Aerodynamic stripe rows with angled, chevron breaks on every other row.
        for (let i = 0; i < 7; i++) {
            const y = -0.95 + i * 0.32;
            const start = [-1.3, y + 0.18];
            const end = [1.3, y - 0.18];
            trace(ctx, [start, [0, y - 0.02], end], false);
            strokePath(ctx, i % 2 ? "rgba(240, 246, 255, 1)" : "rgba(10, 20, 42, 1)", 0.22);
            // A swept chevron section inside the stripe.
            const mid = [0.1 + 0.1 * (i % 3), y - 0.05];
            trace(ctx, [[mid[0] - 0.42, y + 0.1], mid, [mid[0] + 0.42, y - 0.16]], false);
            strokePath(ctx, i % 2 ? "rgba(255, 255, 255, 1)" : "rgba(200, 220, 255, 1)", 0.1);
            trace(ctx, [start, [0, y - 0.02], end], false);
            strokePath(ctx, "rgba(10, 14, 26, 1)", 0.018);
        }
    },

    Reaper: ctx => {
        tint(ctx, "rgba(30, 6, 12, 0.92)");
        // Flowing crescents stacked in rows; each row leans the other way so the
        // blades overlap like the layers on a scythe. Pale rows alternate with dark
        // rows, so the stacking still reads in one ink colour.
        const rows = 5;
        for (let row = 0; row < rows; row++) {
            const cy = -1.02 + row * 0.5;
            const lean = row % 2 ? 0.5 : -0.5;
            const fill = row % 2 ? "rgba(255, 255, 255, 1)" : "rgba(18, 6, 10, 1)";
            for (let k = -2; k <= 2; k++) {
                const cx = k * 0.6 + (row % 2 ? 0.3 : 0);
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(lean);
                // Crescent: outer arc minus an offset inner arc.
                ctx.beginPath();
                ctx.arc(0, 0, 0.42, Math.PI * 0.12, Math.PI * 0.88);
                ctx.arc(0, -0.22, 0.34, Math.PI * 0.78, Math.PI * 0.22, true);
                ctx.closePath();
                fillPath(ctx, fill);
                strokePath(ctx, row % 2 ? "rgba(0, 0, 0, 1)" : "rgba(255, 255, 255, 1)", 0.03);
                ctx.restore();
            }
        }
        // A dark sash and a pale edge across the layers.
        trace(ctx, [[-1.3, 0.55], [-0.2, 0.1], [1.3, -0.4]], false);
        strokePath(ctx, "rgba(0, 0, 0, 1)", 0.2);
        trace(ctx, [[-1.3, 0.62], [-0.2, 0.17], [1.3, -0.33]], false);
        strokePath(ctx, "rgba(255, 255, 255, 1)", 0.045);
    },

    Vampire: ctx => {
        tint(ctx, "rgba(40, 0, 12, 0.92)");
        // Interwoven curves in both directions. The vertical weft is drawn pale so
        // it crosses over the darker warp, giving a genuine over-under weave.
        for (let row = -5; row <= 5; row++) {
            const points = [];
            for (let i = 0; i <= 26; i++) {
                const x = -1.3 + i * 0.1;
                points.push([x, row * 0.22 + Math.sin(x * Math.PI * 1.5 + row * 0.8) * 0.17]);
            }
            trace(ctx, points, false);
            strokePath(ctx, row % 2 ? "rgba(35, 0, 10, 1)" : "rgba(205, 195, 195, 1)", 0.24);
        }
        for (let col = -5; col <= 5; col++) {
            const points = [];
            for (let i = 0; i <= 26; i++) {
                const y = -1.3 + i * 0.1;
                points.push([col * 0.22 + Math.cos(y * Math.PI * 1.5 + col * 0.7) * 0.15, y]);
            }
            trace(ctx, points, false);
            strokePath(ctx, col % 2 ? "rgba(255, 255, 255, 1)" : "rgba(90, 82, 84, 1)", 0.11);
        }
    },

    Mahoraga: ctx => {
        tint(ctx, "rgba(110, 80, 25, 0.5)");
        // The wheel: rings of segmented spokes around a hub, each ring turning half
        // a segment against the one inside it. Alternating segments are dark and
        // pale, and the rims between rings are dark, so the geometry survives being
        // flattened to a single ink.
        const wheel = [
            { r0: 0, r1: 0.28, count: 6 },
            { r0: 0.28, r1: 0.56, count: 12 },
            { r0: 0.56, r1: 0.84, count: 18 },
            { r0: 0.84, r1: 1.2, count: 24 }
        ];
        wheel.forEach(({ r0, r1, count }, ring) => {
            for (let k = 0; k < count; k++) {
                const a0 = (k / count) * TAU + (ring % 2 ? Math.PI / count : 0) + 0.02;
                const a1 = a0 + TAU / count - 0.05;
                arcBand(ctx, 0, 0, r0, r1, a0, a1, (k + ring) % 2 ? "rgba(255, 255, 255, 1)" : "rgba(15, 8, 0, 1)");
            }
        });
        // Rim rings that cap the segments.
        [0.28, 0.56, 0.84].forEach(r => {
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, TAU);
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.055);
        });
        ctx.beginPath();
        ctx.arc(0, 0, 1.16, 0, TAU);
        strokePath(ctx, "rgba(255, 255, 255, 1)", 0.03);
        // Hub with its pegs.
        dot(ctx, 0, 0, 0.17, "rgba(255, 255, 255, 1)");
        ctx.beginPath();
        ctx.arc(0, 0, 0.17, 0, TAU);
        strokePath(ctx, "rgba(0, 0, 0, 1)", 0.035);
        for (let k = 0; k < 8; k++) dot(ctx, ...polar(0, 0, (k / 8) * TAU + 0.2, 0.11), 0.028, "rgba(0, 0, 0, 1)");
    },

    Snake: ctx => {
        tint(ctx, "rgba(10, 60, 30, 0.92)");
        // Interlocking overlapping scales in offset rows. Each scale is a rounded
        // plate with a rim, and alternating rows flip between two greens.
        staggeredGrid(3, 3, 0.36, 0.3, (x, y, parity) => {
            const light = parity % 2 ? "rgba(80, 225, 115, 0.95)" : "rgba(28, 145, 70, 0.95)";
            const a0 = -0.2 * TAU;
            ctx.beginPath();
            ctx.arc(x, y, 0.24, a0, 0.7 * TAU);
            ctx.quadraticCurveTo(x, y + 0.42, x + Math.cos(a0) * 0.24, y + Math.sin(a0) * 0.24);
            ctx.closePath();
            fillPath(ctx, light);
            strokePath(ctx, "rgba(6, 45, 22, 0.85)", 0.03);
            ctx.beginPath();
            ctx.arc(x, y - 0.02, 0.14, -0.15 * TAU, 0.65 * TAU);
            strokePath(ctx, "rgba(225, 255, 210, 0.65)", 0.025);
        });
    },

    "Laser Beam": ctx => {
        tint(ctx, "rgba(0, 55, 80, 0.92)");
        // Energy grid: nodes on a ring lattice, joined only to the tightest
        // neighbours, so the lines branch and intersect at sharp angles. The links
        // are drawn as dark wedges first, then bright cores, so the grid reads in ink.
        const nodes = radialNodes(4, 6, 0.26);
        const links = [];
        nodes.forEach((a, i) => {
            nodes.slice(i + 1).forEach(b => {
                if (Math.hypot(b.x - a.x, b.y - a.y) < 0.42) links.push([a, b]);
            });
        });
        for (const [from, to] of links) {
            trace(ctx, [[from.x, from.y], [to.x, to.y]], false);
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.1);
        }
        for (const [from, to] of links) {
            trace(ctx, [[from.x, from.y], [to.x, to.y]], false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.032);
        }
        nodes.forEach(({ x, y }, i) => {
            dot(ctx, x, y, 0.1, "rgba(0, 0, 0, 1)");
            dot(ctx, x, y, 0.055 + 0.012 * noise(i), "rgba(255, 255, 255, 1)");
            ctx.beginPath();
            ctx.arc(x, y, 0.17, 0, TAU);
            strokePath(ctx, "rgba(255, 255, 255, 0.85)", 0.018);
        });
        // A bright emitter core.
        glow(ctx, 0, 0, 0.3, "rgba(255, 255, 255, 1)", "rgba(120, 230, 255, 0)");
    },

    Ninja: ctx => {
        tint(ctx, "rgba(30, 30, 40, 0.92)");
        // Overlapping angular plates in offset rows. The plates are pale with dark
        // seams, and the seams trace one edge of every plate, so the rows read as
        // shingles once the colours are reduced to ink.
        staggeredGrid(3, 3, 0.5, 0.3, (x, y, parity) => {
            trace(ctx, [[x, y - 0.28], [x + 0.34, y], [x, y + 0.28], [x - 0.34, y]]);
            fillPath(ctx, parity % 2 ? "rgba(230, 232, 240, 1)" : "rgba(170, 174, 190, 1)");
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.04);
            trace(ctx, [[x - 0.34, y], [x, y - 0.28], [x + 0.34, y]], false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.03);
        });
        // Two dark slash accents redrawn with pale cores.
        [
            [[-1.3, -0.7], [-0.1, 0.1], [1.3, -0.5]],
            [[-1.3, 0.8], [0.2, -0.2], [1.2, 0.9]]
        ].forEach(points => {
            trace(ctx, points, false);
            strokePath(ctx, "rgba(0, 0, 0, 1)", 0.09);
            trace(ctx, points, false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.028);
        });
    },

    Spearman: ctx => {
        tint(ctx, "rgba(80, 115, 145, 0.92)");
        // Long narrow diamonds in overlapping rows, pale and dark alternating, with
        // spear shafts threading between them.
        const rows = [0.78, 0.39, 0, -0.39, -0.78];
        rows.forEach((y, row) => {
            for (let k = -3; k <= 3; k++) {
                const x = k * 0.4 + (row % 2 ? 0.2 : 0);
                trace(ctx, diamondPoints(x, y, 0.17, 0.37));
                fillPath(ctx, (k + row + 8) % 2 ? "rgba(255, 255, 255, 1)" : "rgba(30, 36, 44, 1)");
                strokePath(ctx, "rgba(0, 0, 0, 0.9)", 0.025);
                trace(ctx, [[x - 0.08, y], [x + 0.08, y]], false);
                strokePath(ctx, "rgba(255, 255, 255, 0.95)", 0.02);
            }
        });
        // Shafts running through the rows at a diagonal.
        withRotation(ctx, 0.5, () => {
            for (let i = -2; i <= 2; i++) {
                trace(ctx, [[-1.4, i * 0.45], [1.4, i * 0.45]], false);
                strokePath(ctx, "rgba(0, 0, 0, 1)", 0.05);
                trace(ctx, [[-1.4, i * 0.45], [1.4, i * 0.45]], false);
                strokePath(ctx, "rgba(255, 255, 255, 1)", 0.018);
            }
        });
    },

    Gunner: ctx => {
        tint(ctx, "rgba(20, 50, 40, 0.92)");
        // Rounds spread over a target grid: small discs joined by thin lines to
        // their neighbours, with the centre as the bull.
        const nodes = radialNodes(3, 6, 0.3).concat([{ x: 0, y: 0, ring: -1 }]);
        const links = [];
        nodes.forEach((a, i) => {
            nodes.slice(i + 1).forEach(b => {
                if (Math.hypot(b.x - a.x, b.y - a.y) < 0.46 && Math.abs(a.ring - b.ring) <= 1) links.push([a, b]);
            });
        });
        for (const [from, to] of links) {
            trace(ctx, [[from.x, from.y], [to.x, to.y]], false);
            strokePath(ctx, "rgba(255, 255, 255, 0.95)", 0.022);
        }
        nodes.forEach(({ x, y }, i) => {
            ctx.beginPath();
            ctx.arc(x, y, 0.13, 0, TAU);
            fillPath(ctx, "rgba(255, 255, 255, 1)");
            ctx.beginPath();
            ctx.arc(x, y, 0.075, 0, TAU);
            fillPath(ctx, "rgba(0, 0, 0, 1)");
            if (i % 3 === 0) {
                ctx.beginPath();
                ctx.arc(x, y, 0.21, 0, TAU);
                strokePath(ctx, "rgba(255, 255, 255, 0.8)", 0.016);
            }
        });
        ctx.beginPath();
        ctx.arc(0, 0, 0.16, 0, TAU);
        strokePath(ctx, "rgba(255, 255, 255, 1)", 0.03);
    },

    Samurai: ctx => {
        tint(ctx, "rgba(20, 22, 30, 0.92)");
        // Two crossing families of diagonal bands: the first alternates pale and
        // dark, the second is drawn thinner and pale, so the two weaves interlace.
        const bands = [
            { angle: 0.66, width: 0.26, step: 0.36 },
            { angle: -0.66, width: 0.16, step: 0.36 }
        ];
        bands.forEach(({ angle, width, step }, band) => {
            withRotation(ctx, angle, () => {
                for (let i = -4; i <= 4; i++) {
                    const y = i * step;
                    trace(ctx, [[-1.7, y], [1.7, y]], false);
                    strokePath(ctx, band === 0
                        ? (i % 2 ? "rgba(255, 255, 255, 1)" : "rgba(12, 12, 18, 1)")
                        : "rgba(190, 190, 205, 1)", width);
                }
            });
        });
        // A dark seam along one edge of every band keeps the fold readable.
        withRotation(ctx, 0.66, () => {
            for (let i = -4; i <= 4; i++) {
                trace(ctx, [[-1.7, i * 0.36 - 0.12], [1.7, i * 0.36 - 0.12]], false);
                strokePath(ctx, "rgba(0, 0, 0, 1)", 0.02);
            }
        });
    },

    Grappler: ctx => {
        tint(ctx, "rgba(70, 25, 10, 0.92)");
        // A woven basket of interlocking curved bands: one family bows down and the
        // second threads over it, drawn pale so the over-under weave is visible.
        for (let i = -3; i <= 3; i++) {
            const y = i * 0.3;
            ctx.beginPath();
            ctx.moveTo(-1.4, y);
            ctx.quadraticCurveTo(0, y + 0.4, 1.4, y);
            strokePath(ctx, i % 2 ? "rgba(45, 14, 4, 1)" : "rgba(150, 130, 120, 1)", 0.21);
        }
        for (let i = -3; i <= 3; i++) {
            const x = i * 0.3;
            ctx.beginPath();
            ctx.moveTo(x, -1.4);
            ctx.quadraticCurveTo(x + 0.4, 0, x, 1.4);
            strokePath(ctx, i % 2 ? "rgba(255, 255, 255, 1)" : "rgba(205, 195, 190, 1)", 0.105);
            ctx.beginPath();
            ctx.moveTo(x - 0.05, -1.4);
            ctx.quadraticCurveTo(x + 0.35, 0, x - 0.05, 1.4);
            strokePath(ctx, "rgba(0, 0, 0, 0.9)", 0.018);
        }
    },

    "Mine Layer": ctx => {
        tint(ctx, "rgba(28, 17, 10, 0.92)");
        // A honeycomb of hexagons with alternating pale and dark cells, every cell
        // riveted and cored.
        hexGrid(0.3, (x, y, shade) => {
            trace(ctx, hexPoints(x, y, 0.288));
            fillPath(ctx, shade === 0 ? "rgba(255, 255, 255, 1)" : "rgba(24, 14, 6, 1)");
            strokePath(ctx, "rgba(255, 200, 120, 0.95)", 0.028);
            ctx.beginPath();
            ctx.arc(x, y, 0.11, 0, TAU);
            strokePath(ctx, shade === 0 ? "rgba(0, 0, 0, 1)" : "rgba(255, 255, 255, 1)", 0.026);
            for (let k = 0; k < 6; k += 2) {
                dot(ctx, ...polar(x, y, (k * Math.PI) / 3 + Math.PI / 6, 0.26), 0.024, "rgba(255, 255, 255, 1)");
            }
        });
    },

    Gambler: ctx => {
        tint(ctx, "rgba(10, 80, 42, 0.92)");
        const pale = "rgba(255, 255, 255, 1)";
        const dark = "rgba(18, 12, 8, 1)";
        // A quilt of overlapping diamonds, alternating pale and dark, each with an
        // inner pip diamond.
        staggeredGrid(3, 3, 0.38, 0.3, (x, y, parity) => {
            trace(ctx, diamondPoints(x, y, 0.3, 0.3));
            fillPath(ctx, parity % 2 ? pale : dark);
            strokePath(ctx, parity % 2 ? dark : pale, 0.026);
            trace(ctx, diamondPoints(x, y, 0.15, 0.15));
            strokePath(ctx, parity % 2 ? dark : pale, 0.018);
        });
        // Card-suit pips: a heart, a spade and a diamond.
        heart(ctx, -0.3, -0.36, 0.21);
        fillPath(ctx, dark);
        strokePath(ctx, pale, 0.026);
        ctx.save();
        ctx.translate(0.34, 0.34);
        ctx.scale(1, -1);
        heart(ctx, 0, 0, 0.19);
        ctx.restore();
        fillPath(ctx, pale);
        strokePath(ctx, dark, 0.026);
        trace(ctx, diamondPoints(0.34, -0.37, 0.12, 0.18));
        fillPath(ctx, pale);
        strokePath(ctx, dark, 0.026);
        [[-0.37, 0.34], [-0.48, 0.46], [-0.26, 0.46]].forEach(([x, y]) => dot(ctx, x, y, 0.07, pale));
        // Scattered chips.
        for (let k = 0; k < 12; k++) {
            dot(ctx, ...polar(0, 0, noise(k + 2) * TAU, 0.45 + 0.55 * noise(k + 17)), 0.035, k % 3 ? pale : dark);
        }
    },

    Dragon: ctx => {
        tint(ctx, "rgba(45, 8, 4, 0.92)");
        // Layered curved scales: overlapping rows of arched plates that shingle down
        // the body, each row a step apart in tone.
        const rows = 8;
        const tones = [
            "rgba(255, 255, 255, 1)",
            "rgba(190, 185, 180, 1)",
            "rgba(90, 84, 80, 1)",
            "rgba(230, 225, 220, 1)"
        ];
        for (let row = 0; row < rows; row++) {
            const y = -1.1 + row * 0.3;
            for (let k = -3; k <= 3; k++) {
                const x = k * 0.32 + (row % 2 ? 0.16 : 0);
                ctx.beginPath();
                ctx.ellipse(x, y, 0.22, 0.19, 0, Math.PI, TAU);
                ctx.quadraticCurveTo(x, y + 0.13, x - 0.22, y);
                ctx.closePath();
                fillPath(ctx, tones[(row + k + 8) % tones.length]);
                strokePath(ctx, "rgba(255, 255, 255, 1)", 0.022);
                ctx.beginPath();
                ctx.ellipse(x, y - 0.03, 0.11, 0.07, 0, Math.PI, TAU);
                strokePath(ctx, "rgba(0, 0, 0, 1)", 0.02);
            }
        }
        // Flame streaks running between the scale rows.
        for (let k = 0; k < 3; k++) {
            const points = [];
            for (let i = 0; i <= 20; i++) {
                const t = i / 20;
                points.push(polar(0, 0, -0.9 + t * 2.2 + k * 0.5, 0.2 + t * 0.95));
            }
            trace(ctx, points, false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.045);
        }
    },

    Mimic: ctx => {
        tint(ctx, "rgba(95, 65, 150, 0.92)");
        // Irregular patches, each one a different colour AND a different pattern -
        // stripes, dots, chevrons - so the body reads as borrowed fragments.
        const patches = [
            [-0.42, -0.42, 0.5, 0.3, "rgba(235, 70, 185, 0.92)", "stripes"],
            [0.45, -0.3, 0.48, 1.1, "rgba(70, 190, 245, 0.92)", "dots"],
            [0, 0.12, 0.56, 2.3, "rgba(250, 205, 70, 0.92)", "chevrons"],
            [-0.5, 0.52, 0.5, 3.4, "rgba(105, 240, 150, 0.92)", "stripes"],
            [0.55, 0.6, 0.48, 4.6, "rgba(255, 140, 80, 0.92)", "dots"],
            [0.02, -0.92, 0.44, 5.7, "rgba(165, 115, 255, 0.92)", "chevrons"],
            [-0.92, -0.02, 0.4, 0.8, "rgba(255, 95, 130, 0.92)", "dots"],
            [0.95, 0.05, 0.4, 2.0, "rgba(140, 225, 255, 0.92)", "stripes"],
            [0.0, 0.98, 0.4, 3.9, "rgba(200, 255, 120, 0.92)", "chevrons"]
        ];
        patches.forEach(([x, y, r, phase, color, kind]) => {
            ctx.save();
            smoothTrace(ctx, blobPoints(x, y, r, phase));
            ctx.clip();
            fillPath(ctx, color);
            if (kind === "stripes") {
                for (let i = -3; i <= 3; i++) {
                    trace(ctx, [[x - r, y + i * 0.14], [x + r, y + i * 0.14 + 0.1]], false);
                    strokePath(ctx, "rgba(0, 0, 0, 0.35)", 0.05);
                }
            } else if (kind === "dots") {
                for (let i = 0; i < 9; i++) {
                    dot(ctx, ...polar(x, y, noise(i + phase) * TAU, r * 0.7 * noise(i + phase * 3)), 0.035, "rgba(255, 255, 255, 0.85)");
                }
            } else {
                for (let i = -2; i <= 2; i++) {
                    trace(ctx, [[x - r, y + i * 0.16 + 0.08], [x, y + i * 0.16 - 0.08], [x + r, y + i * 0.16 + 0.08]], false);
                    strokePath(ctx, "rgba(40, 10, 20, 0.55)", 0.04);
                }
            }
            ctx.restore();
            smoothTrace(ctx, blobPoints(x, y, r, phase));
            strokePath(ctx, "rgba(255, 255, 255, 0.7)", 0.03);
        });
    },

    Yeti: ctx => {
        tint(ctx, "rgba(70, 130, 200, 0.92)");
        // Jagged icy-blue plates breaking up a field of soft white fur.
        for (let k = 0; k < 16; k++) {
            const [x, y] = polar(0, 0, noise(k) * TAU, 0.18 + 0.9 * noise(k + 20));
            const r = 0.16 + 0.16 * noise(k + 5);
            const sides = 5 + Math.floor(noise(k + 9) * 3);
            const points = Array.from({ length: sides }, (_, i) => {
                const a = (i / sides) * TAU + noise(k * 7 + i);
                const wobble = 0.65 + 0.5 * noise(k * 3 + i * 11);
                return polar(x, y, a, r * wobble);
            });
            trace(ctx, points);
            fillPath(ctx, k % 3 ? "rgba(255, 255, 255, 1)" : "rgba(40, 60, 80, 1)");
            strokePath(ctx, k % 3 ? "rgba(0, 0, 0, 0.9)" : "rgba(255, 255, 255, 1)", 0.03);
        }
        // Soft uneven white streaks of fur laid over the ice.
        for (let k = 0; k < 8; k++) {
            const y = -1.1 + k * 0.3;
            const points = [];
            for (let i = 0; i <= 16; i++) {
                const x = -1.3 + i * 0.1625;
                points.push([x, y + Math.sin(x * 5 + k * 1.4) * 0.1]);
            }
            trace(ctx, points, false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.09 + 0.04 * noise(k));
        }
        [jagged(-1.3, -0.5, 0.1, -0.8, 6, 0.1, 1), jagged(0.1, 0.65, 1.3, 0.85, 6, 0.08, 3)].forEach(points => {
            trace(ctx, points, false);
            strokePath(ctx, "rgba(255, 255, 255, 1)", 0.06);
        });
    },

    Summoner: ctx => {
        glow(ctx, 0, 0, 1.15, "rgba(200, 160, 255, 0.95)", "rgba(80, 30, 150, 0.6)");
        // Concentric arc bands spiralling outward, pale and dark alternating, so the
        // summoning circles read in ink as well as in colour.
        for (let k = 0; k < 6; k++) {
            const r0 = k * 0.17;
            const r1 = r0 + 0.16;
            const start = k * 1.55;
            arcBand(ctx, 0, 0, r0, r1, start, start + TAU * 0.94, k % 2 ? "rgba(20, 8, 40, 1)" : "rgba(255, 255, 255, 1)");
        }
        // Sigil rings crossing the bands.
        [0.17, 0.34, 0.51, 0.68, 0.85, 1.02].forEach((r, i) => {
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, TAU);
            strokePath(ctx, i % 2 ? "rgba(0, 0, 0, 1)" : "rgba(255, 255, 255, 1)", 0.02);
        });
        // Small glowing orbs set around the arcs.
        for (let k = 0; k < 9; k++) {
            const [x, y] = polar(0, 0, (k / 9) * TAU + 0.3, 0.26 + (k % 3) * 0.25);
            dot(ctx, x, y, 0.075, "rgba(0, 0, 0, 1)");
            dot(ctx, x, y, 0.045, "rgba(255, 255, 255, 1)");
        }
        dot(ctx, 0, 0, 0.1, "rgba(255, 255, 255, 1)");
    }
};

export function drawBodyPattern(ctx, className, radius, outlineColor) {
    const paint = PAINTERS[className];
    if (!paint) return;
    ink = outlineColor ? parseInk(outlineColor) : null;
    try {
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.scale(radius, radius);
        paint(ctx);
        ctx.restore();
    } finally {
        ink = null;
    }
}

