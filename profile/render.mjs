// profile/render.mjs — draws every card twice (light + dark) into profile/cards/
// and writes README.md. Everything is made of squares, like the contribution graph.

import { mkdir, writeFile, readFile, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as icons from "simple-icons";
import subsetFont from "subset-font";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CARDS_DIR = path.join(ROOT, "profile", "cards");
const DATA_DIR = path.join(ROOT, "profile", "data");
const FONT_DIR = path.join(DATA_DIR, "fonts");

// ---------------------------------------------------------------- themes
const THEMES = {
  light: {
    card: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", sub: "#7A5E5A",
    tile: "#F5E7E0", grid0: "#F1E2DD",
    levels: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"],
    avatar: ["#F8EAE5", "#F2D9D3", "#F5BFB8", "#F0968E", "#EC6A62", "#E1141A", "#9A0B10"],
    avatarEmpty: "#F3E6DF",
    accent: "#E1141A", accentSoft: "#F08A80", glow: "#9A0B10", sweep: "#FFFFFF",
  },
  dark: {
    card: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", sub: "#A98F8B",
    tile: "#1D1011", grid0: "#24100F",
    levels: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
    avatar: ["#2A1211", "#3B1416", "#5A0D12", "#7A0F14", "#9A1218", "#E1141A", "#FF5A5E"],
    avatarEmpty: "#1B0E0F",
    accent: "#E1141A", accentSoft: "#FF5A5E", glow: "#FF5A5E", sweep: "#FFD9D9",
  },
};

const LANG_COLORS = {
  TypeScript: "#3178c6", JavaScript: "#f1e05a", Python: "#3572A5", PHP: "#4F5D95",
  "C++": "#f34b7d", C: "#555555", Go: "#00ADD8", Shell: "#89e051", HTML: "#e34c26",
  CSS: "#563d7c", Java: "#b07219", Kotlin: "#A97BFF", Vue: "#41b883", Dart: "#00B4AB",
  Ruby: "#701516", Swift: "#F05138", Rust: "#dea584", SCSS: "#c6538c",
  Jupyter: "#DA5B0B", "Objective-C": "#438eff",
};

// ---------------------------------------------------------------- utils
const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const hashStr = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0").slice(0, 7);
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso) => {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

function wrapText(text, maxChars, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + (line ? " " : "") + w).length <= maxChars) {
      line = line + (line ? " " : "") + w;
    } else {
      if (line) lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    }
  }
  if (lines.length < maxLines && line && lines.length < maxLines) lines.push(line);
  const totalWords = words.length;
  const wrappedWords = lines.join(" ").split(/\s+/).length;
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s+\S*$/, "") + "…";
  } else if (wrappedWords < totalWords) {
    lines[lines.length - 1] += "…";
  }
  return lines;
}

function iconPath(slug, size) {
  const key = "si" + slug.charAt(0).toUpperCase() + slug.slice(1);
  const icon = icons[key];
  if (!icon) return null;
  const s = size / 24;
  return { path: icon.path, scale: s, title: icon.title };
}

// hand-drawn fallbacks for logos simple-icons doesn't carry
function drawIcon(slug, x, y, size, fill, cls) {
  const icon = iconPath(slug, size);
  if (icon) {
    // outer <g> keeps the position (attribute transform), inner <g> carries the
    // animation class — a CSS transform would override the attribute transform
    return (
      `<g transform="translate(${x},${y})">` +
      `<g class="${cls}"><path transform="scale(${icon.scale})" d="${icon.path}" fill="${fill}"/></g>` +
      `</g>`
    );
  }
  const cx = x + size / 2, cy = y + size / 2;
  if (slug === "nmap") {
    const r = size * 0.42;
    return (
      `<g class="${cls}" stroke="${fill}" fill="none" stroke-width="${Math.max(2, size * 0.09)}" stroke-linecap="round">` +
      `<circle cx="${cx}" cy="${cy}" r="${r}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r * 0.18}" fill="${fill}" stroke="none"/>` +
      `<line x1="${cx}" y1="${cy - r - size * 0.08}" x2="${cx}" y2="${cy - r * 0.4}"/>` +
      `<line x1="${cx}" y1="${cy + r * 0.4}" x2="${cx}" y2="${cy + r + size * 0.08}"/>` +
      `<line x1="${cx - r - size * 0.08}" y1="${cy}" x2="${cx - r * 0.4}" y2="${cy}"/>` +
      `<line x1="${cx + r * 0.4}" y1="${cy}" x2="${cx + r + size * 0.08}" y2="${cy}"/>` +
      `</g>`
    );
  }
  if (slug === "linkedin") {
    // pixel-drawn "in" on an 11x7 grid
    const I = [0x04, 0x00, 0x04, 0x04, 0x04, 0x04, 0x04];
    const N = [0x00, 0x00, 0x1f, 0x11, 0x11, 0x11, 0x11];
    const cell = size / 11;
    const oy = y + (size - 7 * cell) / 2;
    let out = `<g class="${cls}" fill="${fill}">`;
    for (let r = 0; r < 7; r++) {
      for (let b = 0; b < 5; b++) {
        if ((I[r] >> (4 - b)) & 1)
          out += `<rect x="${(x + b * cell).toFixed(1)}" y="${(oy + r * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="1"/>`;
        if ((N[r] >> (4 - b)) & 1)
          out += `<rect x="${(x + (6 + b) * cell).toFixed(1)}" y="${(oy + r * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="1"/>`;
      }
    }
    return out + `</g>`;
  }
  return `<rect class="${cls}" x="${x}" y="${y}" width="${size}" height="${size}" rx="${(size * 0.2).toFixed(1)}" fill="${fill}"/>`;
}

