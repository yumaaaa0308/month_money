// 給料日サイクルの日付計算と、振り分け・予測の集計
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
  function daysBetween(aIso, bIso) {
    return Math.round((Fmt.parseIso(bIso) - Fmt.parseIso(aIso)) / 86400000);
  }

  // 最初に開くサイクル: 給料日まで14日以内なら次のサイクル(来月の計画を立てる時期)
  function planningKey(todayIso, payday) {
    const cur = keyForDate(todayIso, payday);
    const next = shift(cur, 1);
    return daysBetween(todayIso, startIso(next, payday)) <= 14 ? next : cur;
  }

  return { shift, startIso, endIso, keyForDate, planningKey };
})();

const Calc = (() => {
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

  // そのサイクルに入れた値。なければ、いちばん近い過去のサイクルの値を引き継ぐ
  function carried(data, k, pick, fallback) {
    const keys = Object.keys(data.cycles).filter((x) => x <= k).sort().reverse();
    for (const x of keys) {
      const v = pick(data.cycles[x]);
      if (v != null) return v;
    }
    return fallback;
  }

  function summary(data, k) {
    const { payday, defaultIncome } = data.settings;
    const income = carried(data, k, (c) => c.income, defaultIncome);
    const fixed = data.fixedItems.map((it) => ({
      id: it.id, name: it.name, accountId: it.accountId || "", sub: it.sub || "",
      amount: carried(data, k, (c) => c.fixedAmounts && c.fixedAmounts[it.id], it.amount)
    }));
    // 予定は引き継がない。日付順で、日付のないものは最後
    const oneOff = ((data.cycles[k] || {}).oneOff || [])
      .map((o) => ({ id: o.id, name: o.name, amount: o.amount, date: o.date || "", accountId: o.accountId || "", sub: "" }))
      .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    const fixedTotal = sum(fixed, (x) => x.amount);
    const oneOffTotal = sum(oneOff, (x) => x.amount);
    // 給料がまだ入っていない月は計算できないので null(画面では「—」)
    const available = income ? income - fixedTotal - oneOffTotal : null;

    const budgets = carried(data, k, (c) => c.budgets, {});
    const rows = data.categories.map((cat) => ({
      cat, budget: budgets[cat.id] || 0, actual: actualOf(data, k, cat.id), average: averageOf(data, k, cat.id)
    }));
    const budgetsTotal = sum(rows, (r) => r.budget);

    return {
      key: k, start: Cycle.startIso(k, payday), end: Cycle.endIso(k, payday),
      income, fixed, oneOff, fixedTotal, oneOffTotal, available,
      budgets, rows, budgetsTotal, unallocated: income ? available - budgetsTotal : null,
      actualsTotal: sum(rows, (r) => (r.actual ? r.actual.value : 0))
    };
  }

  // 給料をどの口座にいくら入れるか。s は summary() の結果。
  // 固定費と予定を口座ごとに集計し、使えるお金は freeAccountId の口座に足す
  function allocation(data, s) {
    const items = [...s.fixed, ...s.oneOff];
    const known = new Set(data.accounts.map((a) => a.id));
    const free = Math.max(0, s.available); // 足りない月は入れるお金がない
    const freeId = known.has(data.settings.freeAccountId) ? data.settings.freeAccountId : "";
    const rows = data.accounts.map((account) => {
      const part = account.id === freeId ? free : 0;
      return { account, free: part, total: sum(items.filter((x) => x.accountId === account.id), (x) => x.amount) + part };
    });
    return {
      rows,
      unassigned: sum(items.filter((x) => !known.has(x.accountId)), (x) => x.amount),
      freeUnplaced: freeId ? 0 : free
    };
  }

  // カテゴリ別の実績。手入力(マネーフォワードの数字の転記)を優先し、
  // なければ以前の版で付けた支出の記録(予定を除く)の合計を使う。どちらもなければnull
  function actualOf(data, k, catId) {
    const stored = data.cycles[k] || {};
    if (stored.actuals && stored.actuals[catId] != null) return { value: stored.actuals[catId], source: "manual" };
    const start = Cycle.startIso(k, data.settings.payday);
    const end = Cycle.endIso(k, data.settings.payday);
    const mine = data.entries.filter((e) => e.catId === catId && !e.planned && e.date >= start && e.date <= end);
    return mine.length ? { value: sum(mine, (e) => e.amount), source: "entries" } : null;
  }

  // 予測の目安: kより前の6サイクルのうち、実績のある直近3回の平均。
  // 終わっていないサイクルの記録は途中経過なので使わない
  function averageOf(data, k, catId) {
    const past = [];
    for (let i = 1; i <= 6 && past.length < 3; i++) {
      const key = Cycle.shift(k, -i);
      const a = actualOf(data, key, catId);
      if (a && (a.source === "manual" || Cycle.endIso(key, data.settings.payday) < Fmt.todayIso())) past.push(a.value);
    }
    return past.length ? Math.round(sum(past, (v) => v) / past.length) : null;
  }

  // 日付ごとの予定(すべての期間)。カレンダー用。日付なしの予定は含まない
  function plansByDate(data) {
    const out = {};
    Object.values(data.cycles).forEach((c) => (c.oneOff || []).forEach((o) => {
      if (o.date) (out[o.date] = out[o.date] || []).push(o);
    }));
    return out;
  }

  return { summary, allocation, plansByDate };
})();
