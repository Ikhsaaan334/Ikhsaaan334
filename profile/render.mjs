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
    cube: { top: "#F2988F", se: "#E1141A", sw: "#9A0B10" },
  },
  dark: {
    card: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", sub: "#A98F8B",
    tile: "#1D1011", grid0: "#24100F",
    levels: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
    avatar: ["#2A1211", "#3B1416", "#5A0D12", "#7A0F14", "#9A1218", "#E1141A", "#FF5A5E"],
    avatarEmpty: "#1B0E0F",
    accent: "#E1141A", accentSoft: "#FF5A5E", glow: "#FF5A5E", sweep: "#FFD9D9",
    cube: { top: "#FF5A5E", se: "#C9151B", sw: "#7A0D12" },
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
    const rules = [];
    for (const idx of [...this.used].sort((a, b) => a - b)) {
      const pop = Math.min(3 + idx * ((this.step / this.total) * 100), 80);
      const fadeInEnd = Math.min(pop + 2.2, 99);
      // pop in once, then stay — nothing ever disappears
      rules.push(
        `@keyframes k${idx}{0%{opacity:0;transform:scale(.55)}${pop}%{opacity:0;transform:scale(.55)}` +
          `${fadeInEnd}%,100%{opacity:1;transform:scale(1)}}`
      );
      rules.push(`.b${idx}{animation:k${idx} ${this.total}s linear 1 both}`);
    }
    return rules.join("");
  }
}