// ---------------------------------------------------------------- 5x7 pixel font
const FONT5x7 = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x1e, 0x11, 0x11, 0x11, 0x1e],
  C: [0x0f, 0x10, 0x10, 0x10, 0x10, 0x10, 0x0f],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x1e, 0x10, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x1e, 0x10, 0x10, 0x10, 0x10],
  G: [0x0f, 0x10, 0x10, 0x13, 0x11, 0x11, 0x0e],
  H: [0x11, 0x11, 0x1f, 0x11, 0x11, 0x11, 0x11],
  I: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x1f],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  "3": [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  " ": [0, 0, 0, 0, 0, 0, 0],
};

// ---------------------------------------------------------------- timeline
class Timeline {
  constructor(total) {
    this.total = total;
    this.step = 0.08;
    this.used = new Set();
  }
  at(t) {
    const idx = Math.max(0, Math.round(t / this.step));
    this.used.add(idx);
    return `b${idx}`;
  }
  css() {
    const clear = 84;
    const rules = [];
    for (const idx of [...this.used].sort((a, b) => a - b)) {
      const pop = Math.min(3 + idx * ((this.step / this.total) * 100), 80);
      const fadeInEnd = Math.min(pop + 2.2, clear - 1);
      rules.push(
        `@keyframes k${idx}{0%{opacity:0;transform:scale(.55)}${pop}%{opacity:0;transform:scale(.55)}` +
          `${fadeInEnd}%{opacity:1;transform:scale(1)}${clear}%{opacity:1;transform:scale(1)}` +
          `${Math.min(clear + 3, 100)}%,100%{opacity:0;transform:scale(.55)}}`
      );
      rules.push(`.b${idx}{animation:k${idx} ${this.total}s linear infinite both}`);
    }
    return rules.join("");
  }
}

// ---------------------------------------------------------------- fonts
const FONT_URLS = {
  regular: "https://raw.githubusercontent.com/JetBrains/JetBrainsMono/master/fonts/ttf/JetBrainsMono-Regular.ttf",
  bold: "https://raw.githubusercontent.com/JetBrains/JetBrainsMono/master/fonts/ttf/JetBrainsMono-Bold.ttf",
};
const fontCache = { regular: null, bold: null };
const subsetCache = new Map();

async function loadFonts() {
  for (const weight of ["regular", "bold"]) {
    const file = path.join(FONT_DIR, `JBM-${weight}.ttf`);
    try {
      await access(file);
      fontCache[weight] = await readFile(file);
    } catch {
      try {
        const res = await fetch(FONT_URLS[weight]);
        if (!res.ok) throw new Error(String(res.status));
        const buf = Buffer.from(await res.arrayBuffer());
        await mkdir(FONT_DIR, { recursive: true });
        await writeFile(file, buf);
        fontCache[weight] = buf;
      } catch (e) {
        console.log(`[render] Could not download ${weight} font (${e.message}) — cards will use the system monospace font.`);
      }
    }
  }
}

async function fontFace(chars, weight) {
  const key = weight + ":" + chars;
  if (subsetCache.has(key)) return subsetCache.get(key);
  const buf = fontCache[weight];
  if (!buf) {
    const v = "";
    subsetCache.set(key, v);
    return v;
  }
  try {
    const unique = [...new Set(chars.split(""))].join("");
    const woff2 = await subsetFont(buf, unique, { targetFormat: "woff2" });
    const css =
      `@font-face{font-family:'JBM';font-weight:${weight === "bold" ? 700 : 400};` +
      `src:url(data:font/woff2;base64,${woff2.toString("base64")}) format('woff2');}`;
    subsetCache.set(key, css);
    return css;
  } catch (e) {
    console.log(`[render] Font subsetting failed: ${e.message}`);
    const v = "";
    subsetCache.set(key, v);
    return v;
  }
}

