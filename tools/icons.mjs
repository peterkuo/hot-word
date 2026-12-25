// Original anti-aliased Hot Word bomb icon generator (pure Node.js, zero dependencies).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mix = (c1, c2, t) => [
  c1[0] + (c2[0] - c1[0]) * t,
  c1[1] + (c2[1] - c1[1]) * t,
  c1[2] + (c2[2] - c1[2]) * t
];

const C_BG_TOP = [0xd4, 0x45, 0x34];    // warm vermilion
const C_BG_BOT = [0xae, 0x2c, 0x20];    // deep ember
const C_IVORY = [0xff, 0xfd, 0xf8];     // crisp ceramic white
const C_SPARK = [0xf7, 0xc4, 0x52];     // warm gold spark
const C_RING = [0xff, 0xe3, 0xd8];      // subtle pulse ring
const C_CUT = [0xc2, 0x36, 0x28];       // recessed pulse cut inside bomb

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq ? clamp(((px - ax) * dx + (py - ay) * dy) / lenSq) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function sample(u, v) {
  let col = mix(C_BG_TOP, C_BG_BOT, clamp(v * 0.92 + 0.04));

  const cx = 0.47, cy = 0.57;
  const rMain = Math.hypot(u - cx, v - cy);
  if (Math.abs(rMain - 0.355) < 0.013) col = mix(col, C_RING, 0.23);
  if (Math.abs(rMain - 0.435) < 0.008) col = mix(col, C_RING, 0.13);

  // Fuse curve
  const f0 = [0.54, 0.32], f1 = [0.63, 0.18], f2 = [0.74, 0.22];
  let fuseDist = 1;
  let prev = f0;
  for (let i = 1; i <= 14; i++) {
    const t = i / 14;
    const it = 1 - t;
    const pt = [
      it * it * f0[0] + 2 * it * t * f1[0] + t * t * f2[0],
      it * it * f0[1] + 2 * it * t * f1[1] + t * t * f2[1]
    ];
    fuseDist = Math.min(fuseDist, distToSegment(u, v, prev[0], prev[1], pt[0], pt[1]));
    prev = pt;
  }

  const body = rMain < 0.245;
  const ux = u - 0.53, vy = v - 0.34;
  const ca = Math.cos(0.45), sa = Math.sin(0.45);
  const rx = ux * ca - vy * sa;
  const ry = ux * sa + vy * ca;
  const collar = Math.abs(rx) < 0.068 && Math.abs(ry) < 0.036;

  if (fuseDist < 0.021 || body || collar) col = C_IVORY;

  // Clean heartbeat waveform carved horizontally inside the bomb sphere
  if (body) {
    const waveSegs = [
      [[0.28, 0.58], [0.37, 0.58]],
      [[0.37, 0.58], [0.41, 0.49]],
      [[0.41, 0.49], [0.46, 0.68]],
      [[0.46, 0.68], [0.51, 0.43]],
      [[0.51, 0.43], [0.55, 0.62]],
      [[0.55, 0.62], [0.59, 0.58]],
      [[0.59, 0.58], [0.66, 0.58]]
    ];
    let wd = 1;
    for (const [a, b] of waveSegs) {
      wd = Math.min(wd, distToSegment(u, v, a[0], a[1], b[0], b[1]));
    }
    if (wd < 0.0185) col = C_CUT;
  }

  // Tapered 8-ray rounded spark centered on fuse tip (0.74, 0.22)
  const sx = u - 0.74, sy = v - 0.22;
  const sd = Math.hypot(sx, sy);
  let inSpark = sd < 0.036;
  const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, 3 * Math.PI / 4, -Math.PI / 4, -3 * Math.PI / 4];
  for (let i = 0; i < angles.length; i++) {
    const len = i < 4 ? 0.105 : 0.072;
    const thick = i < 4 ? 0.016 : 0.012;
    const ax = Math.cos(angles[i]) * len;
    const ay = Math.sin(angles[i]) * len;
    if (distToSegment(sx, sy, 0, 0, ax, ay) < thick) {
      inSpark = true;
      break;
    }
  }
  if (inSpark) col = C_SPARK;

  return col;
}

mkdirSync('icons', { recursive: true });
const SS = 4;
for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) {
    const rowStart = y * (n * 3 + 1) + 1;
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        const v = (y + (sy + 0.5) / SS) / n;
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / n;
          const [sr, sg, sb] = sample(u, v);
          r += sr; g += sg; b += sb;
        }
      }
      const inv = 1 / (SS * SS);
      const off = rowStart + x * 3;
      data[off] = Math.round(r * inv);
      data[off + 1] = Math.round(g * inv);
      data[off + 2] = Math.round(b * inv);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated polished icons/app-{180,192,512}.png');
