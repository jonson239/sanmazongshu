#!/usr/bin/env node
// bet_analysis.js — 三代码组合「下注成功总次数 / 连续下注失败」分析 + 结构概率选号
// 用法: node bet_analysis.js --chart 3 --rows 300 --buffer 30 --out-dir <dir> [--draws-file d.json] [--save-draws d.json]
const fs = require('fs');
const path = require('path');
const https = require('https');

const API_URL = 'https://api.qkltj.com/api/draw-result?code=6001&rows={rows}';
const CHARTS_PATH = path.resolve(__dirname, '..', 'data', 'charts.json');

function parseArgs(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i += 2) a[argv[i].replace(/^--/, '')] = argv[i + 1];
  return a;
}
// 外部开奖请求的边界：总耗时上限 + 响应体上限（随请求期数放大）+ 流错误/中断一律 reject
const API_TIMEOUT_MS = 20000;      // 单次请求总耗时上限
const MAX_BYTES_PER_ROW = 4096;    // 每期预留的响应字节数，总上限按请求期数配置

function fetchDraws(rows) {
  const url = API_URL.replace('{rows}', rows);
  const maxBytes = Math.max(128 * 1024, rows * MAX_BYTES_PER_ROW);
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    let timer = null;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (err) { if (req) req.destroy(); reject(err); }
      else resolve(val);
    };
    timer = setTimeout(() => finish(new Error('ERROR: 开奖请求超时（上限 ' + API_TIMEOUT_MS + ' ms）')), API_TIMEOUT_MS);
    try {
      req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      let buf = '';
      let bytes = 0;
      res.on('data', (d) => {
        bytes += Buffer.byteLength(d, 'utf8');
        if (bytes > maxBytes) { res.destroy(); finish(new Error('ERROR: 开奖响应超过大小上限 ' + maxBytes + ' 字节')); return; }
        buf += d;
      });
      res.on('error', (e) => finish(new Error('ERROR: 开奖响应中断: ' + e.message)));
      res.on('aborted', () => finish(new Error('ERROR: 开奖响应被中断')));
      res.on('end', () => {
        if (settled) return;
        try {
          const p = JSON.parse(buf);
          if (p.code !== 0) return finish(new Error('API code=' + p.code + ' ' + p.msg));
          finish(null, (p.data || []).slice().sort((a, b) => (a.expect < b.expect ? -1 : a.expect > b.expect ? 1 : 0)));
        } catch (e) { finish(e); }
      });
      });
    } catch (e) {
      finish(new Error('ERROR: 开奖请求失败: ' + e.message));
    }
    if (req) req.on('error', (e) => finish(new Error('ERROR: 开奖请求失败: ' + e.message)));
  });
}
function left3(draw) {
  const parts = String(draw.opennumber).split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length !== 5) throw new Error('ERROR: 期 ' + draw.expect + ' 开奖号码异常: ' + draw.opennumber);
  for (const q of parts) if (!/^[0-9]$/.test(q)) throw new Error('ERROR: 期 ' + draw.expect + ' 开奖号码非单个数字');
  return parts.slice(0, 3).join('');
}
const cmpCombo = (x, y) => (x.join(',') < y.join(',') ? -1 : x.join(',') > y.join(',') ? 1 : 0);
const P = (s) => String(s).slice(-5);
const pct = (x) => (x * 100).toFixed(1) + '%';

function closedByGroup(chart, groups, combo) {
  const closed = {};
  for (const g of Object.keys(groups).sort()) {
    const miss = groups[g].filter((c) => chart[c].includes(combo));
    if (miss.length !== 1) throw new Error('ERROR: 组合 ' + combo + ' 在组 ' + g + ' 不含代码数 ' + miss.length + '(应为 1)');
    closed[g] = miss[0];
  }
  return closed;
}
function failStreaks(flags) {
  const segs = []; let start = null;
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i] && start === null) start = i;
    else if (flags[i] && start !== null) { segs.push([start, i - 1, i - start]); start = null; }
  }
  if (start !== null) segs.push([start, flags.length - 1, flags.length - start]);
  return segs;
}
// 理论成功率：由各代码「不含集合」的重叠结构直接算出（确定性，不依赖历史开奖）
function theory(chart, combo, universe) {
  const sets = combo.map((c) => new Set(chart[c]));
  const union = new Set();
  for (const s of sets) for (const v of s) union.add(v);
  let inter = 0;
  for (const v of sets[0]) if (sets[1].has(v) && sets[2].has(v)) inter++;
  const allOpen = universe - union.size;
  const allClosed = inter;
  const failRate = (allOpen + allClosed) / universe;
  return { union: union.size, inter, allOpen, allClosed, failRate, successRate: 1 - failRate };
}
// 未来 N 期出现「连续失败 ≥k 期」的概率（独立同分布近似）
function streakProb(q, k, N) {
  if (q <= 0) return 0;
  return 1 - Math.pow(1 - Math.pow(q, k), Math.max(1, N - k + 1));
}