// ---------------------------------------------------------------- svg helpers
class Card {
  constructor(theme, tl) {
    this.T = theme;
    this.tl = tl;
    this.chars = { regular: new Set(), bold: new Set() };
    this.body = [];
  }
  // cls carries animation + colour classes, e.g. "q b3 sb"; extra only for anchors etc.
  text(x, y, size, str, cls, weight = "regular", extra = "") {
    const set = this.chars[weight];
    for (const ch of str) set.add(ch);
    const fw = weight === "bold" ? 'font-weight="700"' : "";
    return `<text x="${x}" y="${y}" font-size="${size}" class="${cls}" ${fw} ${extra}>${esc(str)}</text>`;
  }
  rect(x, y, w, h, fill, rx = 2, cls = "", extra = "") {
    const c = cls ? ` class="${cls}"` : "";
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx}" fill="${fill}"${c} ${extra}/>`;
  }
  gridSquare(x, y, cell, gap, fill, cls, rxRatio = 0.22) {
    const s = cell - gap;
    return this.rect(x, y, s, s, fill, Math.max(1.5, s * rxRatio), cls);
  }
  async svg(w, h, extraCss = "") {
    const charsStr =
      [...this.chars.regular].join("") + [...this.chars.bold].join("") + "0123456789";
    const css = [
      await fontFace(charsStr, "regular"),
      await fontFace(charsStr, "bold"),
      `text{font-family:'JBM',ui-monospace,'Cascadia Mono','JetBrains Mono',Menlo,Consolas,monospace}`,
      `.tx{fill:${this.T.text}}.sb{fill:${this.T.sub}}.ac{fill:${this.T.accent}}`,
      `.q{transform-box:fill-box;transform-origin:center}`,
      this.tl.css(),
      extraCss,
      `@media (prefers-reduced-motion:reduce){*{animation:none !important}}`,
    ].join("");
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">` +
      `<style>${css}</style>` +
      `<rect width="${w}" height="${h}" rx="26" fill="${this.T.card}"/>` +
      `<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" rx="24.5" fill="none" stroke="${this.T.border}" stroke-width="3"/>` +
      this.body.join("") +
      `</svg>`
    );
  }
}

// ---------------------------------------------------------------- avatar
async function avatarGrid(theme, tl) {
  const avatarPath = path.join(ROOT, "profile", "avatar.jpg");
  let raw = null;
  try {
    raw = await sharp(avatarPath)
      .resize(40, 40, { fit: "cover", position: "attention" })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch (e) {
    console.log(`[render] avatar.jpg missing/broken (${e.message}) — using a plain grid.`);
  }
  const W = 40, H = 40;
  const px = raw ? raw.data : null;
  let bg = [255, 255, 255];
  const frame = [];
  if (px) {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) {
          const i = (y * W + x) * 3;
          frame.push([px[i], px[i + 1], px[i + 2]]);
        }
    frame.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
    bg = frame[Math.floor(frame.length / 2)];
  }
  const dist = (c) => Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]);
  let lo = 255, hi = 0;
  const L = new Float32Array(W * H);
  if (px) {
    for (let i = 0; i < W * H; i++) {
      const l = 0.2126 * px[i * 3] + 0.7152 * px[i * 3 + 1] + 0.0722 * px[i * 3 + 2];
      L[i] = l;
      if (dist([px[i * 3], px[i * 3 + 1], px[i * 3 + 2]]) > 70) {
        if (l < lo) lo = l;
        if (l > hi) hi = l;
      }
    }
  }
  const span = Math.max(1, hi - lo);
  const cell = 8, gap = 1, pitch = cell + gap;
  const out = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let idx;
      if (!px) {
        idx = (x + y) % 2 === 0 ? -1 : 3;
      } else {
        const rgb = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
        if (dist(rgb) <= 70) idx = -1;
        else {
          const norm = Math.min(1, Math.max(0, (L[i] - lo) / span));
          idx = Math.round(norm * 6);
        }
      }
      if (idx < 0) {
        out.push([x, y, theme.avatarEmpty, tl.at((x + y) * 0.026)]);
        continue;
      }
      const shade = theme.avatar[Math.min(6, idx)];
      out.push([x, y, shade, tl.at((x + y) * 0.026)]);
    }
  }
  return { squares: out, cell, gap, pitch };
}

