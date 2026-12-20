// データ保存(localStorageのみ・サーバー送信なし)
const Storage = (() => {
  const KEY = "budgetApp:v1";

  function defaultData() {
    const names = ["食費", "日用品", "交際費", "医療費", "美容室"];
    return {
      version: 2,
      // plannedAccountId: 予定の口座の初期値(前回使った口座) / freeAccountId: 使えるお金を入れる口座。どちらも "" は未設定
      // defaultIncome: どのサイクルにも給料が入っていないときの金額(以前の版の設定)
      settings: { payday: 25, defaultIncome: 0, plannedAccountId: "", freeAccountId: "" },
      // 口座: { id, name }
      accounts: [],
      // 予測のカテゴリ: { id, name }
      categories: names.map((name, i) => ({ id: "c" + (i + 1), name })),
      // 固定費: { id, name, amount(最初に入れた金額), accountId, sub: 口座の内訳(定期など) }
      fixedItems: [],
      // 給料日サイクルごとの値。キーは給料日の属する月 "YYYY-MM"
      //   { income, fixedAmounts: { 固定費id: 円 }, budgets: { カテゴリid: 円 } ← ないものは前のサイクルから引き継ぐ,
      //     oneOff: [{ id, name, amount, date(""は未定), accountId }], actuals: { カテゴリid: 円 } }
      cycles: {},
      // 以前の版で付けた支出の記録: { id, date, catId, amount, memo, planned }。実績の合計にだけ使う
      entries: []
    };
  }

  // 以前の版では、給料と固定費はサイクルごとの上書きがなければ標準の金額だった。
  // 引き継ぎ方式でも同じ金額に見えるように、各サイクルに書き込む
  function migrate(d) {
    const keys = Object.keys(d.cycles).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();
    if (!keys.length) return;
    const last = keys[keys.length - 1];
    for (let k = keys[0]; k <= last; k = Cycle.shift(k, 1)) {
      const c = d.cycles[k] || (d.cycles[k] = {});
      if (c.income == null && d.settings.defaultIncome) c.income = d.settings.defaultIncome;
      const own = c.fixedAmounts || {};
      c.fixedAmounts = Object.fromEntries(d.fixedItems.map((it) => [it.id, own[it.id] != null ? own[it.id] : it.amount]));
    }
    // 最後のサイクルだけの金額は、その次で標準に戻す
    const end = d.cycles[last];
    const back = d.fixedItems.filter((it) => end.fixedAmounts[it.id] !== it.amount).map((it) => [it.id, it.amount]);
    const next = {};
    if (back.length) next.fixedAmounts = Object.fromEntries(back);
    if (d.settings.defaultIncome && end.income !== d.settings.defaultIncome) next.income = d.settings.defaultIncome;
    if (Object.keys(next).length) d.cycles[Cycle.shift(last, 1)] = next;
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaultData();
      const p = JSON.parse(raw);
      const base = defaultData();
      const data = {
        version: base.version,
        settings: { ...base.settings, ...(p.settings || {}) },
        accounts: Array.isArray(p.accounts) ? p.accounts : [],
        categories: Array.isArray(p.categories) ? p.categories : base.categories,
        fixedItems: Array.isArray(p.fixedItems) ? p.fixedItems : [],
        cycles: p.cycles && typeof p.cycles === "object" ? p.cycles : {},
        entries: Array.isArray(p.entries) ? p.entries : []
      };
      if (!p.version) migrate(data);
      return data;
    } catch (e) {
      console.error("Failed to load data, resetting.", e);
      return defaultData();
    }
  }

  function save(data) {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      console.error("Failed to save data.", e);
      return false;
    }
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  return { KEY, load, save, uid, defaultData };
})();

const Fmt = (() => {
  const pad = (n) => String(n).padStart(2, "0");
  const DOW = ["日", "月", "火", "水", "木", "金", "土"];

  function yen(n) {
    if (n == null) return "—";
    const v = Math.round(n);
    return (v < 0 ? "-¥" : "¥") + Math.abs(v).toLocaleString("ja-JP");
  }
  function inputYen(n) {
    return Math.round(n || 0).toLocaleString("ja-JP");
  }
  function num(str) {
    const cleaned = String(str == null ? "" : str).replace(/,/g, "").trim();
    if (cleaned === "") return 0;
    const n = parseFloat(cleaned);
    return isNaN(n) ? 0 : n;
  }
  function iso(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function parseIso(s) {
    const [y, m, d] = String(s).split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function md(isoStr) {
    const d = parseIso(isoStr);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  function mdw(isoStr) {
    const d = parseIso(isoStr);
    return `${md(isoStr)}(${DOW[d.getDay()]})`;
  }
  // 全角・半角や大文字・小文字、前後の空白の違いは同じ名前とみなす
  function sameName(a, b) {
    const norm = (s) => String(s).normalize("NFKC").trim().toLowerCase();
    return norm(a) === norm(b);
  }
  function todayIso() {
    return iso(new Date());
  }
  return { yen, inputYen, num, iso, parseIso, md, mdw, todayIso, DOW, sameName };
})();
