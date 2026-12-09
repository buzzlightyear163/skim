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

const st = { win:168, rank:"24h", line:+C.skimLine || 10, pools:[], scanned:0, at:0, ok:false, fails:0, tpos:[], thist:[], tok:false, cut:true, swap:false };
const chg = new Map();
const shown = new Map();

/* ---------- formatting ---------- */
const usd = v => v >= 1e6 ? "$" + (v/1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + (v/1e3).toFixed(v >= 1e5 ? 0 : 1) + "k" : "$" + Math.round(v);
const pct = v => v >= 100 ? v.toFixed(0) + "%" : v >= 10 ? v.toFixed(1) + "%" : v.toFixed(2) + "%";
const sol = v => (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(Math.abs(v) >= 1 ? 2 : 3)) + " SOL";
const short = a => a.length > 12 ? a.slice(0,4) + "…" + a.slice(-4) : a;
const winTxt = h => h === 168 ? "7 days" : h === 72 ? "3 days" : "48 hours";
const hms = d => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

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
const RISK = ["Low","Medium","High"];
function pace(p) { const rt = rates(p); if (!rt[5]) return ["No fees", false]; const x = rt[1] / rt[5]; return x >= 1.15 ? ["Heating", true] : x <= .5 ? ["Cooling", false] : ["Steady", false]; }
function bins(p) {
  const rt = rates(p).slice().reverse(); const m = Math.max(...rt) || 1;
  return rt.map((v, i) => `<i class="${i === rt.length - 1 ? "now" : ""}" style="height:${Math.max(2, Math.round(v / m * 18))}px"></i>`).join("");
}
const src = p => p.lp === "pump.fun" ? "pump.fun" : p.lp === "met-dbc" ? "Meteora DBC" : p.lp === "letsbonk.fun" ? "letsbonk" : p.lp === "raydium-launchlab" ? "LaunchLab" : p.lp ? p.lp : "other";
const ageTxt = h => h < 1 ? "new" : h < 24 ? Math.round(h) + "h" : Math.round(h / 24) + "d";
const metaHTML = p => `<div class="meta"><span>${esc(p.q)} pair</span><span>${esc(src(p))}</span><span>${ageTxt(ageH(p))} old</span></div>`;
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

/* ---------- hero ---------- */
function renderHero(v) {
  $("mScan").textContent = st.scanned ? st.scanned.toLocaleString("en-US") : "–";
  $("mFresh").textContent = v.list.length;
  $("mFreshS").textContent = "last " + winTxt(st.win);
  $("mAbove").textContent = v.up.length;
  $("mAboveS").textContent = `${st.line}%+ in 24h`;
  const best = v.list.slice().sort((a, b) => b.r[1] - a.r[1])[0];
  $("mLead").textContent = best && best.r[1] > 0 ? best.s : "–";
  $("mLeadS").textContent = best && best.r[1] > 0 ? `${pct(best.r[1])} in 1h` : "no fees this hour";
  drawDist(v.list);
}
let distList = [];
function drawDist(list) {
  distList = list;
  const s = $("dist"); const W = s.clientWidth || 420, H = 64;
  const lo = -1, hi = Math.log10(300), pad = 6;
  const x = v => pad + (Math.log10(Math.min(Math.max(v, .1), 300)) - lo) / (hi - lo) * (W - pad * 2);
  const xl = x(st.line);
  let g = `<rect x="${xl.toFixed(1)}" y="10" width="${(W - pad - xl).toFixed(1)}" height="30" fill="rgba(91,87,255,.07)"/>`;
  g += `<line x1="${pad}" x2="${W - pad}" y1="40.5" y2="40.5" stroke="#242C38"/>`;
  [.1, 1, 10, 100].forEach(t => {
    const tx = x(t);
    g += `<line x1="${tx.toFixed(1)}" x2="${tx.toFixed(1)}" y1="40" y2="44" stroke="#3a4352"/><text x="${tx.toFixed(1)}" y="57" fill="#5D6878" font-family="Martian Mono, monospace" font-size="9.5" text-anchor="${t === .1 ? "start" : "middle"}">${t < 1 ? "0.1%" : t + "%"}</text>`;
  });
  list.slice().sort((a, b) => a.r[5] - b.r[5]).forEach(p => {
    const px = x(p.r[5]).toFixed(1), above = p.r[5] >= st.line;
    g += `<line x1="${px}" x2="${px}" y1="${above ? 14 : 20}" y2="40" stroke="${above ? "#A9A7FF" : "#5D6878"}" stroke-width="2"><title>${esc(p.s)}/${esc(p.q)}: ${pct(p.r[5])} in 24h</title></line>`;
  });
  g += `<line x1="${xl.toFixed(1)}" x2="${xl.toFixed(1)}" y1="4" y2="46" stroke="#5B57FF" stroke-width="2"/>`;
  const right = xl > W - 120;
  g += `<text x="${(right ? xl - 7 : xl + 7).toFixed(1)}" y="9" fill="#A9A7FF" font-family="Martian Mono, monospace" font-size="9.5" text-anchor="${right ? "end" : "start"}">skim line ${st.line}%</text>`;
  s.setAttribute("viewBox", `0 0 ${W} ${H}`);
  s.innerHTML = g;
}
const distRO = new ResizeObserver(() => drawDist(distList));
distRO.observe($("dist"));

/* ---------- radar ---------- */
const ICON = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4.5 9.5l5-5M5.5 4.5h4v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function row(p, i, role) {
  const k = risk(p), ch = change(p), [pl, hot] = pace(p);
  const f24 = pct(p.r[5]), f1 = pct(p.r[1]), vol = usd(p.v), liq = usd(p.tvl);
  const was = shown.get(p.a);
  const t = key => was && was[key] !== { f24, f1, vol, liq }[key] ? " tk" : "";
  const out = `<tr class="${role === "lp" ? "tl" : role ? "tp" : ""}"><td class="rk">${i + 1}</td>
<td><div class="ph"><a class="pn" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.a)}" target="_blank" rel="noopener">${esc(p.s)}</a>${role === "lp" ? '<span class="tag on">LP active</span>' : role === "next" ? '<span class="tag">Next LP</span>' : role === "pick" ? '<span class="tag">Treasury pick</span>' : ""}</div>${metaHTML(p)}</td>
<td class="num f24${t("f24")}">${f24}</td><td class="num f1${t("f1")}">${f1}</td>
<td><span class="pace"><span class="bins${hot ? " hot" : ""}" aria-hidden="true">${bins(p)}</span><span class="pl">${pl}</span></span></td>
<td class="num v${t("vol")}">${vol}</td><td class="num v${t("liq")}">${liq}</td>
<td class="num v${ch !== null && ch < 0 ? " neg" : ""}">${ch === null ? "–" : (ch > 0 ? "+" : "") + ch.toFixed(1) + "%"}</td>
<td title="${esc(k.all)}"><span class="risk r${k.lvl}"><i></i>${RISK[k.lvl]}</span><span class="why">${esc(k.why)}</span></td>
<td><a class="act" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.a)}" target="_blank" rel="noopener" aria-label="Open ${esc(p.s)}/${esc(p.q)} on Meteora">${ICON}</a></td></tr>`;
  shown.set(p.a, { f24, f1, vol, liq });
  return out;
}
function renderRadar() {
  if (!st.ok) return;
  const v = view();
  const { list, up, dn, target } = v;
  const rl = roles(target);
  $("up").innerHTML = up.length ? up.map((p, i) => row(p, i, rl.get(p.a))).join("")
    : `<tr class="empty"><td colspan="10">No pool launched in the last ${winTxt(st.win)} paid ${st.line}% or more over 24h. Lower the line or widen the window.</td></tr>`;
  $("cutb").innerHTML = `<tr class="cut"><td colspan="10"><div class="sl${st.cut ? " cut" : ""}"><span class="slt">Skim line <b>${st.line}%</b> fees/TVL in 24h</span><span class="sln">${up.length} above, ${dn.length} below</span></div></td></tr>`;
  st.cut = false;
  $("dn").innerHTML = dn.length ? dn.slice(0, 20).map((p, i) => row(p, i + up.length, rl.get(p.a))).join("")
    : `<tr class="empty"><td colspan="10">Nothing below the line in this window.</td></tr>`;
  $("tcount").textContent = `${list.length} pools, last ${winTxt(st.win)}`;
  const foot = `<p>Fees/TVL is what a pool paid its liquidity providers over the window, divided by its liquidity. It is past pool data, not a return on $SKIM.</p>`;
  $("tfoot").innerHTML = foot + (st.win < 168 && list.length < 6 ? `<button type="button" id="wider">Only ${list.length} launched in the last ${winTxt(st.win)}. Show 7 days</button>` : "");
  const w = $("wider"); if (w) w.addEventListener("click", () => setVal("win", 168));
  if (st.swap) { const t = $("radarT"); t.classList.remove("swap"); void t.offsetWidth; t.classList.add("swap"); st.swap = false; }
  renderHero(v);
  renderSide(target);
}

/* ---------- treasury module ---------- */
const sum = (arr, f) => arr.reduce((t, x) => t + n(f(x)), 0);
const paid = () => sum(C.payouts || [], p => p.sol);
function duo(p) {
  if (!p) return "";
  const k = risk(p);
  return `<div class="tb duo"><div><span class="lab">Fees/TVL 24h</span><span class="big u">${pct(p.r[5])}</span><span class="sm">the pool's last 24h</span></div><div><span class="lab">Risk to LP</span><span class="big r${k.lvl}">${RISK[k.lvl]}</span><span class="sm">${esc(k.why)}</span></div></div>`;
}
function renderSide(target) {
  const active = !!(C.treasury && st.tok && st.tpos.length);
  const chip = active ? '<span class="st live">LP active</span>' : C.treasury ? '<span class="st">Waiting to deploy</span>' : '<span class="st">Pre-launch</span>';
  let h = `<div class="tb tre-h"><h2>Treasury</h2>${chip}</div>`;
  if (active) {
    const top = st.tpos.slice().sort((a, b) => n(b.balances) - n(a.balances))[0];
    const rp = st.pools.find(p => p.a === top.poolAddress);
    h += `<div class="tb"><span class="lab">Active position</span><span class="tn">${esc(top.tokenX)}/${esc(top.tokenY)}</span>${rp ? metaHTML(rp) : ""}</div>`;
    h += duo(rp);
    const inRange = st.tpos.every(p => !p.outOfRange);
    h += `<div class="tb"><span class="lab">Position</span><dl class="kv"><dt>In the LP</dt><dd>${sol(sum(st.tpos, p => p.balancesSol))}</dd><dt>Fees not yet claimed</dt><dd>${sol(sum(st.tpos, p => p.unclaimedFeesSol))}</dd><dt>Range</dt><dd>${inRange ? "In range" : "Partly out of range"}</dd><dt>Paid to holders</dt><dd>${sol(paid())}</dd></dl>` +
      (target && target.a !== top.poolAddress ? `<p class="pos">Next creator fees go to ${esc(target.s)}/${esc(target.q)}.</p>` : "") + `</div>`;
  } else if (target) {
    h += `<div class="tb"><span class="lab">${C.treasury ? "Next LP" : "Treasury pick"}</span><span class="tn">${esc(target.s)}/${esc(target.q)}</span>${metaHTML(target)}</div>`;
    h += duo(target);
    h += `<div class="tb"><span class="lab">Position</span><p class="pos">${C.treasury ? "The treasury wallet is live with no open LP yet. The next creator fees go into this pool." : "No liquidity deployed yet. The first LP opens at launch, in the pick shown here."}</p></div>`;
  } else {
    h += `<div class="tb"><span class="lab">${C.treasury ? "Next LP" : "Treasury pick"}</span><span class="tn">Holding SOL</span></div>`;
    h += `<div class="tb"><span class="lab">Position</span><p class="pos">No fresh pool clears the ${st.line}% line without a high risk flag right now, so nothing would be deployed.</p></div>`;
  }
  $("treDyn").innerHTML = h;
  const fl = (id, txt, on) => { const li = $(id); li.querySelector(".mono").textContent = txt; li.classList.toggle("fa", on); };
  fl("flowT", C.treasury ? "wallet " + short(C.treasury) : "wallet published at launch", !!C.treasury);
  const top = active ? st.tpos.slice().sort((a, b) => n(b.balances) - n(a.balances))[0] : null;
  fl("flowL", top ? `DLMM position in ${top.tokenX}/${top.tokenY}` : target ? `${C.treasury ? "next" : "pick"}: ${target.s}/${target.q}` : "waiting for a pool to clear the line", active);
  $("flowP").parentElement.classList.toggle("fa", paid() > 0);
}

/* ---------- treasury and payout sections ---------- */
function renderTreasury() {
  if (!$("tstats")) return;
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
  if (!hasW) html = `<div class="state"><b>The treasury goes live at launch.</b> On day one the first LP opens in the pool the radar picks, and this section starts reading it straight from Meteora.</div>`;
  else if (!st.tok) html = `<div class="state">Reading the treasury from Meteora…</div>`;
  else if (!st.tpos.length) html = `<div class="state"><b>No open LP right now.</b> The treasury is waiting to put creator fees into the next pool the radar picks.</div>`;
  else html = `<div class="ledger scroll"><table class="plist"><thead><tr><th scope="col">Pool</th><th scope="col">In the LP</th><th scope="col">Fees not yet claimed</th><th scope="col">Fees claimed</th><th scope="col">Profit and loss</th><th scope="col">Range</th><th scope="col"><span hidden>Open</span></th></tr></thead><tbody>` +
    st.tpos.map(p => {
      const h = st.thist.find(x => x.poolAddress === p.poolAddress), pnl = n(p.pnlSol);
      return `<tr><td><span class="pn">${esc(p.tokenX)}/${esc(p.tokenY)}</span></td><td class="num">${sol(n(p.balancesSol))}</td><td class="num">${sol(n(p.unclaimedFeesSol))}</td><td class="num">${h ? sol(n(h.totalFeeSol)) : "–"}</td><td class="num${pnl < 0 ? " neg" : ""}">${(pnl > 0 ? "+" : "") + sol(pnl)}</td><td>${p.outOfRange ? "Out of range" : "In range"}</td><td><a class="act" href="https://app.meteora.ag/dlmm/${encodeURIComponent(p.poolAddress)}" target="_blank" rel="noopener" aria-label="Open on Meteora">${ICON}</a></td></tr>`;
    }).join("") + `</tbody></table></div>`;
  $("tbody").innerHTML = html;
}
function renderPayouts() {
  if (!$("pbody")) return;
  const list = (C.payouts || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!list.length) { $("pbody").innerHTML = `<div class="state"><b>The first payout lands within 24 hours of launch.</b> Each one shows up here with the amount, how many holders it reached and its transaction.</div>`; return; }
  const dt = s => { const [y, m, d] = String(s).split("-").map(Number); return y ? new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : esc(s); };
  $("pbody").innerHTML = `<div class="ledger scroll"><table class="plist"><thead><tr><th scope="col">Date</th><th scope="col">Sent to holders</th><th scope="col">Holders paid</th><th scope="col">Transaction</th></tr></thead><tbody>` +
    list.map(p => `<tr><td>${dt(p.date)}</td><td class="num">${sol(n(p.sol))}</td><td class="num">${p.holders ? n(p.holders).toLocaleString("en-US") : "–"}</td><td>${p.tx ? `<a class="mono" href="https://solscan.io/tx/${encodeURIComponent(p.tx)}" target="_blank" rel="noopener">${esc(short(p.tx))}</a>` : "–"}</td></tr>`).join("") + `</tbody></table></div>`;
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
  const hr = Math.min(Math.max(Math.round(n(C.payoutHour)), 0), 23);
  let s = hr * 3600 - (g("hour") * 3600 + g("minute") * 60 + g("second"));
  if (s <= 0) s += 86400;
  const z = v => String(v).padStart(2, "0");
  $("clock").textContent = `${z(Math.floor(s / 3600))}:${z(Math.floor(s % 3600 / 60))}:${z(s % 60)}`;
  renderStatus();
}
const segs = {};
function setVal(key, val) {
  if (st[key] === val) return;
  st[key] = val;
  if (segs[key]) segs[key](val);
  try { localStorage.setItem("skim:" + key, String(val)); } catch (err) {}
  if (key === "line") st.cut = true;
  st.swap = true;
  renderRadar();
}
function seg(id, key, num) {
  const el = $(id);
  const mark = v => el.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === String(v))));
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
    $("line").appendChild(b);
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
  $("clockk").textContent = `daily, ${String(Math.round(n(C.payoutHour))).padStart(2, "0")}:00 Stockholm time`;
  const navs = [...document.querySelectorAll(".nav a")];
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) navs.forEach(a => a.classList.toggle("on", a.dataset.s === e.target.id)); }), { rootMargin: "-40% 0px -55% 0px" });
  ["radar", "treasury", "payouts", "how"].forEach(id => { const el = $(id); if (el) io.observe(el); });
}

/* ---------- loop ---------- */
let busy = false;
async function refresh() {
  if (busy) return; busy = true;
  const f = $("scanfill"); f.classList.remove("run"); void f.offsetWidth; f.classList.add("run");
  const first = !st.ok;
  try { await loadPools(); if (first) renderRadar(); }
  catch (e) { st.fails++; }
  try { await loadChanges(); } catch (e) {}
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