// ---------------------------------------------------------------- cards
async function headerCard(theme, ctx) {
  const W = 1280, H = 420;
  const c = new Card(theme, new Timeline(12));
  const { config } = ctx;
  const px = 44;

  const av = await avatarGrid(theme, c.tl);
  for (const [gx, gy, fill, cls] of av.squares) {
    c.body.push(c.gridSquare(px + gx * av.pitch, 30 + gy * av.pitch, av.cell, av.gap, fill, `q ${cls}`));
  }

  const panelX = px + 40 * av.pitch + 44;
  c.body.push(c.text(panelX, 84, 20, "$ whoami", "q " + c.tl.at(0.05) + " sb"));

  const gCell = 18, gGap = 3, gPitch = gCell + gGap;
  const cols = Math.floor((W - panelX - px) / gPitch);
  const rows = 10;
  const gridY = 104;
  const rnd = mulberry32(1337);
  const nameCols = config.name.length * 6 - 1;
  const nameRow = 1;
  const nameCol = Math.floor((cols - nameCols) / 2);
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = panelX + col * gPitch;
      const y = gridY + r * gPitch;
      const inNameX = col >= nameCol && col < nameCol + nameCols;
      const inNameY = r >= nameRow && r < nameRow + 7;
      let level, cls, isName = false;
      if (inNameX && inNameY) {
        // quiet strip: only the letters light up here
        const li = col - nameCol;
        const glyph = FONT5x7[config.name[Math.floor(li / 6)]] || FONT5x7[" "];
        const bit = li % 6;
        isName = bit < 5 && (glyph[r - nameRow] >> (4 - bit)) & 1;
        level = isName ? 4 : 0;
        cls = "q " + (isName ? c.tl.at(2.0 + li * 0.055) : c.tl.at(0.15 + (col + r) * 0.03));
      } else {
        const roll = rnd();
        level = roll < 0.7 ? 0 : roll < 0.94 ? 1 : roll < 0.99 ? 2 : 3;
        cls = "q " + c.tl.at(0.15 + (col + r) * 0.03 + rnd() * 0.06);
      }
      c.body.push(c.gridSquare(x, y, gCell, gGap, theme.levels[level], cls));
    }
  }

  const sweepW = 110;
  const sweepY0 = gridY - 6;
  const sweepH = rows * gPitch + 12;
  c.body.push(
    `<rect class="sweep q" x="${panelX - sweepW}" y="${sweepY0}" width="${sweepW}" height="${sweepH}" fill="${theme.sweep}" opacity="0" rx="10"/>`
  );

  c.body.push(c.text(panelX + 4, 348, 26, config.role, "q " + c.tl.at(3.9) + " tx", "bold"));
  c.body.push(c.text(panelX + 4, 386, 20, "@ " + config.location, "q " + c.tl.at(4.1) + " sb"));

  const extraCss =
    `@keyframes sweepKf{0%,30%{transform:translateX(0);opacity:0}33%{opacity:.28}` +
    `50%{transform:translateX(${cols * gPitch + sweepW}px);opacity:.28}54%,100%{transform:translateX(${cols * gPitch + sweepW}px);opacity:0}}` +
    `.sweep{animation:sweepKf ${c.tl.total}s linear infinite both}`;
  return c.svg(W, H, extraCss);
}

function aboutCard(theme, ctx) {
  const W = 1280, H = 330;
  const c = new Card(theme, new Timeline(11));
  const px = 60;

  c.body.push(c.text(px, 80, 20, "$ git log --graph --oneline", "q " + c.tl.at(0.05) + " sb"));

  const lines = ctx.config.about;
  const lineH = 56;
  const y0 = 128;
  const dotX = px + 6;
  const lineLen = (lines.length - 1) * lineH;
  c.body.push(
    `<line class="branch" x1="${dotX}" y1="${y0 - 8}" x2="${dotX}" y2="${y0 - 8 + lineLen}" stroke="${theme.accentSoft}" stroke-width="4" stroke-linecap="round"/>`
  );
  lines.forEach((entry, i) => {
    const y = y0 + i * lineH;
    const t = 0.4 + i * 0.55;
    c.body.push(c.rect(dotX - 6, y - 12, 12, 12, theme.accent, 3, "q " + c.tl.at(t)));
    const h = hashStr(entry.message + entry.label);
    let x = dotX + 28;
    const hashTxt = c.text(x, y, 20, h, "q " + c.tl.at(t + 0.1) + " ac", "bold");
    x += 92;
    let headTxt = "";
    if (i === 0) {
      headTxt = `<text x="${x}" y="${y}" font-size="20" class="q ${c.tl.at(t + 0.15)} ac" font-weight="700">(HEAD -&gt; main)</text>`;
      x += 190;
    }
    const msg = c.text(x, y, 22, entry.message, "q " + c.tl.at(t + 0.15) + " tx");
    const label = c.text(W - px, y, 18, entry.label, "q " + c.tl.at(t + 0.2) + " sb", "regular", `text-anchor="end"`);
    c.body.push(hashTxt + headTxt + msg + label);
  });

  const extraCss =
    `@keyframes drawKf{0%,6%{stroke-dashoffset:${lineLen}}16%{stroke-dashoffset:0}84%{stroke-dashoffset:0}88%,100%{stroke-dashoffset:${lineLen};opacity:0}}` +
    `.branch{stroke-dasharray:${lineLen};animation:drawKf ${c.tl.total}s linear infinite both}`;
  return c.svg(W, H, extraCss);
}

function stackCard(theme, ctx) {
  const W = 1280, H = 460;
  const c = new Card(theme, new Timeline(13));
  const px = 57;

  c.body.push(c.text(px + 3, 80, 20, "$ ls ~/stack", "q " + c.tl.at(0.05) + " sb"));

  const items = ctx.config.stack.slice(0, 16);
  const perRow = 8;
  const tw = 137, th = 150, gapX = 10, gapY = 22;
  const y0 = 108;
  items.forEach((item, i) => {
    const col = i % perRow, row = Math.floor(i / perRow);
    const x = px + col * (tw + gapX);
    const y = y0 + row * (th + gapY);
    const cls = "q " + c.tl.at(0.3 + i * 0.16);
    const g = [];
    g.push(c.rect(x, y, tw, th, theme.tile, 14, cls, `stroke="${theme.border}" stroke-width="2"`));
    const icon = iconPath(item.icon, 42);
    const cx = x + tw / 2, cy = y + 62;
    g.push(drawIcon(item.icon, cx - 21, cy - 21, 42, theme.text, cls));
    const nameSize = item.name.length > 9 ? 13 : 15;
    g.push(c.text(cx, y + 112, nameSize, item.name, cls + " tx", "regular", `text-anchor="middle"`));
    c.body.push(g.join(""));
  });
  return c.svg(W, H);
}

