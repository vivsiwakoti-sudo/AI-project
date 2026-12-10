import { useEffect, useMemo, useRef } from "react";
import { effectFor } from "./victoryEffects";

const LINE_HEIGHT = 24;
const PAD_X = 20;
const PAD_Y = 14;
const MAX_TEXT_WIDTH = 260;
const MIN_BODY_WIDTH = 150;
const RADIUS = 16;
const TAIL_W = 26;
const TAIL_H = 18;
// Room around the body for effects and offsets that reach past its edge.
const MARGIN = 48;
const POP_SECONDS = 0.35;

// Resolved at runtime because canvas text cannot read CSS variables.
function uiFontFamily() {
  if (typeof window === "undefined") return "sans-serif";
  return getComputedStyle(document.documentElement).getPropertyValue("--font-ui").trim() || "sans-serif";
}

function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function layoutBubble(text, font) {
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.font = font;
  const lines = wrapLines(ctx, text, MAX_TEXT_WIDTH);
  const textWidth = Math.max(...lines.map(line => ctx.measureText(line).width));
  const w = Math.max(MIN_BODY_WIDTH, Math.ceil(textWidth) + PAD_X * 2);
  const h = lines.length * LINE_HEIGHT + PAD_Y * 2;
  return {
    font,
    lines,
    body: { x: MARGIN, y: MARGIN, w, h, r: RADIUS },
    width: w + MARGIN * 2,
    height: h + TAIL_H + MARGIN * 2,
  };
}

// Dark text on light fills and white on dark fills, so the quote stays readable.
function readableTextColor(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!match) return "#ffffff";
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#1a1a1a" : "#ffffff";
}

// Rounded body with a tail at the bottom centre, traced as a single path.
function bubblePath(ctx, { x, y, w, h, r }) {
  const cx = x + w / 2;
  const bottom = y + h;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, bottom - r);
  ctx.arcTo(x + w, bottom, x + w - r, bottom, r);
  ctx.lineTo(cx + TAIL_W / 2, bottom);
  ctx.lineTo(cx, bottom + TAIL_H);
  ctx.lineTo(cx - TAIL_W / 2, bottom);
  ctx.lineTo(x + r, bottom);
  ctx.arcTo(x, bottom, x, bottom - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function drawBubble(ctx, layout, { color, textColor, effect, t }) {
  const { body, width, height, lines, font } = layout;
  const [dx, dy] = effect.offset ? effect.offset(t) : [0, 0];
  const pop = Math.min(1, t / POP_SECONDS);
  const scale = 0.6 + 0.4 * (1 - (1 - pop) ** 3);

  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2 + dx, height / 2 + dy);
  ctx.scale(scale, scale);
  ctx.translate(-width / 2, -height / 2);

  ctx.save();
  ctx.globalAlpha = effect.bodyAlpha ? effect.bodyAlpha(t) : 1;
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  bubblePath(ctx, body);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();

  ctx.save();
  effect.draw({ ctx, t, box: body, color });
  ctx.restore();

  ctx.save();
  ctx.font = font;
  ctx.fillStyle = textColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, i) => {
    ctx.fillText(line, width / 2, body.y + PAD_Y + LINE_HEIGHT * (i + 0.5));
  });
  ctx.restore();

  ctx.restore();
}

// A speech bubble in the winner's colour with a per-class animated effect. The tail points
// down toward the winner below it.
export default function VictoryBubble({ text, name, color }) {
  const canvasRef = useRef(null);
  const layout = useMemo(() => layoutBubble(text, `700 17px ${uiFontFamily()}`), [text]);
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const textColor = readableTextColor(color);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const effect = effectFor(name);
    let raf;
    let start = null;
    const loop = (time) => {
      if (start === null) start = time;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawBubble(ctx, layout, { color, textColor, effect, t: (time - start) / 1000 });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [layout, color, textColor, name, dpr]);

  return (
    <canvas
      ref={canvasRef}
      className="victory-bubble"
      width={Math.ceil(layout.width * dpr)}
      height={Math.ceil(layout.height * dpr)}
      style={{ width: layout.width, height: layout.height }}
      aria-label={`Victory quote: ${text}`}
      role="img"
    />
  );
}
