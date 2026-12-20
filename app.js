const CACHE_KEY = "nedvizhka-data-v1";
const PASS_KEY = "nedvizhka-pass-v1";
const TITLES = {
  objects: "Объекты",
  journal: "Журнал",
  summary: "Сводка",
  more: "Ещё"
};

const defaultData = () => ({
  revision: 1,
  updatedAt: new Date().toISOString(),
  objects: [],
  types: ["Покупка", "Ремонт", "Содержание"],
  categories: {
    Покупка: ["Цена объекта", "Риелтор", "Нотариус", "Госпошлина", "Оценка", "Страховка сделки", "Прочее"],
    Ремонт: ["Материалы", "Работы", "Мебель", "Техника", "Прочее"],
    Содержание: ["Коммуналка", "Налог", "Страховка", "Управляющая компания", "Прочее"]
  },
  expenses: []
});

const state = {
  screen: "objects",
  data: defaultData(),
  sha: "",
  online: true,
  source: "cache",
  filters: { objectId: "", type: "", category: "", from: "", to: "" }
};

let pendingAction = null;
let installEvent = null;

const $ = (id) => document.getElementById(id);
const apiBase = () => String(window.APP_CONFIG?.apiUrl || "").replace(/\/$/, "");
const isLocal = () => location.hostname === "127.0.0.1" || location.hostname === "localhost";
const dataUrl = () => {
  if (apiBase()) return `${apiBase()}/data`;
  if (isLocal()) return new URL("api/data", location.href).href;
  return new URL("data.json", location.href).href;
};
const writeUrl = () => {
  if (apiBase()) return `${apiBase()}/data`;
  if (isLocal()) return new URL("api/data", location.href).href;
  return "";
};

function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.style.display = "block";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.style.display = "none"; }, 2800);
}

function rub(value) {
  return Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function objectName(id) {
  return state.data.objects.find((item) => item.id === id)?.name || "Без объекта";
}

function expensesOf(objectId) {
  return state.data.expenses.filter((item) => !objectId || item.objectId === objectId);
}

function sum(list) {
  return list.reduce((total, item) => total + Number(item.amount || 0), 0);
}

function sumByType(list, type) {
  return sum(list.filter((item) => item.type === type));
}

function saveCache() {
  localStorage.setItem(CACHE_KEY, JSON.stringify({ data: state.data, sha: state.sha, savedAt: Date.now() }));
}

function loadCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached?.data?.expenses) {
      state.data = cached.data;
      state.sha = cached.sha || "";
      return true;
    }
  } catch {}
  return false;
}

function setSyncLabel() {
  const label = $("syncLabel");
  if (!navigator.onLine) {
    label.textContent = "Нет сети · показаны последние данные";
    return;
  }
  if (state.source === "remote") label.textContent = "Данные с GitHub";
  else if (state.source === "local") label.textContent = "Локальная проверка";
  else label.textContent = "Показана сохранённая копия";
}

async function fetchRemote() {
  const response = await fetch(dataUrl(), { cache: "no-store" });
  if (!response.ok) throw new Error("Не удалось загрузить данные");
  const payload = await response.json();
  const data = payload.data || payload;
  if (!data || !Array.isArray(data.expenses) || !Array.isArray(data.objects)) {
    throw new Error("Файл данных повреждён");
  }
  state.data = data;
  state.sha = payload.sha || "";
  state.source = isLocal() && !apiBase() ? "local" : "remote";
  saveCache();
}

async function refresh() {
  try {
    await fetchRemote();
    state.online = true;
  } catch {
    state.online = navigator.onLine;
    if (!loadCache()) state.data = defaultData();
    state.source = "cache";
  }
  setSyncLabel();
  render();
}

function rememberedPassword() {
  return localStorage.getItem(PASS_KEY) || "";
}

function askPassword() {
  return new Promise((resolve) => {
    pendingAction = resolve;
    $("passwordForm").reset();
    $("passwordForm").remember.checked = true;
    $("passwordDialog").showModal();
  });
}

async function ensurePassword() {
  const saved = rememberedPassword();
  if (saved) return saved;
  return askPassword();
}