function sampleBadge(c, xRight) {
  return c.text(xRight, 80, 15, "· sample data", "q " + c.tl.at(0.2) + " sb", "regular", `text-anchor="end"`);
}

function statsCard(theme, ctx) {
  const W = 630, H = 520;
  const c = new Card(theme, new Timeline(11));
  const px = 44;
  const s = ctx.stats;

  c.body.push(c.text(px, 80, 20, "$ gh stats", "q " + c.tl.at(0.05) + " sb"));
  if (ctx.sample) c.body.push(sampleBadge(c, W - px));

  const metrics = [
    ["commits", s.commits],
    ["PRs", s.prs],
    ["issues", s.issues],
    ["stars", s.stars],
    ["repos", s.repos],
  ];
  const colW = (W - px * 2) / metrics.length;
  const baseY = 408;
  const maxBlocks = 10;
  const block = 20, blockGap = 4;
  metrics.forEach(([label, value], i) => {
    const cx = px + colW * i + colW / 2;
    const blocks = Math.max(1, Math.min(maxBlocks, Math.round(Math.log10(value + 1) * 3)));
    const towerH = blocks * (block + blockGap) - blockGap;
    for (let b = 0; b < blocks; b++) {
      const by = baseY - (b + 1) * (block + blockGap) + blockGap;
      const shade = Math.min(4, 1 + Math.floor((b / maxBlocks) * 4));
      const cls = "q " + c.tl.at(0.3 + i * 0.22 + b * 0.1);
      c.body.push(c.rect(cx - block / 2, by, block, block, theme.levels[shade], 4, cls));
    }
    c.body.push(c.text(cx, baseY - towerH - 16, 26, String(value), "q " + c.tl.at(0.3 + i * 0.22 + blocks * 0.1) + " tx", "bold", `text-anchor="middle"`));
    c.body.push(c.text(cx, baseY + 34, 15, label, "q " + c.tl.at(0.4 + i * 0.22) + " sb", "regular", `text-anchor="middle"`));
  });
  return c.svg(W, H);
}

function languagesCard(theme, ctx) {
  const W = 630, H = 530;
  const c = new Card(theme, new Timeline(12));
  const px = 44;

  c.body.push(c.text(px, 80, 20, "$ gh lang", "q " + c.tl.at(0.05) + " sb"));
  if (ctx.sample) c.body.push(sampleBadge(c, W - px));

  const langs = ctx.languages.slice(0, 10);
  const exact = langs.map((l) => (l.pct / 100) * 100);
  const assigned = exact.map((x) => Math.floor(x));
  let left = 100 - assigned.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; i < left; i++) assigned[order[i % order.length][1]] += 1;

  const cell = 32, gap = 4, pitch = cell + gap;
  const gx0 = px, gy0 = 104;
  let sq = 0;
  langs.forEach((lang, li) => {
    const color = LANG_COLORS[lang.name] || theme.accent;
    for (let k = 0; k < assigned[li] && sq < 100; k++) {
      const col = sq % 10, row = Math.floor(sq / 10);
      const x = gx0 + col * pitch, y = gy0 + row * pitch;
      c.body.push(c.gridSquare(x, y, cell, gap, theme.grid0, "q " + c.tl.at(0.1 + sq * 0.012)));
      c.body.push(c.gridSquare(x, y, cell, gap, color, "q " + c.tl.at(0.35 + sq * 0.03)));
      sq++;
    }
  });
  for (; sq < 100; sq++) {
    const col = sq % 10, row = Math.floor(sq / 10);
    c.body.push(c.gridSquare(gx0 + col * pitch, gy0 + row * pitch, cell, gap, theme.grid0, "q " + c.tl.at(0.1 + sq * 0.012)));
  }

  // legend — flow layout, wraps to a second row if needed
  let lx = px;
  let ly = gy0 + 10 * pitch + 30;
  langs.forEach((lang, i) => {
    const label = `${lang.name} ${Math.round(lang.pct)}%`;
    const w = 15 + label.length * 7.2;
    if (lx + w > W - px) {
      lx = px;
      ly += 26;
    }
    const cls = "q " + c.tl.at(3.2 + i * 0.1);
    c.body.push(c.rect(lx, ly - 10, 10, 10, LANG_COLORS[lang.name] || theme.accent, 3, cls));
    c.body.push(c.text(lx + 15, ly, 12, label, cls + " sb"));
    lx += w + 12;
  });
  return c.svg(W, H);
}

