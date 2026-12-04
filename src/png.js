import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function encodePng(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }
  if (rgba.length !== width * height * 4) {
    throw new Error(`Invalid RGBA buffer length: expected ${width * height * 4}, got ${rgba.length}`);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  // Use PNG Sub filter (1) per row for noticeably better compression on UI screenshots.
  for (let y = 0; y < height; y++) {
    const srcOff = y * stride;
    const dstOff = y * (stride + 1);
    raw[dstOff] = 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[srcOff + x - 4] : 0;
      raw[dstOff + 1 + x] = (rgba[srcOff + x] - left) & 0xff;
    }
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', compressed), chunk('IEND', Buffer.alloc(0))]);
}

export function bgraToRgba(bgra, width, height) {
  const rgba = Buffer.allocUnsafe(width * height * 4);
  const total = width * height * 4;
  for (let i = 0; i < total; i += 4) {
    rgba[i] = bgra[i + 2];
    rgba[i + 1] = bgra[i + 1];
    rgba[i + 2] = bgra[i];
    rgba[i + 3] = 255;
  }
  return rgba;
}

export function cropRgba(rgba, width, height, x, y, cropW, cropH) {
  const sx = Math.max(0, Math.min(width, Math.round(x)));
  const sy = Math.max(0, Math.min(height, Math.round(y)));
  const cw = Math.max(1, Math.min(width - sx, Math.round(cropW)));
  const ch = Math.max(1, Math.min(height - sy, Math.round(cropH)));
  const out = Buffer.allocUnsafe(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const srcStart = ((sy + row) * width + sx) * 4;
    rgba.copy(out, row * cw * 4, srcStart, srcStart + cw * 4);
  }
  return { rgba: out, width: cw, height: ch };
}

export function scaleRgba(rgba, srcW, srcH, dstW, dstH) {
  if (dstW === srcW && dstH === srcH) return { rgba, width: srcW, height: srcH };
  const out = Buffer.allocUnsafe(dstW * dstH * 4);
  const ratioX = srcW / dstW;
  const ratioY = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * ratioY));
    const sy2 = Math.min(srcH - 1, sy + 1);
    const fy = Math.max(0, (y + 0.5) * ratioY - 0.5 - sy);
    const wy1 = 1 - fy;
    for (let x = 0; x < dstW; x++) {
      const sxFloat = (x + 0.5) * ratioX - 0.5;
      const sx = Math.max(0, Math.min(srcW - 1, Math.floor(sxFloat)));
      const sx2 = Math.min(srcW - 1, sx + 1);
      const fx = Math.max(0, sxFloat - sx);
      const wx1 = 1 - fx;

      const i00 = (sy * srcW + sx) * 4;
      const i10 = (sy * srcW + sx2) * 4;
      const i01 = (sy2 * srcW + sx) * 4;
      const i11 = (sy2 * srcW + sx2) * 4;

      const w00 = wx1 * wy1;
      const w10 = fx * wy1;
      const w01 = wx1 * fy;
      const w11 = fx * fy;

      const dst = (y * dstW + x) * 4;
      out[dst] = Math.round(rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11);
      out[dst + 1] = Math.round(rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11);
      out[dst + 2] = Math.round(rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11);
      out[dst + 3] = 255;
    }
  }
  return { rgba: out, width: dstW, height: dstH };
}

// Crisp 5x7 pixel font for @e1..@e999 bounding-box overlays.
const FONT_5X7 = {
  '@': ['01110', '10001', '10111', '10101', '10110', '10000', '01110'],
  'e': ['00000', '00000', '01110', '10001', '11111', '10000', '01110'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110']
};

const PALETTE = [
  [220, 38, 38],   // red
  [37, 99, 235],   // blue
  [22, 163, 74],   // green
  [217, 119, 6],   // amber
  [147, 51, 234],  // purple
  [13, 148, 136]   // teal
];

function setPixel(rgba, w, h, x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const off = (y * w + x) * 4;
  rgba[off] = r;
  rgba[off + 1] = g;
  rgba[off + 2] = b;
  rgba[off + 3] = 255;
}

function fillRect(rgba, w, h, rx, ry, rw, rh, r, g, b) {
  const x0 = Math.max(0, Math.round(rx));
  const y0 = Math.max(0, Math.round(ry));
  const x1 = Math.min(w, Math.round(rx + rw));
  const y1 = Math.min(h, Math.round(ry + rh));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) setPixel(rgba, w, h, x, y, r, g, b);
  }
}

