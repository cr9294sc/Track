#!/usr/bin/env node
/**
 * Wikimedia Commons SVG Track Extraction Pipeline
 *
 * Reads scripts/tracks-manifest.json, ensures official SVG files exist under
 * scripts/assets/ (downloading from Wikimedia Commons if missing and online,
 * or failing loudly with a clear checklist if offline), parses full SVG path
 * commands + ancestor transform matrices, resamples N = 1200 equal-arc-length
 * points, computes curvature, corners, braking zones, sectors, mini-sectors,
 * DRS zones, Suzuka figure-8 overpass Z-order spans, and dual-lane pit geometry.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(__dirname, 'tracks-manifest.json');
const ASSETS_DIR = path.join(__dirname, 'assets');
const OUTPUT_DIR = path.join(ROOT_DIR, 'public', 'tracks');

const SAMPLE_COUNT = 1200;
const PIT_SAMPLE_COUNT = 160;
const MAX_JSON_BYTES = 160 * 1024;
const USER_AGENT = 'PitWall2D/1.0 (https://github.com/cr9294sc/Track; educational-f1-sim)';

const round2 = (v) => Math.round(v * 100) / 100;
const round4 = (v) => Math.round(v * 10000) / 10000;
const round5 = (v) => Math.round(v * 100000) / 100000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureSvgAsset(entry, index) {
  const localPath = path.join(ASSETS_DIR, entry.svgFile);
  try {
    const existing = await fs.readFile(localPath, 'utf8');
    if (existing.includes('<svg') && existing.includes(entry.mainPathId) && existing.length > 15000) {
      return existing;
    }
  } catch {
    // Not cached yet; proceed to download.
  }

  if (index > 0) {
    await sleep(1600);
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(entry.svgUrl, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'image/svg+xml,text/xml,*/*' },
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        await sleep(2000 * attempt);
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const text = await res.text();
      if (!text.includes('<svg') || text.length < 15000 || !text.includes(entry.mainPathId)) {
        throw new Error(
          `Downloaded SVG for ${entry.id} failed integrity check (len=${text.length}, hasPath=${text.includes(entry.mainPathId)})`
        );
      }
      await fs.writeFile(localPath, text, 'utf8');
      return text;
    } catch (err) {
      lastErr = err;
      await sleep(1500 * attempt);
    }
  }

  throw new Error(
    `Missing or failed SVG asset for "${entry.id}": ${entry.svgFile}\n` +
      `Reason: ${lastErr?.message ?? 'Unknown error'}\n` +
      `Please download manually from:\n  ${entry.svgUrl}\n` +
      `and place at:\n  ${localPath}`
  );
}

// ---------------------------------------------------------------------------
// 2D Affine Matrix helpers [a, b, c, d, e, f]
// x' = a*x + c*y + e ; y' = b*x + d*y + f
// ---------------------------------------------------------------------------
const IDENTITY = [1, 0, 0, 1, 0, 0];

function mulMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransform(attr) {
  if (!attr) return IDENTITY;
  let m = IDENTITY;
  const cmdRegex = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match;
  while ((match = cmdRegex.exec(attr)) !== null) {
    const fn = match[1];
    const nums = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    let next = IDENTITY;
    if (fn === 'matrix' && nums.length >= 6) {
      next = nums.slice(0, 6);
    } else if (fn === 'translate') {
      next = [1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0];
    } else if (fn === 'scale') {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      next = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate') {
      const rad = ((nums[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        next = mulMatrix(
          mulMatrix([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]),
          [1, 0, 0, 1, -cx, -cy]
        );
      } else {
        next = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === 'skewX') {
      const t = Math.tan(((nums[0] ?? 0) * Math.PI) / 180);
      next = [1, 0, t, 1, 0, 0];
    } else if (fn === 'skewY') {
      const t = Math.tan(((nums[0] ?? 0) * Math.PI) / 180);
      next = [1, t, 0, 1, 0, 0];
    }
    m = mulMatrix(m, next);
  }
  return m;
}

function getAttr(tagBody, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(tagBody);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

/**
 * Finds any SVG element (`<path>`, `<rect>`, etc.) by id and returns its tag, attrs, and combined ancestor transform.
 */
function findElementWithTransform(svgText, targetId) {
  const tokenRegex = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>/g;
  const matrixStack = [IDENTITY];
  let match;
  while ((match = tokenRegex.exec(svgText)) !== null) {
    const isClose = match[1] === '/';
    const tagName = match[2].toLowerCase();
    const attrs = match[3];
    const isSelfClose = match[4] === '/';

    if (tagName.startsWith('?') || tagName.startsWith('!')) continue;

    if (isClose) {
      if (matrixStack.length > 1) matrixStack.pop();
      continue;
    }

    const parentM = matrixStack[matrixStack.length - 1];
    const localM = parseTransform(getAttr(attrs, 'transform'));
    const combinedM = mulMatrix(parentM, localM);

    if (getAttr(attrs, 'id') === targetId) {
      return { tagName, attrs, matrix: combinedM };
    }

    if (!isSelfClose) {
      matrixStack.push(combinedM);
    }
  }
  return null;
}

function findPathWithTransform(svgText, targetId) {
  const el = findElementWithTransform(svgText, targetId);
  if (!el || el.tagName !== 'path') return null;
  const d = getAttr(el.attrs, 'd');
  if (!d) throw new Error(`Path "${targetId}" has no d attribute`);
  return { d, matrix: el.matrix };
}

function getRectCenterWorld(svgText, rectId) {
  const el = findElementWithTransform(svgText, rectId);
  if (!el) return null;
  const x = parseFloat(getAttr(el.attrs, 'x') ?? '0');
  const y = parseFloat(getAttr(el.attrs, 'y') ?? '0');
  const w = parseFloat(getAttr(el.attrs, 'width') ?? '0');
  const h = parseFloat(getAttr(el.attrs, 'height') ?? '0');
  return applyMatrix(el.matrix, x + w * 0.5, y + h * 0.5);
}

function getArrowDirectionWorld(svgText, arrowId) {
  const el = findPathWithTransform(svgText, arrowId);
  if (!el) return null;
  const polys = pathToPolylines(el.d, el.matrix);
  const pts = polys[0];
  if (!pts || pts.length < 3) return null;
  // Take up to 3 triangle vertices; sharp tip is farthest from opposite edge midpoint
  const v = pts.slice(0, 3);
  let tipIdx = 0;
  let bestLen = -1;
  for (let i = 0; i < 3; i++) {
    const a = v[(i + 1) % 3];
    const b = v[(i + 2) % 3];
    const mx = (a[0] + b[0]) * 0.5;
    const my = (a[1] + b[1]) * 0.5;
    const dist = Math.hypot(v[i][0] - mx, v[i][1] - my);
    if (dist > bestLen) {
      bestLen = dist;
      tipIdx = i;
    }
  }
  const a = v[(tipIdx + 1) % 3];
  const b = v[(tipIdx + 2) % 3];
  const dx = v[tipIdx][0] - (a[0] + b[0]) * 0.5;
  const dy = v[tipIdx][1] - (a[1] + b[1]) * 0.5;
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

// ---------------------------------------------------------------------------
// Full SVG Path Parser: M/L/H/V/C/S/Q/T/A/Z (absolute & relative)
// ---------------------------------------------------------------------------
function tokenizePath(d) {
  const tokens = [];
  const re = /([a-zA-Z])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  let m;
  while ((m = re.exec(d)) !== null) {
    if (m[1]) tokens.push(m[1]);
    else tokens.push(parseFloat(m[2]));
  }
  return tokens;
}

function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  return [
    uu * u * p0[0] + 3 * uu * t * p1[0] + 3 * u * tt * p2[0] + tt * t * p3[0],
    uu * u * p0[1] + 3 * uu * t * p1[1] + 3 * u * tt * p2[1] + tt * t * p3[1],
  ];
}

function quadPoint(p0, p1, p2, t) {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

function vectorAngle(ux, uy, vx, vy) {
  const dot = ux * vx + uy * vy;
  const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (len === 0) return 0;
  const ratio = Math.max(-1, Math.min(1, dot / len));
  const sign = ux * vy - uy * vx < 0 ? -1 : 1;
  return sign * Math.acos(ratio);
}

function sampleSvgArc(x1, y1, rxIn, ryIn, phiDeg, largeArcFlag, sweepFlag, x2, y2, steps = 40) {
  if (x1 === x2 && y1 === y2) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [[x2, y2]];

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const factor = den === 0 ? 0 : Math.sqrt(num / den) * (largeArcFlag === sweepFlag ? -1 : 1);

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const theta1 = vectorAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vectorAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (!sweepFlag && dTheta > 0) dTheta -= 2 * Math.PI;
  if (sweepFlag && dTheta < 0) dTheta += 2 * Math.PI;

  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = theta1 + (dTheta * i) / steps;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    pts.push([cosPhi * ex - sinPhi * ey + cx, sinPhi * ex + cosPhi * ey + cy]);
  }
  return pts;
}

function pathToPolylines(d, matrix) {
  const tokens = tokenizePath(d);
  const subpaths = [];
  let currentPoly = [];
  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCp = null;
  let lastCmd = '';

  const pushPt = (x, y) => {
    const [wx, wy] = applyMatrix(matrix, x, y);
    const prev = currentPoly[currentPoly.length - 1];
    if (!prev || Math.hypot(wx - prev[0], wy - prev[1]) > 1e-4) {
      currentPoly.push([wx, wy]);
    }
  };

  while (idx < tokens.length) {
    if (typeof tokens[idx] === 'string') {
      cmd = tokens[idx++];
    } else if (cmd === 'M') {
      cmd = 'L';
    } else if (cmd === 'm') {
      cmd = 'l';
    }

    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M') {
      if (currentPoly.length > 1) subpaths.push(currentPoly);
      currentPoly = [];
      const nx = tokens[idx++] + (isRel ? cx : 0);
      const ny = tokens[idx++] + (isRel ? cy : 0);
      cx = nx;
      cy = ny;
      sx = nx;
      sy = ny;
      pushPt(cx, cy);
      lastCp = null;
    } else if (upper === 'L') {
      const nx = tokens[idx++] + (isRel ? cx : 0);
      const ny = tokens[idx++] + (isRel ? cy : 0);
      cx = nx;
      cy = ny;
      pushPt(cx, cy);
      lastCp = null;
    } else if (upper === 'H') {
      const nx = tokens[idx++] + (isRel ? cx : 0);
      cx = nx;
      pushPt(cx, cy);
      lastCp = null;
    } else if (upper === 'V') {
      const ny = tokens[idx++] + (isRel ? cy : 0);
      cy = ny;
      pushPt(cx, cy);
      lastCp = null;
    } else if (upper === 'C') {
      const x1 = tokens[idx++] + (isRel ? cx : 0);
      const y1 = tokens[idx++] + (isRel ? cy : 0);
      const x2 = tokens[idx++] + (isRel ? cx : 0);
      const y2 = tokens[idx++] + (isRel ? cy : 0);
      const x = tokens[idx++] + (isRel ? cx : 0);
      const y = tokens[idx++] + (isRel ? cy : 0);
      const p0 = [cx, cy];
      const p1 = [x1, y1];
      const p2 = [x2, y2];
      const p3 = [x, y];
      const steps = 40;
      for (let s = 1; s <= steps; s++) {
        const [px, py] = cubicPoint(p0, p1, p2, p3, s / steps);
        pushPt(px, py);
      }
      lastCp = [x2, y2];
      cx = x;
      cy = y;
    } else if (upper === 'S') {
      const refX = lastCmd === 'C' || lastCmd === 'S' ? 2 * cx - lastCp[0] : cx;
      const refY = lastCmd === 'C' || lastCmd === 'S' ? 2 * cy - lastCp[1] : cy;
      const x2 = tokens[idx++] + (isRel ? cx : 0);
      const y2 = tokens[idx++] + (isRel ? cy : 0);
      const x = tokens[idx++] + (isRel ? cx : 0);
      const y = tokens[idx++] + (isRel ? cy : 0);
      const steps = 40;
      for (let s = 1; s <= steps; s++) {
        const [px, py] = cubicPoint([cx, cy], [refX, refY], [x2, y2], [x, y], s / steps);
        pushPt(px, py);
      }
      lastCp = [x2, y2];
      cx = x;
      cy = y;
    } else if (upper === 'Q') {
      const x1 = tokens[idx++] + (isRel ? cx : 0);
      const y1 = tokens[idx++] + (isRel ? cy : 0);
      const x = tokens[idx++] + (isRel ? cx : 0);
      const y = tokens[idx++] + (isRel ? cy : 0);
      const steps = 32;
      for (let s = 1; s <= steps; s++) {
        const [px, py] = quadPoint([cx, cy], [x1, y1], [x, y], s / steps);
        pushPt(px, py);
      }
      lastCp = [x1, y1];
      cx = x;
      cy = y;
    } else if (upper === 'T') {
      const refX = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cx - lastCp[0] : cx;
      const refY = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cy - lastCp[1] : cy;
      const x = tokens[idx++] + (isRel ? cx : 0);
      const y = tokens[idx++] + (isRel ? cy : 0);
      const steps = 32;
      for (let s = 1; s <= steps; s++) {
        const [px, py] = quadPoint([cx, cy], [refX, refY], [x, y], s / steps);
        pushPt(px, py);
      }
      lastCp = [refX, refY];
      cx = x;
      cy = y;
    } else if (upper === 'A') {
      const rx = tokens[idx++];
      const ry = tokens[idx++];
      const rot = tokens[idx++];
      const largeArc = tokens[idx++];
      const sweep = tokens[idx++];
      const x = tokens[idx++] + (isRel ? cx : 0);
      const y = tokens[idx++] + (isRel ? cy : 0);
      const pts = sampleSvgArc(cx, cy, rx, ry, rot, largeArc, sweep, x, y, 40);
      for (const [px, py] of pts) pushPt(px, py);
      cx = x;
      cy = y;
      lastCp = null;
    } else if (upper === 'Z') {
      cx = sx;
      cy = sy;
      pushPt(cx, cy);
      lastCp = null;
    } else {
      throw new Error(`Unsupported SVG path command: ${cmd}`);
    }

    lastCmd = upper;
  }

  if (currentPoly.length > 1) subpaths.push(currentPoly);
  return subpaths;
}

// ---------------------------------------------------------------------------
// Polyline resampling & geometric analysis
// ---------------------------------------------------------------------------
function polylineLength(pts, closed = true) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  if (closed && pts.length > 2) {
    len += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  }
  return len;
}

function signedArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  return area * 0.5;
}

function resampleClosedLoop(pts, count) {
  // Remove closing duplicate if nearly equal to first point
  const clean = pts.slice();
  if (clean.length > 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3) {
      clean.pop();
    }
  }

  const cum = [0];
  let total = 0;
  for (let i = 0; i < clean.length; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % clean.length];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }

  const resampled = [];
  let segIdx = 0;
  for (let k = 0; k < count; k++) {
    const target = (total * k) / count;
    while (segIdx < clean.length - 1 && cum[segIdx + 1] < target) {
      segIdx++;
    }
    const segStart = cum[segIdx];
    const segEnd = cum[segIdx + 1];
    const segLen = Math.max(segEnd - segStart, 1e-9);
    const t = Math.max(0, Math.min(1, (target - segStart) / segLen));
    const a = clean[segIdx];
    const b = clean[(segIdx + 1) % clean.length];
    resampled.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return { resampled, totalRawLen: total };
}