function streakCard(theme, ctx) {
  const W = 1280, H = 400;
  const c = new Card(theme, new Timeline(13));
  const px = 44;
  const { calendar, streak } = ctx.data;

  c.body.push(c.text(px, 80, 20, "$ git streak", "q " + c.tl.at(0.05) + " sb"));
  if (ctx.sample) c.body.push(sampleBadge(c, W - px));

  const cell = 12, gap = 2, pitch = cell + gap;
  const gx0 = px, gy0 = 108;
  const days = calendar.days.slice(-53 * 7);
  const startPad = (7 - (days.length % 7)) % 7;
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push({ date: null, count: -1 });
  for (const d of days) cells.push({ date: d.date, count: d.count });

  const levelOf = (n) => (n <= 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4);
  const streakDates = [];
  if (streak.longest.from) {
    for (const d of days) {
      if (d.date >= streak.longest.from && d.date <= streak.longest.to) streakDates.push(d.date);
    }
  }
  const streakSet = new Set(streakDates);
  cells.forEach((d, i) => {
    const col = Math.floor(i / 7), row = i % 7;
    const x = gx0 + col * pitch, y = gy0 + row * pitch;
    if (d.count < 0) return;
    const cls = "q " + c.tl.at(0.15 + col * 0.022 + row * 0.012);
    c.body.push(c.gridSquare(x, y, cell, gap, theme.levels[levelOf(d.count)], cls));
    if (streakSet.has(d.date)) {
      const idx = streakDates.indexOf(d.date);
      c.body.push(
        `<rect class="q ${c.tl.at(1.6 + idx * 0.09)}" x="${(x - 2).toFixed(1)}" y="${(y - 2).toFixed(1)}" width="${cell + 2}" height="${cell + 2}" rx="4" fill="none" stroke="${theme.glow}" stroke-width="2"/>`
      );
    }
  });

  const legY = gy0 + 7 * pitch + 26;
  c.body.push(c.text(gx0, legY, 13, "less", "q " + c.tl.at(2.2) + " sb"));
  for (let l = 0; l < 5; l++) {
    c.body.push(c.gridSquare(gx0 + 40 + l * (cell + 4), legY - 11, cell, 4, theme.levels[l], "q " + c.tl.at(2.3 + l * 0.05)));
  }
  c.body.push(c.text(gx0 + 40 + 5 * (cell + 4) + 8, legY, 13, "more", "q " + c.tl.at(2.6) + " sb"));

  const rX = gx0 + 53 * pitch + 36;
  const rows = [
    ["total contributions", String(calendar.total)],
    ["current streak", `${streak.current.days} day${streak.current.days === 1 ? "" : "s"}`],
    ["longest streak", `${streak.longest.days} day${streak.longest.days === 1 ? "" : "s"}`],
  ];
  rows.forEach(([label, value], i) => {
    const y = 118 + i * 84;
    const cls = "q " + c.tl.at(2.4 + i * 0.35);
    c.body.push(c.text(rX, y, 15, label, cls + " sb"));
    c.body.push(c.text(rX, y + 34, 28, value, cls + " tx", "bold"));
    const dateTxt =
      i === 1 && streak.current.days > 0
        ? `${fmtDate(streak.current.from)} → ${fmtDate(streak.current.to)}`
        : i === 2 && streak.longest.days > 0
          ? `${fmtDate(streak.longest.from)} → ${fmtDate(streak.longest.to)}`
          : "";
    if (dateTxt) c.body.push(c.text(rX, y + 54, 14, dateTxt, cls + " sb"));
  });
  return c.svg(W, H);
}

function projectsHeading(theme, ctx) {
  const W = 1280, H = 140;
  const c = new Card(theme, new Timeline(10));
  const px = 48;
  for (let i = 0; i < 3; i++) {
    c.body.push(c.rect(px + i * 26, 56, 16, 16, theme.levels[i + 2], 4, "q " + c.tl.at(0.1 + i * 0.12)));
  }
  c.body.push(c.text(px + 92, 70, 28, "projects", "q " + c.tl.at(0.4) + " tx", "bold"));
  c.body.push(c.text(W - px, 68, 18, `${ctx.config.projects.length} pinned repositories`, "q " + c.tl.at(0.6) + " sb", "regular", `text-anchor="end"`));
  return c.svg(W, H);
}