function strokeRect(rgba, w, h, rx, ry, rw, rh, thickness, r, g, b) {
  fillRect(rgba, w, h, rx, ry, rw, thickness, r, g, b);
  fillRect(rgba, w, h, rx, ry + rh - thickness, rw, thickness, r, g, b);
  fillRect(rgba, w, h, rx, ry, thickness, rh, r, g, b);
  fillRect(rgba, w, h, rx + rw - thickness, ry, thickness, rh, r, g, b);
}

function measureLabel(text, scale) {
  const charW = 6 * scale;
  const charH = 7 * scale;
  const pad = 2 * scale;
  return {
    boxW: text.length * charW + pad * 2 - scale,
    boxH: charH + pad * 2,
    charW,
    pad
  };
}

function drawLabelAt(rgba, w, h, text, bx, by, scale, bg, fg = [255, 255, 255]) {
  const { boxW, boxH, charW, pad } = measureLabel(text, scale);
  fillRect(rgba, w, h, bx, by, boxW, boxH, bg[0], bg[1], bg[2]);
  for (let i = 0; i < text.length; i++) {
    const glyph = FONT_5X7[text[i]];
    if (!glyph) continue;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === '1') {
          fillRect(rgba, w, h, bx + pad + i * charW + gx * scale, by + pad + gy * scale, scale, scale, fg[0], fg[1], fg[2]);
        }
      }
    }
  }
}

function overlapArea(a, b) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return x * y;
}

export function placeAnnotationLabels(boxes, width, height, { scale = width > 1920 ? 2 : 1, thickness = width > 1920 ? 3 : 2 } = {}) {
  const placed = [];
  const clamp = (x, y, w, h) => ({
    x: Math.max(0, Math.min(Math.max(0, width - w), Math.round(x))),
    y: Math.max(0, Math.min(Math.max(0, height - h), Math.round(y))),
    w,
    h
  });
  for (const box of boxes) {
    const { boxW, boxH } = measureLabel(box.label, scale);
    const candidates = [
      clamp(box.x, box.y - boxH - 1, boxW, boxH),                             // above top-left (avoids covering link text)
      clamp(box.x + box.rw - boxW, box.y - boxH - 1, boxW, boxH),             // above top-right
      clamp(box.x, box.y + box.rh + 1, boxW, boxH),                           // below bottom-left
      clamp(box.x + box.rw - boxW, box.y + box.rh + 1, boxW, boxH),           // below bottom-right
      clamp(box.x + thickness, box.y + thickness, boxW, boxH),                // inside top-left
      clamp(box.x + box.rw - boxW - thickness, box.y + thickness, boxW, boxH),// inside top-right
      clamp(box.x + thickness, box.y + box.rh - boxH - thickness, boxW, boxH) // inside bottom-left
    ];
    let best = candidates[0];
    let bestOverlap = Infinity;
    for (const cand of candidates) {
      let total = 0;
      for (const prev of placed) {
        total += overlapArea(cand, prev);
        if (total >= bestOverlap) break;
      }
      if (total === 0) { best = cand; bestOverlap = 0; break; }
      if (total < bestOverlap) { best = cand; bestOverlap = total; }
    }
    placed.push({ ...best, box, scale });
  }
  return placed;
}

export function annotateRgba(rgba, width, height, items, { originX = 0, originY = 0, scaleX = 1, scaleY = 1 } = {}) {
  const thickness = width > 1920 ? 3 : 2;
  const scale = width > 1920 ? 2 : 1;
  const visible = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item.rect || item.rect.width <= 0 || item.rect.height <= 0) continue;
    const x = Math.round((item.rect.x - originX) / scaleX);
    const y = Math.round((item.rect.y - originY) / scaleY);
    const rw = Math.round(item.rect.width / scaleX);
    const rh = Math.round(item.rect.height / scaleY);
    if (x + rw <= 0 || y + rh <= 0 || x >= width || y >= height) continue;
    visible.push({ x, y, rw: Math.max(2, rw), rh: Math.max(2, rh), label: item.ref || `@e${i + 1}`, color: PALETTE[i % PALETTE.length] });
  }
  // Pass 1: draw all box strokes first so borders never cut through label badges.
  for (const box of visible) {
    strokeRect(rgba, width, height, box.x, box.y, box.rw, box.rh, thickness, box.color[0], box.color[1], box.color[2]);
  }
  // Pass 2: place and draw badges with greedy collision avoidance.
  const labels = placeAnnotationLabels(visible, width, height, { scale, thickness });
  for (const item of labels) {
    drawLabelAt(rgba, width, height, item.box.label, item.x, item.y, item.scale, item.box.color);
  }
  return visible.length;
}
