// Binary 2D Canvas draw-list executor for /dev/dom0 ("VDB\x01" kind=1).
//
// Opcodes (all little-endian):
//   0x01 CLEAR(r, g, b, a)
//   0x02 FILL_STYLE(r, g, b, a)
//   0x03 STROKE_STYLE(r, g, b, a, lineWidth_u16_q8)
//   0x04 FILL_RECT(x_i16, y_i16, w_i16, h_i16)
//   0x05 STROKE_RECT(x_i16, y_i16, w_i16, h_i16)
//   0x06 LINE(x0_i16, y0_i16, x1_i16, y1_i16)
//   0x07 ARC(cx_i16, cy_i16, r_u16, filled_u8)
//   0x08 TEXT(x_i16, y_i16, size_u8, len_u8, utf8...)
//   0x10 BLIT_1BIT(dstX_i16, dstY_i16, w_u16, h_u16, fgRGBA[4], bgRGBA[4], bits...)
//   0x11 BLIT_RGBA(dstX_i16, dstY_i16, w_u16, h_u16, rgba...)
//   0x12 RESIZE_CANVAS(w_u16, h_u16)
//   0x13 SET_PALETTE(count_u16, rgb3...)
//   0x14 BLIT_INDEX8(dstX_i16, dstY_i16, w_u16, h_u16, indices...)

interface CanvasEntry {
  el: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imgData: ImageData | null;
  imgU32: Uint32Array | null;
  imgW: number;
  imgH: number;
  palette: Uint32Array;
}

const canvases = new Map<string, CanvasEntry>();
const canvasRefCbs = new Map<string, (el: HTMLCanvasElement | null) => void>();
const pendingDraws = new Map<string, Uint8Array[]>();
const decoder = new TextDecoder();

export function getVDOMCanvasRef(id: string): (el: HTMLCanvasElement | null) => void {
  let cb = canvasRefCbs.get(id);
  if (!cb) {
    cb = (el: HTMLCanvasElement | null) => registerVDOMCanvas(id, el);
    canvasRefCbs.set(id, cb);
  }
  return cb;
}

export function registerVDOMCanvas(id: string, el: HTMLCanvasElement | null) {
  if (!id) return;
  if (!el) {
    canvases.delete(id);
    return;
  }
  const existing = canvases.get(id);
  if (existing && existing.el === el) return;
  const ctx = el.getContext('2d', { alpha: false });
  if (!ctx) return;
  const palette = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    palette[i] = packRGBA32(i, i, i, 255);
  }
  const entry: CanvasEntry = { el, ctx, imgData: null, imgU32: null, imgW: 0, imgH: 0, palette };
  canvases.set(id, entry);

  const pending = pendingDraws.get(id);
  if (pending) {
    pendingDraws.delete(id);
    for (const pkt of pending) {
      executeDrawOps(entry, pkt, 0);
    }
  }
}

export function clearPendingVDOMCanvas(id: string) {
  pendingDraws.delete(id);
}

function rgbaStr(b: Uint8Array, off: number): string {
  const a = b[off + 3];
  if (a === 255) return `rgb(${b[off]},${b[off + 1]},${b[off + 2]})`;
  return `rgba(${b[off]},${b[off + 1]},${b[off + 2]},${(a / 255).toFixed(3)})`;
}

function packRGBA32(r: number, g: number, b: number, a: number): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

