// Strumline web app: serves the player page (the same index.html the Android app uses) as an
// installable web app, plus /api/extract, which reads a chord sheet from a song link. The Android app
// does that in its built-in browser; a web page can't read other sites itself, so the server does.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const dns = require("dns").promises;
const net = require("net");
const { extract } = require("./extract");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".css": "text/css",
};
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// Only fetch public internet addresses: never the server's own network.
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return privateIp(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("ff");
}
async function checkUrl(u) {
  let url;
  try { url = new URL(u); } catch { throw new Error("That doesn't look like a web address."); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https links work.");
  if (url.port && !["80", "443"].includes(url.port)) throw new Error("That link can't be opened.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map(a => a.address);
  if (!addrs.length || addrs.some(privateIp)) throw new Error("That link can't be opened.");
  return url;
}
async function fetchPage(u) {
  let url = await checkUrl(u);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      redirect: "manual", signal: AbortSignal.timeout(12000),
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-language": "en-US,en;q=0.9" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = await checkUrl(new URL(res.headers.get("location"), url).href);
      continue;
    }
    if (!res.ok) throw new Error(`The site answered with an error (${res.status}). Some sites block apps from reading them; copy the chords and use Paste chords instead.`);
    // read at most 4 MB
    const reader = res.body.getReader(); const chunks = []; let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length; chunks.push(value);
      if (size > 4e6) { reader.cancel(); break; }
    }
    return { html: Buffer.concat(chunks).toString("utf8"), url: url.href };
  }
  throw new Error("Too many redirects.");
}

function send(res, code, body, type, extra = {}) {
  res.writeHead(code, { "content-type": type, "x-content-type-options": "nosniff", ...extra });
  res.end(body);
}
function json(res, code, obj) { send(res, code, JSON.stringify(obj), "application/json", { "cache-control": "no-store" }); }

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/extract") {
    const target = u.searchParams.get("url") || "";
    try {
      const page = await fetchPage(target);
      const got = extract(page.html, page.url);
      if (!got.text) return json(res, 422, { error: "Couldn't find chords on that page. Open it, copy the chords and use Paste chords." });
      return json(res, 200, got);
    } catch (e) {
      const msg = e.name === "TimeoutError" ? "The site took too long to answer." : e.message || "Couldn't open that link.";
      return json(res, 502, { error: msg });
    }
  }
  if (u.pathname === "/healthz") return send(res, 200, "ok", "text/plain");
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "", "text/plain");

  let p = decodeURIComponent(u.pathname);
  if (p === "/") p = "/index.html";
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, "Not found", "text/plain");
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, "Not found", "text/plain");
    const ext = path.extname(file);
    // The page and service worker are re-checked on every load so updates show up straight away.
    const cache = ext === ".html" || p === "/sw.js" || ext === ".webmanifest" ? "no-cache" : "public, max-age=86400";
    send(res, 200, req.method === "HEAD" ? "" : data, TYPES[ext] || "application/octet-stream", { "cache-control": cache });
  });
});
server.listen(PORT, () => console.log(`Strumline web on :${PORT}`));
