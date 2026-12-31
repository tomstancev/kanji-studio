// Minimal SVG path support for KanjiVG stroke data: parsing, flattening to a
// polyline with cumulative lengths, and drawing a stroke up to a given length.
// Pure functions, identical in the browser and in Node.

const COMMAND = /[MmLlHhVvCcSsQqTtZz]/;
const TOKEN = /[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
const ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 };

/** Parses a path into absolute cubic Bézier segments [x0,y0,x1,y1,x2,y2,x3,y3]. */
export function parsePath(d) {
  const tokens = d.match(TOKEN) ?? [];
  const segments = [];
  let i = 0;
  let cmd = null;
  let x = 0, y = 0; // current point
  let sx = 0, sy = 0; // subpath start
  let lastCtrl = null; // reflected control point for S/T
  let lastQuad = null;

  const num = () => {
    const v = Number(tokens[i++]);
    if (Number.isNaN(v)) throw new Error(`Bad number in path: ${d}`);
    return v;
  };
  const line = (x1, y1) => {
    segments.push([x, y, x + (x1 - x) / 3, y + (y1 - y) / 3, x + (2 * (x1 - x)) / 3, y + (2 * (y1 - y)) / 3, x1, y1]);
    x = x1; y = y1;
  };

  while (i < tokens.length) {
    if (COMMAND.test(tokens[i])) cmd = tokens[i++];
    else if (cmd === null) throw new Error(`Path must start with a command: ${d}`);
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    if (upper !== "Z" && i + ARITY[upper] > tokens.length) break;
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    let ctrl = null;
    let quad = null;
    switch (upper) {
      case "M": {
        x = ox + num(); y = oy + num();
        sx = x; sy = y;
        cmd = rel ? "l" : "L"; // further pairs are implicit line-tos
        break;
      }
      case "L": line(ox + num(), oy + num()); break;
      case "H": line(ox + num(), y); break;
      case "V": line(x, oy + num()); break;
      case "C": {
        const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
        segments.push([x, y, x1, y1, x2, y2, x3, y3]);
        ctrl = [x2, y2]; x = x3; y = y3;
        break;
      }
      case "S": {
        const x1 = lastCtrl ? 2 * x - lastCtrl[0] : x;
        const y1 = lastCtrl ? 2 * y - lastCtrl[1] : y;
        const x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
        segments.push([x, y, x1, y1, x2, y2, x3, y3]);
        ctrl = [x2, y2]; x = x3; y = y3;
        break;
      }
      case "Q":
      case "T": {
        let qx, qy;
        if (upper === "Q") { qx = ox + num(); qy = oy + num(); }
        else { qx = lastQuad ? 2 * x - lastQuad[0] : x; qy = lastQuad ? 2 * y - lastQuad[1] : y; }
        const x3 = ox + num(), y3 = oy + num();
        segments.push([x, y, x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x3 + (2 / 3) * (qx - x3), y3 + (2 / 3) * (qy - y3), x3, y3]);
        quad = [qx, qy]; x = x3; y = y3;
        break;
      }
      case "Z": {
        if (x !== sx || y !== sy) line(sx, sy);
        break;
      }
    }
    lastCtrl = ctrl;
    lastQuad = quad;
  }
  return segments;
}

function cubicPoint(s, t) {
  const mt = 1 - t;
  const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, e = t * t * t;
  return [a * s[0] + b * s[2] + c * s[4] + e * s[6], a * s[1] + b * s[3] + c * s[5] + e * s[7]];
}

/**
 * Flattens a path into a polyline. `step` is the target segment length in path
 * units (KanjiVG strokes live in a 109 × 109 box).
 * @returns {{ points: number[], cum: number[], length: number }}
 */
export function flattenPath(d, step = 0.5) {
  const points = [];
  const cum = [];
  let length = 0;
  const push = (px, py) => {
    const n = points.length;
    if (n) {
      const dx = px - points[n - 2], dy = py - points[n - 1];
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-6) return;
      length += dist;
    }
    points.push(px, py);
    cum.push(length);
  };
  for (const s of parsePath(d)) {
    if (!points.length) push(s[0], s[1]);
    const net = Math.hypot(s[2] - s[0], s[3] - s[1]) + Math.hypot(s[4] - s[2], s[5] - s[3]) + Math.hypot(s[6] - s[4], s[7] - s[5]);
    const n = Math.min(200, Math.max(4, Math.ceil(net / step)));
    for (let k = 1; k <= n; k++) {
      const [px, py] = cubicPoint(s, k / n);
      push(px, py);
    }
  }
  return { points, cum, length };
}

/** Point at distance `at` along the polyline (clamped). */
export function pointAt(poly, at) {
  const { points, cum, length } = poly;
  if (!points.length) return { x: 0, y: 0 };
  if (at <= 0) return { x: points[0], y: points[1] };
  if (at >= length) return { x: points[points.length - 2], y: points[points.length - 1] };
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= at) lo = mid; else hi = mid;
  }
  const f = (at - cum[lo]) / (cum[hi] - cum[lo]);
  return {
    x: points[lo * 2] + (points[hi * 2] - points[lo * 2]) * f,
    y: points[lo * 2 + 1] + (points[hi * 2 + 1] - points[lo * 2 + 1]) * f,
  };
}

/** Adds the first `at` units of the polyline to the current canvas path. */
export function tracePolyline(ctx, poly, at = Infinity) {
  const { points, cum } = poly;
  if (points.length < 2 || at <= 0) return;
  ctx.moveTo(points[0], points[1]);
  let k = 1;
  for (; k < cum.length && cum[k] <= at; k++) ctx.lineTo(points[k * 2], points[k * 2 + 1]);
  if (k < cum.length) {
    const p = pointAt(poly, at);
    ctx.lineTo(p.x, p.y);
  } else if (cum.length === 1) {
    ctx.lineTo(points[0] + 0.01, points[1]); // a dot still gets a round cap
  }
}