function resampleOpenPath(pts, count) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(total);
  }
  const resampled = [];
  let segIdx = 0;
  for (let k = 0; k < count; k++) {
    const target = (total * k) / (count - 1);
    while (segIdx < pts.length - 2 && cum[segIdx + 1] < target) {
      segIdx++;
    }
    const segLen = Math.max(cum[segIdx + 1] - cum[segIdx], 1e-9);
    const t = Math.max(0, Math.min(1, (target - cum[segIdx]) / segLen));
    resampled.push([
      pts[segIdx][0] + (pts[segIdx + 1][0] - pts[segIdx][0]) * t,
      pts[segIdx][1] + (pts[segIdx + 1][1] - pts[segIdx][1]) * t,
    ]);
  }
  return resampled;
}

function computeCurvatureAndFeatures(points, lengthM, entry) {
  const n = points.length;
  const ds = lengthM / n;

  // Raw curvature over a symmetric chord window (approx 36m span) for stable corner radius
  const spanSteps = Math.max(3, Math.round(18 / ds));
  const rawKappa = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const pPrev = points[(i - spanSteps + n) % n];
    const pCurr = points[i];
    const pNext = points[(i + spanSteps) % n];
    const ax = pCurr[0] - pPrev[0];
    const ay = pCurr[1] - pPrev[1];
    const bx = pNext[0] - pCurr[0];
    const by = pNext[1] - pCurr[1];
    const cx = pNext[0] - pPrev[0];
    const cy = pNext[1] - pPrev[1];
    const area2 = ax * by - ay * bx; // 2 * signed triangle area
    const denom = Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(cx, cy);
    rawKappa[i] = denom > 1e-6 ? (2 * area2) / denom : 0;
  }

  // Smooth curvature with 5-tap triangular kernel
  const kappa = new Array(n).fill(0);
  const weights = [1, 2, 3, 2, 1];
  const wSum = 9;
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -2; k <= 2; k++) {
      acc += rawKappa[(i + k + n) % n] * weights[k + 2];
    }
    kappa[i] = acc / wSum;
  }

  const radius = kappa.map((k) => {
    const ak = Math.abs(k);
    return ak < 1e-5 ? 9999 : Math.min(9999, 1 / ak);
  });

  const isCorner = radius.map((r) => (r < 195 ? 1 : 0));

  // Heavy braking zones: 120m upstream of heavy corner apexes (R < 130m) where preceding speed was straight-ish
  const brakeSteps = Math.round(120 / ds);
  const brakeZone = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (radius[i] < 135 && radius[(i - 2 + n) % n] >= radius[i]) {
      // Mark upstream 120m window
      for (let b = 1; b <= brakeSteps; b++) {
        const idx = (i - b + n) % n;
        if (radius[idx] > 90) {
          brakeZone[idx] = 1;
        }
      }
    }
  }

  return { ds, kappa, radius, isCorner, brakeZone };
}