function projectCard(theme, ctx, index) {
  const W = 630, H = 300;
  const c = new Card(theme, new Timeline(11));
  const p = ctx.config.projects[index];
  const px = 44;

  c.body.push(c.text(px, 96, 26, p.name, "q " + c.tl.at(0.15) + " tx", "bold"));
  const shortUrl = p.url.replace(/^https?:\/\/github\.com\//, "");
  c.body.push(c.text(px, 126, 15, shortUrl, "q " + c.tl.at(0.3) + " ac"));

  const lines = wrapText(p.description, 52, 3);
  lines.forEach((line, i) => {
    c.body.push(c.text(px, 168 + i * 30, 17, line, "q " + c.tl.at(0.45 + i * 0.15) + " sb"));
  });

  const metaY = 250;
  const dotColor = LANG_COLORS[p.language] || theme.accent;
  c.body.push(c.rect(px, metaY - 12, 12, 12, dotColor, 4, "q " + c.tl.at(1.0)));
  c.body.push(c.text(px + 20, metaY, 16, p.language, "q " + c.tl.at(1.05) + " sb"));

  // tags on the same row, sized so three always fit inside the card
  let tx = px + 30 + p.language.length * 9.6;
  const tags = (p.tags || []).slice(0, 3);
  tags.forEach((t, i) => {
    const w = 22 + t.length * 7.5;
    const cls = "q " + c.tl.at(1.2 + i * 0.15);
    c.body.push(c.rect(tx, metaY - 15, w, 27, "none", 8, cls, `stroke="${theme.border}" stroke-width="2"`));
    c.body.push(c.text(tx + w / 2, metaY + 4, 12, t, cls + " sb", "regular", `text-anchor="middle"`));
    tx += w + 10;
  });
  return c.svg(W, H);
}

function linkCard(theme, ctx, index) {
  const two = ctx.config.links.length <= 2;
  const W = two ? 630 : 300, H = 96;
  const c = new Card(theme, new Timeline(10));
  const l = ctx.config.links[index];
  const labelW = l.name.length * 12.5;
  const iconW = 42; // drawIcon always draws something (logo, custom icon, or square)
  let x = (W - (iconW + labelW)) / 2;
  const cy = H / 2 + 8;
  c.body.push(drawIcon(l.icon, x, cy - 15, 30, theme.text, "q " + c.tl.at(0.1)));
  x += iconW;
  c.body.push(c.text(x, cy, 20, l.name, "q " + c.tl.at(0.25) + " tx", "bold"));
  return c.svg(W, H);
}

function footerCard(theme, ctx) {
  const W = 1280, H = 250;
  const c = new Card(theme, new Timeline(11));
  const px = 44;

  const cmd = "$ git push origin main";
  [...cmd].forEach((ch, i) => {
    c.body.push(
      `<text x="${(px + i * 12.2).toFixed(1)}" y="84" font-size="22" class="tx q ${c.tl.at(0.3 + i * 0.075)}">${ch === " " ? " " : esc(ch)}</text>`
    );
  });
  for (const ch of cmd) c.chars.regular.add(ch);

  const n = 30, cell = 16, gap = 5, pitch = cell + gap;
  const barW = n * pitch - gap;
  const bx0 = (W - barW) / 2, by = 128;
  for (let i = 0; i < n; i++) {
    c.body.push(c.gridSquare(bx0 + i * pitch, by, cell, gap, theme.tile, "q " + c.tl.at(2.2 + i * 0.01)));
    c.body.push(c.gridSquare(bx0 + i * pitch, by, cell, gap, theme.levels[2 + (i % 2)], "q " + c.tl.at(2.6 + i * 0.075)));
  }

  const doneTxt = "Everything up-to-date";
  const doneW = doneTxt.length * 13.2;
  c.body.push(c.text((W - doneW) / 2, 210, 22, doneTxt, "q " + c.tl.at(5.2) + " ac", "bold"));
  return c.svg(W, H);
}

// ---------------------------------------------------------------- sample data
function sampleData() {
  const rnd = mulberry32(1337);
  const days = [];
  const today = new Date();
  for (let i = 53 * 7 - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const r = rnd();
    const count = r < 0.42 ? 0 : r < 0.72 ? Math.floor(rnd() * 4) + 1 : r < 0.92 ? Math.floor(rnd() * 5) + 4 : Math.floor(rnd() * 6) + 9;
    days.push({ date: iso, count });
  }
  const total = days.reduce((a, b) => a + b.count, 0);
  let longest = { days: 0, from: null, to: null }, run = 0, runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > longest.days) longest = { days: run, from: runStart, to: d.date };
    } else run = 0;
  }
  let current = { days: 0, from: null, to: null };
  {
    let i = days.length - 1;
    if (i >= 0 && days[i].count === 0) i--;
    let end = i;
    while (i >= 0 && days[i].count > 0) i--;
    const start = i + 1;
    if (end >= start && end >= 0) current = { days: end - start + 1, from: days[start].date, to: days[end].date };
  }
  const langs = [
    ["TypeScript", 46.9], ["JavaScript", 21.4], ["Python", 11.8], ["PHP", 7.2],
    ["C++", 5.6], ["Go", 4.1], ["Shell", 3.0],
  ];
  return {
    fetchedAt: null,
    sample: true,
    calendar: { total, days },
    stats: { commits: total, prs: 14, issues: 9, stars: 4, repos: 30, followers: 21 },
    languages: langs.map(([name, pct]) => ({ name, pct, bytes: 0 })),
    streak: { current, longest },
  };
}

// ---------------------------------------------------------------- main
const config = JSON.parse(await readFile(path.join(ROOT, "profile", "config.json"), "utf8"));

let data;
const dataFile = path.join(DATA_DIR, "github.json");
try {
  await access(dataFile);
  data = JSON.parse(await readFile(dataFile, "utf8"));
  console.log("[render] Using fetched GitHub data (fetched at " + (data.fetchedAt || "n/a") + ")");
} catch {
  data = sampleData();
  console.log("[render] No fetched data — using sample data (cards get a small label).");
}

