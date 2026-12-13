// 給料日サイクルの日付計算と、収支・予算の集計
const Cycle = (() => {
  const pad = (n) => String(n).padStart(2, "0");
  const dim = (y, m) => new Date(y, m, 0).getDate(); // m: 1-12
  const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

  // サイクルのキーは給料日の属する月 "YYYY-MM"
  function key(y, m) { return `${y}-${pad(m)}`; }
  function parseKey(k) { const [y, m] = k.split("-").map(Number); return { y, m }; }
  function shift(k, delta) {
    let { y, m } = parseKey(k);
    m += delta;
    while (m > 12) { m -= 12; y++; }
    while (m < 1) { m += 12; y--; }
    return key(y, m);
  }

  // サイクル開始日(給料日。月に存在しない日は末日)
  function startIso(k, payday) {
    const { y, m } = parseKey(k);
    return isoOf(y, m, Math.min(payday, dim(y, m)));
  }
  // サイクル終了日(次の給料日の前日)
  function endIso(k, payday) {
    const d = Fmt.parseIso(startIso(shift(k, 1), payday));
    d.setDate(d.getDate() - 1);
    return Fmt.iso(d);
  }
  function keyForDate(dateIso, payday) {
    const d = Fmt.parseIso(dateIso);
    let k = key(d.getFullYear(), d.getMonth() + 1);
    if (dateIso < startIso(k, payday)) k = shift(k, -1);
    return k;
  }
  // 毎月day日の固定費が、このサイクルのどの日付に当たるか
  // (給料日以降の日はサイクル開始月、給料日より前の日は翌月)
  function dateForDay(k, day, payday) {
    const { y, m } = parseKey(k);
    if (day >= payday) return isoOf(y, m, Math.min(day, dim(y, m)));
    const n = parseKey(shift(k, 1));
    return isoOf(n.y, n.m, Math.min(day, dim(n.y, n.m)));
  }
  function daysBetween(aIso, bIso) {
    return Math.round((Fmt.parseIso(bIso) - Fmt.parseIso(aIso)) / 86400000);
  }

  // 振り分け・予測で最初に開くサイクル: 給料日まで14日以内なら次のサイクル(来月の計画を立てる時期)
  function planningKey(todayIso, payday) {
    const cur = keyForDate(todayIso, payday);
    const next = shift(cur, 1);
    return daysBetween(todayIso, startIso(next, payday)) <= 14 ? next : cur;
  }

  return { key, parseKey, shift, startIso, endIso, keyForDate, dateForDay, daysBetween, planningKey };
})();