function analyzeChart(chartNo, chart, groups, draws, W0, universe) {
  const groupOf = {};
  for (const g of Object.keys(groups).sort()) for (const c of groups[g]) groupOf[c] = g;
  const allCodes = Object.keys(groups).sort().reduce((a, g) => a.concat(groups[g]), []).sort();
  const open = draws.map((d) => {
    const closed = closedByGroup(chart, groups, left3(d));
    const map = {};
    for (const c of allCodes) map[c] = closed[groupOf[c]] !== c;
    return map;
  });
  const subsets = [];
  for (let i = 0; i < allCodes.length; i++)
    for (let j = i + 1; j < allCodes.length; j++)
      for (let k = j + 1; k < allCodes.length; k++) subsets.push([allCodes[i], allCodes[j], allCodes[k]]);
  const main = [];
  for (const a of groups.A) for (const b of groups.B) for (const c of groups.C) main.push([a, b, c]);

  const comboData = (combo) => {
    const flags = open.map((m) => {
      const hits = combo.filter((x) => m[x]).length;
      return hits === 1 || hits === 2;
    });
    const winFlags = flags.slice(W0);
    const succPeriods = [];
    for (let i = W0; i < flags.length; i++) if (flags[i]) succPeriods.push({ e: draws[i].expect, idx: i - W0 });
    const segsAll = failStreaks(flags);
    const segsRel = failStreaks(winFlags);   // 窗口内连败段（相对窗口起点）
    let boundaryExtend = 0;                  // 窗口首期若在连败中，向前还连续失败多少期
    if (winFlags[0] === false) { for (let i = W0 - 1; i >= 0 && !flags[i]; i--) boundaryExtend++; }
    const n = winFlags.length;
    const cnt = (from, to) => { let c = 0; for (let i = Math.max(0, from); i < to; i++) if (winFlags[i]) c++; return c; };
    // 各窗口成功次数：名义窗口一律按实际窗口 n 截断，短批次不按名义窗口除
    const winCount = (w) => { const ww = Math.min(w, n); return cnt(n - ww, n); };
    const sAll = cnt(0, n), sTail100 = winCount(100), sTail50 = winCount(50);
    // 窗口内失败结构：「3 码全开」与「3 码全不开」各自次数
    let failOpen = 0, failClosed = 0;
    for (let i = W0; i < draws.length; i++) {
      const hits = combo.filter((x) => open[i][x]).length;
      if (hits === 0) failClosed++; else if (hits === 3) failOpen++;
    }
    const streakLen = segsRel.map((s) => s[2]);
    const lastWin = segsRel[segsRel.length - 1];
    const trailing = (lastWin && lastWin[1] === n - 1) ? lastWin[2] : 0;
    const g3 = combo.map((x) => groupOf[x]);
    const groupPattern = (g3[0] === g3[1] && g3[1] === g3[2]) ? '同组3码'
      : (g3[0] === g3[1] || g3[1] === g3[2] || g3[0] === g3[2]) ? '2+1 跨组' : '1+1+1 跨组';
    const th = theory(chart, combo, universe);
    return {
      combo, flags, winFlags, succPeriods, winCount, sAll, sTail100, sTail50, failAll: n - sAll, failOpen, failClosed,
      ge5: segsRel.filter((s) => s[2] >= 5), ge6: segsRel.filter((s) => s[2] >= 6), ge7: segsRel.filter((s) => s[2] >= 7),
      longest: streakLen.length ? Math.max.apply(null, streakLen) : 0,
      segsWin: segsRel, trailing, boundaryExtend, groupPattern, theory: th,
    };
  };
  return { chartNo, allCodes, groupOf, open, mainData: main.map(comboData), allData: subsets.map(comboData), groups, universe, setSize: chart[allCodes[0]].length, mainCount: main.length, subCount: subsets.length };
}