const ctx = {
  config,
  data,
  sample: !!data.sample,
  stats: data.stats,
  languages: data.languages,
};

await loadFonts();
await mkdir(CARDS_DIR, { recursive: true });
await mkdir(path.join(DATA_DIR, "preview"), { recursive: true });

const built = [];
async function buildCard(name, w, h, alt, fn) {
  for (const themeName of ["dark", "light"]) {
    const theme = THEMES[themeName];
    const svg = await fn(theme);
    const file = path.join(CARDS_DIR, `${name}-${themeName}.svg`);
    await writeFile(file, svg);
    try {
      await sharp(Buffer.from(svg), { density: 72 })
        .resize(Math.min(w, 1280))
        .png()
        .toFile(path.join(DATA_DIR, "preview", `${name}-${themeName}.png`));
    } catch (e) {
      console.error(`[render] INVALID SVG: ${name}-${themeName}.svg — ${e.message}`);
      process.exit(1);
    }
    if (themeName === "light") {
      const hash = createHash("sha1").update(svg).digest("hex").slice(0, 8);
      built.push({ name, w, h, alt, hash });
    }
  }
  console.log(`[render] card ${name} ok`);
}

await buildCard("header", 1280, 420, `${config.name} — ${config.role} from ${config.location}`, (t) => headerCard(t, ctx));
await buildCard("about", 1280, 330, "Git log of what Ikhsan has been up to", (t) => aboutCard(t, ctx));
await buildCard("stack", 1280, 460, "Tools and technologies: " + config.stack.map((s) => s.name).join(", "), (t) => stackCard(t, ctx));
await buildCard("stats", 630, 520, "GitHub stats: commits, pull requests, issues, stars and repositories", (t) => statsCard(t, ctx));
await buildCard("languages", 630, 520, "Language breakdown over the last year", (t) => languagesCard(t, ctx));
await buildCard("streak", 1280, 400, "Contribution graph for the last year with the longest streak highlighted", (t) => streakCard(t, ctx));
await buildCard("projects-heading", 1280, 140, "Projects", (t) => projectsHeading(t, ctx));
for (let i = 0; i < ctx.config.projects.length; i++) {
  await buildCard(`project-${i}`, 630, 300, `Project: ${ctx.config.projects[i].name}`, (t) => projectCard(t, ctx, i));
}
for (let i = 0; i < ctx.config.links.length; i++) {
  await buildCard(`link-${i}`, ctx.config.links.length <= 2 ? 630 : 300, 96, `Link: ${ctx.config.links[i].name}`, (t) => linkCard(t, ctx, i));
}
await buildCard("footer", 1280, 250, "git push origin main — everything up-to-date", (t) => footerCard(t, ctx));

// ---------------------------------------------------------------- README
const img = (card, widthAttr = "100%") => {
  const dark = `profile/cards/${card.name}-dark.svg?v=${card.hash}`;
  const light = `profile/cards/${card.name}-light.svg?v=${card.hash}`;
  return (
    `<picture><source media="(prefers-color-scheme: dark)" srcset="${dark}">` +
    `<img src="${light}" alt="${esc(card.alt)}" width="${widthAttr}"></picture>`
  );
};
const pair = (a, b) =>
  `<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
  `<td width="49.5%">${img(a)}</td><td width="0.9%"></td><td width="49.5%">${img(b)}</td></tr></table>`;

const parts = [];
parts.push(img(built.find((c) => c.name === "header")));
parts.push("");
parts.push(img(built.find((c) => c.name === "about")));
parts.push("");
parts.push(img(built.find((c) => c.name === "stack")));
parts.push("");
parts.push(pair(built.find((c) => c.name === "stats"), built.find((c) => c.name === "languages")));
parts.push("");
parts.push(img(built.find((c) => c.name === "streak")));
parts.push("");
parts.push(img(built.find((c) => c.name === "projects-heading")));
parts.push("");
parts.push(pair(built.find((c) => c.name === "project-0"), built.find((c) => c.name === "project-1")));
parts.push("");
parts.push(pair(built.find((c) => c.name === "project-2"), built.find((c) => c.name === "project-3")));
parts.push("");
{
  const linkCards = built.filter((c) => /^link-\d+$/.test(c.name));
  const wide = linkCards.length <= 2;
  const rows = [];
  const perRow = wide ? 2 : 4;
  for (let i = 0; i < linkCards.length; i += perRow) {
    const cells = linkCards.slice(i, i + perRow).map((c) => `<td width="${wide ? 49.5 : 23}%">${img(c)}</td>`);
    const pad = perRow - cells.length;
    for (let p = 0; p < pad; p++) cells.push(`<td width="${wide ? 49.5 : 23}%"></td>`);
    rows.push(`<tr>${cells.join("")}</tr>`);
  }
  parts.push(`<table width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join("")}</table>`);
}
parts.push("");
parts.push(img(built.find((c) => c.name === "footer")));
parts.push("");

await writeFile(path.join(ROOT, "README.md"), parts.join("\n"));
console.log(`[render] Wrote README.md with ${built.length} cards (light + dark).`);
