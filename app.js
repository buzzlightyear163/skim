(() => {
"use strict";
const C = Object.assign({ca:"",treasury:"",x:"",telegram:"",payoutHour:21,skimLine:10,payouts:[]}, window.SKIM_CONFIG || {});
const API = "https://dlmm.datapi.meteora.ag";
const WK = ["30m","1h","2h","4h","12h","24h"];
const WH = [.5,1,2,4,12,24];
const MAX_AGE_H = 168;
const SKIP = new Set(["SOL","WSOL","USDC","USDT","USD1","PYUSD","USDS","USDG","EURC","cbBTC","WBTC","zBTC","tBTC","XAUt0","JitoSOL","mSOL","bSOL","JupSOL","jupSOL","INF","dSOL","hSOL","ETH","WETH","JLP"]);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const n = v => { const x = +v; return Number.isFinite(x) ? x : 0; };

const st = { win:72, rank:"24h", line:+C.skimLine || 10, pools:[], scanned:0, at:0, ok:false, fails:0, lastUp:null, tpos:[], thist:[], tok:false };
const chg = new Map();

/* ---------- formatting ---------- */
const usd = v => v >= 1e6 ? "$" + (v/1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + (v/1e3).toFixed(v >= 1e5 ? 0 : 1) + "k" : "$" + Math.round(v);
const pct = v => v >= 100 ? v.toFixed(0) + "%" : v >= 10 ? v.toFixed(1) + "%" : v.toFixed(2) + "%";
const sol = v => (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(Math.abs(v) >= 1 ? 2 : 3)) + " SOL";
const short = a => a.length > 12 ? a.slice(0,4) + "…" + a.slice(-4) : a;
const winTxt = h => h === 168 ? "7 days" : h === 72 ? "3 days" : "48 hours";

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
  return {
    s: base.symbol || "?", q: quote.symbol || "?", lp: x.launchpad || "", a: x.address, c: n(x.created_at),
    tvl: n(x.tvl), v: n(x.volume && x.volume["24h"]), r: WK.map(k => n(x.fee_tvl_ratio && x.fee_tvl_ratio[k])),
    h: n(base.holders), fz: base.freeze_authority_disabled !== false, inv: xs
  };
}
async function loadPools() {
  const q = encodeURIComponent("tvl>5000 && is_blacklisted=false");
  const now = Date.now();
  const count = getJSON(`${API}/pools?page=1&page_size=1&filter_by=${encodeURIComponent("tvl>5000")}`).catch(() => null);
  let raw = [];
  for (let page = 1; page <= 3; page++) {
    const d = await getJSON(`${API}/pools?page=${page}&page_size=100&sort_by=pool_created_at:desc&filter_by=${q}`);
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
function paceTxt(p) { const rt = rates(p); if (!rt[5]) return "no fees yet"; const x = rt[1] / rt[5]; return x >= 1.15 ? "heating up" : x <= .5 ? "cooling off" : "steady"; }
const heating = p => { const rt = rates(p); return p.r[5] >= 1 && rt[1] >= rt[5] * 1.5; };
function bins(p) {
  const rt = rates(p).slice().reverse(); const m = Math.max(...rt) || 1;
  return rt.map((v, i) => `<i class="${i === rt.length - 1 ? "now" : ""}" style="height:${Math.max(6, v / m * 100).toFixed(0)}%"></i>`).join("");
}
const src = p => p.lp === "pump.fun" ? "pump.fun" : p.lp === "met-dbc" ? "Meteora DBC" : p.lp === "letsbonk.fun" ? "letsbonk" : p.lp === "raydium-launchlab" ? "LaunchLab" : p.lp ? p.lp : "other";
const ageTxt = h => h < 1 ? "new" : h < 24 ? Math.round(h) + "h old" : Math.round(h / 24) + "d old";
function view() {
  const list = st.pools.filter(p => ageH(p) <= st.win).sort((a, b) => st.rank === "1h" ? b.r[1] - a.r[1] : b.r[5] - a.r[5]);
  const up = list.filter(p => p.r[5] >= st.line), dn = list.filter(p => p.r[5] < st.line);
  const target = list.filter(p => p.r[5] >= st.line && risk(p).lvl < 2).sort((a, b) => b.r[5] - a.r[5])[0] || null;
  return { list, up, dn, target };
}

/* ---------- radar ---------- */
const lpPools = () => new Set(st.tpos.map(p => p.poolAddress));
function row(p, i, mark, fresh) {
  const k = risk(p), ch = change(p);
  const tags = (mark.has(p.a) ? `<span class="tag">${lpPools().size ? "Treasury" : "Treasury pick"}</span>` : "") + (heating(p) ? '<span class="tag hot">Heating</span>' : "");
  return `<tr${fresh ? ' class="flash"' : ""}><td class="rk num">${i + 1}</td>
<td><div class="pool"><span class="t"><span class="tk">${esc(p.s)}</span>${tags}</span><span class="sub">${esc(p.s)}-${esc(p.q)}, ${esc(src(p))}, ${ageTxt(ageH(p))}</span></div></td>
<td class="num pay">${pct(p.r[1])}</td><td class="num pay">${pct(p.r[5])}</td>
<td><span class="bins" aria-hidden="true">${bins(p)}</span><span class="pace">${paceTxt(p)}</span></td>
<td class="num">${usd(p.v)}</td><td class="num">${usd(p.tvl)}</td>
<td class="num${ch !== null && ch < 0 ? " neg" : ""}">${ch === null ? "–" : (ch > 0 ? "+" : "") + ch.toFixed(1) + "%"}</td>
<td title="${esc(k.all)}"><span class="risk r${k.lvl}">${["Low","Medium","High"][k.lvl]}</span><span class="why">${esc(k.why)}</span></td>
<td><a class="go" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.a)}" target="_blank" rel="noopener" aria-label="Open ${esc(p.s)} pool on Meteora">Open pool</a></td></tr>`;
}
function renderRadar() {
  if (!st.ok) return;
  const { list, up, dn, target } = view();
  const inLP = lpPools();
  const mark = inLP.size ? inLP : new Set(target ? [target.a] : []);
  const upSet = new Set(up.map(p => p.a));
  const fresh = a => st.lastUp && !st.lastUp.has(a);
  $("up").innerHTML = up.length ? up.map((p, i) => row(p, i, mark, fresh(p.a))).join("")
    : `<tr class="empty"><td colspan="10">No fresh pool pays ${st.line}% a day right now. Lower the skim line or widen the window.</td></tr>`;
  $("cutb").innerHTML = `<tr class="cut"><td colspan="10"><div class="skim">Skim line: ${st.line}% a day. Everything below pays less.</div></td></tr>`;
  $("dn").innerHTML = dn.length ? dn.slice(0, 15).map((p, i) => row(p, i + up.length, mark, false)).join("")
    : `<tr class="empty"><td colspan="10">Nothing below the line in this window.</td></tr>`;
  st.lastUp = upSet;
  const best = list.slice().sort((a, b) => b.r[1] - a.r[1])[0];
  $("scan").innerHTML = `Scanned <b>${st.scanned.toLocaleString("en-US")}</b> Meteora pools holding over $5k. <b>${list.length}</b> launched in the last ${winTxt(st.win)}, and <b class="u">${up.length}</b> pay more than ${st.line}% a day.` +
    (best && best.r[1] > 0 ? ` Fastest this hour: <b>${esc(best.s)}</b> at ${pct(best.r[1])}.` : "");
  renderRail(target);
}

/* ---------- treasury ---------- */
const sum = (arr, f) => arr.reduce((t, x) => t + n(f(x)), 0);
const paid = () => sum(C.payouts || [], p => p.sol);
function renderRail(target) {
  const kv = $("railkv"), addr = $("railaddr");
  const tgtTxt = target ? `${target.s}-${target.q}` : "Holding SOL";
  const tgtWhy = target ? `Pays ${pct(target.r[5])} today, ${["low","medium"][risk(target).lvl]} risk` : "No pool clears the line without high risk right now";
  if (C.treasury && st.tok && st.tpos.length) {
    const top = st.tpos.slice().sort((a, b) => n(b.balances) - n(a.balances))[0];
    $("tgt").textContent = `${top.tokenX}-${top.tokenY}`;
    $("tgtwhy").textContent = target ? `Next creator fees go to ${tgtTxt}` : tgtWhy;
    const inRange = st.tpos.every(p => !p.outOfRange);
    kv.innerHTML = `<dt>In the LP now</dt><dd>${sol(sum(st.tpos, p => p.balancesSol))}</dd><dt>Fees not yet claimed</dt><dd>${sol(sum(st.tpos, p => p.unclaimedFeesSol))}</dd><dt>In range</dt><dd>${inRange ? "Yes" : "Partly out"}</dd><dt>Paid to holders so far</dt><dd>${sol(paid())}</dd>`;
  } else {
    $("tgt").textContent = tgtTxt;
    $("tgtwhy").textContent = tgtWhy;
    kv.innerHTML = C.treasury
      ? `<dt>Status</dt><dd>Opening first LP</dd><dt>Paid to holders so far</dt><dd>${sol(paid())}</dd>`
      : `<dt>Status</dt><dd>Opens at launch</dd>`;
  }
  addr.innerHTML = C.treasury
    ? `Treasury wallet: <a href="https://solscan.io/account/${encodeURIComponent(C.treasury)}" target="_blank" rel="noopener">${esc(short(C.treasury))}</a>`
    : "The treasury wallet is published at launch.";
}
function renderTreasury() {
  const hasW = !!C.treasury;
  const live = sum(st.tpos, p => p.balancesSol), unclaimed = sum(st.tpos, p => p.unclaimedFeesSol);
  const claimed = sum(st.thist, p => p.totalFeeSol);
  const d = v => hasW && st.tok ? sol(v) : "–";
  $("tstats").innerHTML =
    `<div class="stat"><span class="k">In the LP now</span><span class="v">${d(live)}</span></div>` +
    `<div class="stat"><span class="k">Fees earned, all time</span><span class="v u">${d(claimed + unclaimed)}</span></div>` +
    `<div class="stat"><span class="k">Fees not yet claimed</span><span class="v">${d(unclaimed)}</span></div>` +
    `<div class="stat"><span class="k">Paid to holders</span><span class="v">${sol(paid())}</span></div>`;
  let html = "";
  if (!hasW) {
    html = `<div class="state"><b>The treasury goes live at launch.</b> On day one the first LP opens in the best pool the radar shows, and this section starts reading it straight from Meteora.</div>`;
  } else if (!st.tok) {
    html = `<div class="state">Reading the treasury from Meteora…</div>`;
  } else if (!st.tpos.length) {
    html = `<div class="state"><b>No open LP right now.</b> The treasury is waiting to put creator fees into the next pool the radar picks.</div>`;
  } else {
    html = `<div class="scroll" style="margin-top:18px"><table class="plist"><thead><tr><th scope="col">Pool</th><th scope="col">In the LP</th><th scope="col">Fees not yet claimed</th><th scope="col">Fees claimed</th><th scope="col">Profit and loss</th><th scope="col">Range</th><th scope="col"><span hidden>Open</span></th></tr></thead><tbody>` +
      st.tpos.map(p => {
        const h = st.thist.find(x => x.poolAddress === p.poolAddress);
        const pnl = n(p.pnlSol);
        return `<tr><td><span class="tk">${esc(p.tokenX)}-${esc(p.tokenY)}</span></td><td class="num">${sol(n(p.balancesSol))}</td><td class="num">${sol(n(p.unclaimedFeesSol))}</td><td class="num">${h ? sol(n(h.totalFeeSol)) : "–"}</td><td class="num${pnl < 0 ? " neg" : ""}">${(pnl > 0 ? "+" : "") + sol(pnl)}</td><td>${p.outOfRange ? "Out of range" : "In range"}</td><td><a class="go" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.poolAddress)}" target="_blank" rel="noopener">Open pool</a></td></tr>`;
      }).join("") + `</tbody></table></div>`;
  }
  $("tbody").innerHTML = html;
}
function renderPayouts() {
  const list = (C.payouts || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!list.length) {
    $("pbody").innerHTML = `<div class="state"><b>The first payout lands within 24 hours of launch.</b> Each one shows up here with the amount, how many holders it reached and its transaction.</div>`;
    return;
  }
  const dt = s => { const [y, m, d] = String(s).split("-").map(Number); return y ? new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : esc(s); };
  $("pbody").innerHTML = `<div class="scroll" style="margin-top:28px"><table class="plist"><thead><tr><th scope="col">Date</th><th scope="col">Sent to holders</th><th scope="col">Holders paid</th><th scope="col">Transaction</th></tr></thead><tbody>` +
    list.map(p => `<tr><td>${dt(p.date)}</td><td class="num">${sol(n(p.sol))}</td><td class="num">${p.holders ? n(p.holders).toLocaleString("en-US") : "–"}</td><td>${p.tx ? `<a class="mono" href="https://solscan.io/tx/${encodeURIComponent(p.tx)}" target="_blank" rel="noopener">${esc(short(p.tx))}</a>` : "–"}</td></tr>`).join("") +
    `</tbody></table></div>`;
}

/* ---------- status, clock, controls ---------- */
function renderStatus() {
  const dot = $("dot"), upd = $("upd"), note = $("note");
  if (!st.ok && st.fails) { dot.className = "dot off"; upd.textContent = "Meteora isn't answering"; note.textContent = "Can't reach Meteora right now. Retrying every 15 seconds."; note.className = "note warn"; return; }
  if (!st.ok) return;
  const s = Math.round((Date.now() - st.at) / 1000);
  if (st.fails) { dot.className = "dot off"; upd.textContent = `Last update ${s}s ago`; note.textContent = "Meteora missed the last refresh. Showing the latest data and retrying."; note.className = "note warn"; }
  else { dot.className = "dot"; upd.textContent = s < 2 ? "Live, just updated" : `Live, updated ${s}s ago`; note.textContent = "Refreshes every 15 seconds from Meteora."; note.className = "note"; }
}
function tick() {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = t => +(f.find(x => x.type === t) || { value: 0 }).value;
  const hr = Math.min(Math.max(Math.round(n(C.payoutHour)), 0), 23);
  let s = hr * 3600 - (g("hour") * 3600 + g("minute") * 60 + g("second"));
  if (s <= 0) s += 86400;
  const z = v => String(v).padStart(2, "0");
  $("clock").textContent = `${z(Math.floor(s / 3600))}:${z(Math.floor(s % 3600 / 60))}:${z(s % 60)}`;
  renderStatus();
}
function seg(id, key, num) {
  const el = $(id);
  const set = v => el.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === String(v))));
  set(st[key]);
  el.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    st[key] = num ? +b.dataset.v : b.dataset.v; set(st[key]);
    try { localStorage.setItem("skim:" + key, String(st[key])); } catch (err) {}
    st.lastUp = null; renderRadar();
  });
}
function restore() {
  try {
    const w = +localStorage.getItem("skim:win"); if ([48, 72, 168].includes(w)) st.win = w;
    const r = localStorage.getItem("skim:rank"); if (r === "1h" || r === "24h") st.rank = r;
    const l = +localStorage.getItem("skim:line"); if ([5, 10, 25].includes(l)) st.line = l;
  } catch (e) {}
  if (![5, 10, 25].includes(st.line)) {
    const b = document.createElement("button"); b.dataset.v = String(st.line); b.textContent = st.line + "%";
    $("line").appendChild(b);
  }
}
function setupStatic() {
  const buy = $("buy");
  if (C.ca) {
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
  $("links").innerHTML = links.join("");
  $("clockk").textContent = `Every day at ${String(Math.round(n(C.payoutHour))).padStart(2, "0")}:00 Stockholm time`;
}

/* ---------- loop ---------- */
let busy = false;
async function refresh() {
  if (busy) return; busy = true;
  try { await loadPools(); renderRadar(); }
  catch (e) { st.fails++; }
  try { await loadChanges(); renderRadar(); } catch (e) {}
  try { await loadTreasury(); } catch (e) {}
  renderTreasury(); renderRadar(); renderStatus();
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
