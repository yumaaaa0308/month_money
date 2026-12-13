(function () {
  let data = Storage.load();
  let currentView = "alloc";
  const currentCycleKey = () => Cycle.keyForDate(Fmt.todayIso(), data.settings.payday);
  // 振り分け・予測タブで最初に開くサイクル: 給料日まで14日以内なら次のサイクル(来月の計画を立てる時期)
  const PLANNING_VIEWS = ["alloc", "plan"];
  const planCycleKey = () => {
    const cur = currentCycleKey();
    const daysToPayday = Cycle.daysBetween(Fmt.todayIso(), Cycle.startIso(Cycle.shift(cur, 1), data.settings.payday));
    return daysToPayday <= 14 ? Cycle.shift(cur, 1) : cur;
  };
  let cycleKey = planCycleKey();
  const root = document.getElementById("view-root");
  const tabBar = document.getElementById("tab-bar");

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
      case "alloc": root.innerHTML = Views.renderAlloc(data, summary()); break;
      case "home": root.innerHTML = Views.renderHome(data, summary()); break;
      case "plan": root.innerHTML = Views.renderPlan(data, summary()); break;
      case "records": root.innerHTML = Views.renderRecords(data, summary()); break;
      case "settings": root.innerHTML = Views.renderSettings(data); break;
    }
  }

  function goto(view) {
    // 振り分けと予測の間の移動では、見ているサイクルを変えない
    const bothPlanning = PLANNING_VIEWS.includes(view) && PLANNING_VIEWS.includes(currentView);
    if (view !== currentView && !bothPlanning) cycleKey = PLANNING_VIEWS.includes(view) ? planCycleKey() : currentCycleKey();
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

  // ---- メモの取り込み ----
  function importMemo(text) {
    const s = summary();
    const memo = Memo.parse(text, s.start, s.end, data.accounts);
    if (memo.income == null && !memo.items.length) {
      showToast("読み取れる行がありませんでした");
      return;
    }
    const fixed = memo.items.filter((x) => x.kind === "fixed");
    const planned = memo.items.filter((x) => x.kind === "planned");
    const accountByName = (name) => data.accounts.find((a) => Memo.sameName(a.name, name));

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
    const untouched = fixed.length ? data.fixedItems.filter((it) => !matched.has(it.id)) : [];
    const outside = addPlanned.filter((x) => x.date && (x.date < s.start || x.date > s.end));
    const list = (arr, f) => arr.map((x) => "・" + f(x)).join("\n");
    const msg = [
      `${Fmt.md(s.start)}〜${Fmt.md(s.end)} の分として取り込みます。`,
      memo.income != null && `給料 ${Fmt.yen(memo.income)}`,
      fixed.length && `固定費 ${fixed.length}件\n` + list(pairs, (p) => `${p.x.name} ${Fmt.yen(p.x.amount)}${p.it ? "" : "(新しく登録)"}`),
      addPlanned.length && `予定 ${addPlanned.length}件\n` + list(addPlanned, (x) => `${x.date ? Fmt.md(x.date) + " " : ""}${x.name} ${Fmt.yen(x.amount)}`),
      planned.length > addPlanned.length && `登録済みと同じ予定 ${planned.length - addPlanned.length}件は追加しません`,
      newAccounts.length && `新しい口座: ${newAccounts.join("、")}`,
      outside.length && `⚠ 表示中の期間の外の日付です\n` + list(outside, (x) => `${Fmt.md(x.date)} ${x.name}`),
      untouched.length && `⚠ メモにない登録済みの固定費はそのまま残り、計算に入ります(不要なら「設定」で削除)\n` + list(untouched, (it) => `${it.name} ${Fmt.yen(it.amount)}`),
      memo.errors.length && `⚠ 読み取れなかった行(入力欄に残します)\n` + list(memo.errors, (x) => x)
    ].filter(Boolean).join("\n\n");
    if (!confirm(msg)) return;

    newAccounts.forEach((name) => {
      data.accounts.push({ id: Storage.uid(), name, color: PALETTE[data.accounts.length % PALETTE.length] });
    });
    const accountId = (name) => (name ? accountByName(name).id : "");
    if (memo.plannedAccount) {
      data.settings.plannedAccountId = accountId(memo.plannedAccount);
      if (!data.settings.freeAccountId) data.settings.freeAccountId = data.settings.plannedAccountId;
    }
    const c = storedCycle();
    if (memo.income != null) {
      c.income = memo.income;
      if (!data.settings.defaultIncome) data.settings.defaultIncome = memo.income;
    }
    pairs.forEach(({ x, it }) => {
      if (it) {
        if (x.account) { it.accountId = accountId(x.account); it.sub = x.sub; }
        setFixedAmount(it, x.amount);
      } else {
        data.fixedItems.push({
          id: Storage.uid(), name: x.name, amount: x.amount, day: data.settings.payday, kind: "fixed",
          accountId: accountId(x.account), sub: x.sub
        });
      }
    });
    c.oneOff = (c.oneOff || []).concat(addPlanned.map((x) => ({
      id: Storage.uid(), name: x.name, amount: x.amount, date: x.date,
      accountId: x.account ? accountId(x.account) : data.settings.plannedAccountId
    })));
    persistAndToast("取り込みました");
    root.querySelector("#memo-form [name=memo]").value = memo.errors.join("\n");
    if (!memo.errors.length) window.scrollTo(0, 0);
  }

  // 固定費の今月の金額。標準と同じなら上書きを持たない
  function setFixedAmount(item, amount) {
    const c = storedCycle();
    c.fixedAmounts = c.fixedAmounts || {};
    if (amount === item.amount) delete c.fixedAmounts[item.id];
    else c.fixedAmounts[item.id] = amount;
  }

  function copyMemo() {
    const s = summary();
    const text = Memo.toText(data, s, Calc.allocation(data, s));
    const fallback = () => {
      // コピーが許可されない環境では、入力欄に出して選択しておく
      const area = root.querySelector("#memo-form [name=memo]");
      if (!area) return;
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
      case "goto": goto(el.dataset.view); break;
      case "close-modal": closeModal(); break;
      case "cycle-prev": cycleKey = Cycle.shift(cycleKey, -1); render(); break;
      case "cycle-next": cycleKey = Cycle.shift(cycleKey, 1); render(); break;
      case "cycle-today":
        cycleKey = Cycle.keyForDate(Fmt.todayIso(), data.settings.payday);
        render();
        break;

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
          persistAndToast("削除しました");
        }
        break;

      case "add-oneoff": openModal(Views.oneOffModal(data, null, currentView === "alloc" ? "" : summary().start)); break;
      case "edit-oneoff": {
        const o = (data.cycles[cycleKey] || {}).oneOff?.find((x) => x.id === id);
        openModal(Views.oneOffModal(data, o));
        break;
      }
      case "delete-oneoff":
        if (confirm("この予定・単発の支出を削除しますか？")) {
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
    else if (e.target.name === "income") storedCycle().income = amount;
    else return;
    if (!persist()) showToast("保存に失敗しました");
    const s = summary();
    document.getElementById("alloc-result").innerHTML = Views.allocResult(data, s);
    if (item) document.getElementById("std_" + item.id).textContent = Views.overrideNote(s.fixed.find((x) => x.id === item.id));
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "free-account") {
      data.settings.freeAccountId = e.target.value;
      persistAndToast("入れる口座を変えました");
    } else if (e.target.name === "income" && e.target.closest("#alloc-form") && !data.settings.defaultIncome) {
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
    const income = Fmt.num(form.elements.income.value);
    let budgets = 0;
    form.querySelectorAll("[data-bud]").forEach((i) => { budgets += Fmt.num(i.value); });
    const available = income - fixed;
    const unalloc = available - budgets;
    const set = (id, text, isNeg) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      if (isNeg !== undefined) el.classList.toggle("neg", isNeg);
    };
    set("plan-income", Fmt.yen(income));
    set("plan-available", Fmt.yen(available), available < 0);
    set("plan-budget-total", Fmt.yen(budgets));
    set("plan-unalloc", Fmt.yen(unalloc), unalloc < 0);
    set("plan-deposit", Fmt.yen(budgets));
    const outflow = fixed + budgets;
    set("plan-var-total", "-" + Fmt.yen(budgets));
    set("plan-outflow", "-" + Fmt.yen(outflow));
    set("plan-balance", Fmt.yen(income - outflow), income - outflow < 0);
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

    if (formId === "alloc-form") {
      e.preventDefault(); // 入力のたびに保存済み。Enterではキーボードを閉じるだけ
      if (document.activeElement) document.activeElement.blur();
    }

    if (formId === "memo-form") {
      e.preventDefault();
      importMemo(String(fd.get("memo") || ""));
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
      data.cycles[cycleKey] = { ...prev, income: Math.round(Fmt.num(fd.get("income"))), budgets, oneOff: prev.oneOff || [] };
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