/**
 * Finds the best Start/Finish index: midpoint of the longest low-curvature straight segment.
 */
function findLongestStraightMidpoint(points, lengthM) {
  const n = points.length;
  const ds = lengthM / n;
  const span = Math.max(3, Math.round(18 / ds));
  const straightFlags = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const pPrev = points[(i - span + n) % n];
    const pCurr = points[i];
    const pNext = points[(i + span) % n];
    const v1x = pCurr[0] - pPrev[0];
    const v1y = pCurr[1] - pPrev[1];
    const v2x = pNext[0] - pCurr[0];
    const v2y = pNext[1] - pCurr[1];
    const cross = Math.abs(v1x * v2y - v1y * v2x);
    const denom = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    const k = denom > 1e-6 ? cross / denom : 0;
    straightFlags[i] = k < 0.055 ? 1 : 0;
  }

  // Find longest contiguous run of 1s (with circular wrap)
  let bestStart = 0;
  let bestLen = 0;
  let runStart = -1;
  let runLen = 0;
  for (let i = 0; i < n * 2; i++) {
    if (straightFlags[i % n] === 1) {
      if (runStart === -1) runStart = i;
      runLen++;
      if (runLen > bestLen && runLen <= n) {
        bestLen = runLen;
        bestStart = runStart;
      }
    } else {
      runStart = -1;
      runLen = 0;
    }
  }
  return (bestStart + Math.floor(bestLen * 0.45)) % n;
}

function detectCorners(points, radius, ds) {
  const n = points.length;
  const corners = [];
  let inCorner = false;
  let minR = Infinity;
  let minIdx = 0;

  for (let i = 0; i < n; i++) {
    if (radius[i] < 165) {
      if (!inCorner) {
        inCorner = true;
        minR = radius[i];
        minIdx = i;
      } else if (radius[i] < minR) {
        minR = radius[i];
        minIdx = i;
      }
    } else if (inCorner) {
      inCorner = false;
      const lastCorner = corners[corners.length - 1];
      if (!lastCorner || (minIdx - lastCorner.idx) * ds > 90) {
        corners.push({
          id: corners.length + 1,
          name: `T${corners.length + 1}`,
          idx: minIdx,
          s: round2(minIdx * ds),
          x: round2(points[minIdx][0]),
          y: round2(points[minIdx][1]),
          radiusM: round2(minR),
        });
      }
    }
  }
  return corners.map(({ id, name, s, x, y, radiusM }) => ({ id, name, s, x, y, radiusM }));
}

