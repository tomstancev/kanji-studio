import assert from "node:assert/strict";
import { test } from "node:test";
import { flattenPath, parsePath, pointAt, tracePolyline } from "../src/shared/svg-path.mjs";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test("measures straight lines exactly", () => {
  const poly = flattenPath("M0,0 L10,0");
  close(poly.length, 10);
  const mid = pointAt(poly, 5);
  close(mid.x, 5);
  close(mid.y, 0);
});

test("handles relative and implicit commands", () => {
  close(flattenPath("M10,10 l10,0 l0,10").length, 20);
  close(flattenPath("M0,0 10,0 10,10").length, 20); // implicit line-to after M
  close(flattenPath("M0,0 H5 V5 h-5 z").length, 20);
});

test("flattens curves accurately", () => {
  const coarse = flattenPath("M0,0 C0,10 10,10 10,0", 0.5).length;
  const fine = flattenPath("M0,0 C0,10 10,10 10,0", 0.02).length;
  assert.ok(Math.abs(coarse - fine) / fine < 0.01);
});

test("reflects control points for smooth curves (KanjiVG uses s/S)", () => {
  const segs = parsePath("M0,0 C0,10 10,10 10,0 S20,-10 20,0");
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[1].slice(0, 4), [10, 0, 10, -10]);
  const poly = flattenPath("M0,0 c0,10 10,10 10,0 s10,-10 10,0");
  const end = pointAt(poly, poly.length);
  close(end.x, 20);
  close(end.y, 0);
});

test("parses real KanjiVG data (一 of 女)", () => {
  const poly = flattenPath("M15.38,47.32c2.42,0.68,6.38,0.72,8.76,0.39c19.86-2.71,38.49-5.13,57.71-6.37c3.92-0.25,6.18,0.12,8.15,0.53");
  assert.ok(poly.length > 70 && poly.length < 80, String(poly.length));
});

test("draws a stroke only up to the requested length", () => {
  const calls = [];
  const ctx = { moveTo: (x, y) => calls.push(["M", x, y]), lineTo: (x, y) => calls.push(["L", x, y]) };
  tracePolyline(ctx, flattenPath("M0,0 L10,0"), 4);
  const last = calls[calls.length - 1];
  close(last[1], 4);
});