const Calc = (() => {
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  // 日付順。日付未定の予定は最後
  const byDate = (a, b) => (a.date || "9999").localeCompare(b.date || "9999");

  // サイクルの計画。予算は未設定なら直近の過去サイクルの配分を引き継いで表示する
  function getCycle(data, k) {
    const stored = data.cycles[k] || {};
    let budgets = stored.budgets;
    let inherited = false;
    if (!budgets) {
      const prev = Object.keys(data.cycles)
        .filter((x) => x < k && data.cycles[x].budgets)
        .sort()
        .pop();
      budgets = prev ? data.cycles[prev].budgets : {};
      inherited = !!prev;
    }
    return {
      income: stored.income != null ? stored.income : data.settings.defaultIncome,
      incomeSet: stored.income != null,
      budgets,
      hasPlan: !!stored.budgets,
      inherited,
      oneOff: stored.oneOff || [],
      fixedAmounts: stored.fixedAmounts || {}
    };
  }

  function summary(data, k, todayIso) {
    const payday = data.settings.payday;
    const start = Cycle.startIso(k, payday);
    const end = Cycle.endIso(k, payday);
    const cyc = getCycle(data, k);

    const fixed = data.fixedItems.map((it) => ({
      id: it.id, name: it.name, kind: it.kind || "fixed",
      amount: cyc.fixedAmounts[it.id] != null ? cyc.fixedAmounts[it.id] : it.amount,
      standard: it.amount, accountId: it.accountId || "", sub: it.sub || "",
      date: Cycle.dateForDay(k, it.day, payday), src: "master"
    }));
    const oneOff = cyc.oneOff.map((o) => ({
      id: o.id, name: o.name, amount: o.amount, kind: "oneoff", accountId: o.accountId || "", sub: "",
      date: o.date || "", src: "oneoff"
    })).sort(byDate);
    const outgoings = [...fixed, ...oneOff].sort(byDate);
    const fixedTotal = sum(fixed, (x) => x.amount);
    const oneOffTotal = sum(oneOff, (x) => x.amount);
    const available = cyc.income - fixedTotal - oneOffTotal;

    const entries = data.entries.filter((e) => e.date >= start && e.date <= end);
    const catIds = new Set(data.categories.map((c) => c.id));
    const rows = data.categories.map((c) => {
      const mine = entries.filter((e) => e.catId === c.id);
      const budget = cyc.budgets[c.id] || 0;
      const spent = sum(mine.filter((e) => !e.planned), (e) => e.amount);
      const planned = sum(mine.filter((e) => e.planned), (e) => e.amount);
      return { cat: c, budget, spent, planned, remaining: budget - spent - planned };
    });
    // 削除済みカテゴリの支出も合計には含める
    const orphans = entries.filter((e) => !catIds.has(e.catId));
    if (orphans.length) {
      const spent = sum(orphans.filter((e) => !e.planned), (e) => e.amount);
      const planned = sum(orphans.filter((e) => e.planned), (e) => e.amount);
      rows.push({
        cat: { id: "_orphan", name: "削除済みカテゴリ", color: "#93a0c2" },
        budget: 0, spent, planned, remaining: -spent - planned
      });
    }

    const budgetsTotal = sum(rows, (r) => r.budget);
    const spentTotal = sum(rows, (r) => r.spent);
    const plannedTotal = sum(rows, (r) => r.planned);
    // カテゴリ別の予測を立てていない月は、使えるお金全体を予算として残りを出す。
    // 振り分けに一度も手を付けていない月は、標準の金額だけで残りを出すと誤解を招くので0のままにする
    const stored = data.cycles[k] || {};
    const started = ["income", "oneOff", "fixedAmounts", "deposited"].some((f) => stored[f] != null);
    const pool = budgetsTotal > 0 ? budgetsTotal : started ? Math.max(0, available) : 0;
    const remaining = pool - spentTotal - plannedTotal;

    const isCurrent = todayIso >= start && todayIso <= end;
    let daysLeft = 0;
    if (todayIso < start) daysLeft = Cycle.daysBetween(start, end) + 1;
    else if (isCurrent) daysLeft = Cycle.daysBetween(todayIso, end) + 1;
    const perDay = daysLeft > 0 ? Math.floor(remaining / daysLeft) : 0;

    // 予定の流れ: 固定費・単発の支出・変動費の予定を日付順に並べる
    const plannedEvents = entries
      .filter((e) => e.planned)
      .map((e) => {
        const cat = data.categories.find((c) => c.id === e.catId);
        return {
          id: e.id, name: (cat ? cat.name : "削除済みカテゴリ") + (e.memo ? `(${e.memo})` : ""),
          amount: e.amount, kind: "planned", date: e.date, src: "entry"
        };
      });
    const timeline = [...outgoings, ...plannedEvents].sort(byDate);
    let cum = 0;
    timeline.forEach((ev) => { cum += ev.amount; ev.cumulative = cum; });

    return {
      key: k, start, end, isCurrent, daysLeft, perDay, cyc, pool,
      days: Cycle.daysBetween(start, end) + 1,
      fixed, oneOff, outgoings, fixedTotal, oneOffTotal, available,
      rows, budgetsTotal, spentTotal, plannedTotal, remaining,
      unallocated: available - budgetsTotal,
      timeline, entries
    };
  }

  // 給料をどの口座にいくら入れるか。s は summary() の結果。
  // 固定費と予定を口座ごとに集計し、使えるお金は freeAccountId の口座に足す
  function allocation(data, s) {
    const items = [...s.fixed, ...s.oneOff];
    const known = new Set(data.accounts.map((a) => a.id));
    const free = Math.max(0, s.available); // 足りない月は入れるお金がない
    const freeId = known.has(data.settings.freeAccountId) ? data.settings.freeAccountId : "";
    const deposited = (data.cycles[s.key] || {}).deposited || {};
    const build = (account, mine, freePart) => {
      const total = sum(mine, (x) => x.amount) + freePart;
      const paid = account && deposited[account.id] != null ? deposited[account.id] : null;
      return {
        account, items: mine.filter((x) => x.amount !== 0), free: freePart, total,
        paid, done: paid === total && total > 0
      };
    };
    const rows = data.accounts.map((a) =>
      build(a, items.filter((x) => x.accountId === a.id), a.id === freeId ? free : 0));
    const loose = build(null, items.filter((x) => !known.has(x.accountId)), 0);
    return {
      rows,
      unassigned: loose.items.length ? loose : null,
      freeUnplaced: freeId ? 0 : free,
      shortage: Math.max(0, -s.available)
    };
  }

  // 過去に入れた予定のうち、このサイクルにまだないもの(新しい順・同じ名前は1つ)
  function pastPlans(data, k) {
    const seen = new Set(getCycle(data, k).oneOff.map((o) => o.name));
    const found = [];
    Object.keys(data.cycles).filter((x) => x < k).sort().reverse().forEach((x) => {
      (data.cycles[x].oneOff || []).forEach((o) => {
        if (seen.has(o.name)) return;
        seen.add(o.name);
        found.push(o);
      });
    });
    return found.slice(0, 6);
  }

  // サイクルのカテゴリ別の実績。手入力(マネーフォワードの数字の転記)を優先し、
  // なければ日付つきの記録(予定を除く)の合計を使う。どちらもなければnull
  function actualOf(data, k, catId, requireEnded) {
    const stored = data.cycles[k] || {};
    if (stored.actuals && stored.actuals[catId] != null) {
      return { value: stored.actuals[catId], source: "manual" };
    }
    const start = Cycle.startIso(k, data.settings.payday);
    const end = Cycle.endIso(k, data.settings.payday);
    // 終わっていないサイクルの記録は途中経過なので、目安や精度の計算(requireEnded)では使わない
    if (requireEnded && end >= Fmt.todayIso()) return null;
    const mine = data.entries.filter((e) => e.catId === catId && !e.planned && e.date >= start && e.date <= end);
    if (!mine.length) return null;
    return { value: sum(mine, (e) => e.amount), source: "entries" };
  }

  // 過去(kより前)の実績から、予測の目安を出す。前回・直近3回平均・直近6回の最大
  function reference(data, k, catId) {
    const past = [];
    for (let i = 1; i <= 6; i++) {
      const a = actualOf(data, Cycle.shift(k, -i), catId, true);
      if (a) past.push(a.value);
    }
    if (!past.length) return null;
    const recent = past.slice(0, 3);
    return {
      count: past.length,
      last: past[0],
      avg3: Math.round(sum(recent, (v) => v) / recent.length),
      max: Math.max(...past)
    };
  }

  // 予測と実績の比較(カテゴリごと)。実績のあるカテゴリだけ合計に含める
  function review(data, k, requireEnded) {
    const cyc = getCycle(data, k);
    const rows = data.categories.map((c) => {
      const a = actualOf(data, k, c.id, requireEnded);
      const budget = cyc.hasPlan ? cyc.budgets[c.id] || 0 : null;
      return {
        cat: c, budget, actual: a ? a.value : null, source: a ? a.source : null,
        diff: a && budget != null ? a.value - budget : null
      };
    });
    const both = rows.filter((r) => r.diff != null);
    return {
      rows,
      forecastTotal: sum(both, (r) => r.budget),
      actualTotal: sum(both, (r) => r.actual),
      hasComparison: both.length > 0
    };
  }

  // 直近(kを含む最大6サイクル)の予測の当たり具合。予測と実績が両方あるサイクルのみ
  function accuracy(data, k) {
    const cycles = [];
    for (let i = 0; i < 6; i++) {
      const key = Cycle.shift(k, -i);
      const r = review(data, key, true);
      if (!r.hasComparison || r.forecastTotal <= 0) continue;
      const diff = r.actualTotal - r.forecastTotal;
      cycles.push({
        key, start: Cycle.startIso(key, data.settings.payday),
        forecast: r.forecastTotal, actual: r.actualTotal, diff, pct: diff / r.forecastTotal
      });
    }
    if (!cycles.length) return { cycles, meanAbsPct: null, meanPct: null };
    return {
      cycles,
      meanAbsPct: sum(cycles, (c) => Math.abs(c.pct)) / cycles.length,
      meanPct: sum(cycles, (c) => c.pct) / cycles.length
    };
  }

  return { getCycle, summary, allocation, pastPlans, actualOf, reference, review, accuracy };
})();
