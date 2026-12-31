// Independent check of an exported worksheet PDF (browser and Node).
// Re-opens the saved bytes with pdf-lib, decodes the page content stream and measures
// every stroked writing-cell rectangle after applying the current transformation matrix.
// Nothing here reads the layout plan: it only trusts what is in the PDF file.

const MM = 72 / 25.4;
const GRID_RGB = [0x47 / 255, 0x55 / 255, 0x69 / 255]; // #475569, the cell border colour

function multiply(m, n) {
  // PDF matrices [a b c d e f]; returns m x n
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function tokenize(src) {
  const re = /\/[^\s/[\]()<>{}%]+|<[0-9A-Fa-f\s]*>|\((?:\\[\s\S]|[^\\)])*\)|\[|\]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z'"*]+/g;
  return src.match(re) || [];
}

/**
 * @returns {Promise<{ok: boolean, pageMm: number[], cells: object[], cellCount: number,
 *   cellMinMm: number, cellMaxMm: number, printScaling: string|null, rotation: number,
 *   boxes: object, errors: string[]}>}
 */
export async function verifyWorksheetPdf(PDFLib, bytes, { expectedCells = 224, tolMm = 0.001 } = {}) {
  const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = PDFLib;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const errors = [];
  if (doc.getPageCount() !== 1) errors.push(`expected 1 page, found ${doc.getPageCount()}`);
  const page = doc.getPage(0);
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const rotation = page.getRotation().angle || 0;
  const pageMm = [media.width / MM, media.height / MM];
  if (Math.abs(pageMm[0] - 210) > 0.01 || Math.abs(pageMm[1] - 297) > 0.01) {
    errors.push(`page is ${pageMm[0].toFixed(2)} x ${pageMm[1].toFixed(2)} mm, not A4 210 x 297 mm`);
  }
  if (media.x !== 0 || media.y !== 0 || crop.width !== media.width || crop.height !== media.height) {
    errors.push('crop box differs from media box');
  }
  if (rotation) errors.push(`page is rotated by ${rotation} degrees`);
  let printScaling = null;
  try {
    const vp = doc.catalog.getViewerPreferences();
    printScaling = vp ? vp.getPrintScaling() : null;
  } catch (e) { printScaling = null; }
  if (printScaling !== 'None') errors.push('PrintScaling viewer preference is not None');

  // decode the content stream(s)
  const contents = page.node.Contents();
  const streams = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) streams.push(contents.lookup(i));
  } else if (contents) {
    streams.push(contents);
  }
  let src = '';
  for (const s of streams) {
    const data = s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
    let str = '';
    for (let i = 0; i < data.length; i += 8192) str += String.fromCharCode.apply(null, data.subarray(i, i + 8192));
    src += `${str}\n`;
  }

  // walk the operators
  const toks = tokenize(src);
  let ctm = [1, 0, 0, 1, 0, 0];
  let lineWidth = 1;
  let stroke = [0, 0, 0];
  const stack = [];
  let operands = [];
  let pending = [];
  const cells = [];
  let ctmOnCells = true;
  for (const t of toks) {
    if (/^[+-]?(\d|\.\d)/.test(t)) { operands.push(parseFloat(t)); continue; }
    if (t[0] === '/' || t[0] === '<' || t[0] === '(' || t === '[' || t === ']') { operands.push(t); continue; }
    switch (t) {
      case 'q': stack.push({ ctm, lineWidth, stroke }); break;
      case 'Q': ({ ctm, lineWidth, stroke } = stack.pop() || { ctm, lineWidth, stroke }); break;
      case 'cm': ctm = multiply(operands.slice(-6), ctm); break;
      case 'w': lineWidth = operands[operands.length - 1]; break;
      case 'RG': stroke = operands.slice(-3); break;
      case 're': {
        const [x, y, w, h] = operands.slice(-4);
        const p0 = apply(ctm, x, y);
        const p1 = apply(ctm, x + w, y + h);
        if (ctm[1] !== 0 || ctm[2] !== 0) ctmOnCells = false;
        pending.push({ x: Math.min(p0[0], p1[0]), y: Math.min(p0[1], p1[1]), w: Math.abs(p1[0] - p0[0]), h: Math.abs(p1[1] - p0[1]), raw: [x, y, w, h], ctm });
        break;
      }
      case 'S': case 's': {
        const isGrid = stroke.length === 3 && stroke.every((v, i) => Math.abs(v - GRID_RGB[i]) < 0.002);
        if (isGrid) {
          for (const r of pending) {
            if (Math.abs(r.w - 10 * MM) < 1 && Math.abs(r.h - 10 * MM) < 1) cells.push({ ...r, lineWidth });
          }
        }
        pending = [];
        break;
      }
      case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n':
        pending = [];
        break;
      default:
        break;
    }
    operands = [];
  }

  const sizes = cells.flatMap((c) => [c.w / MM, c.h / MM]);
  const cellMinMm = sizes.length ? Math.min(...sizes) : 0;
  const cellMaxMm = sizes.length ? Math.max(...sizes) : 0;
  if (cells.length !== expectedCells) errors.push(`found ${cells.length} writing cells, expected ${expectedCells}`);
  if (sizes.some((v) => Math.abs(v - 10) > tolMm)) {
    errors.push(`cell sizes range ${cellMinMm.toFixed(4)}–${cellMaxMm.toFixed(4)} mm (expected 10.000 mm)`);
  }
  if (!ctmOnCells) errors.push('cells are drawn with a rotated/skewed transformation');
  // Cells must tile each column of each card with an exact 10 mm pitch (shared edges):
  // adjacent cells less than 11 mm apart must be exactly 10 mm apart.
  const byCol = new Map();
  for (const c of cells) {
    const key = c.x.toFixed(3);
    if (!byCol.has(key)) byCol.set(key, []);
    byCol.get(key).push(c);
  }
  let joints = 0;
  for (const col of byCol.values()) {
    col.sort((a, b) => a.y - b.y);
    for (let i = 1; i < col.length; i++) {
      const gapMm = (col[i].y - col[i - 1].y) / MM;
      if (gapMm < 11) {
        joints++;
        if (Math.abs(gapMm - 10) > tolMm) errors.push(`cell pitch ${gapMm.toFixed(4)} mm in column at x=${(col[i].x / MM).toFixed(2)} mm`);
      }
    }
  }
  const expectedJoints = (expectedCells / 4) * 3; // 4 cells per column -> 3 shared edges
  if (cells.length === expectedCells && joints !== expectedJoints) errors.push(`expected ${expectedJoints} shared cell edges, found ${joints}`);
  const inside = cells.every((c) => c.x >= 0 && c.y >= 0 && c.x + c.w <= media.width && c.y + c.h <= media.height);
  if (!inside) errors.push('some cells fall outside the page');
  const marginsMm = cells.length ? {
    left: Math.min(...cells.map((c) => c.x)) / MM,
    right: (media.width - Math.max(...cells.map((c) => c.x + c.w))) / MM,
    bottom: Math.min(...cells.map((c) => c.y)) / MM,
    top: (media.height - Math.max(...cells.map((c) => c.y + c.h))) / MM,
  } : null;
  return {
    ok: errors.length === 0,
    pageMm, rotation, printScaling,
    boxes: { mediaBox: [media.x, media.y, media.width, media.height], cropBox: [crop.x, crop.y, crop.width, crop.height] },
    cellCount: cells.length, cellMinMm, cellMaxMm, columns: byCol.size, marginsMm,
    lineWidthPt: cells.length ? cells[0].lineWidth : null,
    cells: cells.map((c) => ({ xMm: c.x / MM, yMm: c.y / MM, wMm: c.w / MM, hMm: c.h / MM })),
    errors,
  };
}
