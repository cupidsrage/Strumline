// Server-side version of app/src/main/assets/extract.js, for the web app (no built-in browser there).
// Takes a page's HTML and finds the chord sheet in it: {title, artist, text, score}.
"use strict";

const RE = /^\(?([A-G])([#b]?)((?:maj|min|mM|m|M|dim|aug|sus|add|\+|°|ø|o)?\d{0,2}(?:(?:sus|add|maj|M|b|#|\+|-)\d{1,2})*)(?:\/([A-G])([#b]?))?\)?$/;
const JUNK = /^(\|+|-+|x\d+|\(x\d+\)|\d+x|\/+|\.+|\(|\)|%|:|\*+|\|:|:\|)$/i;
const ANN = /^(hold|holds|held|let|ring|rings|ringing|stop|stops|pause|mute|muted|tacet|fade|fades|out|slow|slowly|fast|end|single|once|strum|strums|strummed|down|up|palm|break|riff|then|and|to|bars?|beats?|n\.?c\.?|\*+|~+|!+|-+>|>|<|\.{2,})$/i;

function clean(s) { return (s || "").replace(/ /g, " ").replace(/\r/g, ""); }
function chordTok(x) { return RE.test(x.replace(/[*~!.,;:]+$/, "")) || /^N\.?C\.?$/i.test(x); }
function isChordLine(l) {
  const bare = l.replace(/\(([^)]*)\)/g, (m, inner) => {
    const w = inner.trim().split(/\s+/);
    return inner.trim() && w.every(x => chordTok(x) || JUNK.test(x)) ? m : " ".repeat(m.length);
  });
  const t = bare.trim().split(/\s+/).filter(x => x && !JUNK.test(x) && !ANN.test(x));
  return t.length > 0 && t.every(chordTok);
}
function hasInline(l) {
  const m = l.match(/\[([^\]]+)\]/g);
  return !!m && m.some(x => RE.test(x.slice(1, -1)));
}
function score(text) {
  let n = 0;
  for (const l of text.split("\n")) if (isChordLine(l) || hasInline(l)) n++;
  return n;
}
function cleanTitle(t) {
  let m = t.match(/^(.*?)\s+(?:ukulele\s+)?(?:chords|tabs?|ukulele)\s*(?:\(ver\s*\d+\))?\s+by\s+(.*?)\s*(?:@|\||-\s*ultimate|$)/i);
  if (m) return { title: m[1].trim(), artist: m[2].trim() };
  m = t.match(/^(.*?)\s+(?:-|–|by)\s+(.*?)\s+(?:ukulele\s+)?(?:chords|tabs?)\b/i);
  if (m) return { title: m[2].trim(), artist: m[1].trim() };
  return { title: t.replace(/\s*(?:ukulele\s+)?(?:chords|tabs?)\b.*$/i, "").replace(/\s*[@|].*$/, "").trim(), artist: "" };
}
function deepFind(o, test, d = 0) {
  if (!o || typeof o !== "object" || d > 14) return null;
  for (const k in o) {
    const v = o[k];
    if (test(k, v)) return v;
    if (v && typeof v === "object") { const r = deepFind(v, test, d + 1); if (r != null) return r; }
  }
  return null;
}

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", deg: "°", sharp: "♯", flat: "♭" };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    const v = NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}
// HTML fragment -> text, keeping line breaks. `pre` keeps spacing; elsewhere runs of whitespace collapse.
function toText(html, pre) {
  let s = html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1\s*>/gi, "");
  if (!pre) s = s.replace(/[ \t\r\n]+/g, " ");
  s = s.replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|pre|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = clean(decode(s));
  s = s.split("\n").map(l => l.replace(/\s+$/, "")).join("\n");
  return (pre ? s.replace(/\n{3,}/g, "\n\n") : s.replace(/\n\s*\n+/g, "\n")).trim();
}
function attr(html, re) { const m = html.match(re); return m ? decode(m[1]) : ""; }

function extract(html, url) {
  const out = { url, score: 0 };
  const og = attr(html, /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i)
    || attr(html, /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i)
    || attr(html, /<title[^>]*>([\s\S]*?)<\/title>/i).trim();

  // 1. Ultimate Guitar ships the sheet as JSON in <div class="js-store" data-content="...">.
  const js = html.match(/class=["']js-store["'][^>]*data-content=["']([^"']*)["']/i)
    || html.match(/data-content=["']([^"']*)["'][^>]*class=["']js-store["']/i);
  if (js) {
    try {
      const store = JSON.parse(decode(js[1]));
      const content = deepFind(store, (k, v) => k === "content" && typeof v === "string" && /\[ch\]|\[tab\]/.test(v));
      if (content) {
        out.text = clean(content);
        out.title = deepFind(store, (k, v) => k === "song_name" && typeof v === "string") || cleanTitle(og).title;
        out.artist = deepFind(store, (k, v) => k === "artist_name" && typeof v === "string") || cleanTitle(og).artist;
        out.score = 99;
        return out;
      }
    } catch (e) { /* fall through */ }
  }

  // 2. A <pre> block of chords (most chord sites use one). Most chord lines wins; smaller block breaks a tie.
  let best = null, bs = 0;
  const pres = html.match(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi) || [];
  for (const p of pres) {
    const txt = toText(p, true);
    if (txt.length < 30 || txt.length > 80000) continue;
    const s = score(txt);
    if (s > bs || (s === bs && best && txt.length < best.length)) { bs = s; best = txt; }
  }

  // 3. Otherwise the stretch of the page with the most chord lines close together.
  if (!best || bs < 2) {
    const body = (html.match(/<body\b[\s\S]*$/i) || [html])[0];
    const lines = toText(body, false).split("\n");
    let run = null, top = null;
    lines.forEach((l, i) => {
      if (!(isChordLine(l) || hasInline(l))) return;
      if (run && i - run.end <= 6) { run.end = i; run.n++; }
      else { run = { start: i, end: i, n: 1 }; }
      if (!top || run.n > top.n) top = { ...run };
    });
    if (top && top.n > bs) {
      let s = top.start;
      if (s > 0 && /^\s*[\[(]?[A-Za-z][\w\s-]{0,20}[\])]?:?\s*$/.test(lines[s - 1])) s--; // section label
      const txt = lines.slice(s, Math.min(lines.length, top.end + 1)).join("\n").trim();
      bs = score(txt); best = txt;
    }
  }

  if (best && bs >= 2) {
    const ct = cleanTitle(og);
    out.text = best; out.title = ct.title; out.artist = ct.artist; out.score = bs;
  }
  return out;
}

module.exports = { extract, cleanTitle };