async function writeRemote(nextData, password) {
  if (!navigator.onLine) throw new Error("Нет сети. Запись на GitHub сейчас невозможна.");
  const url = writeUrl();
  if (!url) throw new Error("Сервис записи ещё не настроен. Укажите адрес Worker в config.js.");
  const response = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-App-Password": password
    },
    body: JSON.stringify({ data: nextData, sha: state.sha })
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    localStorage.removeItem(PASS_KEY);
    throw new Error("Неверный пароль");
  }
  if (response.status === 409) {
    await fetchRemote();
    render();
    throw new Error("Данные уже изменились на другом устройстве. Проверьте журнал и сохраните снова.");
  }
  if (!response.ok) throw new Error(payload.error || "Не удалось сохранить");
  state.data = payload.data || nextData;
  state.sha = payload.sha || "";
  state.source = isLocal() && !apiBase() ? "local" : "remote";
  saveCache();
}

async function mutate(updater) {
  const password = await ensurePassword();
  if (!password) return false;
  const next = structuredClone(state.data);
  updater(next);
  next.revision = Number(state.data.revision || 0) + 1;
  next.updatedAt = new Date().toISOString();
  try {
    await writeRemote(next, password);
    render();
    return true;
  } catch (error) {
    if (error.message === "Неверный пароль") {
      const retry = await askPassword();
      if (!retry) return false;
      try {
        await writeRemote(next, retry);
        render();
        return true;
      } catch (retryError) {
        toast(retryError.message);
        return false;
      }
    }
    toast(error.message);
    return false;
  }
}

function fillSelect(select, values, current) {
  select.innerHTML = values.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
  if (current && values.includes(current)) select.value = current;
}

function fillObjectSelect(select, current) {
  select.innerHTML = state.data.objects.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("");
  if (current) select.value = current;
}

function categoriesFor(type) {
  return state.data.categories[type] || ["Прочее"];
}

function renderObjects() {
  const root = $("screen-objects");
  const total = sum(state.data.expenses);
  const cards = state.data.objects.map((object) => {
    const list = expensesOf(object.id);
    return `<article class="card object-card">
      <div class="object-head">
        <div>
          <strong>${escapeHtml(object.name)}</strong>
          <div class="muted">${list.length} записей</div>
        </div>
        <div class="amount">${rub(sum(list))}</div>
      </div>
      <div class="chips">
        ${state.data.types.map((type) => `<span class="chip">${escapeHtml(type)}: ${rub(sumByType(list, type))}</span>`).join("")}
      </div>
      <div class="row">
        <button type="button" class="btn" data-edit-object="${escapeHtml(object.id)}">Переименовать</button>
        <button type="button" class="btn" data-filter-object="${escapeHtml(object.id)}">Журнал</button>
        <button type="button" class="btn danger" data-delete-object="${escapeHtml(object.id)}">Удалить</button>
      </div>
    </article>`;
  }).join("");

  root.innerHTML = `
    <div class="hero">
      <small>Вложено во все объекты</small>
      <b>${rub(total)}</b>
      <div class="metrics">
        ${state.data.types.slice(0, 3).map((type) => `<div class="metric"><span>${escapeHtml(type)}</span><strong>${rub(sumByType(state.data.expenses, type))}</strong></div>`).join("")}
      </div>
    </div>
    <div class="toolbar">
      <button type="button" class="btn primary" id="addObjectBtn">Добавить объект</button>
    </div>
    <div class="cards">${cards || `<div class="panel empty">Пока нет объектов. Добавьте первый и начните вносить расходы.</div>`}</div>
  `;
}

