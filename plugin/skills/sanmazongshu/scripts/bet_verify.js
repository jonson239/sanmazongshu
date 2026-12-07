#!/usr/bin/env node
// bet_verify.js — 独立重算校验 + 9 图总览
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2] || '.';
const charts = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'data', 'charts.json'), 'utf8'));
const groups = charts.meta.groups;
const draws = JSON.parse(fs.readFileSync(path.join(OUT, 'bet_draws.json'), 'utf8')).sort((a, b) => (a.expect < b.expect ? -1 : a.expect > b.expect ? 1 : 0));
const ROWS = 300;
const W0 = Math.max(0, draws.length - ROWS);

function left3(d) { return String(d.opennumber).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3).join(''); }
function streaks(flags) {
  const segs = []; let s = null;
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i] && s === null) s = i;
    else if (flags[i] && s !== null) { segs.push([s, i - 1, i - s]); s = null; }
  }
  if (s !== null) segs.push([s, flags.length - 1, flags.length - s]);
  return segs;
}
const report = [];
let maxDev = 0, devCount = 0;
let checked = 0;
for (let cn = 1; cn <= 9; cn++) {
  const packPath = path.join(OUT, 'bet_pack_' + cn + '.json');
  if (!fs.existsSync(packPath)) continue;
  checked++;
  const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  const chart = charts.charts[String(cn)];
  const sets = {};
  for (const c of Object.keys(chart)) sets[c] = new Set(chart[c]);
  // 独立路径：直接用 Set 判断每个代码每期是否开出
  const perPeriod = draws.map((d) => {
    const combo = left3(d);
    const open = {};
    for (const c of Object.keys(chart)) open[c] = !sets[c].has(combo);
    return open;
  });
  const groupOf = {};
  for (const g of Object.keys(groups)) for (const c of groups[g]) groupOf[c] = g;
  const combos = [];
  for (const a of groups.A) for (const b of groups.B) for (const c of groups.C) combos.push([a, b, c]);
  const rows = combos.map((combo) => {
    const flags = perPeriod.slice(W0).map((m) => { const h = combo.filter((x) => m[x]).length; return h === 1 || h === 2; });
    const succ = flags.filter(Boolean).length;
    const segs = streaks(flags);
    return { combo: combo.join(','), succ, longest: segs.length ? Math.max.apply(null, segs.map((s) => s[2])) : 0, ge5: segs.filter((s) => s[2] >= 5).length };
  });
  // 与 pack 比对
  for (const r of rows) {
    const p = pack.combos.find((x) => x.combo.join(',') === r.combo);
    const d1 = Math.abs(p.s300 - r.succ), d2 = Math.abs(p.longest - r.longest), d3 = Math.abs(p.ge5_count - r.ge5);
    if (d1 || d2 || d3) { devCount++; maxDev = Math.max(maxDev, d1, d2, d3); }
  }
  const sorted = rows.slice().sort((a, b) => b.succ - a.succ || a.combo.localeCompare(b.combo));
  const byTheory = pack.combos.slice().sort((a, b) => b.theory_success - a.theory_success || a.combo.join(',').localeCompare(b.combo.join(',')));
  const allStreaks = [];
  for (const p of pack.combos) for (const s of p.all_streaks) allStreaks.push({ c: p.combo.join(','), len: s.len, start: s.start, end: s.end });
  allStreaks.sort((a, b) => b.len - a.len);
  const q = byTheory[0].theory_fail;
  report.push({
    chart: cn, window: pack.window.first5 + '–' + pack.window.last5,
    top300: sorted.slice(0, 3).map((r) => r.combo + '(' + r.succ + ')').join(' '),
    bestTheory: byTheory[0].combo.join(',') + '(' + (byTheory[0].theory_success * 100).toFixed(1) + '%)',
    theoryRange: (Math.min.apply(null, pack.combos.map((c) => c.theory_success)) * 100).toFixed(1) + '%–' + (Math.max.apply(null, pack.combos.map((c) => c.theory_success)) * 100).toFixed(1) + '%',
    longestStreak: allStreaks.length ? allStreaks[0].len : 0,
    longestWho: allStreaks.length ? allStreaks[0].c + ' ' + allStreaks[0].start.slice(-5) + '–' + allStreaks[0].end.slice(-5) : '-',
    ge5Total: pack.combos.reduce((s, c) => s + c.ge5_count, 0),
    p7_best: (1 - Math.pow(1 - Math.pow(q, 7), 44)) * 100,
  });
}
console.log('校验：' + checked + ' 图 × 64 组共 ' + (64 * checked) + ' 组，比对成功次数/最长连败/≥5次数三项，不一致 ' + devCount + ' 组，最大偏差 ' + maxDev);
console.log('');
console.log('图 | 窗口 | 300期成功TOP3 | 理论最佳 | 理论区间 | 全图最长连败 | ≥5连败总次数');
for (const r of report) {
  console.log(r.chart + ' | ' + r.window + ' | ' + r.top300 + ' | ' + r.bestTheory + ' | ' + r.theoryRange + ' | ' + r.longestStreak + '期(' + r.longestWho + ') | ' + r.ge5Total);
}
fs.writeFileSync(path.join(OUT, '总览.json'), JSON.stringify(report, null, 2), 'utf8');