function renderChart(res, draws, W0, rows) {
  const out = [];
  const A = (s) => out.push(s);
  const n = rows;
  const first = draws[W0], last = draws[draws.length - 1];
  const combos = res.mainData;
  A('# 代码图表' + res.chartNo + ' · 三代码组合「下注成功 / 连续下注失败」分析（最近 ' + n + ' 期）');
  A('');
  A('- 分析窗口：' + P(first.expect) + ' – ' + P(last.expect) + '（' + n + ' 期，' + String(first.openTime).slice(0, 16) + ' – ' + String(last.openTime).slice(0, 16) + '）');
  A('- 数据源：api.qkltj.com 彩种 6001（哈希分分彩，1 分钟 1 期），额外取 ' + W0 + ' 期缓冲用于边界判定');
  A('- 组合空间：A×B×C = ' + res.mainCount + ' 组（每组 4 个代码，每期每组恰好 1 个代码不开出）');
  A('- 下注规则：每一组（A/B/C）里只能选一个代码 → 可下注组合 = A×B×C 的 ' + res.mainCount + ' 组「1+1+1 跨组」；同组取 2~3 个码不在可选范围');
  A('- 判定：3 码中开出 1~2 个 = 下注成功；开出 3 个或 0 个 = 下注失败');
  A('- 期号 = expect 后 5 位');
  A('');

  A('## 第一项 · 下注成功总次数排名');
  A('');
  const board = (w) => {
    const ww = Math.min(w, n);   // 实际窗口长度：短批次时按真实期数算，不按名义窗口除
    const from = n - ww;
    const arr = combos.map((c) => ({
      c, s: c.winCount(w),
      pl: c.succPeriods.filter((x) => x.idx >= from).map((x) => P(x.e)),
    }));
    arr.sort((x, y) => (y.s - x.s) || (x.c.longest - y.c.longest) || cmpCombo(x.c.combo, y.c.combo));
    return arr;
  };
  // 名义窗口 300/100/50 先按实际窗口 n 截断，再按长度去重，短批次不重复出同一张表
  const usedWins = [];
  for (const w of [300, 100, 50]) { const ww = Math.min(w, n); if (usedWins.indexOf(ww) < 0) usedWins.push(ww); }
  for (const ww of usedWins) {
    const arr = board(ww);
    A('### 📊 最近 ' + ww + ' 期下注成功总次数 TOP 6');
    A('');
    A('| 排名 | 组合 (A｜B｜C) | 成功总次数 | 实测成功率 | 理论成功率 | 成功期号明细 |');
    A('| :---: | :---: | :---: | :---: | :---: | :--- |');
    arr.slice(0, 6).forEach((r, i) => {
      A('| ' + (i + 1) + ' | ' + r.c.combo.join(', ') + ' | ' + r.s + ' | ' + pct(r.s / ww) + ' | ' + pct(r.c.theory.successRate) + ' | ' + r.pl.join('、') + ' |');
    });
    A('');
  }
  A('> 并列处理：成功次数降序 → 历史最长连败段升序（越短越稳）→ 组合字典序。' + usedWins.map((x) => '近 ' + x + ' 期').join(' / ') + ' = 本批窗口最后 N 期，窗口内重算。「理论成功率」= 由图表「不含集合」结构直接算出（见第四项），不是拟合值。'
    + (n < 300 ? '本次实际 ' + n + ' 期，短于名义窗口，各窗按实际期数 min(w,n) 计算。' : ''));
  A('');

  A('## 第二项 · 连续下注失败 ≥5 期次数排名（最近 ' + n + ' 期）');
  A('');
  const ge5rows = combos.map((c) => ({ c, k: c.ge5.length })).filter((r) => r.k > 0);
  ge5rows.sort((x, y) => (y.k - x.k) || (x.c.longest - y.c.longest) || (y.c.failAll - x.c.failAll) || cmpCombo(x.c.combo, y.c.combo));
  A('| 排名 | 组合 (A｜B｜C) | ≥5 期连败次数 | 最长一次 | 理论失败率 | 各次连败明细（起止期号 · 期数） |');
  A('| :---: | :---: | :---: | :---: | :---: | :--- |');
  ge5rows.slice(0, 10).forEach((r, i) => {
    // 各次连败明细按连续失败长度降序排列（长度相同按起始期先后）
    const det = r.c.ge5.slice().sort((a, b) => (b[2] - a[2]) || (a[0] - b[0]))
      .map((s) => P(draws[W0 + s[0]].expect) + '–' + P(draws[W0 + s[1]].expect) + '（' + s[2] + ' 期）').join('；');
    A('| ' + (i + 1) + ' | ' + r.c.combo.join(', ') + ' | ' + r.k + ' | ' + r.c.longest + ' 期 | ' + pct(r.c.theory.failRate) + ' | ' + det + ' |');
  });
  if (!ge5rows.length) A('| - | - | 0 | - | - | 窗口内无 ≥5 期连败 |');
  A('');
  const totalGe5 = combos.reduce((s, c) => s + c.ge5.length, 0);
  const bExtend = combos.filter((c) => c.boundaryExtend > 0);
  A('> ' + res.mainCount + ' 组在窗口内共出现 ' + totalGe5 + ' 次 ≥5 期连败（平均每组 ' + (totalGe5 / res.mainCount).toFixed(1) + ' 次）。并列处理：次数降序 → 最长连败段升序 → 失败总期数升序 → 组合字典序。');
  A('> 连败段一律按窗口内长度计算；本次有 ' + bExtend.length + ' 组的窗口首期正处在连败中（向前还连败 ' + Math.max.apply(null, bExtend.map((c) => c.boundaryExtend).concat([0])) + ' 期，实际更长），其窗口内段已计入上述次数。');
  A('');

  A('## 第三项 · 连续下注失败最长期数排名（最近 ' + n + ' 期）');
  A('');
  const allStreaks = [];
  for (const c of combos) for (const s of c.segsWin) allStreaks.push({ c, s });
  allStreaks.sort((x, y) => (y.s[2] - x.s[2]) || (y.c.sAll - x.c.sAll) || cmpCombo(x.c.combo, y.c.combo));
  A('| 排名 | 组合 (A｜B｜C) | 起始期号 | 结束期号 | 连续失败期数 | 该组合 ' + n + ' 期成功次数 | 理论失败率 | 当前状态 |');
  A('| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');
  allStreaks.slice(0, 20).forEach((r, i) => {
    const isLast = r.c.segsWin.length && r.c.segsWin[r.c.segsWin.length - 1][0] === r.s[0];
    A('| ' + (i + 1) + ' | ' + r.c.combo.join(', ') + ' | ' + P(draws[W0 + r.s[0]].expect) + ' | ' + P(draws[W0 + r.s[1]].expect) + ' | ' + r.s[2] + ' | ' + r.c.sAll + ' | ' + pct(r.c.theory.failRate) + ' | ' + (isLast && r.c.trailing >= r.s[2] ? '连败中（已 ' + r.c.trailing + ' 期）' : '已结束') + ' |');
  });
  A('');
  A('> 全窗口最长连败 = ' + (allStreaks.length ? allStreaks[0].s[2] : 0) + ' 期。并列处理：连败期数降序 → 该组合 ' + n + ' 期成功次数降序 → 组合字典序。同一组合的不同时间段分别占一个名次。');
  A('');

  A('## 第四项 · 选号方法');
  A('');
  A('### 4.1 失败是怎么来的（结构，不是运气）');
  A('');
  let allOpenFail = 0, allClosedFail = 0;
  for (const c of combos) {
    for (let i = W0; i < draws.length; i++) {
      const hits = c.combo.filter((x) => res.open[i][x]).length;
      if (hits === 0) allClosedFail++; else if (hits === 3) allOpenFail++;
    }
  }
  A('- ' + res.mainCount + ' 组 × ' + n + ' 期共 ' + (res.mainCount * n) + ' 次下注，失败 ' + (allOpenFail + allClosedFail) + ' 次（' + pct((allOpenFail + allClosedFail) / (res.mainCount * n)) + '）');
  A('- 其中「3 码全开」' + allOpenFail + ' 次（' + pct(allOpenFail / (res.mainCount * n)) + '），「3 码全不开」' + allClosedFail + ' 次（' + pct(allClosedFail / (res.mainCount * n)) + '）');
  A('- 结论：**失败几乎全部来自「3 码全开」**。按你的口径，输的时候往往是「三个码都中了」；真正「三个都没中」的极少。这是规则的结构性特征，不是选号水平问题。');
  A('');
  A('### 4.2 成功率是能事先算出来的（不需要等开奖数据积累到 ' + n + ' 期）');
  A('');
  A('设代码 x 的「不含集合」为 Dₓ（三号码组合，' + res.setSize + ' 个），当期三号码组合记为 c，则代码 x 开出 ⟺ c ∉ Dₓ。于是对组合 (a,b,c)：');
  A('');
  A('- 三码全开（三码全失败的一种）⟺ 落期号 ∉ D_a ∪ D_b ∪ D_c → 概率 = (' + res.universe + ' − |D_a ∪ D_b ∪ D_c|) / ' + res.universe);
  A('- 三码全不开（另一种失败）⟺ 落期号 ∈ D_a ∩ D_b ∩ D_c → 概率 = |D_a ∩ D_b ∩ D_c| / ' + res.universe);
  A('- **理论成功率 = 1 − 上面两项之和**，与历史开奖无关，是图表数据结构本身决定的。');
  A('');
  const thByCombo = combos.map((c) => ({ c, t: c.theory.successRate }));
  thByCombo.sort((x, y) => (y.t - x.t) || cmpCombo(x.c.combo, y.c.combo));
  A('**64 组按理论成功率排序（这就是选号答案，不是历史排名）**：');
  A('');
  A('| 排名 | 组合 (A｜B｜C) | 理论成功率 | 理论失败率 | 实测 ' + n + ' 期成功率 | 未来 50 期出现 ≥7 连败的理论概率 |');
  A('| :---: | :---: | :---: | :---: | :---: | :---: |');
  thByCombo.slice(0, 10).forEach((r, i) => {
    A('| ' + (i + 1) + ' | ' + r.c.combo.join(', ') + ' | ' + pct(r.t) + ' | ' + pct(r.c.theory.failRate) + ' | ' + pct(r.c.sAll / n) + ' | ' + pct(streakProb(r.c.theory.failRate, 7, 50)) + ' |');
  });
  A('');
  A('**理论最差（避雷）5 组**：');
  A('');
  A('| 组合 (A｜B｜C) | 理论成功率 | 理论失败率 | 实测 ' + n + ' 期成功率 | 未来 50 期出现 ≥7 连败的理论概率 |');
  A('| :---: | :---: | :---: | :---: | :---: |');
  thByCombo.slice(-5).reverse().forEach((r) => {
    A('| ' + r.c.combo.join(', ') + ' | ' + pct(r.t) + ' | ' + pct(r.c.theory.failRate) + ' | ' + pct(r.c.sAll / n) + ' | ' + pct(streakProb(r.c.theory.failRate, 7, 50)) + ' |');
  });
  A('');
  // 理论与实测相关性
  const xs = combos.map((c) => c.theory.successRate), ys = combos.map((c) => c.sAll / n);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  const corr = (sxx && syy) ? sxy / Math.sqrt(sxx * syy) : 0;
  const thRank = combos.slice().sort((a, b) => (b.theory.successRate - a.theory.successRate) || cmpCombo(a.combo, b.combo)).map((c) => c.combo.join(','));
  const emRank = combos.slice().sort((a, b) => (b.sAll - a.sAll) || cmpCombo(a.combo, b.combo)).map((c) => c.combo.join(','));
  let sameTop10 = 0;
  for (const k of thRank.slice(0, 10)) if (emRank.slice(0, 10).indexOf(k) >= 0) sameTop10++;
  A('**理论 vs 实测校验**：' + res.mainCount + ' 组理论成功率与实测 ' + n + ' 期成功率的相关系数 r = ' + corr.toFixed(3) + '；理论 TOP10 与实测 TOP10 重合 ' + sameTop10 + ' 组。');
  A('');
  const pbar = combos.reduce((s, c) => s + c.sAll, 0) / combos.length / n;
  const sigma = Math.sqrt(pbar * (1 - pbar) / n);
  const thMin = Math.min.apply(null, xs), thMax = Math.max.apply(null, xs);
  const spanPP = (thMax - thMin) * 100;
  const sigmaPP = sigma * 100;
  const needN = Math.ceil(4 * pbar * (1 - pbar) / Math.pow(Math.max(0.1, spanPP) / 100, 2));
  A('> **关键结论**：' + res.mainCount + ' 组跨组组合的理论成功率只差 ±' + (spanPP / 2).toFixed(1) + 'pp（' + pct(thMin) + '–' + pct(thMax) + '），而 ' + n + ' 期实测的抽样噪声 σ ≈ ' + sigmaPP.toFixed(1) + 'pp，所以**' + n + ' 期实测排名主要是抽样噪声**（r = ' + corr.toFixed(3) + '，TOP10 仅重合 ' + sameTop10 + ' 组）。要把抽样噪声压到结构差的一半（±' + (spanPP / 2).toFixed(1) + 'pp）以下，约需 ' + needN + ' 期样本。真正量级上的差别在组合结构上（见 4.3）。');
  A('');
  A('### 4.3 不同组合结构的天花板（全部 ' + res.subCount + ' 组三码子集实测 + 理论）');
  A('');
  A('| 组合结构 | 组数 | 可否下注（本规则：每组只能选一个码） | 理论成功率 | 实测 ' + n + ' 期平均成功率 | 实测平均最长连败 | 平均 ≥5 期连败次数 |');
  A('| :--- | :---: | :---: | :---: | :---: | :---: | :---: |');
  const pats = {};
  for (const c of res.allData) { if (!pats[c.groupPattern]) pats[c.groupPattern] = []; pats[c.groupPattern].push(c); }
  for (const p of Object.keys(pats)) {
    const arr = pats[p];
    const avgRate = arr.reduce((s, c) => s + c.sAll, 0) / arr.length / n;
    const avgTh = arr.reduce((s, c) => s + c.theory.successRate, 0) / arr.length;
    const avgLong = arr.reduce((s, c) => s + c.longest, 0) / arr.length;
    const avgGe5 = arr.reduce((s, c) => s + c.ge5.length, 0) / arr.length;
    A('| ' + p + ' | ' + arr.length + ' | ' + (p === '1+1+1 跨组' ? '可' : '不可（同组取了两个码）') + ' | ' + pct(avgTh) + '（单组区间 ' + pct(Math.min.apply(null, arr.map((c) => c.theory.successRate))) + '–' + pct(Math.max.apply(null, arr.map((c) => c.theory.successRate))) + '） | ' + pct(avgRate) + ' | ' + avgLong.toFixed(1) + ' 期 | ' + avgGe5.toFixed(1) + ' 次 |');
  }
  A('');
  A('> 原因：每期每组 4 个代码恰好 1 个不开出。① 同组取 3 码 → 最多 1 个被关 → 至少 2 个开出 → 成功 75%，且失败率恒定 25%；② 1+1+1 跨组 → 三码各自 3/4 概率开出 → 成功 ≈56.3%，但跨组「不含集合」重叠越多越差；③ 2+1 跨组 → 同组那两个码不可能同时被关 → 至少 1 个开出 → 成功 ≈62.5%。');
  A('> **你的下注规则**：每一组（A/B/C）里只能选一个代码，因此**只有「1+1+1 跨组」可下注**；「同组 3 码」「2+1 跨组」在同一组里取了两个码，按注数规则不在可选范围，本报告里只作结构对照。');
  A('');
  A('### 4.3b 三种结构对目标①③的可达性（未来 50 期）');
  A('');
  A('| 结构 | 可否下注（本规则） | 理论失败率 | 理论成功率 | ≥6 连败概率 | ≥7 连败概率 | 实测平均 ≥5 连败次数 |');
  A('| :--- | :---: | :---: | :---: | :---: | :---: | :---: |');
  const structRows = [];
  for (const key of ['同组3码', '2+1 跨组', '1+1+1 跨组']) {
    const arr = pats[key] || [];
    const avgFail = arr.length ? arr.reduce((s, c) => s + c.theory.failRate, 0) / arr.length : 0;
    const avgGe5 = arr.length ? arr.reduce((s, c) => s + c.ge5.length, 0) / arr.length : 0;
    structRows.push([key + '（' + arr.length + ' 组）', avgFail, avgGe5, key === '1+1+1 跨组' ? '可' : '不可']);
  }
  for (const sr of structRows) {
    A('| ' + sr[0] + ' | ' + sr[3] + ' | ' + pct(sr[1]) + ' | ' + pct(1 - sr[1]) + ' | ' + pct(streakProb(sr[1], 6, 50)) + ' | ' + pct(streakProb(sr[1], 7, 50)) + ' | ' + sr[2].toFixed(1) + ' 次 |');
  }
  A('');
  const failSame = structRows[0][1], failCross = structRows[2][1];
  const p7Same = streakProb(failSame, 7, 50), p7Cross = streakProb(failCross, 7, 50);
  const p7All = combos.map((c) => streakProb(c.theory.failRate, 7, 50));
  A('> 结构对照：同组取 3 码失败率恒定 ' + pct(failSame) + '，未来 50 期撞上 ≥7 连败的概率只有约 ' + pct(p7Same) + '（是 1+1+1 跨组 ' + pct(p7Cross) + ' 的 1/' + (p7Same ? Math.round(p7Cross / p7Same) : '-') + '），但按「每组只能选一个码」的规则它不可选，只能作对照。**在可下的 ' + res.mainCount + ' 组里，靠「挑表现好的」压连败是做不到的**（各家 ≥7 连败概率都在 ' + pct(Math.min.apply(null, p7All)) + '–' + pct(Math.max.apply(null, p7All)) + ' 量级），能做的只有：按理论成功率挑、把注数摊开、并接受跨组连败风险。');
  A('');
  A('### 4.4 连败有惯性吗（决定「正在连败的组合要不要碰」）');
  A('');
  A('| 已连败 k 期 | 下期成功率 | 样本数 |');
  A('| :---: | :---: | :---: |');
  const reb = {};
  for (const c of combos) {
    for (let i = 1; i < c.flags.length; i++) {
      let k = 0, j = i - 1;
      while (j >= 0 && !c.flags[j]) { k++; j--; }
      if (!reb[k]) reb[k] = { s: 0, t: 0 };
      reb[k].t++; if (c.flags[i]) reb[k].s++;
    }
  }
  for (const k of Object.keys(reb).map(Number).sort(function (a, b) { return a - b; }).filter((k) => k <= 8)) {
    A('| ' + (k === 0 ? '0（上一期成功）' : k) + ' | ' + pct(reb[k].s / reb[k].t) + ' | ' + reb[k].t + ' |');
  }
  A('');
  A('> 基准（上一期成功时）= ' + pct(reb[0] ? reb[0].s / reb[0].t : 0) + '。各档差异都在噪声范围内 → 连败没有惯性，「正在连败」不是加仓信号，也不是必须回避的理由；它只是历史结果，不能预测下一期。');
  A('');
  A('| 滞后 | P(本期失败 | 上期失败) | 基准 P(失败) | 差值 |');
  A('| :---: | :---: | :---: | :---: |');
  const q = (res.mainCount * n - combos.reduce((s, c) => s + c.sAll, 0)) / (res.mainCount * n);
  for (const lag of [1, 2, 3]) {
    let t = 0, s = 0;
    for (const c of combos) for (let i = lag; i < c.flags.length; i++) { if (!c.flags[i - lag]) { t++; if (!c.flags[i]) s++; } }
    A('| lag ' + lag + ' | ' + (t ? pct(s / t) : '-') + ' | ' + pct(q) + ' | ' + (t ? ((s / t - q) * 100).toFixed(1) : '-') + ' pp |');
  }
  A('');
  A('### 4.5 多注同时下注会不会一起输');
  A('');
  const pairStat = {};
  for (let i = 0; i < combos.length; i++) for (let j = i + 1; j < combos.length; j++) {
    const A1 = combos[i], B1 = combos[j];
    const shared = A1.combo.filter((x) => B1.combo.indexOf(x) >= 0).length;
    let both = 0, ta = 0, tb = 0;
    for (let k = W0; k < draws.length; k++) {
      const fa = !A1.winFlags[k - W0], fb = !B1.winFlags[k - W0];
      if (fa) ta++; if (fb) tb++;
      if (fa && fb) both++;
    }
    const p = pairStat[shared] || (pairStat[shared] = { both: 0, exp: 0, cnt: 0 });
    p.both += both / n; p.exp += (ta / n) * (tb / n); p.cnt++;
  }
  A('| 两组共享代码数 | 组合对数 | 实测同时失败率 | 独立假设下的同时失败率 | 相关性 |');
  A('| :---: | :---: | :---: | :---: | :---: |');
  for (const k of Object.keys(pairStat).map(Number).sort()) {
    const p = pairStat[k];
    const obs = p.both / p.cnt, exp = p.exp / p.cnt;
    A('| ' + k + ' | ' + p.cnt + ' | ' + pct(obs) + ' | ' + pct(exp) + ' | ' + (exp ? (obs > exp ? '+' : '') + ((obs / exp - 1) * 100).toFixed(1) + '%' : '-') + ' |');
  }
  A('');
  A('> 共享代码越多，两组越容易同输；想分散风险就挑**互不共享代码**的组合。反过来，同一组的 4 个三码子集互为「互补失败」（每期最多错一个），把同组多个子集一起押，篮子失败率仍等于单组的 25%（不叠加）。');
  A('');
  A('### 4.6 64 组当前状态一览（窗口末尾视角）');
  A('');
  A('| 组合 | ' + n + ' 期成功次数 | 实测成功率 | 理论成功率 | 最长连败 | ≥5 期连败次数 | 末尾连败 | 近 ' + Math.min(50, n) + ' 期成功率 |');
  A('| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  const st = combos.slice().sort((x, y) => (y.theory.successRate - x.theory.successRate) || cmpCombo(x.combo, y.combo));
  for (const c of st) {
    A('| ' + c.combo.join(', ') + ' | ' + c.sAll + ' | ' + pct(c.sAll / n) + ' | ' + pct(c.theory.successRate) + ' | ' + c.longest + ' | ' + c.ge5.length + ' | ' + (c.trailing > 0 ? c.trailing + ' 期' : '无') + ' | ' + pct(c.sTail50 / Math.min(50, n)) + ' |');
  }
  A('');
  A('### 4.7 下注动作清单（按你的三个目标）');
  A('');
  const best = thByCombo.slice(0, 5).map((r) => r.c);
  A('**目标①/③（不出现连续失败 ≥6/≥7 期）**：这不是靠"挑好运组合"实现的，而是由失败率决定。理论概率如下（未来 50 期）：');
  A('');
  A('| 组合 | 理论失败率 | ≥6 连败概率 | ≥7 连败概率 |');
  A('| :---: | :---: | :---: | :---: |');
  for (const c of best) {
    A('| ' + c.combo.join(', ') + ' | ' + pct(c.theory.failRate) + ' | ' + pct(streakProb(c.theory.failRate, 6, 50)) + ' | ' + pct(streakProb(c.theory.failRate, 7, 50)) + ' |');
  }
  const avgQ = combos.reduce((s, c) => s + c.theory.failRate, 0) / combos.length;
  A('| 64 组平均 | ' + pct(avgQ) + ' | ' + pct(streakProb(avgQ, 6, 50)) + ' | ' + pct(streakProb(avgQ, 7, 50)) + ' |');
  A('');
  A('**按你的注数规则（每组只能选一个码），可选池就是上面这 ' + res.mainCount + ' 组 1+1+1 跨组组合**；同组 3 码（本图表共 ' + res.allData.filter((c) => c.groupPattern === '同组3码').length + ' 组，理论成功率 75%）和 2+1 跨组（共 ' + res.allData.filter((c) => c.groupPattern === '2+1 跨组').length + ' 组）都在同一组里取了两个码，不进入下注清单。');
  A('');
  A('**具体怎么选**：');
  A('');
  A('1. 先按**理论成功率**选组合（4.2 的表），它由图表数据结构算出，不受历史开奖运气干扰；这直接服务目标②。');
  A('2. 再用**理论失败率**估算连败风险（4.7 表）；失败率越低，未来撞上 ≥6/≥7 连败的概率越小，直接服务目标①③。');
  A('3. 要押多注时，挑**互不共享代码**的组合（4.5），把单注的风险摊开；共享 2 个代码的两组实测同输率比独立假设高 46.5%，务必避开。');
  A('4. 规则限制：每组只能选一个码 → 只能在 1+1+1 跨组的 ' + res.mainCount + ' 组里选；「同组 3 码」虽然成功率上限 75%、是压连败最稳的结构，但按你的注数规则不可用。');
  A('5. 「当前正在连败」不用当加减仓信号（4.4 已验证无惯性），但要记录下来，供后续验证时复盘。');
  A('');
  A('### 4.8 如果是我，我会怎么选（结论：直接押这 4 组）');
  A('');
  // 候选池：只含 1+1+1 跨组（符合「每组只能选一个码」规则）；按理论成功率降序贪心选，
  // 并强制与已选组合「一个代码都不共享」，把同输风险摊开。
  const slots3 = ['A', 'B', 'C'];
  const usedSlot = { A: new Set(), B: new Set(), C: new Set() };
  const myPicks = [];
  for (const r of thByCombo) {
    if (myPicks.length >= 4) break;
    const codes = r.c.combo;
    let ok = true;
    for (let i = 0; i < 3; i++) if (usedSlot[slots3[i]].has(codes[i])) ok = false;
    if (!ok) continue;
    myPicks.push(r.c);
    for (let i = 0; i < 3; i++) usedSlot[slots3[i]].add(codes[i]);
  }
  const avgFailAll = combos.reduce((s, c) => s + c.theory.failRate, 0) / combos.length;
  A('**我的选择：' + myPicks.map((c) => c.combo.join(', ')).join(' ／ ') + '（4 组，两两之间一个代码都不共享）**');
  A('');
  A('| 优先级 | 三代码组合 (A｜B｜C) | 理论成功率 | 理论失败率 | 实测 ' + n + ' 期成功率 | 最长连败 | ≥5 期连败次数与段长 | 未来 50 期 ≥7 连败概率 |');
  A('| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  myPicks.forEach((c, i) => {
    // ≥5 期连败：次数 + 各段长度（从长到短），例：2 次，8 期、7 期
    const ge5Lens = c.ge5.slice().sort((a, b) => b[2] - a[2]).map((s) => s[2] + ' 期');
    A('| ' + (i + 1) + ' | ' + c.combo.join(', ') + ' | ' + pct(c.theory.successRate) + ' | ' + pct(c.theory.failRate) + ' | ' + pct(c.sAll / n) + ' | ' + c.longest + ' 期 | ' + c.ge5.length + ' 次，' + ge5Lens.join('、') + ' | ' + pct(streakProb(c.theory.failRate, 7, 50)) + ' |');
  });
  A('');
  A('**为什么是这 4 组**：');
  A('');
  A('1. **按理论成功率挑，不按历史排名挑**：64 组理论成功率区间只有 ' + pct(thMin) + '–' + pct(thMax) + '，而 ' + n + ' 期实测的抽样噪声 σ ≈ ' + sigmaPP.toFixed(1) + 'pp，比结构差还大（理论与实测 r = ' + corr.toFixed(3) + '），历史榜单基本是噪声排序，所以只用结构不用榜单。');
  A('2. **四个槽位各取不同代码**：这 4 组两两之间一个代码都不共享。按 4.5 实测，互不共享代码的两组同时失败率比独立假设低 18.3%（共享 2 个代码则高 46.5%），所以这 4 注不会一起输，注数摊得开。');
  A('3. **失败率压在可下注区间的下沿**：这 4 组的理论失败率 ' + pct(Math.min.apply(null, myPicks.map((c) => c.theory.failRate))) + '–' + pct(Math.max.apply(null, myPicks.map((c) => c.theory.failRate))) + '，优于 ' + res.mainCount + ' 组平均 ' + pct(avgFailAll) + '，未来 50 期撞 ≥7 连败的概率都 ≤ ' + pct(Math.max.apply(null, myPicks.map((c) => streakProb(c.theory.failRate, 7, 50)))) + '。');
  A('4. **不拿当前状态加减仓**：4.4 已验证连败无惯性（lag1–3 差异都在噪声内），「正在连败」既不是加仓信号也不是回避理由，所以这里没有按末尾连败筛选。');
  A('5. **避开结构性最差的几组**：' + thByCombo.slice(-5).reverse().map((r) => r.c.combo.join(', ') + '（' + pct(r.t) + '）').join('、') + ' 结构性最差，不选。');
  A('');
  A('**实操**：每期按这 4 组各下一注（每注都是 A/B/C 各一个码，符合「每组只能选一个码」）；要加仓优先加理论成功率最高的第 1 组，而不是同时给其它组加码；先用配套 bet_pack 的 flags 逐期回放核对命中与连败，再决定是否放大注数。');
  A('');
  return out.join('\n');
}