function filteredExpenses() {
  return state.data.expenses
    .filter((item) => !state.filters.objectId || item.objectId === state.filters.objectId)
    .filter((item) => !state.filters.type || item.type === state.filters.type)
    .filter((item) => !state.filters.category || item.category === state.filters.category)
    .filter((item) => !state.filters.from || item.date >= state.filters.from)
    .filter((item) => !state.filters.to || item.date <= state.filters.to)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function renderJournal() {
  const root = $("screen-journal");
  const list = filteredExpenses();
  const categories = [...new Set(state.data.types.flatMap((type) => categoriesFor(type)))];
  root.innerHTML = `
    <div class="panel filters">
      <label>Объект
        <select id="filterObject">
          <option value="">Все</option>
          ${state.data.objects.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("")}
        </select>
      </label>
      <label>Вид
        <select id="filterType">
          <option value="">Все</option>
          ${state.data.types.map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("")}
        </select>
      </label>
      <label>Категория
        <select id="filterCategory">
          <option value="">Все</option>
          ${categories.map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("")}
        </select>
      </label>
      <label>С даты <input id="filterFrom" type="date" value="${escapeHtml(state.filters.from)}"></label>
      <label>По дату <input id="filterTo" type="date" value="${escapeHtml(state.filters.to)}"></label>
    </div>
    <div class="panel">
      <div class="object-head"><strong>Найдено: ${list.length}</strong><span class="amount">${rub(sum(list))}</span></div>
      <div class="list">
        ${list.map((item) => `<div class="item">
          <div>
            <b>${escapeHtml(objectName(item.objectId))} · ${escapeHtml(item.category)}</b>
            <div class="muted">${escapeHtml(item.date)} · ${escapeHtml(item.type)}${item.comment ? " · " + escapeHtml(item.comment) : ""}</div>
          </div>
          <div>
            <div class="amount">${rub(item.amount)}</div>
            <div class="row">
              <button type="button" class="btn" data-edit-expense="${escapeHtml(item.id)}">Изменить</button>
              <button type="button" class="btn danger" data-delete-expense="${escapeHtml(item.id)}">Удалить</button>
            </div>
          </div>
        </div>`).join("") || `<div class="empty">Записей пока нет.</div>`}
      </div>
    </div>
  `;
  $("filterObject").value = state.filters.objectId;
  $("filterType").value = state.filters.type;
  $("filterCategory").value = state.filters.category;
}

function renderSummary() {
  const root = $("screen-summary");
  const rows = state.data.objects.map((object) => {
    const list = expensesOf(object.id);
    return `<tr>
      <td>${escapeHtml(object.name)}</td>
      ${state.data.types.map((type) => `<td class="num">${rub(sumByType(list, type))}</td>`).join("")}
      <td class="num">${rub(sum(list))}</td>
    </tr>`;
  }).join("");

  const byCategory = {};
  for (const item of state.data.expenses) {
    const key = `${item.type} · ${item.category}`;
    byCategory[key] = (byCategory[key] || 0) + Number(item.amount || 0);
  }

  root.innerHTML = `
    <div class="hero">
      <small>Всего вложено</small>
      <b>${rub(sum(state.data.expenses))}</b>
    </div>
    <div class="panel" style="overflow:auto">
      <h3>По объектам</h3>
      <table>
        <thead><tr><th>Объект</th>${state.data.types.map((type) => `<th class="num">${escapeHtml(type)}</th>`).join("")}<th class="num">Итого</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="${state.data.types.length + 2}" class="empty">Нет объектов</td></tr>`}</tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:12px">
      <h3>По категориям</h3>
      <div class="list">
        ${Object.entries(byCategory).sort((a, b) => b[1] - a[1]).map(([name, value]) => `<div class="item"><div>${escapeHtml(name)}</div><div class="amount">${rub(value)}</div></div>`).join("") || `<div class="empty">Пока нечего суммировать.</div>`}
      </div>
    </div>
  `;
}

function renderMore() {
  const root = $("screen-more");
  root.innerHTML = `
    <div class="panel">
      <h3>Excel</h3>
      <p class="muted">Скачать таблицу с операциями, объектами и сводкой.</p>
      <button type="button" class="btn primary" id="excelBtn">Скачать Excel</button>
    </div>
    <div class="panel" style="margin-top:12px">
      <h3>Пароль</h3>
      <p class="muted">${rememberedPassword() ? "Пароль сохранён на этом устройстве." : "Пароль ещё не введён. Он понадобится при первой записи."}</p>
      <div class="row">
        <button type="button" class="btn" id="setPassBtn">Ввести пароль</button>
        <button type="button" class="btn ghost" id="clearPassBtn">Забыть пароль</button>
      </div>
    </div>
    <div class="panel" style="margin-top:12px">
      <h3>Виды расхода</h3>
      <div class="chips">${state.data.types.map((type) => `<span class="chip">${escapeHtml(type)}</span>`).join("")}</div>
      <form id="typeForm" class="row" style="margin-top:10px">
        <input name="type" maxlength="40" placeholder="Новый вид" required>
        <button class="btn">Добавить</button>
      </form>
    </div>
    <div class="panel" style="margin-top:12px">
      <h3>Категории</h3>
      <label>Вид расхода
        <select id="categoryType">${state.data.types.map((type) => `<option>${escapeHtml(type)}</option>`).join("")}</select>
      </label>
      <div class="chips" id="categoryChips" style="margin-top:10px"></div>
      <form id="categoryForm" class="row" style="margin-top:10px">
        <input name="category" maxlength="40" placeholder="Новая категория" required>
        <button class="btn">Добавить</button>
      </form>
    </div>
    <div class="panel" style="margin-top:12px">
      <h3>Установка</h3>
      <p class="muted">На iPhone: Safari → Поделиться → На экран «Домой». На Android: Chrome → Установить приложение.</p>
      <button type="button" class="btn ${installEvent ? "" : "ghost"}" id="installBtn">Установить на телефон</button>
      <p class="muted" style="margin-top:10px">Обновлено: ${escapeHtml(state.data.updatedAt || "—")}</p>
    </div>
  `;
  const typeSelect = $("categoryType");
  const drawCats = () => {
    $("categoryChips").innerHTML = categoriesFor(typeSelect.value).map((item) => `<span class="chip">${escapeHtml(item)}</span>`).join("");
  };
  typeSelect.onchange = drawCats;
  drawCats();
}

function render() {
  $("screenTitle").textContent = TITLES[state.screen];
  document.querySelectorAll("[data-screen]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.screen === state.screen);
  });
  document.querySelectorAll(".screen").forEach((screen) => {
    const active = screen.id === `screen-${state.screen}`;
    screen.hidden = !active;
    screen.classList.toggle("is-active", active);
  });
  if (state.screen === "objects") renderObjects();
  if (state.screen === "journal") renderJournal();
  if (state.screen === "summary") renderSummary();
  if (state.screen === "more") renderMore();
}

function openExpense(expense) {
  if (!state.data.objects.length) {
    toast("Сначала добавьте объект");
    state.screen = "objects";
    render();
    return;
  }
  const form = $("expenseForm");
  form.reset();
  $("expenseTitle").textContent = expense ? "Изменить расход" : "Новый расход";
  form.recordId.value = expense?.id || "";
  form.date.value = expense?.date || today();
  form.amount.value = expense?.amount || "";
  fillObjectSelect(form.objectId, expense?.objectId || state.data.objects[0].id);
  fillSelect(form.type, state.data.types, expense?.type || state.data.types[0]);
  fillSelect(form.category, categoriesFor(form.type.value), expense?.category);
  form.comment.value = expense?.comment || "";
  $("expenseDialog").showModal();
}

function openObject(object) {
  const form = $("objectForm");
  form.reset();
  $("objectTitle").textContent = object ? "Переименовать объект" : "Новый объект";
  form.recordId.value = object?.id || "";
  form.name.value = object?.name || "";
  $("objectDialog").showModal();
}

function downloadExcel() {
  if (!window.XLSX) {
    toast("Библиотека Excel не загрузилась");
    return;
  }
  const operations = state.data.expenses
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => ({
      Дата: item.date,
      Объект: objectName(item.objectId),
      "Вид расхода": item.type,
      Категория: item.category,
      "Сумма, ₽": Number(item.amount || 0),
      Комментарий: item.comment || ""
    }));
  const objects = state.data.objects.map((object) => {
    const list = expensesOf(object.id);
    const row = { Объект: object.name, Записей: list.length, "Итого, ₽": sum(list) };
    for (const type of state.data.types) row[type] = sumByType(list, type);
    return row;
  });
  const summaryMap = {};
  for (const item of state.data.expenses) {
    const key = `${item.objectId}|${item.type}|${item.category}`;
    if (!summaryMap[key]) {
      summaryMap[key] = {
        Объект: objectName(item.objectId),
        "Вид расхода": item.type,
        Категория: item.category,
        "Сумма, ₽": 0
      };
    }
    summaryMap[key]["Сумма, ₽"] += Number(item.amount || 0);
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(operations.length ? operations : [{ Дата: "", Объект: "", "Вид расхода": "", Категория: "", "Сумма, ₽": "", Комментарий: "" }]), "Операции");
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(objects.length ? objects : [{ Объект: "", Записей: 0, "Итого, ₽": 0 }]), "Объекты");
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(Object.values(summaryMap).length ? Object.values(summaryMap) : [{ Объект: "", "Вид расхода": "", Категория: "", "Сумма, ₽": "" }]), "Сводка");
  XLSX.writeFile(book, `nedvizhka-${today()}.xlsx`);
}

function bind() {
  document.body.addEventListener("click", async (event) => {
    const screenBtn = event.target.closest("[data-screen]");
    if (screenBtn) {
      state.screen = screenBtn.dataset.screen;
      render();
      return;
    }
    if (event.target.id === "addExpenseBtn") {
      const password = await ensurePassword();
      if (password) openExpense();
      return;
    }
    if (event.target.id === "addObjectBtn") {
      const password = await ensurePassword();
      if (password) openObject();
      return;
    }
    const closeId = event.target.dataset.close;
    if (closeId) {
      $(closeId).close();
      if (closeId === "passwordDialog" && pendingAction) {
        pendingAction("");
        pendingAction = null;
      }
      return;
    }
    const editObject = event.target.dataset.editObject;
    if (editObject) {
      const password = await ensurePassword();
      if (password) openObject(state.data.objects.find((item) => item.id === editObject));
      return;
    }
    const filterObject = event.target.dataset.filterObject;
    if (filterObject) {
      state.filters.objectId = filterObject;
      state.screen = "journal";
      render();
      return;
    }
    const deleteObject = event.target.dataset.deleteObject;
    if (deleteObject) {
      if (!confirm("Удалить объект и все его расходы?")) return;
      await mutate((data) => {
        data.objects = data.objects.filter((item) => item.id !== deleteObject);
        data.expenses = data.expenses.filter((item) => item.objectId !== deleteObject);
      });
      return;
    }
    const editExpense = event.target.dataset.editExpense;
    if (editExpense) {
      const password = await ensurePassword();
      if (password) openExpense(state.data.expenses.find((item) => item.id === editExpense));
      return;
    }
    const deleteExpense = event.target.dataset.deleteExpense;
    if (deleteExpense) {
      if (!confirm("Удалить эту запись?")) return;
      await mutate((data) => {
        data.expenses = data.expenses.filter((item) => item.id !== deleteExpense);
      });
      return;
    }
    if (event.target.id === "excelBtn") downloadExcel();
    if (event.target.id === "setPassBtn") {
      const password = await askPassword();
      if (password) toast("Пароль сохранён");
      render();
    }
    if (event.target.id === "clearPassBtn") {
      localStorage.removeItem(PASS_KEY);
      toast("Пароль забыт на этом устройстве");
      render();
    }
    if (event.target.id === "installBtn" && installEvent) {
      installEvent.prompt();
      installEvent = null;
    }
  });

  document.body.addEventListener("change", (event) => {
    if (event.target.id === "filterObject") state.filters.objectId = event.target.value;
    if (event.target.id === "filterType") state.filters.type = event.target.value;
    if (event.target.id === "filterCategory") state.filters.category = event.target.value;
    if (event.target.id === "filterFrom") state.filters.from = event.target.value;
    if (event.target.id === "filterTo") state.filters.to = event.target.value;
    if (event.target.id?.startsWith("filter")) renderJournal();
    if (event.target.name === "type" && event.target.form?.id === "expenseForm") {
      fillSelect($("expenseForm").category, categoriesFor(event.target.value));
    }
  });

  $("expenseForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const record = {
      id: form.recordId.value || uid(),
      date: form.date.value,
      amount: Number(form.amount.value),
      objectId: form.objectId.value,
      type: form.type.value,
      category: form.category.value,
      comment: form.comment.value.trim()
    };
    const ok = await mutate((data) => {
      const index = data.expenses.findIndex((item) => item.id === record.id);
      if (index >= 0) data.expenses[index] = record;
      else data.expenses.push(record);
    });
    if (ok) {
      $("expenseDialog").close();
      toast("Расход сохранён");
    }
  });

  $("objectForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const name = form.name.value.trim();
    const id = form.recordId.value;
    const ok = await mutate((data) => {
      if (id) {
        const object = data.objects.find((item) => item.id === id);
        if (object) object.name = name;
      } else {
        data.objects.push({ id: uid(), name, createdAt: new Date().toISOString() });
      }
    });
    if (ok) {
      $("objectDialog").close();
      toast("Объект сохранён");
    }
  });

  $("passwordForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const password = $("passwordForm").password.value;
    if ($("passwordForm").remember.checked) localStorage.setItem(PASS_KEY, password);
    $("passwordDialog").close();
    if (pendingAction) {
      pendingAction(password);
      pendingAction = null;
    }
  });

  $("screen-more").addEventListener("submit", async (event) => {
    if (event.target.id === "typeForm") {
      event.preventDefault();
      const type = event.target.type.value.trim();
      const ok = await mutate((data) => {
        if (!data.types.includes(type)) data.types.push(type);
        if (!data.categories[type]) data.categories[type] = ["Прочее"];
      });
      if (ok) toast("Вид расхода добавлен");
    }
    if (event.target.id === "categoryForm") {
      event.preventDefault();
      const type = $("categoryType").value;
      const category = event.target.category.value.trim();
      const ok = await mutate((data) => {
        if (!data.categories[type]) data.categories[type] = [];
        if (!data.categories[type].includes(category)) data.categories[type].push(category);
      });
      if (ok) toast("Категория добавлена");
    }
  });
}

window.addEventListener("online", () => { setSyncLabel(); refresh(); });
window.addEventListener("offline", setSyncLabel);
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installEvent = event;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

bind();
refresh();
