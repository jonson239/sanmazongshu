#!/usr/bin/env node
// bet_verify.js — 独立复算校验：按图取对应开奖数据，逐组比对
// 窗口长度一律从 pack.rows 读取，不写死；开奖数据不足则跳过该图
// 用法: node bet_verify.js <out-dir>
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2] || '.';
const charts = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'data', 'charts.json'), 'utf8'));

function left3(draw) {
  return String(draw.opennumber).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3).join('');
}
function streaks(flags) {
  const segs = []; let s = null;
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i] && s === null) s = i;
    else if (flags[i] && s !== null) { segs.push([s, i - 1, i - s]); s = null; }
  }
  if (s !== null) segs.push([s, flags.length - 1, flags.length - s]);
  return segs;
}

let checked = 0, devCount = 0, maxDev = 0;
const report = [];
for (let cn = 1; cn <= 9; cn++) {
  const packPath = path.join(OUT, 'bet_pack_' + cn + '.json');
  if (!fs.existsSync(packPath)) continue;
  const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  const rows = Number(pack.rows);
  if (!rows || rows <= 0) { console.log('跳过图表 ' + cn + '：pack.rows 缺失或非法'); continue; }
  // 每张图优先用自己的开奖文件；没有则退回公共文件，但必须与 pack 窗口一致
  const perChart = path.join(OUT, 'bet_draws_' + cn + '.json');
  const common = path.join(OUT, 'bet_draws.json');
  const drawsPath = fs.existsSync(perChart) ? perChart : common;
  if (!fs.existsSync(drawsPath)) { console.log('跳过图表 ' + cn + '：缺开奖文件'); continue; }
  const draws = JSON.parse(fs.readFileSync(drawsPath, 'utf8')).sort((a, b) => (a.expect < b.expect ? -1 : a.expect > b.expect ? 1 : 0));
  if (draws.length < rows) {
    console.log('跳过图表 ' + cn + '：开奖数据不足（' + draws.length + ' 期 < 需要 ' + rows + ' 期）');
    continue;
  }
  const W0 = Math.max(0, draws.length - rows);
  const firstExpect = draws[W0].expect, lastExpect = draws[draws.length - 1].expect;
  if (pack.window.first !== firstExpect || pack.window.last !== lastExpect) {
    console.log('跳过图表 ' + cn + '：pack 窗口(' + pack.window.first5 + '-' + pack.window.last5 + ') 与开奖文件('
      + String(firstExpect).slice(-5) + '-' + String(lastExpect).slice(-5) + ') 不一致');
    continue;
  }
  checked++;
  const chart = charts.charts[String(cn)];
  if (!chart) { console.log('跳过图表 ' + cn + '：charts.json 中无此图'); checked--; continue; }
  const sets = {};
  for (const c of Object.keys(chart)) sets[c] = new Set(chart[c]);
  const perPeriod = draws.map((d) => {
    const combo = left3(d);
    const open = {};
    for (const c of Object.keys(chart)) open[c] = !sets[c].has(combo);
    return open;
  });
  for (const p of pack.combos) {
    const flags = perPeriod.slice(W0).map((m) => { const h = p.combo.filter((x) => m[x]).length; return h === 1 || h === 2; });
    const succ = flags.filter(Boolean).length;
    const segs = streaks(flags);
    const longest = segs.length ? Math.max.apply(null, segs.map((s) => s[2])) : 0;
    const ge5 = segs.filter((s) => s[2] >= 5).length;
    const d1 = Math.abs(p.success_all - succ), d2 = Math.abs(p.longest - longest), d3 = Math.abs(p.ge5_count - ge5);
    if (d1 || d2 || d3) { devCount++; maxDev = Math.max(maxDev, d1, d2, d3); }
  }
  report.push('chart ' + cn + ' 窗口 ' + pack.window.first5 + '-' + pack.window.last5 + '（' + rows + ' 期）');
}
console.log('校验：' + checked + ' 图 × 64 组共 ' + (64 * checked) + ' 组，比对成功次数/最长连败/≥5次数三项，不一致 ' + devCount + ' 组，最大偏差 ' + maxDev);
for (const r of report) console.log('  ' + r);
if (checked === 0) { console.error('ERROR: 没有可校验的图（缺 pack 或开奖数据不匹配）'); process.exit(1); }
if (devCount > 0) { console.error('ERROR: 存在偏差，先修再交付'); process.exit(1); }
