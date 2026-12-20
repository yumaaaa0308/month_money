// やりくりメモの読み取り
//
//   給料 25万
//   固定費
//    積立：3万 (A銀行 定期)        ← 名前：金額 (口座 内訳)
//   交際費(予定) B銀行             ← 見出しの口座は、その下の行の初期値
//    12/30 忘年会：5000円
//    スタジオ：2000円              ← 日付は省略できる
const Memo = (() => {
  const norm = (s) => String(s).normalize("NFKC").trim();
  const sameName = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();
  const pad = (n) => String(n).padStart(2, "0");

  // 月日に年を補う。サイクル内に入る年、なければいちばん近い年
  function resolveDate(m, d, start, end) {
    const y0 = Number(start.slice(0, 4)), y1 = Number(end.slice(0, 4));
    const away = (x) => (x < start ? Date.parse(start) - Date.parse(x) : x > end ? Date.parse(x) - Date.parse(end) : 0);
    const valid = [...new Set([y0 - 1, y0, y1, y1 + 1])]
      .filter((y) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate())
      .map((y) => `${y}-${pad(m)}-${pad(d)}`)
      .sort((a, b) => away(a) - away(b));
    return valid[0] || null;
  }

  // "A銀行 定期" → 口座 "A銀行"・内訳 "定期"。登録済みの口座名と一致すれば全体を口座名とする
  function splitAccount(text, accounts) {
    const t = norm(text || "");
    if (!t) return { account: "", sub: "" };
    if (accounts.some((a) => sameName(a.name, t))) return { account: t, sub: "" };
    const [account, ...rest] = t.split(/\s+/);
    return { account, sub: rest.join(" ") };
  }

  const ITEM = /^(.*?)[\s:]*(\d[\d,]*(?:\.\d+)?)\s*(万)?\s*円?\s*(?:\(([^()]*)\))?$/;
  const DATE = /^(\d{1,2})(?:\/(\d{1,2})(?!\d)|月(\d{1,2})日)\s*/;

  // → { income, items: [{ kind: "fixed"|"planned", name, amount, date, account, sub }], plannedAccount, errors }
  function parse(text, start, end, accounts) {
    const out = { income: null, items: [], plannedAccount: "", errors: [] };
    let section = "planned"; // 見出しのない行は予定とみなす
    let sectionAccount = "";

    String(text).split(/\r?\n/).forEach((raw) => {
      const line = norm(raw).replace(/^[・•*\-\s]+/, "");
      if (!line || line.startsWith("【")) return;

      // 計算結果の部分は、取り込まずに計算し直す
      if (/使えるお金|口座の内訳/.test(line)) { section = "result"; return; }

      const hit = line.match(ITEM);
      const amount = hit ? Math.round(parseFloat(hit[2].replace(/,/g, "")) * (hit[3] ? 10000 : 1)) : null;

      if (hit && /^(給料|給与|手取り|収入)/.test(line)) { out.income = amount; return; }

      const head = !hit && line.match(/^(固定費|交際費|予定)(?:\([^()]*\))?\s*:?\s*(.*)$/);
      if (head) {
        section = head[1] === "固定費" ? "fixed" : "planned";
        sectionAccount = head[2].replace(/:$/, "");
        if (section === "planned") out.plannedAccount = splitAccount(sectionAccount, accounts).account;
        return;
      }
      if (section === "result") return;

      const dm = line.match(DATE);
      const date = dm ? resolveDate(Number(dm[1]), Number(dm[2] || dm[3]), start, end) : "";
      const body = dm ? line.slice(dm[0].length).match(ITEM) : hit;
      if (!body || !body[1] || date === null || (section === "planned" && !amount)) {
        out.errors.push(raw.trim());
        return;
      }
      out.items.push({
        kind: section, name: body[1], amount, date,
        ...splitAccount(body[4] || sectionAccount, accounts)
      });
    });
    return out;
  }

  return { parse, sameName };
})();