function executeDrawOps(entry: CanvasEntry, bytes: Uint8Array, startOff: number) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { el, ctx } = entry;
  let pos = startOff;
  const end = bytes.length;

  while (pos < end) {
    const op = bytes[pos++];
    switch (op) {
      case 0x01: {
        // CLEAR(r,g,b,a)
        if (pos + 4 > end) return;
        ctx.fillStyle = rgbaStr(bytes, pos);
        ctx.fillRect(0, 0, el.width, el.height);
        pos += 4;
        break;
      }
      case 0x02: {
        // FILL_STYLE(r,g,b,a)
        if (pos + 4 > end) return;
        ctx.fillStyle = rgbaStr(bytes, pos);
        pos += 4;
        break;
      }
      case 0x03: {
        // STROKE_STYLE(r,g,b,a, lineWidth_q8)
        if (pos + 6 > end) return;
        ctx.strokeStyle = rgbaStr(bytes, pos);
        ctx.lineWidth = dv.getUint16(pos + 4, true) / 256;
        pos += 6;
        break;
      }
      case 0x04: {
        // FILL_RECT(x,y,w,h)
        if (pos + 8 > end) return;
        const x = dv.getInt16(pos, true);
        const y = dv.getInt16(pos + 2, true);
        const w = dv.getInt16(pos + 4, true);
        const h = dv.getInt16(pos + 6, true);
        ctx.fillRect(x, y, w, h);
        pos += 8;
        break;
      }
      case 0x05: {
        // STROKE_RECT(x,y,w,h)
        if (pos + 8 > end) return;
        const x = dv.getInt16(pos, true);
        const y = dv.getInt16(pos + 2, true);
        const w = dv.getInt16(pos + 4, true);
        const h = dv.getInt16(pos + 6, true);
        ctx.strokeRect(x, y, w, h);
        pos += 8;
        break;
      }
      case 0x06: {
        // LINE(x0,y0,x1,y1)
        if (pos + 8 > end) return;
        const x0 = dv.getInt16(pos, true);
        const y0 = dv.getInt16(pos + 2, true);
        const x1 = dv.getInt16(pos + 4, true);
        const y1 = dv.getInt16(pos + 6, true);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        pos += 8;
        break;
      }
      case 0x07: {
        // ARC(cx,cy,r,filled)
        if (pos + 7 > end) return;
        const cx = dv.getInt16(pos, true);
        const cy = dv.getInt16(pos + 2, true);
        const r = dv.getUint16(pos + 4, true);
        const filled = bytes[pos + 6] !== 0;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        if (filled) ctx.fill();
        else ctx.stroke();
        pos += 7;
        break;
      }
      case 0x08: {
        // TEXT(x,y,size,len,utf8...)
        if (pos + 6 > end) return;
        const x = dv.getInt16(pos, true);
        const y = dv.getInt16(pos + 2, true);
        const size = bytes[pos + 4] || 12;
        const len = bytes[pos + 5];
        pos += 6;
        if (pos + len > end) return;
        const txt = decoder.decode(bytes.subarray(pos, pos + len));
        pos += len;
        ctx.font = `${size}px monospace`;
        ctx.fillText(txt, x, y);
        break;
      }
      case 0x10: {
        // BLIT_1BIT(dstX, dstY, w, h, fgRGBA[4], bgRGBA[4], bits...)
        if (pos + 16 > end) return;
        const dstX = dv.getInt16(pos, true);
        const dstY = dv.getInt16(pos + 2, true);
        const w = dv.getUint16(pos + 4, true);
        const h = dv.getUint16(pos + 6, true);
        const fg = packRGBA32(bytes[pos + 8], bytes[pos + 9], bytes[pos + 10], bytes[pos + 11]);
        const bg = packRGBA32(bytes[pos + 12], bytes[pos + 13], bytes[pos + 14], bytes[pos + 15]);
        pos += 16;
        const totalPx = w * h;
        const bitBytes = (totalPx + 7) >> 3;
        if (pos + bitBytes > end) return;

        if (!entry.imgData || !entry.imgU32 || entry.imgW !== w || entry.imgH !== h) {
          entry.imgData = ctx.createImageData(w, h);
          entry.imgU32 = new Uint32Array(entry.imgData.data.buffer);
          entry.imgW = w;
          entry.imgH = h;
        }
        const dst = entry.imgU32;
        const fullBytes = totalPx >> 3;
        let p = 0;
        for (let i = 0; i < fullBytes; i++) {
          const b = bytes[pos + i];
          if (b === 0) {
            dst[p] = bg; dst[p + 1] = bg; dst[p + 2] = bg; dst[p + 3] = bg;
            dst[p + 4] = bg; dst[p + 5] = bg; dst[p + 6] = bg; dst[p + 7] = bg;
          } else if (b === 0xff) {
            dst[p] = fg; dst[p + 1] = fg; dst[p + 2] = fg; dst[p + 3] = fg;
            dst[p + 4] = fg; dst[p + 5] = fg; dst[p + 6] = fg; dst[p + 7] = fg;
          } else {
            dst[p]     = (b & 0x80) ? fg : bg;
            dst[p + 1] = (b & 0x40) ? fg : bg;
            dst[p + 2] = (b & 0x20) ? fg : bg;
            dst[p + 3] = (b & 0x10) ? fg : bg;
            dst[p + 4] = (b & 0x08) ? fg : bg;
            dst[p + 5] = (b & 0x04) ? fg : bg;
            dst[p + 6] = (b & 0x02) ? fg : bg;
            dst[p + 7] = (b & 0x01) ? fg : bg;
          }
          p += 8;
        }
        const rem = totalPx & 7;
        if (rem > 0) {
          const b = bytes[pos + fullBytes];
          for (let k = 0; k < rem; k++) {
            dst[p++] = (b & (0x80 >> k)) ? fg : bg;
          }
        }
        ctx.putImageData(entry.imgData, dstX, dstY);
        pos += bitBytes;
        break;
      }
      case 0x11: {
        // BLIT_RGBA(dstX, dstY, w, h, rgba...)
        if (pos + 8 > end) return;
        const dstX = dv.getInt16(pos, true);
        const dstY = dv.getInt16(pos + 2, true);
        const w = dv.getUint16(pos + 4, true);
        const h = dv.getUint16(pos + 6, true);
        pos += 8;
        const byteLen = w * h * 4;
        if (pos + byteLen > end) return;
        if (!entry.imgData || entry.imgW !== w || entry.imgH !== h) {
          entry.imgData = ctx.createImageData(w, h);
          entry.imgU32 = new Uint32Array(entry.imgData.data.buffer);
          entry.imgW = w;
          entry.imgH = h;
        }
        entry.imgData.data.set(bytes.subarray(pos, pos + byteLen));
        ctx.putImageData(entry.imgData, dstX, dstY);
        pos += byteLen;
        break;
      }
      case 0x12: {
        // RESIZE_CANVAS(w, h)
        if (pos + 4 > end) return;
        const w = dv.getUint16(pos, true);
        const h = dv.getUint16(pos + 2, true);
        pos += 4;
        if (w > 0 && w <= 2048 && h > 0 && h <= 2048) {
          el.width = w;
          el.height = h;
        }
        break;
      }
      case 0x13: {
        // SET_PALETTE(count_u16, rgb3...)
        if (pos + 2 > end) return;
        const count = Math.min(256, dv.getUint16(pos, true));
        pos += 2;
        if (pos + count * 3 > end) return;
        const pal = entry.palette;
        for (let i = 0; i < count; i++) {
          const r = bytes[pos++];
          const g = bytes[pos++];
          const b = bytes[pos++];
          pal[i] = packRGBA32(r, g, b, 255);
        }
        break;
      }
      case 0x14: {
        // BLIT_INDEX8(dstX, dstY, w, h, indices...)
        if (pos + 8 > end) return;
        const dstX = dv.getInt16(pos, true);
        const dstY = dv.getInt16(pos + 2, true);
        const w = dv.getUint16(pos + 4, true);
        const h = dv.getUint16(pos + 6, true);
        pos += 8;
        const totalPx = w * h;
        if (pos + totalPx > end) return;
        if (!entry.imgData || !entry.imgU32 || entry.imgW !== w || entry.imgH !== h) {
          entry.imgData = ctx.createImageData(w, h);
          entry.imgU32 = new Uint32Array(entry.imgData.data.buffer);
          entry.imgW = w;
          entry.imgH = h;
        }
        const dst = entry.imgU32;
        const pal = entry.palette;
        for (let i = 0; i < totalPx; i++) {
          dst[i] = pal[bytes[pos + i]];
        }
        ctx.putImageData(entry.imgData, dstX, dstY);
        pos += totalPx;
        break;
      }
      default:
        return;
    }
  }
}

export function dispatchVDOMCanvasPacket(clientId: number, bytes: Uint8Array) {
  // Header [0..8] already validated as "VDB\x01" kind=1
  if (bytes.length < 10) return;
  const idLen = bytes[8];
  if (9 + idLen > bytes.length) return;
  const localId = decoder.decode(bytes.subarray(9, 9 + idLen));
  const key = `${clientId}:${localId}`;
  const opsOff = 9 + idLen;

  const entry = canvases.get(key);
  if (!entry) {
    // Queue up to 4 packets (e.g. SET_PALETTE + initial frame) before Preact mounts <canvas>
    const q = pendingDraws.get(key) || [];
    if (q.length >= 4) q.shift();
    q.push(bytes.slice(opsOff));
    pendingDraws.set(key, q);
    return;
  }
  executeDrawOps(entry, bytes, opsOff);
}
