(() => {
"use strict";
const C = Object.assign({ca:"",treasury:"",x:"",telegram:"",payoutHour:21,skimLine:10,payouts:[]}, window.SKIM_CONFIG || {});
const API = "https://dlmm.datapi.meteora.ag";
const JUP = "https://lite-api.jup.ag/tokens/v2/search?query=";
const WK = ["30m","1h","2h","4h","12h","24h"];
const WH = [.5,1,2,4,12,24];
const MAX_AGE_H = 168;
const SKIP = new Set(["SOL","WSOL","USDC","USDT","USD1","PYUSD","USDS","USDG","EURC","cbBTC","WBTC","zBTC","tBTC","XAUt0","JitoSOL","mSOL","bSOL","JupSOL","jupSOL","INF","dSOL","hSOL","ETH","WETH","JLP"]);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const n = v => { const x = +v; return Number.isFinite(x) ? x : 0; };
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

const st = { win:168, rank:"24h", line:+C.skimLine || 10, pools:[], field:[], fieldAt:0, scanned:0, at:0, ok:false, fails:0, tpos:[], thist:[], tok:false, cut:true, swap:false, hover:null };
const chg = new Map();
const shown = new Map();
const icons = new Map();

/* ---------- formatting ---------- */
const usd = v => v >= 1e6 ? "$" + (v/1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + (v/1e3).toFixed(v >= 1e5 ? 0 : 1) + "k" : "$" + Math.round(v);
const pct = v => v >= 100 ? v.toFixed(0) + "%" : v >= 10 ? v.toFixed(1) + "%" : v.toFixed(2) + "%";
const sol = v => (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(Math.abs(v) >= 1 ? 2 : 3)) + " SOL";
const short = a => a.length > 12 ? a.slice(0,4) + "…" + a.slice(-4) : a;
const winTxt = h => h === 168 ? "7 days" : h === 72 ? "3 days" : "48 hours";
const hms = d => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const hh = () => String(Math.round(n(C.payoutHour))).padStart(2, "0") + ":00";

/* ---------- data ---------- */
async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
function mapPool(x) {
  const X = x.token_x || {}, Y = x.token_y || {};
  const big = t => SKIP.has(t.symbol) || n(t.market_cap) > 5e7;
  const xs = big(X), ys = big(Y);
  if (xs && ys) return null;
  const base = xs ? Y : X, quote = xs ? X : Y;
  if (base.holders != null && n(base.holders) < 25) return null;
  return {
    s: base.symbol || "?", q: quote.symbol || "?", m: base.address || "", lp: x.launchpad || "", a: x.address, c: n(x.created_at),
    tvl: n(x.tvl), v: n(x.volume && x.volume["24h"]), r: WK.map(k => n(x.fee_tvl_ratio && x.fee_tvl_ratio[k])),
    h: n(base.holders), fz: base.freeze_authority_disabled !== false, inv: xs
  };
}
const Q = encodeURIComponent("tvl>5000 && is_blacklisted=false");
async function loadPools() {
  const now = Date.now();
  const count = getJSON(`${API}/pools?page=1&page_size=1&filter_by=${encodeURIComponent("tvl>5000")}`).catch(() => null);
  let raw = [];
  for (let page = 1; page <= 3; page++) {
    const d = await getJSON(`${API}/pools?page=${page}&page_size=100&sort_by=pool_created_at:desc&filter_by=${Q}`);
    const rows = d.data || [];
    raw = raw.concat(rows);
    const oldest = rows.length ? rows[rows.length - 1].created_at : 0;
    if (!rows.length || page >= (d.pages || 1) || now - oldest > MAX_AGE_H * 36e5) break;
  }
  st.pools = raw.filter(x => now - n(x.created_at) <= MAX_AGE_H * 36e5).map(mapPool).filter(Boolean);
  const c = await count;
  if (c) st.scanned = n(c.total);
  st.at = now; st.ok = true; st.fails = 0;
}
async function loadField() {
  if (Date.now() - st.fieldAt < 120e3) return;
  const d = await getJSON(`${API}/pools?page=1&page_size=200&sort_by=volume_24h:desc&filter_by=${Q}`);
  st.field = (d.data || []).map(x => ({ a: x.address, name: x.name || "", tvl: n(x.tvl), r: n(x.fee_tvl_ratio && x.fee_tvl_ratio["24h"]), v: n(x.volume && x.volume["24h"]) }));
  st.fieldAt = Date.now();
}
async function loadChanges() {
  const now = Date.now(), end = Math.floor(now / 1000);
  const todo = st.pools.filter(p => { const c = chg.get(p.a); return !c || now - c.at > 120e3; }).slice(0, 30);
  await Promise.all(todo.map(async p => {
    try {
      const o = await getJSON(`${API}/pools/${p.a}/ohlcv?timeframe=1h&start_time=${end - 86400}&end_time=${end}`);
      const d = o.data || [];
      let v = null;
      if (d.length && n(d[0].open) > 0 && n(d[d.length - 1].close) > 0) {
        const r = n(d[d.length - 1].close) / n(d[0].open);
        v = ((p.inv ? 1 / r : r) - 1) * 100;
      }
      chg.set(p.a, { v, at: now });
    } catch (e) { /* keep the old value */ }
  }));
}
async function loadIcons() {
  const need = [...new Set(st.pools.map(p => p.m).filter(m => m && !icons.has(m)))].slice(0, 50);
  if (!need.length) return;
  const list = await getJSON(JUP + need.join(","));
  (Array.isArray(list) ? list : []).forEach(t => { if (t && t.id) icons.set(t.id, { i: typeof t.icon === "string" && /^(https:\/\/|data:image\/)/.test(t.icon) ? t.icon : "", v: !!t.isVerified }); });
  need.forEach(m => { if (!icons.has(m)) icons.set(m, { i: "", v: false }); });
}
async function loadTreasury() {
  if (!C.treasury) return;
  const w = encodeURIComponent(C.treasury);
  const [open, hist] = await Promise.all([
    getJSON(`${API}/portfolio/open?user=${w}&page=1&page_size=50`),
    getJSON(`${API}/portfolio?user=${w}&page=1&page_size=100`).catch(() => ({ pools: [] }))
  ]);
  st.tpos = open.pools || [];
  st.thist = hist.pools || [];
  st.tok = true;
}

/* ---------- scoring ---------- */
const ageH = p => Math.max((st.at - p.c) / 36e5, 0);
function rates(p) { const a = Math.max(ageH(p), .25); return p.r.map((v, i) => v / Math.min(WH[i], a)); }
const change = p => { const c = chg.get(p.a); return c ? c.v : null; };
function risk(p) {
  const why = []; let s = 0; const rt = rates(p); const ch = change(p);
  if (ch !== null && ch <= -40) { s += 2; why.push(ch.toFixed(0) + "% today"); }
  else if (ch !== null && ch <= -20) { s += 1; why.push(ch.toFixed(0) + "% today"); }
  if (!p.fz) { s += 2; why.push("token can be frozen"); }
  if (p.tvl < 1e4) { s += 1; why.push("thin pool"); }
  if (ageH(p) < 6) { s += 1; why.push("under 6h old"); }
  if (p.h && p.h < 1000) { s += 1; why.push(p.h + " holders"); }
  if (rt[5] > 0 && rt[1] < rt[5] * .5) { s += 1; why.push("fees cooling"); }
  return { lvl: s >= 4 ? 2 : s >= 2 ? 1 : 0, why: why[0] || "nothing flagged", all: why.join(", ") || "nothing flagged" };
}
const RISK = ["Low","Medium","High"];
function pace(p) { const rt = rates(p); if (!rt[5]) return ["No fees", false]; const x = rt[1] / rt[5]; return x >= 1.15 ? ["Heating", true] : x <= .5 ? ["Cooling", false] : ["Steady", false]; }
function bins(p) {
  const rt = rates(p).slice().reverse(); const m = Math.max(...rt) || 1;
  return rt.map((v, i) => `<i class="${i === rt.length - 1 ? "now" : ""}" style="height:${Math.max(2, Math.round(v / m * 18))}px"></i>`).join("");
}
const src = p => p.lp === "pump.fun" ? "pump.fun" : p.lp === "met-dbc" ? "Meteora DBC" : p.lp === "letsbonk.fun" ? "letsbonk" : p.lp === "raydium-launchlab" ? "LaunchLab" : p.lp ? p.lp : "other";
const ageTxt = h => h < 1 ? "<1h" : h < 24 ? Math.round(h) + "h" : Math.round(h / 24) + "d";
const metaHTML = p => `<div class="meta"><span>${esc(p.q)} pair</span><span>${esc(src(p))}</span><span>${ageTxt(ageH(p))} old</span></div>`;
const CHECK = '<svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.5 4.2l1.6 1.6 3.4-3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function logo(p) {
  const ic = icons.get(p.m);
  return `<span class="lg" aria-hidden="true">${esc((p.s || "?").slice(0, 1).toUpperCase())}${ic && ic.i ? `<img src="${esc(ic.i)}" alt="" decoding="async">` : ""}</span>`;
}
const verified = p => { const ic = icons.get(p.m); return ic && ic.v ? `<span class="ver" title="Verified on Jupiter" aria-label="Verified on Jupiter">${CHECK}</span>` : ""; };
document.addEventListener("error", e => { const t = e.target; if (t && t.tagName === "IMG" && t.parentElement && t.parentElement.classList.contains("lg")) t.remove(); }, true);

function view() {
  const list = st.pools.filter(p => ageH(p) <= st.win).sort((a, b) => st.rank === "1h" ? b.r[1] - a.r[1] : b.r[5] - a.r[5]);
  const up = list.filter(p => p.r[5] >= st.line), dn = list.filter(p => p.r[5] < st.line);
  const target = list.filter(p => p.r[5] >= st.line && risk(p).lvl < 2).sort((a, b) => b.r[5] - a.r[5])[0] || null;
  return { list, up, dn, target };
}
const lpPools = () => new Set(st.tpos.map(p => p.poolAddress));
function roles(target) {
  const m = new Map();
  lpPools().forEach(a => m.set(a, "lp"));
  if (target && !m.has(target.a)) m.set(target.a, C.treasury ? "next" : "pick");
  return m;
}

/* ---------- the market field (hero scatter) ---------- */
const SV = $("field");
const NS = "http://www.w3.org/2000/svg";
SV.innerHTML = `<defs>
<radialGradient id="glow"><stop offset="0" stop-color="#5B57FF" stop-opacity=".75"/><stop offset=".45" stop-color="#5B57FF" stop-opacity=".22"/><stop offset="1" stop-color="#5B57FF" stop-opacity="0"/></radialGradient>
<linearGradient id="above" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#5B57FF" stop-opacity=".16"/><stop offset=".6" stop-color="#5B57FF" stop-opacity=".04"/><stop offset="1" stop-color="#5B57FF" stop-opacity="0"/></linearGradient>
<linearGradient id="trail" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#ACAAFF" stop-opacity=".12"/><stop offset="1" stop-color="#ACAAFF" stop-opacity="0"/></linearGradient>
<filter id="blur" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="3"/></filter>
</defs><g id="gS"></g><g id="gSw"></g><g id="gP"></g><g id="gT"></g>`;
let pts = [], geo = null;
function drawField(v) {
  if (!v) return;
  const W = SV.clientWidth || 600, H = SV.clientHeight || 250;
  const m = { l: 46, r: 14, t: 16, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const X0 = Math.log10(5e3), X1 = Math.log10(2e7), Y0 = Math.log10(.005), Y1 = Math.log10(400);
  const x = t => m.l + (Math.log10(clamp(t, 5e3, 2e7)) - X0) / (X1 - X0) * iw;
  const y = r => m.t + (1 - (Math.log10(clamp(r, .005, 400)) - Y0) / (Y1 - Y0)) * ih;
  const yl = y(st.line);
  geo = { m, W, H, iw, ih, x, y };
  SV.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const T = (tx, ty, s, a, c) => `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" fill="${c || "#727E90"}" font-family="Martian Mono, monospace" font-size="9.5" text-anchor="${a || "start"}">${s}</text>`;
  let g = `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${(yl - m.t).toFixed(1)}" fill="url(#above)"/>`;
  [[.01, "0.01%"], [.1, "0.1%"], [1, "1%"], [10, "10%"], [100, "100%"]].forEach(([r, s]) => { const ty = y(r); g += `<line x1="${m.l}" x2="${W - m.r}" y1="${ty.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="#1B2330"/>` + T(m.l - 8, ty + 3, s, "end"); });
  [[1e4, "$10k"], [1e5, "$100k"], [1e6, "$1M"], [1e7, "$10M"]].forEach(([t, s]) => { const tx = x(t); g += `<line x1="${tx.toFixed(1)}" x2="${tx.toFixed(1)}" y1="${m.t}" y2="${m.t + ih}" stroke="#161D27"/>` + T(tx, H - 6, s, "middle"); });
  g += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih + .5}" y2="${m.t + ih + .5}" stroke="#2C3644"/><line x1="${m.l - .5}" x2="${m.l - .5}" y1="${m.t}" y2="${m.t + ih}" stroke="#2C3644"/>`;
  g += T(m.l + 8, m.t + 11, "Fees/TVL 24h") + T(W - m.r - 6, m.t + ih - 7, "Liquidity", "end");
  $("gS").innerHTML = g;

  // points: the wider market in grey, this window's fresh pools bright
  const fresh = new Set(v.list.map(p => p.a));
  const all = new Set(st.pools.map(p => p.a));
  const fv = Math.max(1, ...st.field.map(f => f.v)), pv = Math.max(1, ...v.list.map(p => p.v));
  const next = [];
  st.field.forEach(f => { if (!all.has(f.a)) next.push({ k: f.a, kind: "field", name: f.name ? f.name.replace("-", "/") : "Meteora pool", tvl: f.tvl, r: f.r, v: f.v, rad: 1.3 + 3 * Math.sqrt(f.v / fv) }); });
  st.pools.forEach(p => { if (!fresh.has(p.a)) next.push({ k: p.a, kind: "field", name: `${p.s}/${p.q}`, tvl: p.tvl, r: p.r[5], v: p.v, rad: 1.6 }); });
  v.list.forEach(p => next.push({ k: p.a, kind: "fresh", p, name: `${p.s}/${p.q}`, tvl: p.tvl, r: p.r[5], v: p.v, rad: 3.6 + 4.6 * Math.sqrt(p.v / pv) }));
  const gP = $("gP"), keep = new Set();
  next.forEach(d => {
    d.x = x(d.tvl); d.y = y(d.r); d.above = d.r >= st.line;
    keep.add(d.k);
    let el = gP.querySelector(`[data-k="${CSS.escape(d.k)}"]`);
    if (!el) { el = document.createElementNS(NS, "g"); el.setAttribute("class", "pt"); el.dataset.k = d.k; el.innerHTML = '<circle class="g"/><circle class="c"/>'; el.style.transform = `translate(${d.x}px,${m.t + ih}px)`; el.style.opacity = "0"; gP.appendChild(el); }
    const [cg, cc] = el.children;
    const fr = d.kind === "fresh";
    cg.setAttribute("r", fr && d.above ? (d.rad * 3.4).toFixed(1) : 0);
    cg.setAttribute("fill", "url(#glow)");
    cc.setAttribute("r", d.rad.toFixed(1));
    cc.setAttribute("fill", fr ? (d.above ? "#ACAAFF" : "#A0AABA") : (d.above ? "#8C88FF" : "#727E90"));
    cc.setAttribute("fill-opacity", fr ? (d.above ? "1" : ".85") : (d.above ? ".55" : ".32"));
    cc.setAttribute("stroke", fr ? "#0A0D12" : "none");
    cc.setAttribute("stroke-width", fr ? "1.2" : "0");
    if (fr) el.parentNode.appendChild(el);
    requestAnimationFrame(() => { el.style.transform = `translate(${d.x.toFixed(1)}px,${d.y.toFixed(1)}px)`; el.style.opacity = "1"; });
  });
  [...gP.children].forEach(el => { if (!keep.has(el.dataset.k)) el.remove(); });
  pts = next;

  // skim line, pick marker, labels
  const rl = roles(v.target);
  let t = `<line x1="${m.l}" x2="${W - m.r}" y1="${yl.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="#5B57FF" stroke-width="6" opacity=".45" filter="url(#blur)"/>`;
  t += `<line x1="${m.l}" x2="${W - m.r}" y1="${yl.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="#7C79FF" stroke-width="1.6"/>`;
  for (let tx = m.l + 6; tx < W - m.r; tx += 12) t += `<line x1="${tx}" x2="${tx}" y1="${(yl + 3).toFixed(1)}" y2="${(yl + 6).toFixed(1)}" stroke="#ACAAFF" stroke-opacity=".35"/>`;
  t += `<text x="${W - m.r - 4}" y="${(yl - 7).toFixed(1)}" fill="#ACAAFF" font-family="Martian Mono, monospace" font-size="10" text-anchor="end" paint-order="stroke" stroke="#0A0D12" stroke-width="4">Skim line ${st.line}%</text>`;
  const marked = pts.filter(d => d.kind === "fresh" && rl.has(d.k));
  marked.forEach(d => {
    const role = rl.get(d.k);
    const label = role === "lp" ? "LP active" : role === "next" ? "Next LP" : "Treasury pick";
    t += `<line x1="${d.x.toFixed(1)}" x2="${d.x.toFixed(1)}" y1="${(d.y + d.rad + 8).toFixed(1)}" y2="${m.t + ih}" stroke="#ACAAFF" stroke-opacity=".35" stroke-dasharray="2 3"/>`;
    t += `<line x1="${m.l}" x2="${(d.x - d.rad - 8).toFixed(1)}" y1="${d.y.toFixed(1)}" y2="${d.y.toFixed(1)}" stroke="#ACAAFF" stroke-opacity=".25" stroke-dasharray="2 3"/>`;
    t += `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${(d.rad + 7).toFixed(1)}" fill="none" stroke="#ACAAFF" stroke-width="1.2"/>`;
    [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(([a, b]) => { const r1 = d.rad + 4, r2 = d.rad + 10; t += `<line x1="${(d.x + a * r1).toFixed(1)}" y1="${(d.y + b * r1).toFixed(1)}" x2="${(d.x + a * r2).toFixed(1)}" y2="${(d.y + b * r2).toFixed(1)}" stroke="#ACAAFF" stroke-width="1.2"/>`; });
    const left = d.x > W - 190, lx = left ? d.x - d.rad - 14 : d.x + d.rad + 14, ly = d.y - d.rad - 12;
    t += `<text x="${lx.toFixed(1)}" y="${Math.max(m.t + 10, ly).toFixed(1)}" fill="#F1F4F6" font-family="Archivo, sans-serif" font-size="12" font-weight="700" text-anchor="${left ? "end" : "start"}" paint-order="stroke" stroke="#0A0D12" stroke-width="4">${esc(d.p.s)} <tspan fill="#ACAAFF" font-family="Martian Mono, monospace" font-size="9.5" font-weight="400">${label}, ${pct(d.r)}</tspan></text>`;
  });
  let used = marked.map(d => d.y);
  pts.filter(d => d.kind === "fresh" && d.above && !rl.has(d.k)).sort((a, b) => b.r - a.r).slice(0, 3).forEach(d => {
    if (used.some(u => Math.abs(u - d.y) < 14)) return; used.push(d.y);
    const left = d.x > W - 120;
    t += `<text x="${(left ? d.x - d.rad - 6 : d.x + d.rad + 6).toFixed(1)}" y="${(d.y + 3).toFixed(1)}" fill="#ACAAFF" font-family="Martian Mono, monospace" font-size="9.5" text-anchor="${left ? "end" : "start"}" paint-order="stroke" stroke="#0A0D12" stroke-width="4">${esc(d.p.s)}</text>`;
  });
  t += `<circle id="hlRing" r="0" fill="none" stroke="#F1F4F6" stroke-width="1.2" opacity="0"/>`;
  $("gT").innerHTML = t;
  drawHover();
}
function sweep() {
  if (!geo) return;
  const { m, ih, iw } = geo;
  $("gSw").innerHTML = `<g class="sweep" style="--sw:${iw}px"><rect x="${m.l - 40}" y="${m.t}" width="40" height="${ih}" fill="url(#trail)"/><line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${m.t + ih}" stroke="#ACAAFF" stroke-opacity=".5"/></g>`;
}
function drawHover() {
  const tip = $("tip"), ring = $("hlRing");
  document.querySelectorAll(".radar tr.hl").forEach(r => r.classList.remove("hl"));
  const d = st.hover && pts.find(p => p.k === st.hover);
  if (!d || !ring || !geo) { tip.hidden = true; if (ring) ring.setAttribute("opacity", "0"); return; }
  ring.setAttribute("cx", d.x.toFixed(1)); ring.setAttribute("cy", d.y.toFixed(1)); ring.setAttribute("r", (d.rad + 4).toFixed(1)); ring.setAttribute("opacity", "1");
  const fr = d.kind === "fresh";
  tip.innerHTML = `<b>${esc(d.name)}</b><dl><dt>Fees/TVL 24h</dt><dd>${pct(d.r)}</dd><dt>Liquidity</dt><dd>${usd(d.tvl)}</dd><dt>Volume 24h</dt><dd>${usd(d.v)}</dd></dl><span class="k">${fr ? `launched in the last ${winTxt(st.win)}, ${d.above ? "above" : "below"} the line` : "older pool, among the 200 most traded"}</span>`;
  const sx = SV.getBoundingClientRect().width / geo.W;
  tip.style.left = (d.x * sx) + "px"; tip.style.top = (d.y * sx) + "px"; tip.hidden = false;
  if (fr) { const row = document.querySelector(`.radar tr[data-a="${CSS.escape(d.k)}"]`); if (row) row.classList.add("hl"); }
}
SV.addEventListener("mousemove", e => {
  if (!geo) return;
  const b = SV.getBoundingClientRect(), s = geo.W / b.width;
  const mx = (e.clientX - b.left) * s, my = (e.clientY - b.top) * s;
  let best = null, bd = 18;
  pts.forEach(p => { const dd = Math.hypot(p.x - mx, p.y - my) - p.rad * .5 - (p.kind === "fresh" ? 4 : 0); if (dd < bd) { bd = dd; best = p; } });
  const k = best ? best.k : null;
  if (k !== st.hover) { st.hover = k; drawHover(); }
});
SV.addEventListener("mouseleave", () => { st.hover = null; drawHover(); });
SV.addEventListener("click", () => { const d = st.hover && pts.find(p => p.k === st.hover); if (d) window.open(`https://app.meteora.ag/dlmm/${encodeURIComponent(d.k)}`, "_blank", "noopener"); });
let lastView = null;
const fieldRO = new ResizeObserver(() => { if (lastView) { drawField(lastView); sweep(); } });
fieldRO.observe(SV);

/* ---------- hero numbers ---------- */
function renderHero(v) {
  $("mScan").textContent = st.scanned ? st.scanned.toLocaleString("en-US") : "–";
  $("mFresh").textContent = v.list.length;
  $("mFreshS").textContent = "last " + winTxt(st.win);
  $("mAbove").textContent = v.up.length;
  $("mAboveS").textContent = `${st.line}%+ in 24h`;
  const best = v.list.slice().sort((a, b) => b.r[1] - a.r[1])[0];
  $("mLead").textContent = best && best.r[1] > 0 ? best.s : "–";
  $("mLeadS").textContent = best && best.r[1] > 0 ? `${pct(best.r[1])} in 1h` : "no fees this hour";
  drawField(v);
}

/* ---------- radar ---------- */
const ICON = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4.5 9.5l5-5M5.5 4.5h4v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function row(p, i, role) {
  const k = risk(p), ch = change(p), [pl, hot] = pace(p);
  const f24 = pct(p.r[5]), f1 = pct(p.r[1]), vol = usd(p.v), liq = usd(p.tvl);
  const was = shown.get(p.a);
  const t = (key, val) => was && was[key] !== val ? " tk" : "";
  const tag = role === "lp" ? '<span class="tag on">LP active</span>' : role === "next" ? '<span class="tag">Next LP</span>' : role === "pick" ? '<span class="tag">Treasury pick</span>' : "";
  const out = `<tr data-a="${esc(p.a)}" class="${role === "lp" ? "tl" : role ? "tp" : ""}${st.hover === p.a ? " hl" : ""}"><td class="rk">${i + 1}</td>
<td><div class="pool">${logo(p)}<div><div class="ph"><a class="pn" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.a)}" target="_blank" rel="noopener">${esc(p.s)}</a>${verified(p)}${tag}</div>${metaHTML(p)}</div></div></td>
<td class="num f24${t("f24", f24)}">${f24}</td><td class="num f1${t("f1", f1)}">${f1}</td>
<td><span class="pace" title="Fee pace over 24h, 12h, 4h, 2h, 1h and 30m"><span class="bins${hot ? " hot" : ""}" aria-hidden="true">${bins(p)}</span><span class="pl">${pl}</span></span></td>
<td class="num v${t("vol", vol)}">${vol}</td><td class="num v${t("liq", liq)}">${liq}</td>
<td class="num v${ch !== null && ch < 0 ? " neg" : ""}">${ch === null ? "–" : (ch > 0 ? "+" : "") + ch.toFixed(1) + "%"}</td>
<td title="${esc(k.all)}"><span class="risk r${k.lvl}"><i></i>${RISK[k.lvl]}</span><span class="why">${esc(k.why)}</span></td>
<td><a class="act" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.a)}" target="_blank" rel="noopener" aria-label="Open ${esc(p.s)}/${esc(p.q)} on Meteora">${ICON}</a></td></tr>`;
  shown.set(p.a, { f24, f1, vol, liq });
  return out;
}
function renderRadar() {
  if (!st.ok) return;
  const v = view(); lastView = v;
  const { list, up, dn, target } = v;
  const rl = roles(target);
  $("up").innerHTML = up.length ? up.map((p, i) => row(p, i, rl.get(p.a))).join("")
    : `<tr class="empty"><td colspan="10">No pool launched in the last ${winTxt(st.win)} paid ${st.line}% or more over 24h. Lower the line or widen the window.</td></tr>`;
  $("cutb").innerHTML = `<tr class="cut"><td colspan="10"><div class="sl${st.cut ? " cut" : ""}"><span class="slt">Skim line <b>${st.line}%</b> fees/TVL in 24h</span><span class="sln">${up.length} above, ${dn.length} below</span></div></td></tr>`;
  st.cut = false;
  $("dn").innerHTML = dn.length ? dn.slice(0, 20).map((p, i) => row(p, i + up.length, rl.get(p.a))).join("")
    : `<tr class="empty"><td colspan="10">Nothing below the line in this window.</td></tr>`;
  $("tcount").textContent = `${list.length} pools, last ${winTxt(st.win)}`;
  $("tfoot").innerHTML = `<p>Fees/TVL is what a pool paid its liquidity providers over the window, divided by its liquidity. It is past pool data, not a return on $SKIM.</p>` +
    (st.win < 168 && list.length < 6 ? `<button type="button" id="wider">Only ${list.length} launched in the last ${winTxt(st.win)}. Show 7 days</button>` : "");
  const w = $("wider"); if (w) w.addEventListener("click", () => setVal("win", 168));
  if (st.swap) { const t = $("radarT"); t.classList.remove("swap"); void t.offsetWidth; t.classList.add("swap"); st.swap = false; }
  renderHero(v);
  renderSide(target);
  renderProc(v);
}
$("radarT").addEventListener("mouseover", e => { const tr = e.target.closest("tr[data-a]"); const k = tr ? tr.dataset.a : null; if (k !== st.hover) { st.hover = k; drawHover(); } });
$("radarT").addEventListener("mouseleave", () => { st.hover = null; drawHover(); });

/* ---------- treasury module ---------- */
const sum = (arr, f) => arr.reduce((t, x) => t + n(f(x)), 0);
const paid = () => sum(C.payouts || [], p => p.sol);
const lpActive = () => !!(C.treasury && st.tok && st.tpos.length);
const payActive = () => !!(C.treasury && (lpActive() || paid() > 0));
let sideKey = "";
function histBlock(p) {
  if (!p) return "";
  const k = risk(p);
  return `<div class="tb"><div class="row"><span class="lab">Pool history</span><span class="chip hist">past 24h, not a return</span></div><div class="duo"><div><span class="sm">Fees/TVL 24h</span><span class="big u">${pct(p.r[5])}</span></div><div><span class="sm">Risk to LP</span><span class="big r${k.lvl}">${RISK[k.lvl]}</span><span class="sm">${esc(k.why)}</span></div></div></div>`;
}
function renderSide(target) {
  const active = lpActive();
  const chip = active ? '<span class="chip live">LP active</span>' : C.treasury ? '<span class="chip">Waiting to deploy</span>' : '<span class="chip">Pre-launch</span>';
  let h = `<div class="tb tre-h row"><h2>Treasury</h2>${chip}</div>`;
  let key;
  if (active) {
    const top = st.tpos.slice().sort((a, b) => n(b.balances) - n(a.balances))[0];
    const rp = st.pools.find(p => p.a === top.poolAddress);
    key = "lp" + top.poolAddress;
    const name = `${top.tokenX}/${top.tokenY}`;
    h += `<div class="tb"><div class="row"><span class="lab">Active position</span><span class="chip live">Deployed</span></div><div class="tpool">${rp ? logo(rp) : `<span class="lg">${esc(String(top.tokenX).slice(0, 1))}</span>`}<div><span class="tn">${esc(name)}</span>${rp ? metaHTML(rp) : ""}</div></div></div>`;
    h += histBlock(rp);
    const inRange = st.tpos.every(p => !p.outOfRange);
    h += `<div class="tb"><div class="row"><span class="lab">Treasury capital</span><span class="chip live">Live</span></div><div class="dep"><span class="big">${sol(sum(st.tpos, p => p.balancesSol))}</span><span class="sm">in the LP now</span></div><dl class="kv"><dt>Fees not yet claimed</dt><dd>${sol(sum(st.tpos, p => p.unclaimedFeesSol))}</dd><dt>Range</dt><dd>${inRange ? "In range" : "Partly out of range"}</dd><dt>Paid to holders</dt><dd>${sol(paid())}</dd></dl>` +
      (target && target.a !== top.poolAddress ? `<p class="pos">Next creator fees go to ${esc(target.s)}/${esc(target.q)}.</p>` : "") + `</div>`;
  } else if (target) {
    key = (C.treasury ? "next" : "pick") + target.a;
    h += `<div class="tb"><div class="row"><span class="lab">${C.treasury ? "Next LP" : "Treasury pick"}</span><span class="chip">Planned</span></div><div class="tpool">${logo(target)}<div><span class="tn">${esc(target.s)}/${esc(target.q)}</span>${metaHTML(target)}</div></div></div>`;
    h += histBlock(target);
    h += `<div class="tb"><div class="row"><span class="lab">Treasury capital</span><span class="chip">Not deployed</span></div><div class="dep"><span class="big off">0 SOL</span><span class="sm">in the LP</span></div><p class="pos">${C.treasury ? "The treasury wallet is live with no open LP yet. The next creator fees go into this pool." : "The first LP opens at launch, in the pick above."}</p></div>`;
  } else {
    key = "none";
    h += `<div class="tb"><div class="row"><span class="lab">${C.treasury ? "Next LP" : "Treasury pick"}</span><span class="chip">Planned</span></div><div class="tpool"><div><span class="tn">Holding SOL</span></div></div><p class="pos">No fresh pool clears the ${st.line}% line without a high risk flag right now, so nothing would be deployed.</p></div>`;
    h += `<div class="tb"><div class="row"><span class="lab">Treasury capital</span><span class="chip">Not deployed</span></div><div class="dep"><span class="big off">0 SOL</span><span class="sm">in the LP</span></div></div>`;
  }
  const dyn = $("treDyn");
  dyn.innerHTML = h;
  if (key !== sideKey) { if (sideKey) { dyn.classList.remove("fade"); void dyn.offsetWidth; dyn.classList.add("fade"); } sideKey = key; }
  const pa = payActive();
  const pay = document.querySelector(".tb.pay");
  pay.classList.toggle("sched", !pa);
  $("payChip").className = "chip " + (pa ? "live" : "sched");
  $("payChip").textContent = pa ? "Active" : "Scheduled";
  $("clockk").textContent = pa ? `Next payout to holders, daily at ${hh()} Stockholm time` : `Starts after launch. Then daily at ${hh()} Stockholm time.`;
  renderFlow(target, active);
}
function renderFlow(target, active) {
  const on = { F: !!C.ca, T: !!C.treasury, L: active, P: paid() > 0 };
  const set = (id, o) => { const el = $(id); el.classList.toggle("on", o); const c = el.querySelector(".chip"); if (c) c.textContent = o ? "live" : "pending"; };
  set("nF", on.F); set("nT", on.T); set("nL", on.L); set("nP", on.P);
  $("eF").classList.toggle("on", on.F && on.T); $("eT").classList.toggle("on", on.T && on.L); $("eL").classList.toggle("on", on.L && on.P);
  $("nTd").textContent = C.treasury ? "wallet " + short(C.treasury) : "wallet published at launch";
  const top = active ? st.tpos.slice().sort((a, b) => n(b.balances) - n(a.balances))[0] : null;
  $("nLd").textContent = top ? `DLMM position in ${top.tokenX}/${top.tokenY}` : target ? `pick: ${target.s}/${target.q}` : "waiting for a pool to clear the line";
  $("flowState").textContent = on.P ? "paying holders" : on.L ? "LP deployed" : on.T ? "treasury live" : on.F ? "coin live" : "pre-launch";
}

/* ---------- treasury and payout ledgers ---------- */
function renderTreasury() {
  if (!$("tstats")) return;
  const live = st.tok, hasW = !!C.treasury;
  const dep = sum(st.tpos, p => p.balancesSol), unclaimed = sum(st.tpos, p => p.unclaimedFeesSol), claimed = sum(st.thist, p => p.totalFeeSol);
  const cell = (lab, val, cls, note) => `<div class="ls"><div class="row"><span class="lab">${lab}</span></div><span class="v ${cls}">${val}</span><span class="sm">${note}</span></div>`;
  const pre = !hasW || !live;
  $("tstats").innerHTML =
    cell("Deployed now", pre ? "—" : sol(dep), pre ? "off" : "", pre ? "opens at launch" : "treasury SOL in Meteora LP") +
    cell("Fees earned, all time", pre ? "—" : sol(claimed + unclaimed), pre ? "off" : "u", pre ? "the LP's own fees, after launch" : "claimed plus unclaimed") +
    cell("Fees not yet claimed", pre ? "—" : sol(unclaimed), pre ? "off" : "", pre ? "after launch" : "waiting in the position") +
    cell("Paid to holders", paid() > 0 ? sol(paid()) : "—", paid() > 0 ? "" : "off", paid() > 0 ? `${(C.payouts || []).length} payouts so far` : "first payout after launch");
  const head = `<div class="ledger-h"><b>Positions</b><span class="mono">source: Meteora portfolio API${hasW ? ", wallet " + esc(short(C.treasury)) : ""}</span></div>`;
  const th = `<thead><tr><th scope="col">Pool</th><th scope="col">Status</th><th scope="col">In the LP</th><th scope="col">Fees not yet claimed</th><th scope="col">Fees claimed</th><th scope="col">Profit and loss</th><th scope="col">Range</th><th scope="col"><span hidden>Open</span></th></tr></thead>`;
  let body;
  const v = lastView, tgt = v && v.target;
  if (hasW && live && st.tpos.length) {
    body = st.tpos.map(p => {
      const h = st.thist.find(x => x.poolAddress === p.poolAddress), pnl = n(p.pnlSol);
      return `<tr><td><span class="pn">${esc(p.tokenX)}/${esc(p.tokenY)}</span></td><td><span class="chip live">Deployed</span></td><td class="strong">${sol(n(p.balancesSol))}</td><td>${sol(n(p.unclaimedFeesSol))}</td><td>${h ? sol(n(h.totalFeeSol)) : "–"}</td><td class="${pnl < 0 ? "neg" : ""}">${(pnl > 0 ? "+" : "") + sol(pnl)}</td><td>${p.outOfRange ? "Out of range" : "In range"}</td><td><a class="act" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.poolAddress)}" target="_blank" rel="noopener" aria-label="Open on Meteora">${ICON}</a></td></tr>`;
    }).join("");
  } else {
    const what = hasW && live ? "No open position right now." : hasW ? "Reading the treasury from Meteora…" : "No position yet. The first LP opens at launch.";
    body = `<tr class="pend"><td>${tgt ? `${esc(tgt.s)}/${esc(tgt.q)}` : "No pick right now"}</td><td><span class="chip">Planned</span></td><td>0 SOL</td><td>–</td><td>–</td><td>–</td><td>–</td><td></td></tr><tr class="pend note"><td colspan="8">${what} This ledger fills from the treasury wallet on Meteora, nothing here is typed in by hand.</td></tr>`;
  }
  $("tbody").innerHTML = `<div class="ledger">${head}<div class="scroll2"><table class="plist">${th}<tbody>${body}</tbody></table></div></div>`;
}
function renderPayouts() {
  if (!$("pbody")) return;
  const list = (C.payouts || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const dt = s => { const [y, m, d] = String(s).split("-").map(Number); return y ? new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : esc(s); };
  const head = `<div class="ledger-h"><b>Payout log</b><span class="mono">daily at ${hh()} Stockholm, split by holdings</span></div>`;
  const th = `<thead><tr><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Sent to holders</th><th scope="col">Holders paid</th><th scope="col">Transaction</th></tr></thead>`;
  const body = list.length
    ? list.map(p => `<tr><td class="strong">${dt(p.date)}</td><td><span class="chip live">Paid</span></td><td class="strong">${sol(n(p.sol))}</td><td>${p.holders ? n(p.holders).toLocaleString("en-US") : "–"}</td><td>${p.tx ? `<a class="mono" href="https://solscan.io/tx/${encodeURIComponent(p.tx)}" target="_blank" rel="noopener">${esc(short(p.tx))}</a>` : "–"}</td></tr>`).join("")
    : `<tr class="pend"><td>Launch day, ${hh()}</td><td><span class="chip sched">Scheduled</span></td><td>–</td><td>–</td><td>–</td></tr><tr class="pend note"><td colspan="5">The first payout goes out at the first ${hh()} after launch. Each payout lands here with its amount, how many holders it reached and its transaction.</td></tr>`;
  $("pbody").innerHTML = `<div class="ledger" style="margin-top:clamp(32px,4vw,56px)">${head}<div class="scroll2"><table class="plist">${th}<tbody>${body}</tbody></table></div></div>`;
}
function renderProc(v) {
  if (!$("pScan")) return;
  $("pScan").textContent = `now: ${st.scanned.toLocaleString("en-US")} scanned, ${v.list.length} fresh`;
  $("pRank").textContent = `now: ${v.up.length} above the ${st.line}% line`;
  $("pLp").textContent = lpActive() ? "now: LP deployed" : v.target ? `now: pick is ${v.target.s}/${v.target.q}` : "now: no pool qualifies";
  $("pPay").textContent = payActive() ? `daily at ${hh()} Stockholm` : `scheduled, starts after launch`;
}

/* ---------- status, clock, controls ---------- */
function renderStatus() {
  const dots = [$("dot"), $("dot2")];
  if (!st.ok && st.fails) { dots.forEach(d => d.className = "dot off"); $("upd").textContent = "Reconnecting"; $("intelupd").textContent = "Meteora isn't answering, retrying"; return; }
  if (!st.ok) return;
  const s = Math.round((Date.now() - st.at) / 1000);
  dots.forEach(d => d.className = st.fails ? "dot off" : "dot");
  $("upd").textContent = st.fails ? `Last data ${s}s ago` : s < 2 ? "Live, just now" : `Live, ${s}s ago`;
  $("intelupd").textContent = st.fails ? "Missed a refresh, retrying" : "Updated " + hms(new Date(st.at));
}
function tick() {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = t => +(f.find(x => x.type === t) || { value: 0 }).value;
  const hr = clamp(Math.round(n(C.payoutHour)), 0, 23);
  let s = hr * 3600 - (g("hour") * 3600 + g("minute") * 60 + g("second"));
  if (s <= 0) s += 86400;
  const z = v => String(v).padStart(2, "0");
  $("clock").textContent = `${z(Math.floor(s / 3600))}:${z(Math.floor(s % 3600 / 60))}:${z(s % 60)}`;
  renderStatus();
}
const segs = {};
function placeInd(el) {
  const b = el.querySelector("button[aria-pressed=true]"), ind = el.querySelector(".ind");
  if (!b || !ind) return;
  ind.style.width = b.offsetWidth + "px"; ind.style.transform = `translateX(${b.offsetLeft}px)`;
}
function setVal(key, val) {
  if (st[key] === val) return;
  st[key] = val;
  if (segs[key]) segs[key](val);
  try { localStorage.setItem("skim:" + key, String(val)); } catch (err) {}
  if (key === "line") st.cut = true;
  st.swap = true;
  renderRadar(); renderTreasury();
}
function seg(id, key, num) {
  const el = $(id);
  const mark = v => { el.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === String(v)))); placeInd(el); };
  segs[key] = mark; mark(st[key]);
  el.addEventListener("click", e => { const b = e.target.closest("button"); if (b) setVal(key, num ? +b.dataset.v : b.dataset.v); });
}
function restore() {
  try {
    const w = +localStorage.getItem("skim:win"); if ([48, 72, 168].includes(w)) st.win = w;
    const r = localStorage.getItem("skim:rank"); if (r === "1h" || r === "24h") st.rank = r;
    const l = +localStorage.getItem("skim:line"); if ([5, 10, 25].includes(l)) st.line = l;
  } catch (e) {}
  if (![5, 10, 25].includes(st.line)) {
    const b = document.createElement("button"); b.dataset.v = String(st.line); b.textContent = st.line + "%";
    $("line").insertBefore(b, $("line").querySelector(".ind"));
  }
}
function setupStatic() {
  const buy = $("buy");
  if (C.ca && $("ca")) {
    buy.href = "https://pump.fun/coin/" + encodeURIComponent(C.ca);
    $("ca").hidden = false; $("cav").textContent = C.ca;
    $("cacopy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(C.ca); $("cacopy").textContent = "Copied"; }
      catch (e) { $("cacopy").textContent = "Select and copy"; }
      setTimeout(() => { $("cacopy").textContent = "Copy CA"; }, 1600);
    });
  } else { buy.href = "https://pump.fun"; }
  const links = [];
  if (C.x) links.push(`<a href="${esc(C.x)}" target="_blank" rel="noopener">X</a>`);
  if (C.telegram) links.push(`<a href="${esc(C.telegram)}" target="_blank" rel="noopener">Telegram</a>`);
  if (C.ca) links.push(`<a href="https://pump.fun/coin/${encodeURIComponent(C.ca)}" target="_blank" rel="noopener">pump.fun</a>`);
  if (C.treasury) links.push(`<a href="https://solscan.io/account/${encodeURIComponent(C.treasury)}" target="_blank" rel="noopener">Treasury wallet</a>`);
  links.push(`<a href="https://app.meteora.ag" target="_blank" rel="noopener">Meteora</a>`);
  if ($("links")) $("links").innerHTML = links.join("");
  const navs = [...document.querySelectorAll(".nav a")];
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) navs.forEach(a => a.classList.toggle("on", a.dataset.s === e.target.id)); }), { rootMargin: "-40% 0px -55% 0px" });
  ["radar", "treasury", "payouts", "how"].forEach(id => { const el = $(id); if (el) io.observe(el); });
  const rs = () => ["win", "rank", "line"].forEach(id => placeInd($(id)));
  window.addEventListener("resize", rs);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(rs);
}

/* ---------- loop ---------- */
let busy = false;
async function refresh() {
  if (busy) return; busy = true;
  const f = $("scanfill"); f.classList.remove("run"); void f.offsetWidth; f.classList.add("run");
  const first = !st.ok;
  try { await Promise.all([loadPools(), loadField().catch(() => {})]); if (first) renderRadar(); }
  catch (e) { st.fails++; }
  await Promise.all([loadChanges().catch(() => {}), loadIcons().catch(() => {}), loadTreasury().catch(() => {})]);
  renderRadar(); renderTreasury(); renderStatus(); sweep();
  busy = false;
}

restore();
seg("win", "win", true); seg("rank", "rank", false); seg("line", "line", true);
setupStatic(); renderTreasury(); renderPayouts(); tick();
setInterval(tick, 1000);
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - st.at > 15000) refresh(); });
})();