function detectOverpass(points, ds) {
  const n = points.length;
  const minArcSep = Math.round(600 / ds);
  let bestDist = Infinity;
  let bestA = -1;
  let bestB = -1;

  for (let i = 0; i < n; i++) {
    for (let j = i + minArcSep; j < n; j++) {
      const arcDiff = Math.min(j - i, n - (j - i));
      if (arcDiff < minArcSep) continue;
      const d = Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
      if (d < bestDist) {
        bestDist = d;
        bestA = i;
        bestB = j;
      }
    }
  }

  if (bestDist > 22 || bestA < 0) return null;
  // On Suzuka clockwise from S/F: first crossing (approx s~1700m, Degner exit) goes UNDER;
  // second crossing (approx s~3900m, back straight after Spoon towards 130R) goes OVER.
  const sA = round2(bestA * ds);
  const sB = round2(bestB * ds);
  return {
    lowerS: Math.min(sA, sB),
    upperS: Math.max(sA, sB),
    halfWindowM: 70,
  };
}

/**
 * Computes exact Forward-Backward dry speed profile on the 1200-point spline
 * (mirroring TrackGeometry) so pit loss calibration knows the true main-track bypass time.
 */
function computeReferenceSpeedProfile(kappa, ds, targetDryLapSec) {
  const n = kappa.length;
  const integrate = (prof) => {
    let t = 0;
    for (let i = 0; i < n; i++) t += ds / Math.max(prof[i], 5);
    return t;
  };
  const solve = (scale) => {
    const vMax = 94.5 * scale;
    const aLat = 37.0 * scale * scale;
    const aBrk = 44.0 * scale * scale;
    const v = new Array(n);
    for (let i = 0; i < n; i++) {
      const ak = Math.abs(kappa[i]);
      v[i] = ak < 1e-4 ? vMax : Math.min(vMax, Math.max(16.0 * scale, Math.sqrt(aLat / ak)));
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const sr = Math.min(1, v[i] / vMax);
        const aAcc = (13.8 * (1 - 0.72 * sr * sr) + 2.5) * scale * scale;
        const vr = Math.sqrt(v[i] * v[i] + 2 * aAcc * ds);
        if (vr < v[next]) v[next] = vr;
      }
      for (let i = n - 1; i >= 0; i--) {
        const next = (i + 1) % n;
        const vb = Math.sqrt(v[next] * v[next] + 2 * aBrk * ds);
        if (vb < v[i]) v[i] = vb;
      }
    }
    return v;
  };
  const raw = solve(1.0);
  const scale = integrate(raw) / targetDryLapSec;
  return solve(scale);
}

/**
 * Generates a realistic, non-intersecting dual-lane pit spline anchored to the
 * Start/Finish straight normals, calibrated so green-flag pit time loss matches manifest.
 */
