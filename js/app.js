(function () {
  let data = Storage.load();
  let currentView = "alloc";
  const planCycleKey = () => Cycle.planningKey(Fmt.todayIso(), data.settings.payday);
  let cycleKey = planCycleKey();
  const root = document.getElementById("view-root");
  const tabBar = document.getElementById("tab-bar");
  let manualStart = false; // はじめの画面で「メモを使わずに入力する」を選んだ
  let pendingImport = null; // 確認中のメモの取り込み
  let dayOpen = null; // 開いている日付のシートの日付。閉じているときは null
  const thisMonth = () => Fmt.todayIso().slice(0, 7);
  let calMonth = thisMonth(); // カレンダーで表示中の月 "YYYY-MM"(1日〜末日)

  function save() {
    const ok = Storage.save(data);
    if (!ok) showToast("保存に失敗しました(端末の空き容量やプライベートブラウズ設定をご確認ください)");
    return ok;
  }
  // 保存して画面を描き直し、結果を知らせる
  function commit(msg) {
    const ok = save();
    render();
    if (ok) showToast(msg);
  }
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 1800);
  }

  const summary = () => Calc.summary(data, cycleKey);

  // サイクルの保存先(なければ作る)。省略すると表示中のサイクル
  function storedCycle(k = cycleKey) {
    return data.cycles[k] || (data.cycles[k] = {});
  }
  // 予定は、日付があればその日が入る給料日の期間に入れる。日付なしは表示中の期間
  const cycleOfDate = (date) => (date ? Cycle.keyForDate(date, data.settings.payday) : cycleKey);
  const periodText = (k) => `${Fmt.md(Cycle.startIso(k, data.settings.payday))}〜${Fmt.md(Cycle.endIso(k, data.settings.payday))}`;
  // 予定をidで探す(どの期間に入っていても)
  function findPlan(id) {
    for (const key of Object.keys(data.cycles)) {
      const plan = (data.cycles[key].oneOff || []).find((o) => o.id === id);
      if (plan) return { key, plan };
    }
    return null;
  }

  function render() {
    tabBar.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === currentView);
    });
    switch (currentView) {
      case "alloc": root.innerHTML = Views.renderAlloc(data, summary(), manualStart); break;
      case "calendar": root.innerHTML = Views.renderCalendar(data, calMonth); break;
      case "plan": root.innerHTML = Views.renderPlan(data, summary()); break;
      case "settings": root.innerHTML = Views.renderSettings(data); break;
    }
  }

  // 計算結果だけを書き換える(入力中の欄とフォーカスを保つ)
  function refreshOutputs() {
    const s = summary();
    root.querySelectorAll("[data-out]").forEach((el) => {
      const n = s[el.dataset.out];
      el.textContent = Fmt.yen(n);
      el.classList.toggle("neg", n < 0);
    });
    const box = document.getElementById("accounts");
    if (box) box.innerHTML = Views.accounts(data, s);
  }

  function goto(view) {
    currentView = view;
    dayOpen = null;
    render();
    window.scrollTo(0, 0);
  }

  function closeModal(all) {
    const open = [...document.querySelectorAll(".modal-backdrop")];
    (all ? open : open.slice(-1)).forEach((el) => el.remove());
  }
  function openModal(html) {
    document.body.insertAdjacentHTML("beforeend", html);
  }

  // ---- データの変更 ----
  const accountByName = (name) => data.accounts.find((a) => Memo.sameName(a.name, name));
  // 名前から口座のidを返す。なければ口座を作る
  function ensureAccount(name) {
    if (!name) return "";
    if (!accountByName(name)) data.accounts.push({ id: Storage.uid(), name });
    return accountByName(name).id;
  }
  function setFixedAmount(id, amount) {
    const c = storedCycle();
    c.fixedAmounts = { ...c.fixedAmounts, [id]: amount };
  }
  // x: { name, amount, date, accountId } か、口座を名前で持つ { ..., account }
  function addPlans(items) {
    items.forEach((x) => {
      const c = storedCycle(cycleOfDate(x.date));
      c.oneOff = (c.oneOff || []).concat({
        id: Storage.uid(), name: x.name, amount: x.amount, date: x.date,
        accountId: x.accountId !== undefined ? x.accountId
          : x.account ? ensureAccount(x.account) : data.settings.plannedAccountId || data.settings.freeAccountId
      });
    });
  }
  function removePlan(id) {
    const { key } = findPlan(id);
    data.cycles[key].oneOff = data.cycles[key].oneOff.filter((o) => o.id !== id);
  }

  // 入力するとその場で保存する金額欄(data-live)の保存先
  const LIVE = {
    income: (id, amount) => { storedCycle().income = amount; },
    fixed: setFixedAmount,
    plan: (id, amount) => { findPlan(id).plan.amount = amount; },
    budget: (id, amount) => { storedCycle().budgets = { ...summary().budgets, [id]: amount }; },
    actual: (id, amount, blank) => {
      const c = storedCycle();
      c.actuals = { ...c.actuals, [id]: amount };
      if (blank) delete c.actuals[id]; // 空欄は未入力
    }
  };

  // ---- 日付ごとの予定のシート ----
  // focus: 名前の欄にすぐ入力できるようにする(予定のない日と、追加した直後)
  function openDay(date, focus) {
    dayOpen = date;
    closeModal(true);
    openModal(Views.dayModal(data, date));
    if (focus || !Calc.plansByDate(data)[date]) document.querySelector("#day-form [name=name]").focus();
  }
  // 予定を編集・削除したあと、日付のシートから来ていればそこに戻る
  function backToDay() {
    if (dayOpen !== null) openDay(dayOpen);
  }

  // ---- メモの取り込み ----
  // メモを読み取り、登録済みのデータと照らし合わせる(この時点では何も変更しない)
  function planImport(text) {
    const s = summary();
    const memo = Memo.parse(text, s.start, s.end, data.accounts);
    const fixed = memo.items.filter((x) => x.kind === "fixed");
    const planned = memo.items.filter((x) => x.kind === "planned");
    // 口座が書かれていない行には、実際に入る口座を補って確認画面に出す
    const nameOf = (id) => (data.accounts.find((a) => a.id === id) || { name: "" }).name;

    // 登録済みの固定費との対応づけ。名前・口座・内訳が同じものを優先し、なければ名前だけで(1対1のときのみ)
    const matchOf = (x) => {
      const same = data.fixedItems.filter((it) => Memo.sameName(it.name, x.name));
      const acc = accountByName(x.account);
      const exact = same.find((it) => acc && it.accountId === acc.id && (it.sub || "") === x.sub);
      const alone = same.length === 1 && fixed.filter((y) => Memo.sameName(y.name, x.name)).length === 1;
      return exact || (alone ? same[0] : null);
    };
    const pairs = fixed.map((x) => {
      const it = matchOf(x);
      return { it, x: it && !x.account ? { ...x, account: nameOf(it.accountId), sub: it.sub || "" } : x };
    });
    // 同じ予定が、入る先の期間にすでにあれば追加しない
    const isDup = (x) => ((data.cycles[cycleOfDate(x.date)] || {}).oneOff || [])
      .some((o) => Memo.sameName(o.name, x.name) && o.amount === x.amount && (o.date || "") === x.date);
    const addPlanned = planned.filter((x) => !isDup(x)).map((x) => ({
      ...x,
      account: x.account || memo.plannedAccount || nameOf(data.settings.plannedAccountId || data.settings.freeAccountId),
      // この期間の外の日付は、その日が入る期間で計算する
      period: x.date && cycleOfDate(x.date) !== cycleKey ? periodText(cycleOfDate(x.date)) : ""
    }));

    const matched = new Set(pairs.filter((p) => p.it).map((p) => p.it.id));
    return {
      start: s.start, end: s.end, income: memo.income, errors: memo.errors,
      pairs, addPlanned, dupCount: planned.length - addPlanned.length,
      plannedAccount: memo.plannedAccount,
      untouched: fixed.length ? s.fixed.filter((it) => !matched.has(it.id)) : []
    };
  }

  function applyImport(plan, removeIds) {
    if (plan.income != null) storedCycle().income = plan.income;
    data.fixedItems = data.fixedItems.filter((it) => !removeIds.includes(it.id));
    plan.pairs.forEach(({ x, it }) => {
      const accountId = ensureAccount(x.account);
      if (it) {
        Object.assign(it, { accountId, sub: x.sub });
        setFixedAmount(it.id, x.amount);
      } else {
        data.fixedItems.push({ id: Storage.uid(), name: x.name, amount: x.amount, accountId, sub: x.sub });
      }
    });
    if (plan.plannedAccount) {
      data.settings.plannedAccountId = ensureAccount(plan.plannedAccount);
      if (!data.settings.freeAccountId) data.settings.freeAccountId = data.settings.plannedAccountId;
    }
    addPlans(plan.addPlanned);
    save();
    goto("alloc");
    showToast("取り込みました");
  }

  // ---- タブ ----
  tabBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    // 開いているタブをもう一度押したら、最初に開く期間(カレンダーは今月)に戻る
    if (btn.dataset.view === currentView) {
      cycleKey = planCycleKey();
      calMonth = thisMonth();
    }
    goto(btn.dataset.view);
  });

  // ---- クリック ----
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const id = el.dataset.id;
    const byId = (list) => list.find((x) => x.id === id);

    switch (el.dataset.action) {
      case "goto": goto(el.dataset.view); break;
      case "close-modal":
        closeModal();
        if (!document.querySelector(".modal-backdrop")) dayOpen = null;
        break;
      case "open-day": openDay(el.dataset.date); break;
      case "cycle-prev": cycleKey = Cycle.shift(cycleKey, -1); render(); break;
      case "cycle-next": cycleKey = Cycle.shift(cycleKey, 1); render(); break;
      case "open-cycle": cycleKey = el.dataset.key; goto(currentView); break;
      case "open-alloc": cycleKey = el.dataset.key; goto("alloc"); break;
      case "month-prev": calMonth = Cycle.shift(calMonth, -1); render(); break;
      case "month-next": calMonth = Cycle.shift(calMonth, 1); render(); break;
      case "start-manual": manualStart = true; render(); break;
      case "open-memo": openModal(Views.memoModal()); break;

      case "add-fixed": openModal(Views.fixedModal(data, null)); break;
      case "edit-fixed": openModal(Views.fixedModal(data, byId(summary().fixed))); break;
      case "delete-fixed":
        if (confirm("この固定費を削除しますか？\n(すべての月からなくなります)")) {
          data.fixedItems = data.fixedItems.filter((x) => x.id !== id);
          closeModal(true);
          commit("削除しました");
        }
        break;

      case "add-plan": openModal(Views.planModal(data, null)); break;
      case "edit-plan": {
        const { plan } = findPlan(id);
        openModal(Views.planModal(data, { ...plan, date: plan.date || "" }));
        break;
      }
      case "delete-plan":
        if (confirm("この予定を削除しますか？")) {
          removePlan(id);
          closeModal(true);
          commit("削除しました");
          backToDay();
        }
        break;

      case "add-account": openModal(Views.accountModal(null)); break;
      case "edit-account": openModal(Views.accountModal(byId(data.accounts))); break;
      case "delete-account":
        if (confirm("この口座を削除しますか？\n(この口座の固定費・予定は「口座未設定」になります)")) {
          data.accounts = data.accounts.filter((x) => x.id !== id);
          closeModal(true);
          commit("削除しました");
        }
        break;

      case "add-cat": openModal(Views.catModal(null)); break;
      case "edit-cat": openModal(Views.catModal(byId(data.categories))); break;
      case "delete-cat":
        if (confirm("このカテゴリを削除しますか？\n(予測と実績の表からなくなります)")) {
          data.categories = data.categories.filter((x) => x.id !== id);
          closeModal(true);
          commit("削除しました");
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
      case "import-data": document.getElementById("import-file-input").click(); break;
      case "reset-data":
        if (confirm("すべてのデータを削除します。よろしいですか？この操作は取り消せません。")) {
          data = Storage.defaultData();
          manualStart = false;
          cycleKey = planCycleKey();
          commit("データを削除しました");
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
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return; // 日本語の変換の確定は除く
    if (e.target.dataset && e.target.dataset.live) e.target.blur();
    // 予定の名前を入れたら、Enterで金額の欄へ
    if (e.target.name === "name" && e.target.form && e.target.form.id === "day-form") {
      e.preventDefault();
      e.target.form.elements.amount.focus();
    }
  });
  // フォーカスが外れたら桁区切りを付ける
  document.addEventListener("focusout", (e) => {
    if (!e.target.classList || !e.target.classList.contains("comma-input-yen")) return;
    e.target.value = e.target.value.trim() === "" ? "" : Fmt.inputYen(Fmt.num(e.target.value));
  });

  // ---- 入力した金額をその場で保存する ----
  document.addEventListener("input", (e) => {
    const { live, id } = e.target.dataset || {};
    if (!live) return;
    LIVE[live](id, Math.round(Fmt.num(e.target.value)), e.target.value.trim() === "");
    save();
    refreshOutputs();
  });

  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el.id === "free-account") {
      data.settings.freeAccountId = el.value;
      commit("保存しました");
    } else if (el.id === "payday") {
      data.settings.payday = Math.min(31, Math.max(1, parseInt(el.value, 10) || 25));
      cycleKey = planCycleKey();
      commit("保存しました");
    } else if (el.name === "accountId") {
      const input = el.form.elements.newAccount;
      input.hidden = el.value !== "_new";
      if (!input.hidden) input.focus();
    } else if (el.id === "import-file-input") {
      const file = el.files && el.files[0];
      el.value = "";
      if (file) readBackup(file);
    }
  });

  // ---- バックアップの読み込み ----
  function readBackup(file) {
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
      cycleKey = planCycleKey();
      commit("データを読み込みました");
    };
    reader.onerror = () => alert("ファイルの読み込みに失敗しました。");
    reader.readAsText(file);
  }

  // ---- フォーム送信 ----
  const text = (fd, name) => String(fd.get(name) || "").trim();
  const amountOf = (fd) => Math.round(Fmt.num(fd.get("amount")));
  const accountOf = (fd) => {
    const id = text(fd, "accountId");
    return id && id !== "_new" ? id : id === "_new" || !data.accounts.length ? ensureAccount(text(fd, "newAccount")) : "";
  };
  // 名前だけを編集する一覧(口座・カテゴリ)
  function saveNamed(list, fd) {
    const found = list.find((x) => x.id === fd.get("recordId"));
    if (found) found.name = text(fd, "name");
    else list.push({ id: Storage.uid(), name: text(fd, "name") });
  }

  const FORMS = {
    "day-form": (fd) => {
      if (!text(fd, "name")) return;
      addPlans([{ name: text(fd, "name"), amount: amountOf(fd), date: text(fd, "date") }]);
      commit(`${text(fd, "name")} を追加しました`);
      openDay(text(fd, "date"), true); // 続けて入力できるように
    },

    "memo-form": (fd) => {
      const plan = planImport(text(fd, "memo"));
      if (plan.income == null && !plan.pairs.length && !plan.addPlanned.length) {
        showToast(plan.dupCount ? "すべて登録済みの予定です" : "読み取れる行がありませんでした");
        return;
      }
      pendingImport = plan;
      openModal(Views.importModal(plan));
    },
    "import-form": (fd) => {
      closeModal(true);
      applyImport(pendingImport, fd.getAll("remove"));
      pendingImport = null;
    },

    "fixed-form": (fd) => {
      if (!text(fd, "name")) return;
      const values = { name: text(fd, "name"), accountId: accountOf(fd), sub: text(fd, "sub") };
      const item = data.fixedItems.find((x) => x.id === fd.get("recordId"));
      if (item) {
        Object.assign(item, values);
        setFixedAmount(item.id, amountOf(fd));
      } else {
        data.fixedItems.push({ id: Storage.uid(), amount: amountOf(fd), ...values });
      }
      closeModal(true);
      commit("保存しました");
    },
    "plan-form": (fd) => {
      if (!text(fd, "name")) return;
      const values = { name: text(fd, "name"), amount: amountOf(fd), date: text(fd, "date"), accountId: accountOf(fd) };
      const found = findPlan(fd.get("recordId"));
      let key = found ? found.key : cycleOfDate(values.date);
      if (!found) {
        addPlans([values]);
      } else {
        Object.assign(found.plan, values);
        // 日付を変えて別の期間に入ったら、そちらに移す
        if (values.date && cycleOfDate(values.date) !== found.key) {
          removePlan(found.plan.id);
          key = cycleOfDate(values.date);
          storedCycle(key).oneOff = (storedCycle(key).oneOff || []).concat(found.plan);
        }
      }
      if (values.accountId) data.settings.plannedAccountId = values.accountId;
      closeModal(true);
      // 振り分けで見ている期間の外に入ったときは、どこに入ったかを知らせる
      commit(currentView === "alloc" && key !== cycleKey ? `${periodText(key)} の期間に入れました` : "保存しました");
      backToDay();
    },
    "account-form": (fd) => {
      if (!text(fd, "name")) return;
      saveNamed(data.accounts, fd);
      closeModal(true);
      commit("保存しました");
    },
    "cat-form": (fd) => {
      if (!text(fd, "name")) return;
      saveNamed(data.categories, fd);
      closeModal(true);
      commit("保存しました");
    }
  };
  document.addEventListener("submit", (e) => {
    const handle = FORMS[e.target.getAttribute("id")];
    if (!handle) return;
    e.preventDefault();
    handle(new FormData(e.target));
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