// City timeline — same staggered entrance, but buildings rise from the
// ground (scaleY from the bottom) instead of popping in place.
class CityTimeline {
  constructor(total) {
    this.total = total;
    this.step = 0.08;
    this.used = new Set();
  }
  mark(t) {
    const idx = Math.max(0, Math.round(t / this.step));
    this.used.add(idx);
    return idx;
  }
  at(t) { return `b${this.mark(t)}`; }
  grow(t) { return `g${this.mark(t)}`; }
  css() {
    const popStep = (this.step / this.total) * 100;
    const rules = [];
    for (const idx of [...this.used].sort((a, b) => a - b)) {
      const pop = Math.min(3 + idx * popStep, 80);
      const fadeInEnd = Math.min(pop + 2.2, 99);
      rules.push(
        `@keyframes k${idx}{0%{opacity:0;transform:scale(.55)}${pop}%{opacity:0;transform:scale(.55)}` +
          `${fadeInEnd}%,100%{opacity:1;transform:scale(1)}}`
      );
      rules.push(`.b${idx}{animation:k${idx} ${this.total}s linear 1 both}`);
      rules.push(
        `@keyframes r${idx}{0%{opacity:0;transform:scaleY(.05)}${pop}%{opacity:0;transform:scaleY(.05)}` +
          `${fadeInEnd}%,100%{opacity:1;transform:scaleY(1)}}`
      );
      rules.push(`.g${idx}{animation:r${idx} ${this.total}s linear 1 both}`);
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
  // colour classes only — text never pops (no pop-up animation on text, ever)
  text(x, y, size, str, cls, weight = "regular", extra = "") {
    const set = this.chars[weight];
    for (const ch of str) set.add(ch);
    const fw = weight === "bold" ? 'font-weight="700"' : "";
    const clean = cls
      .split(/\s+/)
      .filter((k) => k && k !== "q" && !/^b\d+$/.test(k) && !/^g\d+$/.test(k))
      .join(" ");
    return `<text x="${x}" y="${y}" font-size="${size}" class="${clean}" ${fw} ${extra}>${esc(str)}</text>`;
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
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">` +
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
  const W = 1280, H = 340;
  const c = new Card(theme, new Timeline(12));
  const { config } = ctx;
  const px = 70;

  // round photo avatar, embedded small and clipped to a circle
  const cx = px + 85, cy = H / 2, r = 82;
  let avatar;
  try {
    const buf = await sharp(path.join(ROOT, "profile", "avatar.jpg"))
      .resize(300, 300, { fit: "cover", position: "attention" })
      .removeAlpha()
      .jpeg({ quality: 82 })
      .toBuffer();
    const uri = `data:image/jpeg;base64,${buf.toString("base64")}`;
    avatar =
      `<clipPath id="avc"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>` +
      `<image href="${uri}" xlink:href="${uri}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#avc)"/>`;
  } catch (e) {
    console.log(`[render] avatar.jpg missing/broken (${e.message}) — using a plain disc.`);
    avatar = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${theme.tile}" stroke="${theme.border}" stroke-width="2"/>`;
  }
  c.body.push(
    `<g>${avatar}` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${theme.border}" stroke-width="3"/></g>`
  );
  // quiet inner ring, echoing the reference card's frame
  c.body.push(
    `<rect x="10" y="10" width="${W - 20}" height="${H - 20}" rx="18" fill="none" stroke="${theme.accentSoft}" stroke-opacity=".3" stroke-width="1.5"/>`
  );

  const hx = px + 205;
  c.body.push(c.text(hx, 106, 16, "@" + config.username.toLowerCase(), "q " + c.tl.at(0.3) + " ac", "bold"));
  c.body.push(
    `<path class="swoosh" pathLength="1000" d="M ${hx + 175} 100 C ${hx + 430} 80, ${hx + 700} 68, 1160 60" fill="none" stroke="${theme.accentSoft}" stroke-width="2" stroke-linecap="round"/>`
  );

  c.body.push(c.text(hx, 164, 40, config.name, "q " + c.tl.at(0.5) + " tx", "bold"));
  c.body.push(c.text(hx, 200, 18, config.role, "q " + c.tl.at(0.7) + " sb"));
  c.body.push(c.text(hx, 228, 14, "@ " + config.location, "q " + c.tl.at(0.85) + " sb"));

  // language pills, straight from the stack
  const pills = config.stack.slice(0, 4);
  let plx = hx;
  pills.forEach((p) => {
    const w = 26 + p.name.length * 8.2;
    c.body.push(c.rect(plx, 252, w, 32, "none", 16, "", `stroke="${theme.border}" stroke-width="2"`));
    c.body.push(c.text(plx + w / 2, 273, 13, p.name, "sb", "regular", `text-anchor="middle"`));
    plx += w + 12;
  });

  // total stars, top-right
  c.body.push(c.text(W - px, 104, 34, String(ctx.stats.stars), "q " + c.tl.at(0.9) + " tx", "bold", `text-anchor="end"`));
  c.body.push(c.text(W - px, 128, 12, "TOTAL STARS", "q " + c.tl.at(1.05) + " ac", "bold", `text-anchor="end" letter-spacing="3"`));

  const extraCss =
    `@keyframes swKf{0%,5%{stroke-dashoffset:1000;opacity:0}9%{opacity:.8}` +
    `16%,100%{stroke-dashoffset:0;opacity:.8}}` +
    `.swoosh{stroke-dasharray:1000;animation:swKf ${c.tl.total}s linear 1 both}`;
  return c.svg(W, H, extraCss);
}

function aboutCard(theme, ctx) {
  const W = 1280, H = 330;
  const c = new Card(theme, new Timeline(11));
  const px = 60;

  c.body.push(c.text(px, 80, 14, "GIT LOG", "q " + c.tl.at(0.05) + " ac", "bold", `letter-spacing="4"`));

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

  c.body.push(c.text(px + 3, 80, 14, "STACK", "q " + c.tl.at(0.05) + " ac", "bold", `letter-spacing="4"`));

  const items = ctx.config.stack.slice(0, 16);
  const perRow = 8;
  const tw = 137, th = 150, gapX = 10, gapY = 22;
  const y0 = 108;
  items.forEach((item, i) => {
    const col = i % perRow, row = Math.floor(i / perRow);
    const x = px + col * (tw + gapX);
    const y = y0 + row * (th + gapY);
    const g = [];
    g.push(c.rect(x, y, tw, th, theme.tile, 14, "", `stroke="${theme.border}" stroke-width="2"`));
    const icon = iconPath(item.icon, 42);
    const cx = x + tw / 2, cy = y + 62;
    g.push(drawIcon(item.icon, cx - 21, cy - 21, 42, theme.text, ""));
    const nameSize = item.name.length > 9 ? 13 : 15;
    g.push(c.text(cx, y + 112, nameSize, item.name, "tx", "regular", `text-anchor="middle"`));
    c.body.push(g.join(""));
  });
  return c.svg(W, H);
}

function sampleBadge(c, xRight) {
  return c.text(xRight, 80, 15, "· sample data", "q " + c.tl.at(0.2) + " sb", "regular", `text-anchor="end"`);
}

// ambient drifting particles — tiny squares that float and twinkle softly,
// never disappearing (opacity floor .14, drift is alternate so it never snaps)
const PT_CSS =
  `@keyframes ptDriftA{0%{transform:translate(0,0)}100%{transform:translate(5px,-12px)}}` +
  `@keyframes ptDriftB{0%{transform:translate(0,0)}100%{transform:translate(-6px,-9px)}}` +
  `@keyframes ptTw{0%,100%{opacity:.14}50%{opacity:.7}}` +
  `.pt0{animation:ptDriftA 7s ease-in-out -1s infinite alternate,ptTw 4.2s ease-in-out -.3s infinite}` +
  `.pt1{animation:ptDriftB 9s ease-in-out -3.1s infinite alternate,ptTw 5.3s ease-in-out -1.6s infinite}` +
  `.pt2{animation:ptDriftA 6.2s ease-in-out -5.2s infinite alternate,ptTw 3.6s ease-in-out -2.2s infinite}` +
  `.pt3{animation:ptDriftB 8.4s ease-in-out -2.2s infinite alternate,ptTw 4.8s ease-in-out -1.1s infinite}`;

function particleField(theme, count, seed, w, h, avoid = []) {
  const rnd = mulberry32(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const x = 24 + rnd() * (w - 48), y = 16 + rnd() * (h - 32);
    if (avoid.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1)) continue;
    const s = 1.6 + rnd() * 2.2;
    const col = rnd() < 0.62 ? theme.accentSoft : theme.text;
    out.push(
      `<rect class="pt${i % 4}" opacity=".45" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${s.toFixed(1)}" height="${s.toFixed(1)}" rx="${(s / 2).toFixed(1)}" fill="${col}"/>`
    );
  }
  return out.join("");
}

function statsCard(theme, ctx) {
  const W = 630, H = 520;
  const c = new Card(theme, new Timeline(11));
  const px = 44;
  const s = ctx.stats;

  c.body.push(c.text(px, 80, 14, "STATS", "q " + c.tl.at(0.05) + " ac", "bold", `letter-spacing="4"`));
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

  c.body.push(c.text(px, 80, 14, "LANGUAGES", "q " + c.tl.at(0.05) + " ac", "bold", `letter-spacing="4"`));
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

  c.body.push(c.text(px, 80, 14, "STREAK", "q " + c.tl.at(0.05) + " ac", "bold", `letter-spacing="4"`));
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

function cityCard(theme, ctx) {
  const W = 1280, H = 560, T = 14;
  const c = new Card(theme, new CityTimeline(T));
  const { config } = ctx;
  const { calendar } = ctx.data;
  const days = calendar.days;
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const activeDays = days.filter((d) => d.count > 0).length;
  const busiestDay = days.reduce((m, d) => Math.max(m, d.count), 0);

  // ---- ambient background: soft city glow + drifting ember squares -------
  c.body.push(
    `<defs><radialGradient id="cityGlow"><stop offset="0" stop-color="${theme.accent}" stop-opacity=".12"/>` +
      `<stop offset="1" stop-color="${theme.accent}" stop-opacity="0"/></radialGradient></defs>` +
      `<ellipse cx="770" cy="330" rx="500" ry="165" fill="url(#cityGlow)"/>`
  );
  // keep the air clear where text lives: stats block, signature, sample badge
  c.body.push(
    particleField(theme, 42, 20261221, W, H, [
      [40, 58, 348, 246],
      [40, 486, 445, 550],
      [1035, 70, 1246, 110],
    ])
  );

  // ---- stats block, top-left — the reference card's layout ---------------
  c.body.push(c.text(60, 92, 14, "CONTRIBUTION CITY", "q " + c.tl.at(0.05) + " ac", "bold", `letter-spacing="4"`));
  c.body.push(c.text(60, 140, 44, String(calendar.total), "q " + c.tl.at(0.25) + " tx", "bold"));
  c.body.push(c.text(60, 168, 15, "contributions in the last year", "q " + c.tl.at(0.4) + " sb"));
  c.body.push(c.text(60, 202, 15, `${activeDays} active days`, "q " + c.tl.at(0.55) + " sb"));
  c.body.push(c.text(60, 226, 15, `Busiest day: ${busiestDay}`, "q " + c.tl.at(0.7) + " sb"));
  if (ctx.sample) {
    c.body.push(c.text(W - 60, 92, 13, "· sample data", "q " + c.tl.at(0.2) + " sb", "regular", `text-anchor="end"`));
  }

  // ---- isometric platform: one tile per day — the full 53×7 city block ---
  const O = { x: 330, y: 130 }; // (week 0, day 0) corner
  const cell = (w, d) => ({ x: O.x + (w + d) * 15, y: O.y + (w - d) * 7.5 });
  const tile = (w, d) => {
    const p = cell(w, d);
    return (
      `<polygon points="${p.x},${p.y - 7.5} ${p.x + 15},${p.y} ${p.x},${p.y + 7.5} ${p.x - 15},${p.y}" ` +
      `fill="${theme.tile}" stroke="${theme.border}" stroke-width="1"/>`
    );
  };
  const order = [];
  for (let w = 0; w < weeks.length; w++)
    for (let d = 0; d < weeks[w].length; d++) order.push([w, d]);
  // painter's order — buildings must sit over the tiles behind them
  order.sort((a, b) => (a[0] - a[1]) - (b[0] - b[1]));
  for (const [w, d] of order) c.body.push(tile(w, d));

  // ---- buildings: one per day, spread across the whole block -------------
  // slim footprint (≈60% of the tile) so the street grid stays visible
  const K = theme.cube, CH = 13, HW = 9, HH = 4.5;
  const floors = (n) => (n <= 0 ? 0 : Math.min(6, 1 + Math.floor(n / 3)));
  for (const [w, d] of order) {
    const day = weeks[w][d];
    const n = floors(day.count);
    if (!n) continue;
    const p = cell(w, d);
    const g = [];
    for (let i = 0; i < n; i++) {
      const z0 = i * CH, z1 = z0 + CH;
      g.push(`<polygon points="${p.x - HW},${p.y - z0} ${p.x},${p.y + HH - z0} ${p.x},${p.y + HH - z1} ${p.x - HW},${p.y - z1}" fill="${K.sw}"/>`);
      g.push(`<polygon points="${p.x},${p.y + HH - z0} ${p.x + HW},${p.y - z0} ${p.x + HW},${p.y - z1} ${p.x},${p.y + HH - z1}" fill="${K.se}"/>`);
      g.push(`<polygon points="${p.x},${p.y - z1 - HH} ${p.x + HW},${p.y - z1} ${p.x},${p.y + HH - z1} ${p.x - HW},${p.y - z1}" fill="${K.top}"/>`);
    }
    // voxel seams between stacked cubes
    for (let i = 1; i < n; i++) {
      const z = i * CH;
      g.push(`<path d="M ${p.x - HW} ${p.y - z} L ${p.x} ${p.y + HH - z} L ${p.x + HW} ${p.y - z}" stroke="#000" stroke-opacity=".22" stroke-width="1" fill="none"/>`);
    }
    c.body.push(`<g class="q gr ${c.tl.grow(0.4 + w * 0.16 + d * 0.05)}">${g.join("")}</g>`);
  }

  // ---- signature, bottom-left like the reference card ---------------------
  c.body.push(c.text(60, 508, 13, "@" + config.username, "q " + c.tl.at(6.6) + " tx", "bold"));
  c.body.push(c.text(60, 530, 11, "every building is one day · taller means more commits", "q " + c.tl.at(6.8) + " sb", "regular", `opacity=".75"`));

  return c.svg(W, H, `.gr{transform-box:fill-box;transform-origin:50% 100%}` + PT_CSS);
}

function signalCard(theme, ctx) {
  const W = 1280, H = 280;
  const c = new Card(theme, new Timeline(12));
  const px = 60;
  const s = ctx.stats;

  c.body.push(c.text(px, 88, 26, "Profile Signal", "q " + c.tl.at(0.1) + " tx", "bold"));
  c.body.push(c.text(px, 114, 14, "live github stats", "q " + c.tl.at(0.25) + " sb", "regular", `letter-spacing="1"`));
  c.body.push(
    `<g><circle cx="${W - 72}" cy="80" r="9" fill="none" stroke="${theme.border}" stroke-width="1.5"/>` +
      c.text(W - 72, 85, 11, "i", "ac", "bold", `text-anchor="middle"`) +
      `</g>`
  );

  const boxes = [
    ["stars", s.stars],
    ["contributions", s.commits],
    ["repos", s.repos],
    ["followers", s.followers],
  ];
  const max = Math.max(...boxes.map(([, v]) => v), 1);
  const bw = (W - px * 2 - 3 * 16) / 4, bh = 108, y0 = 138;
  boxes.forEach(([label, value], i) => {
    const x = px + i * (bw + 16);
    const g = [];
    g.push(c.rect(x, y0, bw, bh, theme.tile, 14, "", `stroke="${theme.border}" stroke-width="1.5"`));
    g.push(c.text(x + 20, y0 + 30, 11, label.toUpperCase(), "sb", "bold", `letter-spacing="2.5"`));
    g.push(c.text(x + 20, y0 + 72, 30, String(value), "tx", "bold"));
    // relative bar — log scale against the biggest number
    const pct = Math.log(1 + value) / Math.log(1 + max);
    const trackW = bw - 40;
    g.push(c.rect(x + 20, y0 + 88, trackW, 5, theme.grid0, 2.5, ""));
    g.push(c.rect(x + 20, y0 + 88, Math.max(6, trackW * pct), 5, theme.accent, 2.5, "bar q " + c.tl.at(0.7 + i * 0.25)));
    c.body.push(`<g>${g.join("")}</g>`);
  });
  return c.svg(W, H, `.bar{transform-box:fill-box;transform-origin:0% 50%}`);
}

function landmarksCard(theme, ctx) {
  const W = 1280, H = 500;
  const c = new Card(theme, new Timeline(13));
  const px = 60;
  const projects = ctx.config.projects.slice(0, 4);
  const langPct = new Map(ctx.languages.map((l) => [l.name, l.pct]));

  c.body.push(c.text(px, 78, 14, "PROJECTS", "q " + c.tl.at(0.1) + " ac", "bold", `letter-spacing="4"`));
  c.body.push(c.text(W - px, 78, 13, `${ctx.config.projects.length} projects`, "q " + c.tl.at(0.25) + " sb", "regular", `text-anchor="end"`));

  const tw = (W - px * 2 - 18) / 2, th = 172, y0 = 100;
  projects.forEach((p, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = px + col * (tw + 18), y = y0 + row * (th + 18);
    const cls = "";
    const g = [];
    g.push(c.rect(x, y, tw, th, theme.tile, 14, "", `stroke="${theme.border}" stroke-width="1.5"`));
    const dot = LANG_COLORS[p.language] || theme.accent;
    g.push(`<circle cx="${x + 24}" cy="${y + 22}" r="4" fill="${dot}"/>`);
    g.push(c.text(x + 36, y + 27, 12, p.language, cls + " sb"));
    const name = p.name.length > 34 ? p.name.slice(0, 33) + "…" : p.name;
    g.push(c.text(x + 20, y + 60, 19, name, cls + " tx", "bold"));
    wrapText(p.description, 52, 2).forEach((line, li) => {
      g.push(c.text(x + 20, y + 86 + li * 19, 12.5, line, cls + " sb"));
    });
    let txp = x + 20;
    (p.tags || []).slice(0, 3).forEach((t) => {
      const w = 20 + t.length * 6.6;
      g.push(c.rect(txp, y + 126, w, 24, "none", 12, "", `stroke="${theme.border}" stroke-width="1.5"`));
      g.push(c.text(txp + w / 2, y + 142, 10.5, t, cls + " sb", "regular", `text-anchor="middle"`));
      txp += w + 10;
    });
    // donut ring — this language's share of the year's code
    const pct = Math.round(langPct.get(p.language) ?? 40);
    const cx2 = x + tw - 58, cy2 = y + th / 2, r = 26;
    const CIRC = 2 * Math.PI * r;
    g.push(`<circle cx="${cx2}" cy="${cy2}" r="${r}" fill="none" stroke="${theme.grid0}" stroke-width="5"/>`);
    g.push(
      `<circle cx="${cx2}" cy="${cy2}" r="${r}" fill="none" stroke="${dot}" stroke-width="5" stroke-linecap="round" ` +
        `stroke-dasharray="${((pct / 100) * CIRC).toFixed(1)} ${CIRC.toFixed(1)}" transform="rotate(-90 ${cx2} ${cy2})"/>`
    );
    g.push(c.text(cx2, cy2 + 5, 13, pct + "%", cls + " tx", "bold", `text-anchor="middle"`));
    c.body.push(`<g class="${cls}">${g.join("")}</g>`);
  });
  return c.svg(W, H);
}

function visitCard(theme, ctx) {
  const W = 1280, H = 160;
  const c = new Card(theme, new Timeline(11));
  const pw = 320, ph = 54, x0 = (W - pw) / 2, y0 = (H - ph) / 2;
  c.body.push(particleField(theme, 14, 4242, W, H, [[430, 22, 850, 138]]));
  c.body.push(
    `<rect class="halo2" opacity=".12" x="${x0 - 6}" y="${y0 - 6}" width="${pw + 12}" height="${ph + 12}" rx="33" fill="none" stroke="${theme.accentSoft}" stroke-width="1.5"/>`
  );
  c.body.push(c.rect(x0, y0, pw, ph, theme.tile, 27, "", `stroke="${theme.border}" stroke-width="2"`));
  c.body.push(drawIcon("github", x0 + 26, y0 + 13, 28, theme.text, ""));
  c.body.push(c.text(x0 + 66, y0 + 34, 16, "Visit @" + ctx.config.username, "tx", "bold"));
  return c.svg(
    W,
    H,
    `@keyframes halo2Kf{0%{opacity:.12}100%{opacity:.5}}.halo2{animation:halo2Kf 2.6s ease-in-out infinite alternate}` +
      PT_CSS
  );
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

await buildCard("header", 1280, 340, `${config.name} — ${config.role} from ${config.location}`, (t) => headerCard(t, ctx));
await buildCard("stack", 1280, 460, "Tools and technologies: " + config.stack.map((s) => s.name).join(", "), (t) => stackCard(t, ctx));
await buildCard("city", 1280, 560, "Contribution city — the last year of contributions as an isometric skyline", (t) => cityCard(t, ctx));
await buildCard("signal", 1280, 280, "Profile Signal — live GitHub stats", (t) => signalCard(t, ctx));
await buildCard("landmarks", 1280, 500, "Landmarks — the pinned projects", (t) => landmarksCard(t, ctx));
await buildCard("visit", 1280, 160, "Visit Ikhsaaan334 on GitHub", (t) => visitCard(t, ctx));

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
parts.push(img(built.find((c) => c.name === "stack")));
parts.push("");
parts.push("## The city I built this year");
parts.push("");
parts.push(img(built.find((c) => c.name === "city")));
parts.push("");
parts.push("*Every building is a day; taller means more contributions.*");
parts.push("");
parts.push("## Population");
parts.push("");
parts.push(img(built.find((c) => c.name === "signal")));
parts.push("");
parts.push("## Landmarks");
parts.push("");
parts.push(img(built.find((c) => c.name === "landmarks")));
parts.push("");
parts.push("## Visit");
parts.push("");
{
  const visit = built.find((c) => c.name === "visit");
  parts.push(
    `[<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/visit-dark.svg?v=${visit.hash}">` +
      `<img src="profile/cards/visit-light.svg?v=${visit.hash}" alt="Visit ${config.username} on GitHub" width="100%"></picture>](https://github.com/${config.username})`
  );
}
parts.push("");
parts.push("<div align=\"center\">");
parts.push("");
parts.push("GITHUB");
parts.push("");
parts.push(`${config.name} • [github.com/${config.username}](https://github.com/${config.username})`);
parts.push("");
parts.push("</div>");

await writeFile(path.join(ROOT, "README.md"), parts.join("\n"));
console.log(`[render] Wrote README.md with ${built.length} cards (light + dark).`);
