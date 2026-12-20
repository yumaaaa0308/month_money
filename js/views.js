// 画面描画(HTML文字列を組み立てる)
const Views = (() => {
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- 部品 ----------
  // 計算結果の数字。入力中は app.js が data-out を目印に書き換える
  const out = (s, key) => `<b data-out="${key}" class="${s[key] < 0 ? "neg" : ""}">${Fmt.yen(s[key])}</b>`;

  // その場で保存される金額の入力欄(保存先は app.js の LIVE)
  const amountInput = (type, id, value, label, placeholder = "0") => `
    <input type="text" inputmode="numeric" class="comma-input-yen amount" data-live="${type}" data-id="${id}"
      value="${value == null ? "" : Fmt.inputYen(value)}" placeholder="${placeholder}" aria-label="${esc(label)}">`;

  const line = (name, amount, cls = "") => `<div class="line ${cls}"><span>${name}</span><b>${Fmt.yen(amount)}</b></div>`;

  // 期間の切り替えと使えるお金。画面の上に固定する
  const top = (s) => `
    <div class="top">
      <div class="month-nav">
        <button type="button" class="btn-icon" aria-label="前の期間" data-action="cycle-prev">‹</button>
        <span>${Fmt.md(s.start)} 〜 ${Fmt.md(s.end)}</span>
        <button type="button" class="btn-icon" aria-label="次の期間" data-action="cycle-next">›</button>
      </div>
      <div class="available"><span>使えるお金</span>${out(s, "available")}</div>
    </div>`;

  const accountLabel = (data, o) => {
    const a = data.accounts.find((x) => x.id === o.accountId);
    return a ? esc([a.name, o.sub].filter(Boolean).join(" ")) : `<span class="warn-text">口座未設定</span>`;
  };
  const accountOptions = (data, selectedId) => data.accounts
    .map((a) => `<option value="${a.id}" ${a.id === selectedId ? "selected" : ""}>${esc(a.name)}</option>`)
    .join("");

  // 名前(押すと編集) + その場で保存される金額の1行
  const row = (type, o, sub) => `
    <div class="row">
      <button type="button" class="row-name" data-action="edit-${type}" data-id="${o.id}">
        ${esc(o.name)}<small>${sub} ›</small>
      </button>
      ${amountInput(type, o.id, o.amount, o.name + "の金額")}
    </div>`;
  const planSub = (data, o) => `${o.date ? Fmt.md(o.date) + "・" : ""}${accountLabel(data, o)}`;

  // ---------- 振り分け ----------
  function accounts(data, s) {
    const al = Calc.allocation(data, s);
    const lines = al.rows.filter((r) => r.total > 0).map((r) =>
      line(esc(r.account.name) + (r.free ? ` <small>使えるお金を含む</small>` : ""), r.total));
    if (al.unassigned) lines.push(line("口座未設定", al.unassigned, "warn-text"));
    if (al.freeUnplaced) lines.push(`<button type="button" class="link-btn" data-action="goto" data-view="settings">使えるお金を入れる口座を選ぶ ›</button>`);
    return lines.length ? `<div class="card result"><h2>口座に入れる金額</h2>${lines.join("")}</div>` : "";
  }

  const MEMO_EXAMPLE = ["給料 25万", "固定費", " 積立：3万 (A銀行 定期)", " カード：5万 (B銀行)", "交際費(予定) B銀行", " 12/30 忘年会：5000円", " 映画：2000円"].join("&#10;");
  const memoInput = `<textarea name="memo" rows="9" aria-label="取り込むメモ" placeholder="${MEMO_EXAMPLE}" required></textarea>`;

  // まだ何も入っていないときの画面
  const welcome = () => `
    <h1 class="title">いつものメモを貼り付けてください</h1>
    <form id="memo-form">
      ${memoInput}
      <button type="submit" class="btn btn-primary btn-block">計算する</button>
      <button type="button" class="link-btn link-center" data-action="start-manual">メモを使わずに入力する</button>
    </form>`;

  function renderAlloc(data, s, manual) {
    const blank = !s.income && !data.fixedItems.length && !data.accounts.length && !s.oneOff.length;
    if (blank && !manual) return welcome();

    return `
      ${top(s)}
      <div class="alloc-grid">
        <div id="accounts">${accounts(data, s)}</div>
        <div class="card">
          <div class="row">
            <h2>給料</h2>
            ${amountInput("income", "", s.income || null, "給料(手取り)")}
          </div>
          <div class="group"><h2>固定費</h2>${out(s, "fixedTotal")}</div>
          ${s.fixed.map((o) => row("fixed", o, accountLabel(data, o))).join("")}
          <button type="button" class="link-btn" data-action="add-fixed">＋ 固定費を追加</button>
          <div class="group"><h2>予定</h2>${out(s, "oneOffTotal")}</div>
          ${s.oneOff.map((o) => row("plan", o, planSub(data, o))).join("")}
          <button type="button" class="link-btn" data-action="add-plan">＋ 予定を追加</button>
        </div>
      </div>`;
  }

  // ---------- カレンダー ----------
  // month("YYYY-MM")の1日〜末日を日曜始まりの表に並べる。日付を押すとその日の予定(dayModal)。
  // 計算は給料日で区切るので、上にはこの月にかかる期間(ふつうは2つ)の使えるお金を出す
  function renderCalendar(data, month) {
    const { payday } = data.settings;
    const today = Fmt.todayIso();
    const [y, m] = month.split("-").map(Number);
    const days = new Date(y, m, 0).getDate();
    const lead = new Date(y, m - 1, 1).getDay();
    const paydayIso = Cycle.startIso(month, payday);
    const byDate = Calc.plansByDate(data);

    const cells = Array.from({ length: lead }, () => "<span></span>");
    for (let day = 1; day <= days; day++) {
      const iso = `${month}-${String(day).padStart(2, "0")}`;
      const list = byDate[iso];
      const total = list ? list.reduce((t, o) => t + o.amount, 0) : null;
      const isPayday = iso === paydayIso;
      cells.push(`
        <button type="button" class="day dow${(lead + day - 1) % 7}${iso === today ? " today" : ""}${list ? " has" : ""}"
          data-action="open-day" data-date="${iso}"
          aria-label="${Fmt.mdw(iso)}${isPayday ? " 給料日" : ""}${list ? " " + Fmt.yen(total) : ""}">
          <span>${day}</span>${isPayday ? "<i>給料日</i>" : ""}${list ? `<b>${Fmt.inputYen(total)}</b>` : ""}
        </button>`);
    }

    const keys = [...new Set([`${month}-01`, `${month}-${days}`].map((d) => Cycle.keyForDate(d, payday)))];
    const periods = keys.map((k) => {
      const s = Calc.summary(data, k);
      return `
        <button type="button" class="period" data-action="open-alloc" data-key="${k}">
          <small>${Fmt.md(s.start)}〜${Fmt.md(s.end)} ›</small>
          <b class="${s.available < 0 ? "neg" : ""}">${Fmt.yen(s.available)}</b>
        </button>`;
    }).join("");

    return `
      <div class="top">
        <div class="month-nav">
          <button type="button" class="btn-icon" aria-label="前の月" data-action="month-prev">‹</button>
          <span class="month-title">${y}年${m}月</span>
          <button type="button" class="btn-icon" aria-label="次の月" data-action="month-next">›</button>
        </div>
        <div class="periods-cap">使えるお金(${payday}日の給料日で区切った期間)</div>
        <div class="periods">${periods}</div>
      </div>
      <div class="card cal">
        ${Object.keys(byDate).length ? "" : `<p class="note cal-note">日付を押すと、その日の予定を入れられます</p>`}
        <div class="cal-grid">
          ${Fmt.DOW.map((w, i) => `<span class="dow dow${i}">${w}</span>`).join("")}
          ${cells.join("")}
        </div>
      </div>`;
  }

  // ---------- 予測 ----------
  function renderPlan(data, s) {
    const today = Fmt.todayIso();
    const started = s.start <= today; // 始まっていない期間に実績の欄は出さない
    const cls = started ? "frow with-actual" : "frow";
    const prev = Cycle.shift(Cycle.keyForDate(today, data.settings.payday), -1);
    const period = (k) => `${Fmt.md(Cycle.startIso(k, data.settings.payday))}〜${Fmt.md(Cycle.endIso(k, data.settings.payday))}`;

    const rows = s.rows.map((r) => {
      const typed = r.actual && r.actual.source === "manual";
      return `
      <div class="${cls}">
        <span>${esc(r.cat.name)}${r.average != null ? `<small>過去の平均 ${Fmt.yen(r.average)}</small>` : ""}</span>
        ${amountInput("budget", r.cat.id, r.budget, r.cat.name + "の予測")}
        ${started ? amountInput("actual", r.cat.id, typed ? r.actual.value : null, r.cat.name + "の実績", r.actual && !typed ? Fmt.inputYen(r.actual.value) : "") : ""}
      </div>`;
    }).join("");

    return `
      ${top(s)}
      <div class="card">
        <div class="${cls} fhead"><span></span><span>予測</span>${started ? "<span>実績</span>" : ""}</div>
        ${rows}
        <div class="${cls} ftotal"><span>合計</span>${out(s, "budgetsTotal")}${started ? out(s, "actualsTotal") : ""}</div>
        <div class="line"><span>使えるお金の残り</span>${out(s, "unallocated")}</div>
      </div>
      ${s.key > prev ? `<button type="button" class="link-btn link-center" data-action="open-cycle" data-key="${prev}">前回(${period(prev)})の実績を入れる</button>` : ""}`;
  }

  // ---------- 設定 ----------
  function renderSettings(data) {
    const chips = (list, type) => `
      <div class="chips">
        ${list.map((x) => `<button type="button" class="chip" data-action="edit-${type}" data-id="${x.id}">${esc(x.name)}</button>`).join("")}
        <button type="button" class="chip chip-add" data-action="add-${type}">＋ 追加</button>
      </div>`;
    return `
      <h1 class="title">設定</h1>
      <div class="card">
        <div class="row">
          <label for="payday">給料日(毎月)</label>
          <input type="number" id="payday" class="amount" min="1" max="31" inputmode="numeric" value="${data.settings.payday}">
        </div>
        ${data.accounts.length ? `
        <div class="row">
          <label for="free-account">使えるお金を入れる口座</label>
          <select id="free-account"><option value="">未設定</option>${accountOptions(data, data.settings.freeAccountId)}</select>
        </div>` : ""}
      </div>
      <div class="card"><h2>口座</h2>${chips(data.accounts, "account")}</div>
      <div class="card"><h2>予測のカテゴリ</h2>${chips(data.categories, "cat")}</div>
      <div class="card">
        <h2>データ(この端末の中だけに保存)</h2>
        <button type="button" class="menu" data-action="open-memo">メモから取り込む</button>
        <button type="button" class="menu" data-action="export-data">バックアップを書き出す</button>
        <button type="button" class="menu" data-action="import-data">バックアップを読み込む</button>
        <button type="button" class="menu neg" data-action="reset-data">すべて削除</button>
        <input type="file" id="import-file-input" accept="application/json,.json" hidden>
      </div>`;
  }

  // ---------- モーダル ----------
  // del: 削除ボタンの { action, id }(編集のときだけ)
  function modal(title, formId, body, submitLabel = "保存", del = null) {
    return `
      <div class="modal-backdrop" data-action="close-modal">
        <div class="modal-sheet" data-action="noop">
          <h2>${title}</h2>
          <form id="${formId}">
            ${body}
            ${del ? `<button type="button" class="link-btn link-center neg" data-action="${del.action}" data-id="${del.id}">削除</button>` : ""}
            <div class="modal-actions">
              <button type="button" class="btn btn-secondary" data-action="close-modal">戻る</button>
              <button type="submit" class="btn btn-primary">${submitLabel}</button>
            </div>
          </form>
        </div>
      </div>`;
  }
  const field = (label, input) => `<div class="field"><label>${label}</label>${input}</div>`;
  const nameField = (x, placeholder, max) =>
    field("名前", `<input type="text" name="name" value="${esc(x ? x.name : "")}" placeholder="${placeholder}" maxlength="${max}" required>`) +
    `<input type="hidden" name="recordId" value="${x ? x.id : ""}">`;
  const amountField = (x) =>
    field("金額", `<input type="text" inputmode="numeric" class="comma-input-yen" name="amount" value="${x ? Fmt.inputYen(x.amount) : ""}" placeholder="0" required>`);
  // 口座は一覧から選ぶか、その場で新しく作る
  const accountField = (data, selectedId) => field("口座", `
    ${data.accounts.length ? `
    <select name="accountId">
      <option value="">未設定</option>${accountOptions(data, selectedId)}<option value="_new">＋ 新しい口座</option>
    </select>` : ""}
    <input type="text" name="newAccount" placeholder="新しい口座の名前" maxlength="16" ${data.accounts.length ? "hidden" : ""}>`);

  // it / o は summary() の fixed / oneOff の要素(表示中の月の金額が入っている)。新規は null
  const fixedModal = (data, it) => modal(it ? "固定費" : "固定費を追加", "fixed-form",
    nameField(it, "例: 家賃", 30) + amountField(it) + accountField(data, it && it.accountId) +
    field("口座の内訳(任意)", `<input type="text" name="sub" value="${esc(it ? it.sub : "")}" placeholder="例: 定期" maxlength="12">`),
    "保存", it && { action: "delete-fixed", id: it.id });

  // o: 予定(date は "" で日付なし)。新規は null
  const planModal = (data, o) => modal(o ? "予定" : "予定を追加", "plan-form",
    nameField(o, "例: 忘年会", 30) + amountField(o) +
    field("日付(任意)", `<input type="date" name="date" value="${o ? o.date : ""}">`) +
    accountField(data, o ? o.accountId : data.settings.plannedAccountId || data.settings.freeAccountId),
    "保存", o && { action: "delete-plan", id: o.id });

  const accountModal = (a) => modal(a ? "口座" : "口座を追加", "account-form",
    nameField(a, "例: A銀行", 16), "保存", a && { action: "delete-account", id: a.id });

  const catModal = (c) => modal(c ? "カテゴリ" : "カテゴリを追加", "cat-form",
    nameField(c, "例: 交通費", 12), "保存", c && { action: "delete-cat", id: c.id });

  // その日の予定(どの期間に入っているものも)と、追加の欄
  function dayModal(data, date) {
    const { payday } = data.settings;
    const list = Calc.plansByDate(data)[date] || [];
    const k = Cycle.keyForDate(date, payday);
    return modal(`${Fmt.mdw(date)}の予定`, "day-form", `
      <p class="note sheet-note">${Fmt.md(Cycle.startIso(k, payday))}〜${Fmt.md(Cycle.endIso(k, payday))} の期間で計算します</p>
      ${list.map((o) => `
      <button type="button" class="day-item" data-action="edit-plan" data-id="${o.id}">
        <span>${esc(o.name)}<small>${accountLabel(data, o)} ›</small></span><b>${Fmt.yen(o.amount)}</b>
      </button>`).join("")}
      <div class="day-add">
        <input type="text" name="name" placeholder="例: 忘年会" maxlength="30" aria-label="予定の名前" enterkeyhint="next" autocomplete="off" required>
        <input type="text" name="amount" inputmode="numeric" class="comma-input-yen" placeholder="金額" aria-label="金額" enterkeyhint="done" required>
      </div>
      <input type="hidden" name="date" value="${date}">`, "追加");
  }

  const memoModal = () => modal("メモから取り込む", "memo-form", memoInput, "次へ");

  // メモの取り込み内容の確認。plan は app.js の planImport() の結果
  function importModal(plan) {
    const item = (x, name) => line(`${name} <small>${esc([x.account, x.sub].filter(Boolean).join(" ")) || "口座未設定"}</small>`, x.amount);
    const section = (title, body) => (body ? `<div class="group"><h2>${title}</h2></div>${body}` : "");
    return modal(`${Fmt.md(plan.start)} 〜 ${Fmt.md(plan.end)} に取り込みます`, "import-form", `
      ${plan.errors.length ? `<div class="notice">読み取れない行は取り込みません<br>${plan.errors.map(esc).join("<br>")}</div>` : ""}
      ${plan.income != null ? line("給料", plan.income) : ""}
      ${section("固定費", plan.pairs.map(({ x }) => item(x, esc(x.name))).join(""))}
      ${section("予定", plan.addPlanned.map((x) =>
        item(x, `${x.date ? Fmt.md(x.date) + " " : ""}${esc(x.name)}${x.period ? ` <small class="warn-text">${x.period} の期間</small>` : ""}`)).join(""))}
      ${plan.dupCount ? `<p class="note">登録済みの予定 ${plan.dupCount}件は追加しません</p>` : ""}
      ${plan.untouched.length ? `
      <div class="notice">メモにない固定費があります。チェックすると削除します
        ${plan.untouched.map((it) => `
        <label class="toggle-row"><input type="checkbox" name="remove" value="${it.id}"><span>${esc(it.name)} ${Fmt.yen(it.amount)}</span></label>`).join("")}
      </div>` : ""}`, "取り込む");
  }

  return {
    accounts, renderAlloc, renderCalendar, renderPlan, renderSettings,
    fixedModal, planModal, dayModal, accountModal, catModal, memoModal, importModal
  };
})();