function findNearestPointIndex(points, targetX, targetY) {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - targetX, points[i][1] - targetY);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function buildDualLanePit(points, lengthM, entry, normals, kappa, pitLateralSignOverride) {
  const n = points.length;
  const ds = lengthM / n;

  const vPitLimit = entry.pitSpeedLimitKmh / 3.6; // m/s
  const stationarySec = 2.38;

  // Compact pit span around Start/Finish anchored to manifest ratios
  const entryBlendM = 65;
  const exitBlendM = 65;
  const rawSpanM =
    entry.id === 'monaco'
      ? 410
      : entry.id === 'suzuka'
        ? 635
        : Math.max(560, Math.min(760, entry.lengthM * 0.112));
  const beforeRatio = entry.pitBeforeSfRatio ?? 0.48;
  const afterRatio = entry.pitAfterSfRatio ?? 0.52;
  const halfSpanBeforeSF = rawSpanM * beforeRatio;
  const halfSpanAfterSF = rawSpanM * afterRatio;

  const pitEntryS = round2(lengthM - halfSpanBeforeSF);
  const pitExitS = round2(halfSpanAfterSF);

  // Use true Wikimedia pit path lateral side when available; otherwise clearance heuristic
  const checkOffset = (sign) => {
    let minClearance = Infinity;
    for (let m = -halfSpanBeforeSF * 0.6; m <= halfSpanAfterSF * 0.6; m += 20) {
      const s = (m + lengthM) % lengthM;
      const idx = Math.floor(s / ds) % n;
      const px = points[idx][0] + normals[idx][0] * sign * 24;
      const py = points[idx][1] + normals[idx][1] * sign * 24;
      for (let k = 0; k < n; k += 8) {
        const arcDist = Math.abs(((k * ds - s + lengthM * 1.5) % lengthM) - lengthM * 0.5);
        if (arcDist > rawSpanM * 0.9) {
          const dist = Math.hypot(px - points[k][0], py - points[k][1]);
          if (dist < minClearance) minClearance = dist;
        }
      }
    }
    return minClearance;
  };

  const lateralSign =
    pitLateralSignOverride === 1 || pitLateralSignOverride === -1
      ? pitLateralSignOverride
      : checkOffset(1) >= checkOffset(-1)
        ? 1
        : -1;
  const fastLaneOffset = 18 * lateralSign; // 18m off main centerline visually clean on canvas

  // Build dense raw pit lane along main track around S/F with smooth cosine entry/exit taper
  const denseCount = 240;
  const rawPitPts = [];
  for (let i = 0; i < denseCount; i++) {
    const frac = i / (denseCount - 1);
    const localM = -halfSpanBeforeSF + frac * rawSpanM;
    const s = (localM + lengthM) % lengthM;
    const fIdx = (s / ds) % n;
    const i0 = Math.floor(fIdx) % n;
    const i1 = (i0 + 1) % n;
    const alpha = fIdx - Math.floor(fIdx);

    const bx = points[i0][0] + (points[i1][0] - points[i0][0]) * alpha;
    const by = points[i0][1] + (points[i1][1] - points[i0][1]) * alpha;
    const nx = normals[i0][0] + (normals[i1][0] - normals[i0][0]) * alpha;
    const ny = normals[i0][1] + (normals[i1][1] - normals[i0][1]) * alpha;
    const nLen = Math.hypot(nx, ny) || 1;

    // Smooth lateral blend at entry and exit
    let blend = 1;
    const distFromEntry = frac * rawSpanM;
    const distFromExit = (1 - frac) * rawSpanM;
    if (distFromEntry < entryBlendM) {
      blend = 0.5 * (1 - Math.cos((Math.PI * distFromEntry) / entryBlendM));
    } else if (distFromExit < exitBlendM) {
      blend = 0.5 * (1 - Math.cos((Math.PI * distFromExit) / exitBlendM));
    }

    rawPitPts.push([
      bx + (nx / nLen) * fastLaneOffset * blend,
      by + (ny / nLen) * fastLaneOffset * blend,
    ]);
  }

  const pitResampled = resampleOpenPath(rawPitPts, PIT_SAMPLE_COUNT);
  const pitLengthM = polylineLength(pitResampled, false);

  // Integrate exact main-track bypass time from pitEntryS -> pitExitS
  const refSpeed = computeReferenceSpeedProfile(kappa, ds, entry.targetDryLapSec);
  let mainBypassTime = 0;
  const startIdx = Math.floor(pitEntryS / ds);
  const endIdx = Math.floor(pitExitS / ds);
  for (let i = startIdx; i < n; i++) mainBypassTime += ds / Math.max(refSpeed[i], 8);
  for (let i = 0; i < endIdx; i++) mainBypassTime += ds / Math.max(refSpeed[i], 8);

  const vEntryTrack = refSpeed[startIdx % n];
  const vExitTrack = refSpeed[endIdx % n];

  // Binary search ideal speed-limited length using exact PitStopSystem kinematics
  const pitLimitStartSp = 75;
  const exitCapMs = Math.max(vPitLimit, Math.min(72, vExitTrack));
  const simulatePitTime = (limitLen) => {
    const dt = 0.05;
    const limEnd = pitLimitStartSp + limitLen;
    let t = 0;
    let sp = 0;
    let spd = vEntryTrack;
    // PIT_ENTRY
    while (sp < pitLimitStartSp && t < 30) {
      spd = Math.max(vPitLimit, spd - 26 * dt);
      sp += spd * dt;
      t += dt;
    }
    // PIT_LANE_IN + PIT_LANE_OUT
    t += limitLen / vPitLimit + stationarySec;
    sp = limEnd;
    spd = vPitLimit;
    // PIT_EXIT
    while (sp < pitLengthM && t < 80) {
      spd = Math.min(exitCapMs, spd + 22 * dt);
      sp += spd * dt;
      t += dt;
    }
    // Cold Hard tyre warmup + rejoin speed blend over remaining lap (scales with lap duration)
    const coldTyreHalfLap = ((lengthM - pitExitS) / lengthM) * (entry.targetDryLapSec / 82) * 2.95;
    const rejoinBlend = Math.max(0, (vExitTrack - exitCapMs) * 0.05) + coldTyreHalfLap;
    return t + rejoinBlend - mainBypassTime;
  };

  let lo = 90;
  let hi = pitLengthM - pitLimitStartSp - 40;
  for (let iter = 0; iter < 24; iter++) {
    const mid = (lo + hi) * 0.5;
    if (simulatePitTime(mid) < entry.targetPitLossSec) lo = mid;
    else hi = mid;
  }
  const idealLimitLen = (lo + hi) * 0.5;
  const pitLimitEndSp = round2(pitLimitStartSp + idealLimitLen);

  // Compute pit normals and 10 Team Pit Boxes evenly placed inside limited zone
  const pitX = pitResampled.map((p) => round2(p[0]));
  const pitY = pitResampled.map((p) => round2(p[1]));
  const pitNx = [];
  const pitNy = [];
  for (let i = 0; i < PIT_SAMPLE_COUNT; i++) {
    const pPrev = pitResampled[Math.max(0, i - 1)];
    const pNext = pitResampled[Math.min(PIT_SAMPLE_COUNT - 1, i + 1)];
    const tx = pNext[0] - pPrev[0];
    const ty = pNext[1] - pPrev[1];
    const len = Math.hypot(tx, ty) || 1;
    // Pit boxes sit further outboard from main track
    pitNx.push(round4((-ty / len) * lateralSign));
    pitNy.push(round4((tx / len) * lateralSign));
  }

  const boxOffsetM = 8.5; // garage offset from Fast Lane
  const boxMargin = 22;
  const boxSpan = Math.max(60, pitLimitEndSp - pitLimitStartSp - boxMargin * 2);
  const pitBoxes = [];
  const pitDs = pitLengthM / (PIT_SAMPLE_COUNT - 1);
  for (let teamIndex = 0; teamIndex < 10; teamIndex++) {
    const sPit = pitLimitStartSp + boxMargin + (boxSpan * (9 - teamIndex)) / 9; // P1 team near pit exit
    const fIdx = Math.max(0, Math.min(PIT_SAMPLE_COUNT - 1.001, sPit / pitDs));
    const i0 = Math.floor(fIdx);
    const a = fIdx - i0;
    const x = pitResampled[i0][0] + (pitResampled[i0 + 1][0] - pitResampled[i0][0]) * a + pitNx[i0] * boxOffsetM;
    const y = pitResampled[i0][1] + (pitResampled[i0 + 1][1] - pitResampled[i0][1]) * a + pitNy[i0] * boxOffsetM;
    pitBoxes.push({
      teamIndex,
      sPit: round2(sPit),
      x: round2(x),
      y: round2(y),
    });
  }

  return {
    pitEntryS,
    pitExitS,
    pitLengthM: round2(pitLengthM),
    pitLimitStartSp,
    pitLimitEndSp,
    boxOffsetM,
    lateralSign,
    pitX,
    pitY,
    pitNx,
    pitNy,
    pitBoxes,
  };
}