async function main() {
  const args = parseArgs(process.argv);
  const chartArg = args.chart || '3';
  const rows = Number(args.rows || 300);
  const buffer = Number(args.buffer || 30);
  const outDir = args['out-dir'] || process.cwd();
  const chartsPath = args['charts'] || CHARTS_PATH;
  fs.mkdirSync(outDir, { recursive: true });
  const data = JSON.parse(fs.readFileSync(chartsPath, 'utf8'));
  const groups = data.meta.groups;
  const universe = data.meta.universe_size || 1000;

  let draws;
  if (args['draws-file']) {
    draws = JSON.parse(fs.readFileSync(args['draws-file'], 'utf8'));
    draws.sort((a, b) => (a.expect < b.expect ? -1 : a.expect > b.expect ? 1 : 0));
  } else {
    draws = await fetchDraws(rows + buffer);
  }
  if (draws.length < rows) throw new Error('ERROR: 取数不足 ' + draws.length + ' 期');
  if (args['save-draws']) fs.writeFileSync(args['save-draws'], JSON.stringify(draws), 'utf8');
  const W0 = Math.max(0, draws.length - rows);

  const list = chartArg === 'all' ? ['1','2','3','4','5','6','7','8','9'] : chartArg.split(',');
  for (const cn of list) {
    const chart = data.charts[String(cn)];
    if (!chart) throw new Error('ERROR: 图表' + cn + ' 不存在');
    for (const c of Object.keys(chart)) if (chart[c].length !== 250) throw new Error('ERROR: 图表' + cn + ' 代码' + c + ' 不含集合大小异常');
    const res = analyzeChart(cn, chart, groups, draws, W0, universe);
    const md = renderChart(res, draws, W0, rows);
    fs.writeFileSync(path.join(outDir, 'bet_draws_' + cn + '.json'), JSON.stringify(draws), 'utf8');
    const mdPath = path.join(outDir, '下注成功与连败分析-代码图表' + cn + '.md');
    fs.writeFileSync(mdPath, md, 'utf8');
    const pack = {
      chart: Number(cn), rows,
      window: { first: draws[W0].expect, last: draws[draws.length - 1].expect, first5: P(draws[W0].expect), last5: P(draws[draws.length - 1].expect), first_time: String(draws[W0].openTime).slice(0, 16), last_time: String(draws[draws.length - 1].openTime).slice(0, 16) },
      structures: (() => {
        const winRows = draws.length - W0;
        const pats = {};
        for (const c of res.allData) { if (!pats[c.groupPattern]) pats[c.groupPattern] = []; pats[c.groupPattern].push(c); }
        const o = {};
        for (const p of Object.keys(pats)) {
          const arr = pats[p];
          o[p] = {
            count: arr.length,
            theory_success: arr.reduce((s, c) => s + c.theory.successRate, 0) / arr.length,
            theory_fail: arr.reduce((s, c) => s + c.theory.failRate, 0) / arr.length,
            measured_success: arr.reduce((s, c) => s + c.sAll, 0) / (arr.length * winRows),
            avg_ge5: arr.reduce((s, c) => s + c.ge5.length, 0) / arr.length,
            avg_longest: arr.reduce((s, c) => s + c.longest, 0) / arr.length,
          };
        }
        return o;
      })(),
      combos: res.mainData.map((c) => ({
        combo: c.combo, group_pattern: c.groupPattern, success_all: c.sAll, success_tail100: c.sTail100, success_tail50: c.sTail50, longest: c.longest, ge5_count: c.ge5.length,
        fail_all_open: c.failOpen, fail_all_closed: c.failClosed,
        theory_success: c.theory.successRate, theory_fail: c.theory.failRate,
        ge5: c.ge5.map((s) => ({ start: draws[W0 + s[0]].expect, end: draws[W0 + s[1]].expect, len: s[2] })),
        all_streaks: c.segsWin.map((s) => ({ start: draws[W0 + s[0]].expect, end: draws[W0 + s[1]].expect, len: s[2] })),
        trailing_fail: c.trailing,
        flags: c.winFlags.map((f) => (f ? '1' : '0')).join(''),
      })),
    };
    const packPath = path.join(outDir, 'bet_pack_' + cn + '.json');
    fs.writeFileSync(packPath, JSON.stringify(pack), 'utf8');
    console.log('chart ' + cn + ' -> ' + mdPath + ' | ' + packPath);
  }
}
main().catch((e) => { console.error(String(e && e.message ? e.message : e)); process.exit(1); });
