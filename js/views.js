// 画面描画(HTML文字列を組み立てる)
const Views = (() => {
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const neg = (n) => (n < 0 ? "neg" : "");

  // ---------- 共通: サイクル切り替え ----------
  // planning: 振り分け・予測(これからの計画)の画面。戻る先が「次の給料日」になることがある
  function cycleNav(data, s, planning) {
    const { y, m } = Cycle.parseKey(s.key);
    const today = Fmt.todayIso();
    const payday = data.settings.payday;
    const sub = s.isCurrent
      ? `今のサイクル・残り${s.daysLeft}日`
      : today < s.start && Cycle.daysBetween(today, s.start) <= 31
        ? `次の給料日 ${Fmt.mdw(s.start)}・あと${Cycle.daysBetween(today, s.start)}日`
        : `${y}年${m}月${payday}日の給料日から`;
    const cur = Cycle.keyForDate(today, payday);
    const home = planning ? Cycle.planningKey(today, payday) : cur;
    return `
      <div class="card nav-card">
        <div class="month-nav">
          <button type="button" class="btn-icon" aria-label="前の期間" data-action="cycle-prev">‹</button>
          <div class="month-nav-main">
            <div class="month-nav-label">${Fmt.md(s.start)} 〜 ${Fmt.md(s.end)}</div>
            <div class="month-nav-sub">${sub}</div>
          </div>
          <button type="button" class="btn-icon" aria-label="次の期間" data-action="cycle-next">›</button>
        </div>
        ${s.key === home ? "" : `<button type="button" class="btn btn-secondary btn-block" style="margin-top:10px" data-action="cycle-today">${home === cur ? "今のサイクル" : "次の給料日の計画"}に戻る</button>`}
      </div>`;
  }

  function bar(r) {
    const denom = Math.max(r.budget, r.spent + r.planned, 1);
    const over = r.spent + r.planned > r.budget;
    const color = over ? "var(--bad)" : r.cat.color;
    return `
      <div class="bar">
        <div class="bar-seg" style="width:${(r.spent / denom) * 100}%;background:${color}"></div>
        <div class="bar-seg bar-planned" style="width:${(r.planned / denom) * 100}%;background:${color}"></div>
        ${over && r.budget > 0 ? `<div class="bar-mark" style="left:${(r.budget / denom) * 100}%"></div>` : ""}
      </div>`;
  }

  // ---------- 振り分け(給料日前のメモ) ----------
  const accountOf = (data, id) => data.accounts.find((a) => a.id === id);
  const accountLabel = (data, o) => {
    const a = accountOf(data, o.accountId);
    return a ? esc([a.name, o.sub].filter(Boolean).join(" ")) : `<span class="warn-text">口座未設定</span>`;
  };
  function accountOptions(data, selectedId, emptyLabel) {
    return `<option value="">${emptyLabel}</option>` + data.accounts
      .map((a) => `<option value="${a.id}" ${a.id === selectedId ? "selected" : ""}>${esc(a.name)}</option>`)
      .join("");
  }

  // 計算結果の部分。金額の入力中はここだけ描き直す
  function allocResult(data, s) {
    const al = Calc.allocation(data, s);
    const open = data.settings.showBreakdown;
    const breakdown = (r) => (open
      ? r.items.map((o) => `<div class="acct-item"><span>${esc(o.name)}${o.sub ? ` <small>${esc(o.sub)}</small>` : ""}</span><span>${Fmt.yen(o.amount)}</span></div>`).join("")
      : "");
    const rows = al.rows.map((r) => {
      const gap = r.paid == null ? 0 : r.total - r.paid;
      return `
      <div class="acct ${r.done ? "acct-done" : ""}">
        ${r.total > 0
          ? `<button type="button" class="check" role="checkbox" aria-checked="${r.done}" aria-label="${esc(r.account.name)}に入金済み" data-action="toggle-deposit" data-id="${r.account.id}"><span>✓</span></button>`
          : `<span class="check-space"></span>`}
        <div class="acct-main">
          <div class="acct-head"><span class="cat-name"><span class="dot" style="background:${r.account.color}"></span>${esc(r.account.name)}</span><b>${Fmt.yen(r.total)}</b></div>
          ${breakdown(r)}
          ${r.free ? `<div class="acct-item acct-free"><span>うち使えるお金</span><span>${Fmt.yen(r.free)}</span></div>` : ""}
          ${gap ? `<div class="acct-item warn-text"><span>入金済み ${Fmt.yen(r.paid)}</span><span>${gap > 0 ? "あと " : "入れすぎ "}${Fmt.yen(Math.abs(gap))}</span></div>` : ""}
        </div>
      </div>`;
    }).join("");
    const warnRow = (name, r) => `
      <div class="acct">
        <span class="check-space"></span>
        <div class="acct-main">
          <div class="acct-head"><span class="cat-name warn-text">${name}</span><b>${Fmt.yen(r.total)}</b></div>
          ${breakdown(r)}
        </div>
      </div>`;
    const targets = al.rows.filter((r) => r.total > 0);
    const doneCount = targets.filter((r) => r.done).length;
    const placed = al.rows.reduce((t, r) => t + r.total, 0) + (al.unassigned ? al.unassigned.total : 0) + al.freeUnplaced;
    return `
      <div class="card hero">
        <h2>自由費・食費・交際費に使えるお金</h2>
        <div class="big-number ${neg(s.available)}">${Fmt.yen(s.available)}</div>
        ${s.available > 0 ? `<div class="sub-number">1日あたり 約${Fmt.yen(Math.floor(s.available / s.days))}(${s.days}日間)</div>` : ""}
        <div class="formula">給料 ${Fmt.yen(s.cyc.income)} − 固定費 ${Fmt.yen(s.fixedTotal)} − 予定 ${Fmt.yen(s.oneOffTotal)}</div>
        ${al.shortage ? `<div class="hint neg">支払いが給料より ${Fmt.yen(al.shortage)} 多くなっています</div>` : ""}
        ${s.plannedTotal ? `<div class="hint">「予測」タブの変動費の予定 ${Fmt.yen(s.plannedTotal)} は、このお金の中から払う計算です</div>` : ""}
      </div>
      <div class="card deposit">
        <div class="card-head">
          <h2>口座ごとに入れる金額</h2>
          ${targets.length ? `<span class="${doneCount === targets.length ? "all-done" : ""}">${doneCount === targets.length ? "すべて入金済み ✓" : `入金済み ${doneCount}/${targets.length}`}</span>` : ""}
        </div>
        ${rows || `<div class="empty-state">口座がまだありません</div>`}
        ${al.unassigned ? warnRow("口座未設定", al.unassigned) : ""}
        ${al.freeUnplaced ? warnRow("使えるお金(入れる口座が未選択)", { total: al.freeUnplaced, items: [] }) : ""}
        <div class="total-row"><span>合計</span><b>${Fmt.yen(placed)}</b></div>
        ${data.accounts.length ? `
        <div class="fab-row" style="margin-top:12px">
          <button type="button" class="btn btn-secondary btn-small" aria-expanded="${!!open}" data-action="toggle-breakdown">${open ? "内訳を閉じる" : "内訳を見る"}</button>
          <button type="button" class="btn btn-secondary btn-small" data-action="copy-memo">メモでコピー</button>
        </div>
        <div class="inline-field">
          <label for="free-account">使えるお金を入れる口座</label>
          <select id="free-account">${accountOptions(data, data.settings.freeAccountId, "選択")}</select>
        </div>` : `<button type="button" class="btn btn-secondary btn-block" style="margin-top:10px" data-action="add-account">＋ 口座を追加</button>`}
      </div>`;
  }

  // 標準と違う金額のときだけ出す注記
  const overrideNote = (o) => (o.amount === o.standard ? "" : `
    <div class="er-note">今月だけ(標準 ${Fmt.yen(o.standard)})<button type="button" class="link-btn" data-action="make-standard" data-id="${o.id}">毎月この金額に</button></div>`);

  const MEMO_EXAMPLE = ["給料 25万", "固定費", " 積立：3万 (A銀行 定期)", " カード：5万 (B銀行)", "交際費(予定) B銀行", " 12/30 忘年会：5000円", " 映画：2000円"].join("&#10;");
  const memoForm = () => `
    <form id="memo-form">
      <textarea name="memo" rows="8" aria-label="取り込むメモ" placeholder="${MEMO_EXAMPLE}" required></textarea>
      <button type="submit" class="btn btn-primary btn-block" style="margin-top:10px">内容を確認して取り込む</button>
    </form>`;

  // まだ何も入っていないときの画面
  function allocWelcome(data, s) {
    return `
      ${cycleNav(data, s, true)}
      <div class="card hero">
        <h2>はじめに</h2>
        <p class="lead">いつものメモを貼り付けてください</p>
        <p class="note">給料・固定費・予定・口座をまとめて読み取り、使えるお金と、口座ごとに入れる金額を計算します。</p>
        ${memoForm()}
        <button type="button" class="btn btn-secondary btn-block" style="margin-top:10px" data-action="start-manual">メモを使わずに入力する</button>
      </div>`;
  }

  function renderAlloc(data, s, manual) {
    const blank = !s.cyc.income && !data.fixedItems.length && !data.accounts.length && !s.oneOff.length;
    if (blank && !manual) return allocWelcome(data, s);

    const fixedRows = s.fixed.map((o) => `
      <div class="edit-row">
        <div class="er-main">
          <div class="er-name">${esc(o.name)}</div>
          <div class="er-sub">${accountLabel(data, o)}</div>
          <div id="std_${o.id}">${overrideNote(o)}</div>
        </div>
        <input type="text" inputmode="numeric" class="comma-input-yen er-input" placeholder="0" aria-label="${esc(o.name)}の金額" data-fixed-id="${o.id}" value="${Fmt.inputYen(o.amount)}">
        <button type="button" class="btn-icon" aria-label="${esc(o.name)}を編集" data-action="edit-fixed" data-id="${o.id}">✎</button>
      </div>`).join("");
    const plannedRows = s.oneOff.map((o) => `
      <div class="edit-row">
        <div class="er-main">
          <div class="er-name">${esc(o.name)}</div>
          <div class="er-sub">${Fmt.mdwOrTbd(o.date)}・${accountLabel(data, o)}</div>
        </div>
        <div class="li-amount">${Fmt.yen(o.amount)}</div>
        <button type="button" class="btn-icon" aria-label="${esc(o.name)}を編集" data-action="edit-oneoff" data-id="${o.id}">✎</button>
        <button type="button" class="btn-icon" aria-label="${esc(o.name)}を削除" data-action="delete-oneoff" data-id="${o.id}">🗑</button>
      </div>`).join("");
    const chips = Calc.pastPlans(data, s.key).map((o) =>
      `<button type="button" class="chip" data-action="reuse-plan" data-id="${o.id}">＋ ${esc(o.name)} ${Fmt.yen(o.amount)}</button>`).join("");
    const plannedAccount = accountOf(data, data.settings.plannedAccountId);

    return `
      ${cycleNav(data, s, true)}
      <div class="alloc-grid">
        <div id="alloc-result">${allocResult(data, s)}</div>
        <div id="alloc-form">
          <div class="card">
            <div class="inline-field" style="margin-top:0">
              <label for="alloc-income">給料(手取り)</label>
              <input type="text" inputmode="numeric" class="comma-input-yen er-input" id="alloc-income" placeholder="0" value="${s.cyc.income ? Fmt.inputYen(s.cyc.income) : ""}">
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h2>固定費</h2><span id="fixed-total">${Fmt.yen(s.fixedTotal)}</span></div>
            ${fixedRows || `<div class="empty-state">まだありません</div>`}
            <button type="button" class="btn btn-secondary btn-block" style="margin-top:12px" data-action="add-fixed">＋ 固定費を追加</button>
            ${fixedRows ? `<div class="hint">金額を変えると、この月だけに使います(自動で保存)</div>` : ""}
          </div>
          <div class="card">
            <div class="card-head"><h2>交際費などの予定</h2><span>${Fmt.yen(s.oneOffTotal)}</span></div>
            ${plannedRows}
            <form id="quick-form" class="quick-add">
              <input type="text" name="quick" autocomplete="off" enterkeyhint="done" aria-label="予定を1行で追加" placeholder="12/30 忘年会 5000">
              <button type="submit" class="btn btn-primary">追加</button>
            </form>
            <div class="hint">日付はなくても追加できます${plannedAccount ? `。口座は「${esc(plannedAccount.name)}」になります` : ""}<button type="button" class="link-btn" data-action="add-oneoff">項目ごとに入力</button></div>
            ${chips ? `<div class="chips" aria-label="前に入れた予定">${chips}</div>` : ""}
          </div>
        </div>
      </div>
      <details class="card" id="memo-box">
        <summary>メモからまとめて取り込む</summary>
        ${memoForm()}
      </details>
    `;
  }

  // メモの取り込み内容の確認。plan は app.js の planImport() の結果
  function importModal(plan) {
    const row = (name, sub, amount) => `
      <div class="edit-row">
        <div class="er-main"><div class="er-name">${name}</div>${sub ? `<div class="er-sub">${sub}</div>` : ""}</div>
        <div class="li-amount">${amount}</div>
      </div>`;
    const place = (x) => esc([x.account, x.sub].filter(Boolean).join(" ")) || `<span class="warn-text">口座なし</span>`;
    const fixed = plan.pairs.map(({ x, it }) => row(esc(x.name),
      place(it && !x.account ? { account: plan.accountNameOf(it), sub: it.sub } : x) +
      (!it ? ` <span class="badge new">新規</span>` : it.amount !== x.amount ? `・今月だけ(標準 ${Fmt.yen(it.amount)})` : ""),
      Fmt.yen(x.amount))).join("");
    const planned = plan.addPlanned.map((x) => row(esc(x.name),
      `${Fmt.mdwOrTbd(x.date)}${x.date && (x.date < plan.start || x.date > plan.end) ? ` <span class="badge warn">期間の外</span>` : ""}・${place(x.account ? x : { account: plan.defaultPlannedAccount })}`,
      Fmt.yen(x.amount))).join("");
    const section = (title, body) => (body ? `<div class="section-title">${title}</div>${body}` : "");
    return modal(`${Fmt.md(plan.start)}〜${Fmt.md(plan.end)} に取り込む内容`, "import-form", `
      ${plan.errors.length ? `<div class="notice">読み取れなかった行があります。取り込んだあとも入力欄に残します。<br>${plan.errors.map(esc).join("<br>")}</div>` : ""}
      ${plan.income != null ? row("給料", "", Fmt.yen(plan.income)) : ""}
      ${section("固定費", fixed)}
      ${section("予定", planned)}
      ${plan.dupCount ? `<div class="hint">登録済みと同じ予定 ${plan.dupCount}件は追加しません</div>` : ""}
      ${plan.newAccounts.length ? `<div class="hint">新しい口座: ${plan.newAccounts.map(esc).join("、")}</div>` : ""}
      ${plan.untouched.length ? `
        <div class="notice" style="margin-top:14px">メモにない固定費が登録されています。このまま計算に入るので、もう使わないものはチェックすると削除します。
          ${plan.untouched.map((it) => `
          <label class="toggle-row" style="margin-top:10px"><input type="checkbox" name="remove" value="${it.id}"><span>${esc(it.name)} ${Fmt.yen(it.amount)}</span></label>`).join("")}
        </div>` : ""}`, "取り込む");
  }

  // ---------- ホーム ----------
  function renderHome(data, s) {
    const hasBudget = s.budgetsTotal > 0;
    const notice = s.pool <= 0
      ? `<div class="card">
           <h2>このサイクルの計画がまだありません</h2>
           <p class="note">「振り分け」で給料・固定費・予定を入れると、使えるお金の残りがここに出ます。</p>
           <button class="btn btn-primary btn-block" data-action="goto" data-view="alloc">振り分けを開く</button>
           ${s.available > 0 ? `<button class="btn btn-secondary btn-block" style="margin-top:10px" data-action="use-standard">いつもの金額で始める(使えるお金 ${Fmt.yen(s.available)})</button>` : ""}
         </div>`
      : "";
    const sourceNote = hasBudget
      ? (s.cyc.hasPlan ? "" : "前回の「予測」の配分を引き継いでいます")
      : s.pool > 0 ? "「予測」で配分すると、カテゴリごとの残りも出ます" : "";

    // カテゴリ別に配分していない月は、使った額だけを出す
    const catCards = s.rows.map((r) => (!hasBudget ? `
      <div class="cat-card">
        <div class="cat-head" style="margin-bottom:0">
          <div class="cat-name"><span class="dot" style="background:${r.cat.color}"></span>${esc(r.cat.name)}</div>
          <div class="li-amount">${Fmt.yen(r.spent)}${r.planned ? ` <small class="cat-meta">＋予定 ${Fmt.yen(r.planned)}</small>` : ""}</div>
        </div>
      </div>` : `
      <div class="cat-card">
        <div class="cat-head">
          <div class="cat-name"><span class="dot" style="background:${r.cat.color}"></span>${esc(r.cat.name)}</div>
          <div class="cat-remain ${neg(r.remaining)}">${Fmt.yen(r.remaining)}</div>
        </div>
        ${bar(r)}
        <div class="cat-meta">予算 ${Fmt.yen(r.budget)} ／ 使用 ${Fmt.yen(r.spent)}${r.planned ? ` ／ 予定 ${Fmt.yen(r.planned)}` : ""}</div>
      </div>`)).join("");

    const recent = [...s.entries]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 5)
      .map((e) => entryRow(data, e, false))
      .join("");

    return `
      ${cycleNav(data, s)}
      ${notice}
      ${s.pool <= 0 && !s.spentTotal && !s.plannedTotal ? "" : `<div class="card hero">
        <h2>残りの使えるお金</h2>
        <div class="big-number ${neg(s.remaining)}">${Fmt.yen(s.remaining)}</div>
        <div class="sub-number">${hasBudget ? "変動費の予測" : "使えるお金"} ${Fmt.yen(s.pool)} ／ 使用 ${Fmt.yen(s.spentTotal)}${s.plannedTotal ? ` ／ 予定 ${Fmt.yen(s.plannedTotal)}` : ""}</div>
        ${sourceNote ? `<div class="hint">${sourceNote}</div>` : ""}
        ${s.pool > 0 && s.daysLeft > 0 ? `<div class="perday">1日あたり <b class="${neg(s.perDay)}">${Fmt.yen(s.perDay)}</b><span>(残り${s.daysLeft}日)</span></div>` : ""}
      </div>`}
      <button class="btn btn-primary btn-block" style="margin-bottom:14px" data-action="add-entry">＋ 支出を記録</button>
      <div class="section-title">${hasBudget ? "変動費のカテゴリ別" : "カテゴリ別に使った額"}</div>
      ${s.rows.length ? catCards : `<div class="empty-state">カテゴリがありません。設定で追加してください。</div>`}
      <div class="section-title">最近の記録</div>
      ${recent ? `<div class="list">${recent}</div>` : `<div class="empty-state">まだ記録がありません</div>`}
    `;
  }

  // ---------- 記録 ----------
  function entryRow(data, e, withActions) {
    const cat = data.categories.find((c) => c.id === e.catId);
    const name = cat ? cat.name : "削除済みカテゴリ";
    const color = cat ? cat.color : "#93a0c2";
    return `
      <div class="list-item">
        <div class="li-main">
          <div class="li-title"><span class="dot" style="background:${color}"></span>${esc(name)}${e.planned ? ` <span class="badge warn">予定</span>` : ""}</div>
          <div class="li-sub">${Fmt.mdw(e.date)}${e.memo ? "・" + esc(e.memo) : ""}</div>
        </div>
        <div class="li-amount">-${Fmt.yen(e.amount)}</div>
        ${withActions ? `
        <div class="li-actions">
          ${e.planned ? `<button class="btn-icon" title="使った" data-action="confirm-entry" data-id="${e.id}">✓</button>` : ""}
          <button class="btn-icon" data-action="edit-entry" data-id="${e.id}">✎</button>
          <button class="btn-icon" data-action="delete-entry" data-id="${e.id}">🗑</button>
        </div>` : ""}
      </div>`;
  }

  function renderRecords(data, s) {
    const sorted = [...s.entries].sort((a, b) => b.date.localeCompare(a.date) || 0);
    const groups = [];
    sorted.forEach((e) => {
      const last = groups[groups.length - 1];
      if (last && last.date === e.date) last.items.push(e);
      else groups.push({ date: e.date, items: [e] });
    });
    const rv = Calc.review(data, s.key);
    const acc = Calc.accuracy(data, s.key);
    const signed = (n) => (n > 0 ? "+" : n < 0 ? "-" : "±") + Fmt.yen(Math.abs(n));
    const pct = (p) => (p > 0 ? "+" : p < 0 ? "-" : "±") + (Math.abs(p) * 100).toFixed(1) + "%";
    const actualInputs = rv.rows.map((r) => `
      <div class="field">
        <label><span class="dot" style="background:${r.cat.color}"></span>${esc(r.cat.name)}
          <span class="label-right">予測 ${r.budget == null ? "未設定" : Fmt.yen(r.budget)}</span></label>
        <input type="text" inputmode="numeric" class="comma-input-yen" name="act_${r.cat.id}"
          value="${r.source === "manual" ? Fmt.inputYen(r.actual) : ""}"
          placeholder="${r.source === "entries" ? Fmt.inputYen(r.actual) + "(記録の合計)" : "実績を入力"}">
        ${r.diff != null ? `<div class="hint">差 <b class="${r.diff > 0 ? "neg" : ""}">${signed(r.diff)}</b>(${r.diff > 0 ? "予測より多かった" : r.diff < 0 ? "予測より少なかった" : "ぴったり"})</div>` : ""}
      </div>`).join("");
    const accRows = acc.cycles.map((c) => `
      <div class="calc-line"><span>${Fmt.md(c.start)}〜</span><span>予測 ${Fmt.yen(c.forecast)} → 実績 ${Fmt.yen(c.actual)} <b class="${c.diff > 0 ? "neg" : ""}">(${pct(c.pct)})</b></span></div>`).join("");
    return `
      ${cycleNav(data, s)}
      <form id="actuals-form" class="card">
        <h2>予測と実績(カテゴリ別)</h2>
        <p class="note">サイクルが終わったら、マネーフォワードのカテゴリ別の合計を転記します。予測との差が、次の予測の精度を上げる材料になります。</p>
        ${actualInputs || `<div class="empty-state">カテゴリがありません。設定で追加してください。</div>`}
        ${rv.hasComparison ? `<div class="calc-line calc-result"><span>合計の差(実績 − 予測)</span><b class="${rv.actualTotal - rv.forecastTotal > 0 ? "neg" : ""}">${signed(rv.actualTotal - rv.forecastTotal)}</b></div>` : ""}
        <button type="submit" class="btn btn-primary btn-block" style="margin-top:12px">実績を保存</button>
      </form>
      ${acc.cycles.length ? `
      <div class="card">
        <h2>予測の当たり具合(直近${acc.cycles.length}サイクル)</h2>
        ${accRows}
        <div class="calc-line calc-result"><span>平均のずれ</span><b>${(acc.meanAbsPct * 100).toFixed(1)}%</b></div>
        <div class="hint">${acc.meanPct > 0.005 ? `実績が予測より平均 ${(acc.meanPct * 100).toFixed(1)}% 多くなっています。` : acc.meanPct < -0.005 ? `実績が予測より平均 ${(Math.abs(acc.meanPct) * 100).toFixed(1)}% 少なくなっています。` : "予測と実績はほぼ一致しています。"}</div>
      </div>` : ""}
      <div class="section-title">日付つきの予定・記録</div>
      <p class="note" style="padding:0 4px">交際費の予定など、日付が分かっているものはここに登録すると予測の流れに出ます。普段の細かい支出はマネーフォワードに任せて構いません。</p>
      <div class="fab-row" style="margin:14px 0">
        <button class="btn btn-primary" style="flex:1" data-action="add-planned">＋ 予定を追加</button>
        <button class="btn btn-secondary" style="flex:1" data-action="add-entry">＋ 支出を記録</button>
      </div>
      ${groups.length
        ? groups.map((g) => `
          <div class="section-title">${Fmt.mdw(g.date)}</div>
          <div class="list">${g.items.map((e) => entryRow(data, e, true)).join("")}</div>`).join("")
        : `<div class="empty-state">このサイクルの予定・記録はまだありません</div>`}
    `;
  }

  // ---------- 計画 ----------
  const KIND_LABEL = { fixed: "固定費", saving: "貯蓄・投資", oneoff: "予定・単発", planned: "変動費の予定" };

  function renderPlan(data, s) {
    const budgetInputs = data.categories.map((c) => {
      const ref = Calc.reference(data, s.key, c.id);
      const refHtml = ref
        ? `<div class="hint">過去の実績: 前回 ${Fmt.yen(ref.last)} ／ 直近${Math.min(3, ref.count)}回平均 ${Fmt.yen(ref.avg3)} ／ 最大 ${Fmt.yen(ref.max)}
             <button type="button" class="link-btn" data-action="fill-ref" data-cat="${c.id}" data-val="${ref.avg3}">平均を入れる</button></div>`
        : `<div class="hint">「実績」タブに過去の実績を入れると、予測の目安が出ます</div>`;
      return `
      <div class="field">
        <label><span class="dot" style="background:${c.color}"></span>${esc(c.name)}</label>
        <input type="text" inputmode="numeric" class="comma-input-yen" data-bud="1" name="bud_${c.id}" value="${Fmt.inputYen(s.cyc.budgets[c.id] || 0)}">
        ${refHtml}
      </div>`;
    }).join("");
    const outflow = s.fixedTotal + s.oneOffTotal + s.budgetsTotal;

    const timeline = s.timeline.length
      ? s.timeline.map((ev) => `
        <div class="tl-item">
          <div class="tl-date">${Fmt.mdwOrTbd(ev.date)}</div>
          <div class="tl-body">
            <div class="tl-name">${esc(ev.name)}<span class="tl-kind">${KIND_LABEL[ev.kind]}</span></div>
            <div class="tl-cum">ここまでの支出合計 ${Fmt.yen(ev.cumulative)}</div>
          </div>
          <div class="tl-amount">-${Fmt.yen(ev.amount)}</div>
        </div>`).join("")
      : `<div class="empty-state">予定はまだありません</div>`;

    return `
      ${cycleNav(data, s, true)}
      <form id="plan-form" data-fixed="${s.fixedTotal + s.oneOffTotal}" data-available="${s.available}">
        <div class="card">
          <div class="card-head"><h2>使えるお金</h2><button type="button" class="link-btn" data-action="goto" data-view="alloc">振り分けで変更</button></div>
          <div class="big-number ${neg(s.available)}">${Fmt.yen(s.available)}</div>
          <div class="formula">給料 ${Fmt.yen(s.cyc.income)} − 固定費 ${Fmt.yen(s.fixedTotal)} − 予定 ${Fmt.yen(s.oneOffTotal)}</div>
        </div>

        <div class="card">
          <h2>変動費の予測(カテゴリ別)</h2>
          ${s.cyc.inherited && !s.cyc.hasPlan ? `<div class="hint" style="margin-bottom:10px">前回の配分を引き継いでいます。保存すると、このサイクルの配分になります。</div>` : ""}
          ${budgetInputs || `<div class="empty-state">カテゴリがありません。設定で追加してください。</div>`}
          <div class="calc-line"><span>配分の合計</span><span id="plan-budget-total">${Fmt.yen(s.budgetsTotal)}</span></div>
          <div class="calc-line calc-result"><span>残る額</span><b id="plan-unalloc" class="${neg(s.unallocated)}">${Fmt.yen(s.unallocated)}</b></div>
          <div class="hint">マイナスのときは、使えるお金より多く配分しています</div>
          <div class="calc-line"><span>固定費・予定も含めた支出の予測</span><span id="plan-outflow">${Fmt.yen(outflow)}</span></div>
        </div>

        <button type="submit" class="btn btn-primary btn-block">予測を保存</button>
      </form>

      <div class="section-title">予定の流れ(日付順)</div>
      <div class="card">
        ${timeline}
        <button type="button" class="btn btn-secondary btn-block" style="margin-top:10px" data-action="add-planned">＋ 変動費の予定を追加(交際費など)</button>
      </div>
    `;
  }

  // ---------- 設定 ----------
  function renderSettings(data) {
    const fixed = [...data.fixedItems].sort((a, b) => a.day - b.day);
    const fixedRows = fixed.map((it) => `
      <div class="list-item">
        <div class="li-main">
          <div class="li-title">${esc(it.name)}</div>
          <div class="li-sub">毎月${it.day}日・${KIND_LABEL[it.kind || "fixed"]}・${accountLabel(data, it)}</div>
        </div>
        <div class="li-amount">-${Fmt.yen(it.amount)}</div>
        <div class="li-actions">
          <button class="btn-icon" data-action="edit-fixed" data-id="${it.id}">✎</button>
          <button class="btn-icon" data-action="delete-fixed" data-id="${it.id}">🗑</button>
        </div>
      </div>`).join("");
    const catRows = data.categories.map((c) => `
      <div class="list-item">
        <div class="li-main"><div class="li-title"><span class="dot" style="background:${c.color}"></span>${esc(c.name)}</div></div>
        <div class="li-actions">
          <button class="btn-icon" data-action="edit-cat" data-id="${c.id}">✎</button>
          <button class="btn-icon" data-action="delete-cat" data-id="${c.id}">🗑</button>
        </div>
      </div>`).join("");
    const accountRows = data.accounts.map((a) => `
      <div class="list-item">
        <div class="li-main"><div class="li-title"><span class="dot" style="background:${a.color}"></span>${esc(a.name)}</div></div>
        <div class="li-actions">
          <button class="btn-icon" data-action="edit-account" data-id="${a.id}">✎</button>
          <button class="btn-icon" data-action="delete-account" data-id="${a.id}">🗑</button>
        </div>
      </div>`).join("");
    const total = data.fixedItems.reduce((s, it) => s + it.amount, 0);

    return `
      <form id="settings-form">
        <div class="card">
          <h2>基本設定</h2>
          <div class="field">
            <label>給料日(毎月)</label>
            <input type="number" name="payday" min="1" max="31" inputmode="numeric" value="${data.settings.payday}" required>
          </div>
          <div class="field">
            <label>標準の給料(手取り・円)</label>
            <input type="text" inputmode="numeric" class="comma-input-yen" name="defaultIncome" value="${Fmt.inputYen(data.settings.defaultIncome)}">
            <div class="hint">新しいサイクルの収入の初期値になります</div>
          </div>
          <button type="submit" class="btn btn-primary btn-block">保存</button>
        </div>
      </form>

      <div class="card">
        <h2>毎月の固定費・貯蓄投資</h2>
        ${fixedRows ? `<div class="list">${fixedRows}</div>` : `<div class="empty-state">家賃・カード支払い・NISA積立などを登録しましょう</div>`}
        <div class="total-row"><span>合計</span><b>-${Fmt.yen(total)}</b></div>
        <button class="btn btn-secondary btn-block" style="margin-top:10px" data-action="add-fixed">＋ 固定費を追加</button>
      </div>

      <div class="card">
        <h2>口座</h2>
        ${accountRows ? `<div class="list">${accountRows}</div>` : `<div class="empty-state">給料を振り分ける口座を登録しましょう</div>`}
        <button class="btn btn-secondary btn-block" style="margin-top:10px" data-action="add-account">＋ 口座を追加</button>
      </div>

      <div class="card">
        <h2>変動費のカテゴリ</h2>
        <div class="list">${catRows}</div>
        <button class="btn btn-secondary btn-block" style="margin-top:10px" data-action="add-cat">＋ カテゴリを追加</button>
      </div>

      <div class="card">
        <h2>データのバックアップ</h2>
        <p class="note">データはこの端末内のみに保存されています。機種変更などに備えて、ファイルに書き出しておくことをおすすめします。</p>
        <div class="fab-row">
          <button class="btn btn-secondary" style="flex:1" data-action="export-data">エクスポート</button>
          <button class="btn btn-secondary" style="flex:1" data-action="import-data">インポート</button>
        </div>
        <input type="file" id="import-file-input" accept="application/json,.json" class="hidden">
      </div>

      <div class="card">
        <h2>データ管理</h2>
        <button class="btn btn-danger btn-block" data-action="reset-data">すべてのデータを削除</button>
      </div>
    `;
  }

  // ---------- モーダル ----------
  function modal(title, formId, body, submitLabel = "保存") {
    return `
      <div class="modal-backdrop" data-action="close-modal">
        <div class="modal-sheet" data-action="noop">
          <h2>${title}</h2>
          <form id="${formId}">
            ${body}
            <div class="modal-actions">
              <button type="button" class="btn btn-secondary" data-action="close-modal" style="flex:1">キャンセル</button>
              <button type="submit" class="btn btn-primary" style="flex:1">${submitLabel}</button>
            </div>
          </form>
        </div>
      </div>`;
  }

  // e: 編集対象(なければ新規)。defaults: { date, planned }
  function entryModal(data, e, defaults) {
    const it = e || { date: defaults.date, catId: "", amount: 0, memo: "", planned: !!defaults.planned };
    const options = data.categories
      .map((c) => `<option value="${c.id}" ${c.id === it.catId ? "selected" : ""}>${esc(c.name)}</option>`)
      .join("");
    return modal(e ? "記録を編集" : it.planned ? "予定を追加" : "支出を記録", "entry-form", `
      <div class="field">
        <label>日付</label>
        <input type="date" name="date" value="${it.date}" required>
      </div>
      <div class="field">
        <label>カテゴリ</label>
        <select name="catId" required>
          <option value="" disabled ${it.catId ? "" : "selected"}>選択してください</option>
          ${options}
        </select>
      </div>
      <div class="field">
        <label>金額(円)</label>
        <input type="text" inputmode="numeric" class="comma-input-yen" name="amount" value="${it.amount ? Fmt.inputYen(it.amount) : ""}" placeholder="0" required>
      </div>
      <div class="field">
        <label>メモ(任意)</label>
        <input type="text" name="memo" value="${esc(it.memo || "")}" placeholder="例: 同僚とランチ">
      </div>
      <label class="toggle-row" style="margin-bottom:14px">
        <input type="checkbox" name="planned" ${it.planned ? "checked" : ""}>
        <span>予定(まだ使っていない)</span>
      </label>
      <input type="hidden" name="recordId" value="${it.id || ""}">`);
  }

  function fixedModal(data, it) {
    const f = it || { name: "", amount: 0, day: 1, kind: "fixed" };
    return modal(it ? "固定費を編集" : "固定費を追加", "fixed-form", `
      <div class="field">
        <label>名前</label>
        <input type="text" name="name" value="${esc(f.name)}" placeholder="例: 家賃・カード支払い・NISA積立" required>
      </div>
      <div class="field">
        <label>毎月の標準の金額(円)</label>
        <input type="text" inputmode="numeric" class="comma-input-yen" name="amount" value="${f.amount ? Fmt.inputYen(f.amount) : ""}" placeholder="0" required>
      </div>
      <div class="field">
        <label>口座</label>
        <select name="accountId">${accountOptions(data, f.accountId, "未設定")}</select>
      </div>
      <div class="field">
        <label>口座の内訳(任意)</label>
        <input type="text" name="sub" value="${esc(f.sub || "")}" placeholder="例: 定期・普通" maxlength="12">
      </div>
      <div class="field">
        <label>毎月の引き落とし日(1〜31。月末は31)</label>
        <input type="number" name="day" min="1" max="31" inputmode="numeric" value="${f.day}" required>
      </div>
      <div class="field">
        <label>種類</label>
        <select name="kind">
          <option value="fixed" ${f.kind !== "saving" ? "selected" : ""}>固定費</option>
          <option value="saving" ${f.kind === "saving" ? "selected" : ""}>貯蓄・投資</option>
        </select>
      </div>
      ${it ? `<button type="button" class="btn btn-danger btn-block" style="margin-bottom:14px" data-action="delete-fixed" data-id="${it.id}">この固定費を削除</button>` : ""}
      <input type="hidden" name="recordId" value="${f.id || ""}">`);
  }

  function oneOffModal(data, o) {
    const f = o || { name: "", amount: 0, date: "", accountId: data.settings.plannedAccountId };
    return modal(o ? "予定を編集" : "予定を追加", "oneoff-form", `
      <div class="field">
        <label>名前</label>
        <input type="text" name="name" value="${esc(f.name)}" placeholder="例: 忘年会・旅行代" required>
      </div>
      <div class="field">
        <label>金額(円)</label>
        <input type="text" inputmode="numeric" class="comma-input-yen" name="amount" value="${f.amount ? Fmt.inputYen(f.amount) : ""}" placeholder="0" required>
      </div>
      <div class="field">
        <label>日付(決まっていなければ空欄)</label>
        <input type="date" name="date" value="${f.date || ""}">
      </div>
      <div class="field">
        <label>口座</label>
        <select name="accountId">${accountOptions(data, f.accountId, "未設定")}</select>
      </div>
      <input type="hidden" name="recordId" value="${f.id || ""}">`);
  }

  function accountModal(a) {
    return modal(a ? "口座を編集" : "口座を追加", "account-form", `
      <div class="field">
        <label>名前</label>
        <input type="text" name="name" value="${esc(a ? a.name : "")}" placeholder="例: A銀行" maxlength="16" required>
      </div>
      <input type="hidden" name="recordId" value="${a ? a.id : ""}">`);
  }

  function catModal(c) {
    return modal(c ? "カテゴリを編集" : "カテゴリを追加", "cat-form", `
      <div class="field">
        <label>名前</label>
        <input type="text" name="name" value="${esc(c ? c.name : "")}" placeholder="例: 交通費" maxlength="12" required>
      </div>
      <input type="hidden" name="recordId" value="${c ? c.id : ""}">`);
  }

  return {
    renderAlloc, allocResult, overrideNote, importModal, renderHome, renderRecords, renderPlan, renderSettings,
    entryModal, fixedModal, oneOffModal, accountModal, catModal
  };
})();
