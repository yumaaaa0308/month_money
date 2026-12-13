(function () {
  let data = Storage.load();
  let currentView = "alloc";
  const currentCycleKey = () => Cycle.keyForDate(Fmt.todayIso(), data.settings.payday);
  const PLANNING_VIEWS = ["alloc", "plan"];
  const planCycleKey = () => Cycle.planningKey(Fmt.todayIso(), data.settings.payday);
  let cycleKey = planCycleKey();
  const root = document.getElementById("view-root");
  const tabBar = document.getElementById("tab-bar");
  const headerInfo = document.getElementById("header-info");
  let manualStart = false; // はじめの画面で「メモを使わずに入力する」を選んだ
  let pendingImport = null; // 確認中のメモの取り込み

  function persist() {
    return Storage.save(data);
  }
  function persistAndToast(msg) {
    const ok = persist();
    render();
    showToast(ok ? msg : "保存に失敗しました(端末の空き容量やプライベートブラウズ設定をご確認ください)");
  }
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function summary() {
    return Calc.summary(data, cycleKey, Fmt.todayIso());
  }

  // 表示中のサイクルの保存先(なければ作る)
  function storedCycle() {
    return data.cycles[cycleKey] || (data.cycles[cycleKey] = {});
  }

  function render() {
    tabBar.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === currentView);
    });
    switch (currentView) {
      case "alloc": root.innerHTML = Views.renderAlloc(data, summary(), manualStart); break;
      case "home": root.innerHTML = Views.renderHome(data, summary()); break;
      case "plan": root.innerHTML = Views.renderPlan(data, summary()); break;
      case "records": root.innerHTML = Views.renderRecords(data, summary()); break;
      case "settings": root.innerHTML = Views.renderSettings(data); break;
    }
    updateHeaderInfo();
  }

  // 振り分けタブの結果だけを描き直す(入力中の欄とフォーカスを保つ)
  function refreshResult() {
    const s = summary();
    document.getElementById("alloc-result").innerHTML = Views.allocResult(data, s);
    document.getElementById("fixed-total").textContent = Fmt.yen(s.fixedTotal);
    s.fixed.forEach((o) => { document.getElementById("std_" + o.id).innerHTML = Views.overrideNote(o); });
    updateHeaderInfo();
  }

  // スマホで使えるお金のカードが画面の外に出たら、見出しの右に金額を出す
  function updateHeaderInfo() {
    const hero = currentView === "alloc" && document.querySelector("#alloc-result .hero");
    const hidden = !hero || hero.getBoundingClientRect().bottom > headerInfo.parentElement.offsetHeight;
    headerInfo.hidden = hidden;
    if (hidden) return;
    const available = summary().available;
    headerInfo.innerHTML = `使えるお金 <b class="${available < 0 ? "neg" : ""}">${Fmt.yen(available)}</b>`;
  }
  window.addEventListener("scroll", updateHeaderInfo, { passive: true });

  function goto(view, keepCycle) {
    // 振り分けと予測の間の移動では、見ているサイクルを変えない
    const bothPlanning = PLANNING_VIEWS.includes(view) && PLANNING_VIEWS.includes(currentView);
    if (view !== currentView && !bothPlanning && !keepCycle) cycleKey = PLANNING_VIEWS.includes(view) ? planCycleKey() : currentCycleKey();
    currentView = view;
    render();
    window.scrollTo(0, 0);
  }

  function closeModal() {
    const modal = document.querySelector(".modal-backdrop");
    if (modal) modal.remove();
  }
  function openModal(html) {
    closeModal();
    document.body.insertAdjacentHTML("beforeend", html);
  }

  // 新規の支出の初期日付: 今のサイクルなら今日、別のサイクルならそのサイクルの開始日
  function defaultEntryDate() {
    const s = summary();
    return s.isCurrent ? Fmt.todayIso() : s.start;
  }

  const accountByName = (name) => data.accounts.find((a) => Memo.sameName(a.name, name));
  // 名前から口座のidを返す。なければ口座を作る
  function ensureAccount(name) {
    if (!name) return "";
    if (!accountByName(name)) {
      data.accounts.push({ id: Storage.uid(), name, color: PALETTE[data.accounts.length % PALETTE.length] });
    }
    return accountByName(name).id;
  }
  function addPlans(items) {
    const c = storedCycle();
    c.oneOff = (c.oneOff || []).concat(items.map((x) => ({
      id: Storage.uid(), name: x.name, amount: x.amount, date: x.date,
      accountId: x.account ? ensureAccount(x.account) : data.settings.plannedAccountId
    })));
  }

  // ---- 予定を1行で追加 ----
  function quickAdd(text) {
    const s = summary();
    const memo = Memo.parse(text, s.start, s.end, data.accounts);
    const x = memo.items[0];
    if (!x) {
      showToast("「12/30 忘年会 5000」のように、名前と金額を入れてください");
      return;
    }
    addPlans([x]);
    const outside = x.date && (x.date < s.start || x.date > s.end);
    persistAndToast(outside ? `追加しました(${Fmt.md(x.date)} はこの期間の外です)` : `${x.name} を追加しました`);
    root.querySelector("#quick-form [name=quick]").focus(); // 続けて入力できるように
  }

  // ---- メモの取り込み ----
  // メモを読み取り、登録済みのデータと照らし合わせる(この時点では何も変更しない)
  function planImport(text) {
    const s = summary();
    const memo = Memo.parse(text, s.start, s.end, data.accounts);
    const fixed = memo.items.filter((x) => x.kind === "fixed");
    const planned = memo.items.filter((x) => x.kind === "planned");

    // 登録済みの固定費との対応づけ。名前・口座・内訳が同じものを優先し、なければ名前だけで(1対1のときのみ)
    const matchOf = (x) => {
      const same = data.fixedItems.filter((it) => Memo.sameName(it.name, x.name));
      const acc = accountByName(x.account);
      const exact = same.find((it) => acc && it.accountId === acc.id && (it.sub || "") === x.sub);
      const alone = same.length === 1 && fixed.filter((y) => Memo.sameName(y.name, x.name)).length === 1;
      return exact || (alone ? same[0] : null);
    };
    const pairs = fixed.map((x) => ({ x, it: matchOf(x) }));
    const isDup = (x) => s.oneOff.some((o) => Memo.sameName(o.name, x.name) && o.amount === x.amount && o.date === x.date);
    const addPlanned = planned.filter((x) => !isDup(x));

    const newAccounts = [];
    [...memo.items.map((x) => x.account), memo.plannedAccount].forEach((name) => {
      if (name && !accountByName(name) && !newAccounts.some((n) => Memo.sameName(n, name))) newAccounts.push(name);
    });
    const matched = new Set(pairs.filter((p) => p.it).map((p) => p.it.id));
    const accountNameOf = (o) => (data.accounts.find((a) => a.id === o.accountId) || { name: "" }).name;
    return {
      start: s.start, end: s.end, income: memo.income, errors: memo.errors,
      pairs, addPlanned, dupCount: planned.length - addPlanned.length, newAccounts,
      plannedAccount: memo.plannedAccount, accountNameOf,
      defaultPlannedAccount: memo.plannedAccount || accountNameOf({ accountId: data.settings.plannedAccountId }),
      untouched: fixed.length ? data.fixedItems.filter((it) => !matched.has(it.id)) : []
    };
  }

  function applyImport(plan, removeIds) {
    plan.newAccounts.forEach(ensureAccount); // メモに出てきた順に並べる
    if (plan.plannedAccount) {
      data.settings.plannedAccountId = ensureAccount(plan.plannedAccount);
      if (!data.settings.freeAccountId) data.settings.freeAccountId = data.settings.plannedAccountId;
    }
    if (plan.income != null) {
      storedCycle().income = plan.income;
      if (!data.settings.defaultIncome) data.settings.defaultIncome = plan.income;
    }
    data.fixedItems = data.fixedItems.filter((it) => !removeIds.includes(it.id));
    plan.pairs.forEach(({ x, it }) => {
      if (it) {
        if (x.account) { it.accountId = ensureAccount(x.account); it.sub = x.sub; }
        setFixedAmount(it, x.amount);
      } else {
        data.fixedItems.push({
          id: Storage.uid(), name: x.name, amount: x.amount, day: data.settings.payday, kind: "fixed",
          accountId: ensureAccount(x.account), sub: x.sub
        });
      }
    });
    addPlans(plan.addPlanned);
    persistAndToast(plan.errors.length ? "取り込みました。読み取れなかった行は下の入力欄にあります" : "取り込みました");
    window.scrollTo(0, 0);
    if (plan.errors.length) {
      root.querySelector("#memo-box").open = true;
      root.querySelector("#memo-form [name=memo]").value = plan.errors.join("\n");
    }
  }

  // 固定費の今月の金額。標準と同じなら上書きを持たない
  function setFixedAmount(item, amount) {
    const c = storedCycle();
    c.fixedAmounts = c.fixedAmounts || {};
    if (amount === item.amount) delete c.fixedAmounts[item.id];
    else c.fixedAmounts[item.id] = amount;
  }

  // 毎月の標準の金額を、表示中のサイクルから先について変える。過去のサイクルは元の金額のまま残す
  function changeStandard(item, amount) {
    if (amount === item.amount) return;
    Object.keys(data.cycles).filter((k) => k < cycleKey).forEach((k) => {
      const c = data.cycles[k];
      c.fixedAmounts = c.fixedAmounts || {};
      if (c.fixedAmounts[item.id] == null) c.fixedAmounts[item.id] = item.amount;
    });
    item.amount = amount;
    const c = data.cycles[cycleKey];
    if (c && c.fixedAmounts && c.fixedAmounts[item.id] === amount) delete c.fixedAmounts[item.id];
  }

  function copyMemo() {
    const s = summary();
    const text = Memo.toText(data, s, Calc.allocation(data, s));
    const fallback = () => {
      // コピーが許可されない環境では、入力欄に出して選択しておく
      const area = root.querySelector("#memo-form [name=memo]");
      if (!area) return;
      root.querySelector("#memo-box").open = true;
      area.value = text;
      area.select();
      showToast("メモを入力欄に出しました。選択してコピーしてください");
    };
    if (!navigator.clipboard) return fallback();
    navigator.clipboard.writeText(text).then(() => showToast("メモをコピーしました"), fallback);
  }

  tabBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (btn) goto(btn.dataset.view);
  });

  // ---- クリック ----
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const id = el.dataset.id;

    switch (el.dataset.action) {
      case "goto": goto(el.dataset.view, true); break; // 画面内のボタンからは、見ている期間のまま移る
      case "close-modal": closeModal(); break;
      case "cycle-prev": cycleKey = Cycle.shift(cycleKey, -1); render(); break;
      case "cycle-next": cycleKey = Cycle.shift(cycleKey, 1); render(); break;
      case "cycle-today":
        cycleKey = PLANNING_VIEWS.includes(currentView) ? planCycleKey() : currentCycleKey();
        render();
        break;

      case "use-standard":
        storedCycle().income = summary().cyc.income;
        persistAndToast("いつもの金額で始めました");
        break;
      case "start-manual": manualStart = true; render(); break;
      case "toggle-breakdown":
        data.settings.showBreakdown = !data.settings.showBreakdown;
        persist();
        refreshResult();
        break;
      case "toggle-deposit": {
        // 入金済みの金額を覚えておき、あとで金額が変わったら差額を出す
        const row = Calc.allocation(data, summary()).rows.find((r) => r.account.id === id);
        const c = storedCycle();
        c.deposited = c.deposited || {};
        if (row.done) delete c.deposited[id];
        else c.deposited[id] = row.total;
        if (!persist()) showToast("保存に失敗しました");
        refreshResult();
        break;
      }
      case "make-standard": {
        const item = data.fixedItems.find((x) => x.id === id);
        changeStandard(item, summary().fixed.find((x) => x.id === id).amount);
        persist();
        refreshResult();
        showToast(`${item.name} を毎月 ${Fmt.yen(item.amount)} にしました`);
        break;
      }
      case "reuse-plan": {
        const past = Calc.pastPlans(data, cycleKey).find((o) => o.id === id);
        if (!past) break;
        const c = storedCycle();
        c.oneOff = (c.oneOff || []).concat({ ...past, id: Storage.uid(), date: "" });
        persistAndToast(`${past.name} を追加しました`);
        break;
      }

      case "fill-ref": {
        const input = document.querySelector(`#plan-form [name="bud_${el.dataset.cat}"]`);
        if (input) {
          input.value = Fmt.inputYen(Number(el.dataset.val) || 0);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        break;
      }

      case "add-entry":
        openModal(Views.entryModal(data, null, { date: defaultEntryDate(), planned: false }));
        break;
      case "add-planned":
        openModal(Views.entryModal(data, null, { date: defaultEntryDate(), planned: true }));
        break;
      case "edit-entry":
        openModal(Views.entryModal(data, data.entries.find((x) => x.id === id), {}));
        break;
      case "delete-entry":
        if (confirm("この記録を削除しますか？")) {
          data.entries = data.entries.filter((x) => x.id !== id);
          persistAndToast("削除しました");
        }
        break;
      case "confirm-entry": {
        // 予定を「使った」にする。未来の日付なら今日に直す
        const entry = data.entries.find((x) => x.id === id);
        if (entry) {
          entry.planned = false;
          if (entry.date > Fmt.todayIso()) entry.date = Fmt.todayIso();
          persistAndToast("使った記録にしました");
        }
        break;
      }

      case "copy-memo": copyMemo(); break;

      case "add-account": openModal(Views.accountModal(null)); break;
      case "edit-account": openModal(Views.accountModal(data.accounts.find((x) => x.id === id))); break;
      case "delete-account":
        if (confirm("この口座を削除しますか？\n(この口座の固定費・予定は「口座未設定」になります)")) {
          data.accounts = data.accounts.filter((x) => x.id !== id);
          persistAndToast("削除しました");
        }
        break;

      case "add-fixed": openModal(Views.fixedModal(data, null)); break;
      case "edit-fixed": openModal(Views.fixedModal(data, data.fixedItems.find((x) => x.id === id))); break;
      case "delete-fixed":
        if (confirm("この固定費を削除しますか？")) {
          data.fixedItems = data.fixedItems.filter((x) => x.id !== id);
          closeModal();
          persistAndToast("削除しました");
        }
        break;

      case "add-oneoff": openModal(Views.oneOffModal(data, null)); break;
      case "edit-oneoff": {
        const o = (data.cycles[cycleKey] || {}).oneOff?.find((x) => x.id === id);
        openModal(Views.oneOffModal(data, o));
        break;
      }
      case "delete-oneoff":
        if (confirm("この予定を削除しますか？")) {
          const c = data.cycles[cycleKey];
          if (c) c.oneOff = (c.oneOff || []).filter((x) => x.id !== id);
          persistAndToast("削除しました");
        }
        break;

      case "add-cat": openModal(Views.catModal(null)); break;
      case "edit-cat": openModal(Views.catModal(data.categories.find((x) => x.id === id))); break;
      case "delete-cat":
        if (confirm("このカテゴリを削除しますか？\n(過去の記録は「削除済みカテゴリ」として残ります)")) {
          data.categories = data.categories.filter((x) => x.id !== id);
          persistAndToast("削除しました");
        }
        break;

      case "export-data": {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `budget-backup-${Fmt.todayIso()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast("バックアップを書き出しました");
        break;
      }
      case "import-data": {
        const input = document.getElementById("import-file-input");
        if (input) input.click();
        break;
      }
      case "reset-data":
        if (confirm("すべてのデータを削除します。よろしいですか？この操作は取り消せません。")) {
          data = Storage.defaultData();
          cycleKey = Cycle.keyForDate(Fmt.todayIso(), data.settings.payday);
          persistAndToast("データを削除しました");
        }
        break;
    }
  });

  // ---- 金額入力欄: タップしたら全体を選択し、そのまま打ち直せるようにする ----
  // フォーカス後のタップ完了で選択が外れるブラウザがあるため、最初のclickでも選び直す
  let justFocused = null;
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    justFocused = el.classList && el.classList.contains("comma-input-yen") ? el : null;
    if (justFocused) el.select();
  });
  document.addEventListener("click", (e) => {
    if (e.target === justFocused && justFocused.selectionStart === justFocused.selectionEnd) justFocused.select();
    justFocused = null;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.closest && e.target.closest("#alloc-form .er-input")) e.target.blur();
  });

  // ---- 金額入力欄の桁区切り(フォーカスが外れたとき) ----
  document.addEventListener("focusout", (e) => {
    if (!e.target.classList || !e.target.classList.contains("comma-input-yen")) return;
    e.target.value = e.target.value.trim() === "" ? "" : Fmt.inputYen(Fmt.num(e.target.value));
  });

  // ---- 振り分けタブ: 入力した金額をその場で保存し、結果だけ描き直す ----
  document.addEventListener("input", (e) => {
    if (!e.target.closest || !e.target.closest("#alloc-form")) return;
    const amount = Math.round(Fmt.num(e.target.value));
    const item = data.fixedItems.find((x) => x.id === e.target.dataset.fixedId);
    if (item) setFixedAmount(item, amount);
    else if (e.target.id === "alloc-income") storedCycle().income = amount;
    else return;
    if (!persist()) showToast("保存に失敗しました");
    refreshResult();
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "free-account") {
      data.settings.freeAccountId = e.target.value;
      persistAndToast("入れる口座を変えました");
    } else if (e.target.id === "alloc-income" && !data.settings.defaultIncome) {
      // 初めて入れた給料は、翌月からの標準にもする
      data.settings.defaultIncome = Math.round(Fmt.num(e.target.value));
      persist();
    }
  });

  // ---- 計画フォームの合計をリアルタイムで更新 ----
  document.addEventListener("input", (e) => {
    const form = e.target.closest && e.target.closest("#plan-form");
    if (!form) return;
    const fixed = Number(form.dataset.fixed) || 0;
    let budgets = 0;
    form.querySelectorAll("[data-bud]").forEach((i) => { budgets += Fmt.num(i.value); });
    const unalloc = (Number(form.dataset.available) || 0) - budgets;
    const set = (id, text, isNeg) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      if (isNeg !== undefined) el.classList.toggle("neg", isNeg);
    };
    set("plan-budget-total", Fmt.yen(budgets));
    set("plan-unalloc", Fmt.yen(unalloc), unalloc < 0);
    set("plan-outflow", Fmt.yen(fixed + budgets));
  });

  // ---- バックアップの読み込み ----
  document.addEventListener("change", (e) => {
    if (e.target.id !== "import-file-input") return;
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try {
        parsed = JSON.parse(reader.result);
      } catch (err) {
        alert("ファイルの形式が正しくありません(JSONとして読み込めませんでした)。");
        return;
      }
      if (!parsed || typeof parsed !== "object" || !parsed.settings || !Array.isArray(parsed.categories)) {
        alert("このアプリのバックアップファイルではないようです。");
        return;
      }
      if (!confirm("現在のデータを、選択したファイルの内容で置き換えます。よろしいですか？")) return;
      localStorage.setItem(Storage.KEY, JSON.stringify(parsed));
      data = Storage.load();
      cycleKey = Cycle.keyForDate(Fmt.todayIso(), data.settings.payday);
      persistAndToast("データを読み込みました");
    };
    reader.onerror = () => alert("ファイルの読み込みに失敗しました。");
    reader.readAsText(file);
  });

  // ---- フォーム送信 ----
  document.addEventListener("submit", (e) => {
    // フォーム内にname="id"のinputがあるとform.idが乗っ取られるため、属性から読む
    const formId = e.target.getAttribute && e.target.getAttribute("id");
    const fd = new FormData(e.target);
    const upsert = (arr, item) => {
      const i = arr.findIndex((x) => x.id === item.id);
      if (i >= 0) arr[i] = item;
      else arr.push(item);
    };

    if (formId === "quick-form") {
      e.preventDefault();
      const text = String(fd.get("quick") || "").trim();
      if (text) quickAdd(text);
    }

    if (formId === "memo-form") {
      e.preventDefault();
      const plan = planImport(String(fd.get("memo") || ""));
      if (plan.income == null && !plan.pairs.length && !plan.addPlanned.length) {
        showToast(plan.dupCount ? "すべて登録済みの予定です" : "読み取れる行がありませんでした");
        return;
      }
      pendingImport = plan;
      openModal(Views.importModal(plan));
    }

    if (formId === "import-form") {
      e.preventDefault();
      closeModal();
      applyImport(pendingImport, fd.getAll("remove"));
      pendingImport = null;
    }

    if (formId === "account-form") {
      e.preventDefault();
      const name = String(fd.get("name") || "").trim();
      if (!name) return;
      const acc = data.accounts.find((x) => x.id === fd.get("recordId"));
      if (acc) acc.name = name;
      else data.accounts.push({ id: Storage.uid(), name, color: PALETTE[data.accounts.length % PALETTE.length] });
      closeModal();
      persistAndToast("口座を保存しました");
    }

    if (formId === "plan-form") {
      e.preventDefault();
      const budgets = {};
      data.categories.forEach((c) => { budgets[c.id] = Math.round(Fmt.num(fd.get("bud_" + c.id))); });
      const prev = data.cycles[cycleKey] || {};
      data.cycles[cycleKey] = { ...prev, budgets, oneOff: prev.oneOff || [] };
      persistAndToast("予測を保存しました");
    }

    if (formId === "actuals-form") {
      e.preventDefault();
      // 空欄は未入力(日付つきの記録の合計があればそれを使う)
      const actuals = {};
      data.categories.forEach((c) => {
        const raw = String(fd.get("act_" + c.id) || "").trim();
        if (raw !== "") actuals[c.id] = Math.round(Fmt.num(raw));
      });
      const prev = data.cycles[cycleKey] || {};
      data.cycles[cycleKey] = { ...prev, actuals };
      persistAndToast("実績を保存しました");
    }

    if (formId === "entry-form") {
      e.preventDefault();
      const entry = {
        id: fd.get("recordId") || Storage.uid(),
        date: String(fd.get("date")),
        catId: String(fd.get("catId") || ""),
        amount: Math.round(Fmt.num(fd.get("amount"))),
        memo: String(fd.get("memo") || "").trim(),
        planned: fd.get("planned") === "on"
      };
      if (!entry.date || !entry.catId || !entry.amount) return;
      upsert(data.entries, entry);
      closeModal();
      persistAndToast(entry.planned ? "予定を保存しました" : "記録しました");
    }

    if (formId === "fixed-form") {
      e.preventDefault();
      const item = {
        id: fd.get("recordId") || Storage.uid(),
        name: String(fd.get("name") || "").trim(),
        amount: Math.round(Fmt.num(fd.get("amount"))),
        day: Math.min(31, Math.max(1, parseInt(fd.get("day"), 10) || 1)),
        kind: fd.get("kind") === "saving" ? "saving" : "fixed",
        accountId: String(fd.get("accountId") || ""),
        sub: String(fd.get("sub") || "").trim()
      };
      if (!item.name || !item.amount) return;
      const before = data.fixedItems.find((x) => x.id === item.id);
      if (before) changeStandard(before, item.amount);
      upsert(data.fixedItems, item);
      closeModal();
      persistAndToast("固定費を保存しました");
    }

    if (formId === "oneoff-form") {
      e.preventDefault();
      const item = {
        id: fd.get("recordId") || Storage.uid(),
        name: String(fd.get("name") || "").trim(),
        amount: Math.round(Fmt.num(fd.get("amount"))),
        date: String(fd.get("date") || ""),
        accountId: String(fd.get("accountId") || "")
      };
      if (!item.name || !item.amount) return;
      if (item.accountId) data.settings.plannedAccountId = item.accountId;
      const c = storedCycle();
      c.oneOff = c.oneOff || [];
      upsert(c.oneOff, item);
      closeModal();
      persistAndToast("保存しました");
    }

    if (formId === "cat-form") {
      e.preventDefault();
      const name = String(fd.get("name") || "").trim();
      if (!name) return;
      const id = fd.get("recordId");
      if (id) {
        const c = data.categories.find((x) => x.id === id);
        if (c) c.name = name;
      } else {
        data.categories.push({ id: Storage.uid(), name, color: PALETTE[data.categories.length % PALETTE.length] });
      }
      closeModal();
      persistAndToast("カテゴリを保存しました");
    }

    if (formId === "settings-form") {
      e.preventDefault();
      data.settings.payday = Math.min(31, Math.max(1, parseInt(fd.get("payday"), 10) || 25));
      data.settings.defaultIncome = Math.round(Fmt.num(fd.get("defaultIncome")));
      cycleKey = Cycle.keyForDate(Fmt.todayIso(), data.settings.payday);
      persistAndToast("設定を保存しました");
    }
  });

  // ---- Service Worker(オフライン対応・更新の自動反映) ----
  if ("serviceWorker" in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      window.location.reload();
    });
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("sw.js", { updateViaCache: "none" })
        .then((reg) => reg.update())
        .catch(() => {});
    });
  }

  render();
})();
