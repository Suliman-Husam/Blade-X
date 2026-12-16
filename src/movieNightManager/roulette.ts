// ============================================================
// Blade X — Movie Night Manager · Movie Roulette
// Server-side canvas wheel + animated GIF (gifenc).
// The winner is always decided in the backend with crypto.randomInt.
// ============================================================
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import type { GifEncoderInstance } from 'gifenc';

// gifenc ships CJS + ESM builds; createRequire loads the CJS entry reliably.
const require = createRequire(import.meta.url);
const gifenc = require('gifenc') as {
  GIFEncoder: (opts?: { auto?: boolean; initialCapacity?: number }) => GifEncoderInstance;
  quantize: (rgba: Uint8Array | Uint8ClampedArray, maxColors: number, opts?: { format?: string }) => number[][];
  applyPalette: (rgba: Uint8Array | Uint8ClampedArray, palette: number[][], format?: string) => Uint8Array;
};
const { GIFEncoder, quantize, applyPalette } = gifenc;
import {
  buildSpinFrames, computeWheelTargetRotation, pickRouletteWinner,
  type RandomIntFn, cryptoRandomInt,
} from './logic.js';
import type { PointerStyle, RouletteSettings } from './types.js';

const DEG = Math.PI / 180;

export interface WheelOption { id: number; label: string; }

export interface WheelStyle {
  size: number;
  backgroundColor: string;
  segmentColors: string[];
  textColor: string;
  pointerStyle: PointerStyle;
}

export function wheelStyleFromSettings(s: RouletteSettings, size = 720): WheelStyle {
  const themeColors: Record<string, string[]> = {
    blade: s.segmentColors,
    silver: ['#8e8e8e', '#c3c3c3', '#ffffff', '#2a2a2a'],
    mono: ['#2a2a2a', '#ffffff'],
  };
  const colors = themeColors[s.theme] ?? s.segmentColors;
  return {
    size,
    backgroundColor: s.backgroundColor,
    segmentColors: colors.length >= 2 ? colors : ['#2a2a2a', '#8e8e8e', '#c3c3c3', '#ffffff'],
    textColor: s.textColor,
    pointerStyle: s.pointerStyle,
  };
}

function truncateLabel(raw: string, max = 22): string {
  const t = raw.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function drawWheel(options: WheelOption[], rotationDeg: number, style: WheelStyle): Canvas {
  const { size } = style;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const radius = size / 2 - 34;
  const n = Math.max(1, options.length);
  const seg = 360 / n;

  // Background
  ctx.fillStyle = style.backgroundColor;
  ctx.fillRect(0, 0, size, size);

  // Outer glow ring
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 16, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fill();

  // Segments
  for (let i = 0; i < n; i++) {
    const start = i * seg - 90 + rotationDeg;
    const end = start + seg;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, start * DEG, end * DEG);
    ctx.closePath();
    ctx.fillStyle = style.segmentColors[i % style.segmentColors.length];
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Labels
  for (let i = 0; i < n; i++) {
    const mid = i * seg - 90 + rotationDeg + seg / 2;
    const label = truncateLabel(options[i]?.label ?? String(i + 1));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(mid * DEG);
    const fontSize = Math.max(14, Math.min(30, Math.floor(size / 24) - Math.max(0, n - 4) * 1));
    ctx.font = `700 ${fontSize}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    // Segment colors can be light; pick a readable color per segment.
    const bg = style.segmentColors[i % style.segmentColors.length];
    const light = isLightColor(bg);
    ctx.fillStyle = light ? '#1a1a1a' : style.textColor;
    ctx.fillText(label, radius - 26, 0);
    ctx.restore();
  }

  // Rim
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#c3c3c3';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Center hub
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(26, size * 0.055), 0, Math.PI * 2);
  ctx.fillStyle = '#1a1a1a';
  ctx.fill();
  ctx.strokeStyle = '#c3c3c3';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  drawPointer(ctx, style.pointerStyle, cx, cy, radius, size);
  return canvas;
}

function drawPointer(ctx: SKRSContext2D, style: PointerStyle, cx: number, cy: number, radius: number, size: number): void {
  const top = cy - radius - 26;
  const w = size * 0.045;
  const h = size * 0.06;
  ctx.save();
  ctx.translate(cx, top);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 3;
  if (style === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(-w, 0);
    ctx.lineTo(-w / 2, 0);
    ctx.lineTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, -h / 2);
    ctx.lineTo(w / 2, 0);
    ctx.lineTo(w, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (style === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(-w, h / 2);
    ctx.lineTo(0, 0);
    ctx.lineTo(w, h / 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(-w, 0);
    ctx.lineTo(w, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function isLightColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
}

// ============================================================
// GIF encoding
// ============================================================
export function framesToGif(frames: Uint8ClampedArray[], width: number, height: number, frameDelayMs: number): Buffer {
  const gif = GIFEncoder();
  const delay = Math.max(20, Math.round(frameDelayMs));
  for (const frame of frames) {
    const data = new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength);
    const palette = quantize(data, 64);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, width, height, { palette, delay });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

export interface RouletteBuildResult {
  winner: WheelOption;
  winnerIndex: number;
  randomValue: string;
  totalRotation: number;
  frames: number[];
  gif: Buffer;
  finalPng: Buffer;
  frameDelayMs: number;
  verified: boolean;
}

export function buildRoulette(
  options: WheelOption[],
  settings: RouletteSettings,
  rng: RandomIntFn = cryptoRandomInt,
  size = 720,
): RouletteBuildResult {
  if (options.length < 2) throw new Error('Roulette needs at least 2 options');
  const { item: winner, index: winnerIndex, random } = pickRouletteWinner(options, rng);
  const totalRotation = computeWheelTargetRotation(winnerIndex, options.length, settings.spins, 0.5, rng);
  const rotations = buildSpinFrames(totalRotation, settings.frames, settings.easing);
  const style = wheelStyleFromSettings(settings, size);

  const framesCanvas = rotations.map((r) => drawWheel(options, r, style));
  const frames = framesCanvas.map((c) => c.getContext('2d').getImageData(0, 0, size, size).data);
  const frameDelayMs = Math.max(50, Math.round(settings.spinDurationMs / Math.max(1, rotations.length)));
  const gif = framesToGif(frames, size, size, frameDelayMs);
  const finalPng = framesCanvas[framesCanvas.length - 1].toBuffer('image/png');

  // Verify the final frame really lands on the winner (independent re-check).
  const finalRotation = rotations[rotations.length - 1] % 360;
  const seg = 360 / options.length;
  const pointerLocal = ((360 - finalRotation) % 360 + 360) % 360; // wheel-local angle under pointer
  const landedIndex = Math.floor(pointerLocal / seg) % options.length;
  const verified = landedIndex === winnerIndex;

  return {
    winner, winnerIndex,
    randomValue: String(random),
    totalRotation, frames: rotations, gif, finalPng, frameDelayMs, verified,
  };
}

export function buildStaticWheel(options: WheelOption[], settings: RouletteSettings, size = 720): Buffer {
  const style = wheelStyleFromSettings(settings, size);
  return drawWheel(options, 0, style).toBuffer('image/png');
}
