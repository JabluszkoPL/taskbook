/**
 * Draw Taskbook's icons: `pnpm --filter @taskbook/desktop icons`.
 *
 * No art files and no image libraries: the shapes are signed-distance
 * functions, rasterised here with analytic anti-aliasing and written as PNG
 * with node:zlib. Outputs (committed, so a build never needs this script):
 *
 *   build/icon.png          1024 px app icon (electron-builder, dev dock icon)
 *   build/icon.icns         from icon.png via sips + iconutil (macOS only)
 *   assets/trayTemplate.png menu-bar glyph, 18 px, black + alpha
 *   assets/trayTemplate@2x.png  36 px
 *
 * The app icon: a green macOS tile with a ruled notebook page, binding rings on
 * its left edge and a checkmark. The tray glyph: a notebook outline with a
 * checkmark, as a template image so macOS tints it for light and dark menu bars.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/* ------------------------------- geometry -------------------------------- */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function roundedRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

function segment(x, y, ax, ay, bx, by) {
  const px = x - ax;
  const py = y - ay;
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp((px * dx + py * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - dx * t, py - dy * t);
}

/** A stroked polyline with round joins and caps. */
function polyline(x, y, points, width) {
  let d = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    d = Math.min(d, segment(x, y, ax, ay, bx, by));
  }
  return d - width / 2;
}

/* ------------------------------- raster ---------------------------------- */

/**
 * Render `layers` (painted in order) on a `size` px canvas whose drawing space
 * is `space` units wide. Each layer: `{ sdf(x, y), color(x, y) -> [r,g,b,a], soft? }`
 * where `soft` widens the edge (in units) for a blurred shadow.
 */
function render(size, space, layers) {
  const out = Buffer.alloc(size * size * 4);
  const unit = space / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) * unit;
      const y = (py + 0.5) * unit;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const layer of layers) {
        const d = layer.sdf(x, y);
        const edge = layer.soft ?? unit;
        const cover = clamp(0.5 - d / edge, 0, 1);
        if (cover <= 0) continue;
        const [cr, cg, cb, ca] = layer.color(x, y);
        const sa = ca * cover;
        // Source-over, premultiplied.
        r = cr * sa + r * (1 - sa);
        g = cg * sa + g * (1 - sa);
        b = cb * sa + b * (1 - sa);
        a = sa + a * (1 - sa);
      }
      const i = (py * size + px) * 4;
      out[i] = a > 0 ? Math.round((r / a) * 255) : 0;
      out[i + 1] = a > 0 ? Math.round((g / a) * 255) : 0;
      out[i + 2] = a > 0 ? Math.round((b / a) * 255) : 0;
      out[i + 3] = Math.round(a * 255);
    }
  }
  return out;
}

/* --------------------------------- PNG ----------------------------------- */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* -------------------------------- designs -------------------------------- */

const hex = (h, a = 1) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
  a,
];
const mix = (c1, c2, t) => c1.map((v, i) => v + (c2[i] - v) * t);
const solid = (c) => () => c;

/** 1024-unit app icon on Apple's grid: an 824 px tile, 100 px margin. */
function appIconLayers() {
  const tileTop = hex("#3fb489");
  const tileBottom = hex("#1f7a5c");
  const page = hex("#fbf8f1");
  const rule = hex("#d7e3dc");
  const ring = hex("#1d2f29");
  const check = hex("#239168");
  const rings = [340, 430, 520, 610, 700];
  return [
    // Soft drop shadow under the tile.
    {
      sdf: (x, y) => roundedRect(x, y, 512, 530, 404, 404, 185),
      soft: 40,
      color: solid([0, 0, 0, 0.28]),
    },
    {
      sdf: (x, y) => roundedRect(x, y, 512, 512, 412, 412, 185),
      color: (_x, y) => mix(tileTop, tileBottom, clamp((y - 100) / 824, 0, 1)),
    },
    // The page, with a faint shadow of its own.
    {
      sdf: (x, y) => roundedRect(x, y, 548, 534, 218, 278, 40),
      soft: 24,
      color: solid([0, 0, 0, 0.18]),
    },
    {
      sdf: (x, y) => roundedRect(x, y, 544, 520, 218, 278, 40),
      color: solid(page),
    },
    // Ruled lines at the top of the page.
    ...[350, 410].map((ly) => ({
      sdf: (x, y) =>
        polyline(
          x,
          y,
          [
            [400, ly],
            [680, ly],
          ],
          18,
        ),
      color: solid(rule),
    })),
    // Binding rings across the left edge.
    ...rings.map((ry) => ({
      sdf: (x, y) => roundedRect(x, y, 326, ry, 44, 14, 14),
      color: solid(ring),
    })),
    // The checkmark.
    {
      sdf: (x, y) =>
        polyline(
          x,
          y,
          [
            [420, 560],
            [505, 645],
            [668, 468],
          ],
          66,
        ),
      color: solid(check),
    },
  ];
}

/** 18-unit menu-bar glyph: notebook outline and a checkmark, black. */
function trayLayers() {
  const ink = [0, 0, 0, 1];
  return [
    {
      sdf: (x, y) => Math.abs(roundedRect(x, y, 9.5, 9, 5.75, 7, 2.2)) - 0.75,
      color: solid(ink),
    },
    // Binding: short ticks on the left edge.
    ...[5.5, 9, 12.5].map((ty) => ({
      sdf: (x, y) =>
        polyline(
          x,
          y,
          [
            [2.4, ty],
            [5, ty],
          ],
          1.4,
        ),
      color: solid(ink),
    })),
    {
      sdf: (x, y) =>
        polyline(
          x,
          y,
          [
            [7, 9.3],
            [9, 11.3],
            [12.4, 6.8],
          ],
          1.7,
        ),
      color: solid(ink),
    },
  ];
}

/* --------------------------------- write --------------------------------- */

mkdirSync(join(root, "build"), { recursive: true });
mkdirSync(join(root, "assets"), { recursive: true });

const iconPng = join(root, "build/icon.png");
writeFileSync(iconPng, png(1024, render(1024, 1024, appIconLayers())));
console.log(`[icons] ${iconPng}`);

for (const [name, size] of [
  ["trayTemplate.png", 18],
  ["trayTemplate@2x.png", 36],
]) {
  const file = join(root, "assets", name);
  writeFileSync(file, png(size, render(size, 18, trayLayers())));
  console.log(`[icons] ${file}`);
}

if (process.platform === "darwin") {
  const work = mkdtempSync(join(tmpdir(), "taskbook-icons-"));
  const iconset = join(work, "icon.iconset");
  mkdirSync(iconset);
  for (const base of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = base * scale;
      const name = `icon_${base}x${base}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync(
        "sips",
        ["-z", `${px}`, `${px}`, iconPng, "--out", join(iconset, name)],
        {
          stdio: "ignore",
        },
      );
    }
  }
  const icns = join(root, "build/icon.icns");
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", icns]);
  rmSync(work, { recursive: true, force: true });
  console.log(`[icons] ${icns}`);
} else {
  console.log("[icons] not macOS: build/icon.icns left as it is");
}
