#!/usr/bin/env node
// bet_index.js — 生成 9 图总览
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2] || '.';
const L = [];
const A = (s) => L.push(s);
const p7 = (q, N) => (1 - Math.pow(1 - Math.pow(q, 7), N - 6));
A('# 代码图表 1–9 · 下注成功 / 连续下注失败 总览（最近 300 期）');
A('');
A('- 窗口：' + '71310 – 80169（300 期，2026-12-07 21:50 – 2026-12-08 02:49，一分钟一期）');
A('- 组合空间：A×B×C = 64 组/图；判定：3 码中开出 1~2 个 = 成功；全开或全不开 = 失败');
A('- 「理论成功率」由图表「不含集合」结构直接算出，与历史开奖无关');
A('');
A('| 图 | 300 期成功 TOP3 | 理论最佳组合（理论成功率） | 理论成功率区间 | 全图最长连败 | ≥5 期连败总次数 | 理论最佳组合未来 50 期 ≥7 连败概率 |');
A('| :---: | :--- | :--- | :---: | :--- | :---: | :---: |');
for (let cn = 1; cn <= 9; cn++) {
  const pack = JSON.parse(fs.readFileSync(path.join(OUT, 'bet_pack_' + cn + '.json'), 'utf8'));
  const byS = pack.combos.slice().sort((a, b) => b.s300 - a.s300 || a.combo.join(',').localeCompare(b.combo.join(',')));
  const byT = pack.combos.slice().sort((a, b) => b.theory_success - a.theory_success || a.combo.join(',').localeCompare(b.combo.join(',')));
  const streaks = [];
  for (const c of pack.combos) for (const s of c.all_streaks) streaks.push({ c: c.combo.join(','), len: s.len, start: s.start.slice(-5), end: s.end.slice(-5) });
  streaks.sort((a, b) => b.len - a.len);
  const ge5 = pack.combos.reduce((s, c) => s + c.ge5_count, 0);
  const ts = pack.combos.map((c) => c.theory_success);
  A('| ' + cn + ' | ' + byS.slice(0, 3).map((c) => c.combo.join(',') + '(' + c.s300 + ')').join(' / ') + ' | ' + byT[0].combo.join(',') + '（' + (byT[0].theory_success * 100).toFixed(1) + '%） | ' + (Math.min.apply(null, ts) * 100).toFixed(1) + '%–' + (Math.max.apply(null, ts) * 100).toFixed(1) + '% | ' + (streaks[0] ? streaks[0].len + ' 期（' + streaks[0].c + ' ' + streaks[0].start + '–' + streaks[0].end + '）' : '-') + ' | ' + ge5 + ' | ' + (p7(byT[0].theory_fail, 50) * 100).toFixed(1) + '% |');
}
A('');
A('## 跨图表一致结论');
A('');
A('1. **9 张图表结构相同**：每张图 12 个代码分 A/B/C 三组各 4 个，每期每组恰好 1 个代码不开出。跨 3 组取 3 码（A×B×C，64 组）的理论成功率只有 54%–59%，各图差异极小。');
A('2. **失败几乎全是「3 码全开」**（42.2%），「3 码全不开」只有 1.6%——按你的口径，输的时候往往是三个码都中了。');
A('3. **连败没有惯性**：lag1–3 自相关 ≈ 0，连败 k 期后下期成功率与基准持平 → 「正在连败」不能用来预测下一期，也不必因此回避。');
A('4. **300 期实测排名主要是噪声**：实测抽样 σ ≈ 2.9pp，大于理论成功率的结构差异（±1.9pp），理论 TOP10 与实测 TOP10 只重合 3 组左右。要分辨结构差需 400–800 期。');
A('5. **真正能改善的是组合结构**：同组取 3 码 → 成功率恒定 75%、失败率 25%，未来 50 期撞 ≥7 连败的概率约 0.3%；跨 3 组 → 失败率 43.75%，概率约 12%，差约 40 倍。');
A('');
A('## 选号规则（每期滚动）');
A('');
A('1. 决定组合结构（最重要的杠杆）：允许同组 3 码 → 75%；允许 2+1 跨组 → 62.5%；坚持 1+1+1 → 56.3%。');
A('2. 同一结构内按「理论成功率」排序（由图表不含集合算出），不要用 300 期历史排名当依据。');
A('3. 多注时挑互不共享代码的组合；同组多个互补子集可同时押，篮子失败率不叠加。');
A('4. 记录每期下注组合与期号，后续新数据用配套 pack 的 flags 逐期回放验证。');
A('');
fs.writeFileSync(path.join(OUT, '下注成功与连败分析-总览.md'), L.join('\n'), 'utf8');
console.log('index -> ' + path.join(OUT, '下注成功与连败分析-总览.md'));