async function processTrack(entry, index) {
  const svgText = await ensureSvgAsset(entry, index);
  const sha256 = crypto.createHash('sha256').update(svgText).digest('hex');

  const found = findPathWithTransform(svgText, entry.mainPathId);
  if (!found) {
    throw new Error(`Could not find path id="${entry.mainPathId}" in ${entry.svgFile}`);
  }

  const subpaths = pathToPolylines(found.d, found.matrix);
  if (subpaths.length === 0) {
    throw new Error(`No polylines parsed from path "${entry.mainPathId}" in ${entry.svgFile}`);
  }

  // Pick longest subpath (in case SVG path contains auxiliary dots)
  let rawPoly = subpaths.reduce((best, cur) =>
    polylineLength(cur, true) > polylineLength(best, true) ? cur : best
  );

  // Enforce consistent clockwise orientation (in screen Y-down coordinates, positive signedArea is clockwise)
  const area = signedArea(rawPoly);
  const wantClockwise = entry.clockwise !== false;
  if ((wantClockwise && area < 0) || (!wantClockwise && area > 0)) {
    rawPoly = rawPoly.slice().reverse();
  }

  const { resampled: loopPts, totalRawLen } = resampleClosedLoop(rawPoly, SAMPLE_COUNT);

  // Scale uniformly to real track lengthM and center around (0,0)
  const resampledRawLen = polylineLength(loopPts, true);
  const arcLengthErrorPct = round4((Math.abs(resampledRawLen - totalRawLen) / totalRawLen) * 100);
  const meterScale = entry.lengthM / resampledRawLen;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const scaled = loopPts.map(([px, py]) => {
    const mx = px * meterScale;
    const my = py * meterScale;
    if (mx < minX) minX = mx;
    if (mx > maxX) maxX = mx;
    if (my < minY) minY = my;
    if (my > maxY) maxY = my;
    return [mx, my];
  });

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  let centered = scaled.map(([mx, my]) => [mx - cx, my - cy]);

  // Anchor s=0 directly to the official Start/Finish checkerboard in Wikimedia SVG
  const sfWorld = entry.sfRectId ? getRectCenterWorld(svgText, entry.sfRectId) : null;
  const sfMeter = sfWorld ? [sfWorld[0] * meterScale - cx, sfWorld[1] * meterScale - cy] : null;
  let sfIdx = sfMeter
    ? findNearestPointIndex(centered, sfMeter[0], sfMeter[1])
    : findLongestStraightMidpoint(centered, entry.lengthM);

  // Enforce authentic race direction from official red direction arrow in Wikimedia SVG
  const arrowDir = entry.arrowPathId ? getArrowDirectionWorld(svgText, entry.arrowPathId) : null;
  if (arrowDir) {
    const pPrev = centered[(sfIdx - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const pNext = centered[(sfIdx + 2) % SAMPLE_COUNT];
    const tx0 = pNext[0] - pPrev[0];
    const ty0 = pNext[1] - pPrev[1];
    if (tx0 * arrowDir[0] + ty0 * arrowDir[1] < 0) {
      centered = centered.slice().reverse();
      sfIdx = sfMeter
        ? findNearestPointIndex(centered, sfMeter[0], sfMeter[1])
        : SAMPLE_COUNT - 1 - sfIdx;
    }
  }

  const points = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    points.push(centered[(sfIdx + i) % SAMPLE_COUNT]);
  }

  const { ds, kappa, isCorner, brakeZone } = computeCurvatureAndFeatures(points, entry.lengthM, entry);

  // Compute tangents & outward normals
  const x = new Array(SAMPLE_COUNT);
  const y = new Array(SAMPLE_COUNT);
  const tx = new Array(SAMPLE_COUNT);
  const ty = new Array(SAMPLE_COUNT);
  const nx = new Array(SAMPLE_COUNT);
  const ny = new Array(SAMPLE_COUNT);
  const normals = new Array(SAMPLE_COUNT);

  let bMinX = Infinity;
  let bMaxX = -Infinity;
  let bMinY = Infinity;
  let bMaxY = -Infinity;

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const pPrev = points[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const pNext = points[(i + 1) % SAMPLE_COUNT];
    const dx = pNext[0] - pPrev[0];
    const dy = pNext[1] - pPrev[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const unx = -uy;
    const uny = ux;

    x[i] = round2(points[i][0]);
    y[i] = round2(points[i][1]);
    tx[i] = round4(ux);
    ty[i] = round4(uy);
    nx[i] = round4(unx);
    ny[i] = round4(uny);
    normals[i] = [unx, uny];

    if (x[i] < bMinX) bMinX = x[i];
    if (x[i] > bMaxX) bMaxX = x[i];
    if (y[i] < bMinY) bMinY = y[i];
    if (y[i] > bMaxY) bMaxY = y[i];
  }

  // Determine exact pit lateral side from real Wikimedia SVG pitPathId when present
  let pitLateralSignOverride = null;
  if (entry.pitPathId) {
    const pitEl = findPathWithTransform(svgText, entry.pitPathId);
    if (pitEl) {
      const pitPolys = pathToPolylines(pitEl.d, pitEl.matrix);
      const pitPts = pitPolys[0];
      if (pitPts && pitPts.length > 0) {
        let sumX = 0;
        let sumY = 0;
        for (const p of pitPts) {
          sumX += p[0] * meterScale - cx;
          sumY += p[1] * meterScale - cy;
        }
        const pitCx = sumX / pitPts.length;
        const pitCy = sumY / pitPts.length;
        const dotN = (pitCx - points[0][0]) * normals[0][0] + (pitCy - points[0][1]) * normals[0][1];
        pitLateralSignOverride = dotN >= 0 ? 1 : -1;
      }
    }
  }

  // Recompute radius once for corner labels
  const radius = kappa.map((k) => {
    const ak = Math.abs(k);
    return ak < 1e-5 ? 9999 : Math.min(9999, 1 / ak);
  });
  const corners = detectCorners(points, radius, ds);
  const overpass = entry.hasOverpass ? detectOverpass(points, ds) : null;
  const pit = buildDualLanePit(points, entry.lengthM, entry, normals, kappa, pitLateralSignOverride);

  // Build DRS zones in meters
  const drsZones = entry.drsZones.map((z) => {
    const startS = round2(z.startRatio * entry.lengthM);
    const endS = round2(z.endRatio * entry.lengthM);
    const detectS = round2((startS + z.detectOffsetM + entry.lengthM) % entry.lengthM);
    return { name: z.name, detectS, startS, endS };
  });

  const trackJson = {
    id: entry.id,
    name: entry.name,
    shortName: entry.shortName,
    country: entry.country,
    lengthM: entry.lengthM,
    laps: entry.laps,
    targetDryLapSec: entry.targetDryLapSec,
    pitSpeedLimitKmh: entry.pitSpeedLimitKmh,
    targetPitLossSec: entry.targetPitLossSec,
    rainProbability: entry.rainProbability,
    tyreWearFactor: entry.tyreWearFactor,
    overtakeDifficulty: entry.overtakeDifficulty,
    scProbability: entry.scProbability,
    redFlagProbability: entry.redFlagProbability,
    tags: entry.tags,
    sampleCount: SAMPLE_COUNT,
    ds: round4(ds),
    bounds: {
      minX: round2(bMinX - 45),
      maxX: round2(bMaxX + 45),
      minY: round2(bMinY - 45),
      maxY: round2(bMaxY + 45),
    },
    sectorSplits: entry.sectorSplits,
    miniSectorCount: entry.miniSectorCount,
    drsZones,
    overpass,
    corners,
    mainSpline: {
      x,
      y,
      tx,
      ty,
      nx,
      ny,
      kappa: kappa.map(round5),
      isCorner,
      brakeZone,
    },
    pitSpline: pit,
    sourceMeta: {
      svgFile: entry.svgFile,
      svgUrl: entry.svgUrl,
      mainPathId: entry.mainPathId,
      sha256,
      rawSubpathPoints: rawPoly.length,
      resampledArcLengthM: round2(polylineLength(points, true)),
      arcLengthErrorPct,
    },
  };

  const outPath = path.join(OUTPUT_DIR, `${entry.id}.json`);
  const serialized = JSON.stringify(trackJson);
  const byteSize = Buffer.byteLength(serialized, 'utf8');
  if (byteSize >= MAX_JSON_BYTES) {
    throw new Error(`${entry.id}.json exceeded ${MAX_JSON_BYTES} bytes (${byteSize})`);
  }
  await fs.writeFile(outPath, serialized, 'utf8');

  return {
    id: entry.id,
    byteSize,
    arcLengthErrorPct,
    corners: corners.length,
    overpass,
  };
}

async function main() {
  await fs.mkdir(ASSETS_DIR, { recursive: true });
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  const results = [];
  for (let i = 0; i < manifest.tracks.length; i++) {
    const entry = manifest.tracks[i];
    const res = await processTrack(entry, i);
    results.push(res);
    console.log(
      `[OK] ${res.id.padEnd(12)} ${(res.byteSize / 1024).toFixed(1)} KB  err=${res.arcLengthErrorPct}%  corners=${res.corners}` +
        (res.overpass ? `  overpass=(${res.overpass.lowerS}m/${res.overpass.upperS}m)` : '')
    );
  }
  console.log(`\nExtracted ${results.length} real Wikimedia SVG tracks into public/tracks/.`);
}

main().catch((err) => {
  console.error(`\n[ERROR] Track extraction failed:\n${err.message}`);
  process.exit(1);
});
