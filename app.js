const CACHE_KEY = "nedvizhka-data-v1";
const PASS_KEY = "nedvizhka-pass-v1";
const TITLES = {
  objects: "Объекты",
  journal: "Журнал",
  summary: "Сводка",
  more: "Ещё"
};
const DEFAULT_INCOME_CATEGORIES = ["Аренда", "Залог", "Коммуналка от арендатора", "Прочее"];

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
  incomeCategories: [...DEFAULT_INCOME_CATEGORIES],
  expenses: [],
  incomes: []
});

const state = {
  screen: "objects",
  data: defaultData(),
  sha: "",
  online: true,
  source: "cache",
  filters: { objectId: "", kind: "", type: "", category: "", from: "", to: "" }
};

let pendingAction = null;
let installEvent = null;

const $ = (id) => document.getElementById(id);

function readSafeInset(side) {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;padding-${side}:env(safe-area-inset-${side}, 0px);`;
  document.body.appendChild(probe);
  const value = parseFloat(getComputedStyle(probe).getPropertyValue(`padding-${side}`)) || 0;
  probe.remove();
  return value;
}

function applySafeArea() {
  const standalone = window.matchMedia("(display-mode: standalone)").matches
    || window.matchMedia("(display-mode: fullscreen)").matches
    || window.navigator.standalone === true;
  const android = /Android/i.test(navigator.userAgent);
  let top = readSafeInset("top");
  let bottom = readSafeInset("bottom");
  const left = readSafeInset("left");
  const right = readSafeInset("right");
  if (standalone && android) {
    if (!top) top = 32;
    if (!bottom) bottom = 28;
  }
  const root = document.documentElement;
  root.style.setProperty("--sat", `${top}px`);
  root.style.setProperty("--sab", `${bottom}px`);
  root.style.setProperty("--sal", `${left}px`);
  root.style.setProperty("--sar", `${right}px`);
}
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

function signedRub(value) {
  const amount = Number(value || 0);
  if (amount > 0) return "+" + rub(amount);
  if (amount < 0) return "−" + rub(Math.abs(amount));
  return rub(0);
}

function resultClass(value) {
  const amount = Number(value || 0);
  if (amount > 0) return "plus";
  if (amount < 0) return "minus";
  return "";
}

function paybackText(spent, received) {
  if (!spent && !received) return "0%";
  if (!spent) return "есть доход";
  return (received / spent * 100).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%";
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toIsoDate(value) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (!match) return "";
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatDateRu(value) {
  const iso = toIsoDate(value) || (String(value || "").includes("T") ? toIsoDate(String(value).slice(0, 10)) : "");
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year.slice(-2)}`;
}

function formatUpdatedAt(value) {
  if (!value) return "—";
  return formatDateRu(String(value).slice(0, 10)) || "—";
}

function groupThousands(digits) {
  return String(digits || "").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

function formatAmountValue(value) {
  if (value === "" || value == null) return "";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  const [intPart, fracPart] = String(amount).split(".");
  const grouped = groupThousands(intPart.replace("-", ""));
  return fracPart ? `${grouped},${fracPart}` : grouped;
}

function parseAmount(value) {
  const text = String(value || "").replace(/\s/g, "").replace(",", ".");
  if (!text) return NaN;
  const amount = Number(text);
  return Number.isFinite(amount) ? amount : NaN;
}

function formatAmountTyping(value) {
  let text = String(value || "").replace(/[^\d.,]/g, "").replace(/\./g, ",");
  const commaAt = text.indexOf(",");
  let intPart = commaAt >= 0 ? text.slice(0, commaAt) : text;
  const hasComma = commaAt >= 0;
  const fracPart = hasComma ? text.slice(commaAt + 1).replace(/,/g, "").slice(0, 2) : "";
  intPart = intPart.replace(/^0+(?=\d)/, "");
  if (!intPart && hasComma) intPart = "0";
  const grouped = groupThousands(intPart);
  return hasComma ? `${grouped},${fracPart}` : grouped;
}

function maskAmountInput(input) {
  const before = input.value;
  const caret = input.selectionStart ?? before.length;
  const significantBefore = before.slice(0, caret).replace(/[^\d.,]/g, "").length;
  input.value = formatAmountTyping(before);
  let seen = 0;
  let pos = 0;
  while (pos < input.value.length && seen < significantBefore) {
    if (/[\d,]/.test(input.value[pos])) seen += 1;
    pos += 1;
  }
  try { input.setSelectionRange(pos, pos); } catch { /* поле без курсора */ }
}

function maskDateInput(input) {
  const digits = String(input.value || "").replace(/\D/g, "").slice(0, 6);
  if (digits.length > 4) input.value = `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
  else if (digits.length > 2) input.value = `${digits.slice(0, 2)}.${digits.slice(2)}`;
  else input.value = digits;
}

function dateFieldHtml(id, value) {
  return `<div class="date-field">
    <input id="${escapeHtml(id)}" type="text" inputmode="numeric" maxlength="8" placeholder="дд.мм.гг" autocomplete="off" data-date value="${escapeHtml(value)}">
    <span class="date-cal">
      <button type="button" class="btn icon" tabindex="-1" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 10h18M8 3v4M16 3v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
      <input class="date-native" type="date" data-date-picker aria-label="Открыть календарь">
    </span>
  </div>`;
}

function syncNativeDate(native) {
  const text = native.closest(".date-field")?.querySelector("[data-date]");
  if (!text) return;
  native.value = toIsoDate(text.value) || today();
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function normalizeData(data) {
  const next = data && typeof data === "object" ? data : defaultData();
  if (!Array.isArray(next.objects)) next.objects = [];
  if (!Array.isArray(next.expenses)) next.expenses = [];
  if (!Array.isArray(next.incomes)) next.incomes = [];
  if (!Array.isArray(next.types) || !next.types.length) next.types = defaultData().types;
  if (!next.categories || typeof next.categories !== "object") next.categories = defaultData().categories;
  if (!Array.isArray(next.incomeCategories) || !next.incomeCategories.length) {
    next.incomeCategories = [...DEFAULT_INCOME_CATEGORIES];
  }
  return next;
}

function objectName(id) {
  return state.data.objects.find((item) => item.id === id)?.name || "Без объекта";
}

function recordsLabel(count) {
  const n = Math.abs(Number(count) || 0);
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} запись`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} записи`;
  return `${n} записей`;
}

function expensesOf(objectId) {
  return state.data.expenses.filter((item) => !objectId || item.objectId === objectId);
}

function incomesOf(objectId) {
  return state.data.incomes.filter((item) => !objectId || item.objectId === objectId);
}

function sum(list) {
  return list.reduce((total, item) => total + Number(item.amount || 0), 0);
}

function sumByType(list, type) {
  return sum(list.filter((item) => item.type === type));
}

function objectStats(objectId) {
  const spent = sum(expensesOf(objectId));
  const received = sum(incomesOf(objectId));
  return { spent, received, result: received - spent };
}

function allOperations() {
  return [
    ...state.data.expenses.map((item) => ({ ...item, kind: "expense" })),
    ...state.data.incomes.map((item) => ({ ...item, kind: "income", type: "Доход" }))
  ];
}

function saveCache() {
  localStorage.setItem(CACHE_KEY, JSON.stringify({ data: state.data, sha: state.sha, savedAt: Date.now() }));
}

function loadCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached?.data?.expenses) {
      state.data = normalizeData(cached.data);
      state.sha = cached.sha || "";
      return true;
    }
  } catch {}
  return false;
}

function setSyncLabel() {
  const label = $("syncLabel");
  const hideOnObjects = state.screen === "objects";
  label.hidden = hideOnObjects;
  if (hideOnObjects) return;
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
  state.data = normalizeData(data);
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

let saveQueue = Promise.resolve();
let dataEpoch = 0;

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
  const saved = normalizeData(payload.data || nextData);
  if (Number(saved.revision || 0) >= Number(state.data.revision || 0)) state.data = saved;
  state.sha = payload.sha || "";
  state.source = isLocal() && !apiBase() ? "local" : "remote";
  saveCache();
}

function rollbackSave(epoch, before, error) {
  const conflict = String(error.message || "").includes("изменились");
  if (!conflict && epoch === dataEpoch) {
    state.data = before.data;
    state.sha = before.sha;
    saveCache();
    render();
  }
  toast(error.message || "Не удалось сохранить");
}

async function mutate(updater, hooks = {}) {
  const password = await ensurePassword();
  if (!password) return false;
  const before = { data: state.data, sha: state.sha };
  const next = normalizeData(structuredClone(state.data));
  updater(next);
  next.revision = Number(state.data.revision || 0) + 1;
  next.updatedAt = new Date().toISOString();
  const epoch = ++dataEpoch;
  state.data = next;
  saveCache();
  render();
  hooks.onLocal?.();

  const job = saveQueue.then(async () => {
    try {
      await writeRemote(next, password);
      return true;
    } catch (error) {
      if (error.message === "Неверный пароль") {
        const retry = await askPassword();
        if (!retry) return false;
        try {
          await writeRemote(next, retry);
          return true;
        } catch (retryError) {
          rollbackSave(epoch, before, retryError);
          return false;
        }
      }
      rollbackSave(epoch, before, error);
      return false;
    }
  });
  saveQueue = job.then(() => {}, () => {});
  return job;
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

function incomeCategories() {
  return state.data.incomeCategories || DEFAULT_INCOME_CATEGORIES;
}

function currentFormKind() {
  return $("expenseForm").kind.value === "income" ? "income" : "expense";
}

function currentFormCategories() {
  return currentFormKind() === "income" ? incomeCategories() : categoriesFor($("expenseForm").type.value);
}

function renderObjects() {
  const root = $("screen-objects");
  const spent = sum(state.data.expenses);
  const received = sum(state.data.incomes);
  const result = received - spent;
  const cards = state.data.objects.map((object) => {
    const stats = objectStats(object.id);
    const list = expensesOf(object.id);
    const records = list.length + incomesOf(object.id).length;
    return `<article class="card object-card">
      <div class="object-head">
        <div>
          <strong>${escapeHtml(object.name)}</strong>
          <div class="muted">${recordsLabel(records)} · окупаемость ${paybackText(stats.spent, stats.received)}</div>
        </div>
        <div class="amount ${resultClass(stats.result)}">${signedRub(stats.result)}</div>
      </div>
      <div class="stats">
        <div class="stat"><span>Потрачено</span><strong>${rub(stats.spent)}</strong></div>
        <div class="stat"><span>Получено</span><strong>${rub(stats.received)}</strong></div>
        <div class="stat"><span>Результат</span><strong class="${resultClass(stats.result)}">${signedRub(stats.result)}</strong></div>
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
      <small>Результат по всем объектам</small>
      <b class="${resultClass(result)}">${signedRub(result)}</b>
      <div class="metrics">
        <div class="metric"><span>Потрачено</span><strong>${rub(spent)}</strong></div>
        <div class="metric"><span>Получено</span><strong>${rub(received)}</strong></div>
        <div class="metric"><span>Окупаемость</span><strong>${paybackText(spent, received)}</strong></div>
      </div>
    </div>
    <div class="toolbar">
      <button type="button" class="btn primary" id="addObjectBtn">Добавить объект</button>
    </div>
    <div class="cards">${cards || `<div class="panel empty">Пока нет объектов. Добавьте первый и начните вносить расходы и доходы.</div>`}</div>
  `;
}

function filteredOperations() {
  return allOperations()
    .filter((item) => !state.filters.objectId || item.objectId === state.filters.objectId)
    .filter((item) => !state.filters.kind || item.kind === state.filters.kind)
    .filter((item) => !state.filters.type || item.type === state.filters.type)
    .filter((item) => !state.filters.category || item.category === state.filters.category)
    .filter((item) => !state.filters.from || item.date >= state.filters.from)
    .filter((item) => !state.filters.to || item.date <= state.filters.to)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function renderJournal() {
  const root = $("screen-journal");
  const list = filteredOperations();
  const spent = sum(list.filter((item) => item.kind === "expense"));
  const received = sum(list.filter((item) => item.kind === "income"));
  const categories = [...new Set([
    ...state.data.types.flatMap((type) => categoriesFor(type)),
    ...incomeCategories()
  ])];
  root.innerHTML = `
    <div class="panel filters">
      <label>Объект
        <select id="filterObject">
          <option value="">Все</option>
          ${state.data.objects.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("")}
        </select>
      </label>
      <label>Операция
        <select id="filterKind">
          <option value="">Все</option>
          <option value="expense">Расход</option>
          <option value="income">Доход</option>
        </select>
      </label>
      <label>Вид
        <select id="filterType">
          <option value="">Все</option>
          ${state.data.types.map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("")}
          <option value="Доход">Доход</option>
        </select>
      </label>
      <label>Категория
        <select id="filterCategory">
          <option value="">Все</option>
          ${categories.map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("")}
        </select>
      </label>
      <label>С даты ${dateFieldHtml("filterFrom", formatDateRu(state.filters.from))}</label>
      <label>По дату ${dateFieldHtml("filterTo", formatDateRu(state.filters.to))}</label>
    </div>
    <div class="panel">
      <div class="object-head">
        <strong>Найдено: ${list.length}</strong>
        <span class="amount ${resultClass(received - spent)}">${signedRub(received - spent)}</span>
      </div>
      <div class="muted">Расходы ${rub(spent)} · доходы ${rub(received)}</div>
      <div class="list">
        ${list.map((item) => `<div class="item">
          <div>
            <b>${escapeHtml(objectName(item.objectId))} · ${escapeHtml(item.category)}</b>
            <div class="muted">${escapeHtml(formatDateRu(item.date))} · ${item.kind === "income" ? "Доход" : escapeHtml(item.type)}${item.comment ? " · " + escapeHtml(item.comment) : ""}</div>
          </div>
          <div>
            <div class="amount ${item.kind === "income" ? "plus" : ""}">${item.kind === "income" ? "+" : "−"}${rub(item.amount)}</div>
            <div class="row">
              <button type="button" class="btn" data-edit-record="${escapeHtml(item.id)}" data-kind="${item.kind}">Изменить</button>
              <button type="button" class="btn danger" data-delete-record="${escapeHtml(item.id)}" data-kind="${item.kind}">Удалить</button>
            </div>
          </div>
        </div>`).join("") || `<div class="empty">Записей пока нет.</div>`}
      </div>
    </div>
  `;
  $("filterObject").value = state.filters.objectId;
  $("filterKind").value = state.filters.kind;
  $("filterType").value = state.filters.type;
  $("filterCategory").value = state.filters.category;
}

function renderSummary() {
  const root = $("screen-summary");
  const spent = sum(state.data.expenses);
  const received = sum(state.data.incomes);
  const result = received - spent;
  const rows = state.data.objects.map((object) => {
    const stats = objectStats(object.id);
    return `<tr>
      <td>${escapeHtml(object.name)}</td>
      <td class="num">${rub(stats.spent)}</td>
      <td class="num">${rub(stats.received)}</td>
      <td class="num ${resultClass(stats.result)}">${signedRub(stats.result)}</td>
      <td class="num">${paybackText(stats.spent, stats.received)}</td>
    </tr>`;
  }).join("");

  const byCategory = {};
  for (const item of state.data.expenses) {
    const key = `Расход · ${item.type} · ${item.category}`;
    byCategory[key] = (byCategory[key] || 0) + Number(item.amount || 0);
  }
  for (const item of state.data.incomes) {
    const key = `Доход · ${item.category}`;
    byCategory[key] = (byCategory[key] || 0) + Number(item.amount || 0);
  }

  root.innerHTML = `
    <div class="hero">
      <small>Результат: получено минус потрачено</small>
      <b class="${resultClass(result)}">${signedRub(result)}</b>
      <div class="metrics">
        <div class="metric"><span>Потрачено</span><strong>${rub(spent)}</strong></div>
        <div class="metric"><span>Получено</span><strong>${rub(received)}</strong></div>
        <div class="metric"><span>Окупаемость</span><strong>${paybackText(spent, received)}</strong></div>
      </div>
    </div>
    <div class="panel table-wrap">
      <h3>Окупаемость по объектам</h3>
      <table>
        <thead><tr><th>Объект</th><th class="num">Потрачено</th><th class="num">Получено</th><th class="num">Результат</th><th class="num">Окупаемость</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="5" class="empty">Нет объектов</td></tr>`}</tbody>
      </table>
    </div>
    <div class="panel table-wrap" style="margin-top:12px">
      <h3>Расходы по видам</h3>
      <table>
        <thead><tr><th>Объект</th>${state.data.types.map((type) => `<th class="num">${escapeHtml(type)}</th>`).join("")}<th class="num">Итого</th></tr></thead>
        <tbody>${state.data.objects.map((object) => {
          const list = expensesOf(object.id);
          return `<tr>
            <td>${escapeHtml(object.name)}</td>
            ${state.data.types.map((type) => `<td class="num">${rub(sumByType(list, type))}</td>`).join("")}
            <td class="num">${rub(sum(list))}</td>
          </tr>`;
        }).join("") || `<tr><td colspan="${state.data.types.length + 2}" class="empty">Нет объектов</td></tr>`}</tbody>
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
      <p class="muted">Скачать таблицу с операциями, объектами и окупаемостью.</p>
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
      <h3>Категории расхода</h3>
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
      <h3>Категории дохода</h3>
      <div class="chips">${incomeCategories().map((item) => `<span class="chip">${escapeHtml(item)}</span>`).join("")}</div>
      <form id="incomeCategoryForm" class="row" style="margin-top:10px">
        <input name="category" maxlength="40" placeholder="Новая категория дохода" required>
        <button class="btn">Добавить</button>
      </form>
    </div>
    <div class="panel" style="margin-top:12px">
      <h3>Установка</h3>
      <p class="muted">На iPhone: Safari → Поделиться → На экран «Домой». На Android: Chrome → Установить приложение.</p>
      <button type="button" class="btn ${installEvent ? "" : "ghost"}" id="installBtn">Установить на телефон</button>
      <p class="muted" style="margin-top:10px">Обновлено: ${escapeHtml(formatUpdatedAt(state.data.updatedAt))}</p>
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
  setSyncLabel();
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

function openRecord(kind, record) {
  if (!state.data.objects.length) {
    toast("Сначала добавьте объект");
    state.screen = "objects";
    render();
    return;
  }
  const form = $("expenseForm");
  form.reset();
  form.kind.value = kind;
  const isIncome = kind === "income";
  $("expenseTitle").textContent = record
    ? (isIncome ? "Изменить доход" : "Изменить расход")
    : (isIncome ? "Новый доход" : "Новый расход");
  $("expenseTypeField").hidden = isIncome;
  form.type.required = !isIncome;
  form.recordId.value = record?.id || "";
  form.date.value = formatDateRu(record?.date || today());
  form.amount.value = record ? formatAmountValue(record.amount) : "";
  fillObjectSelect(form.objectId, record?.objectId || state.data.objects[0].id);
  if (!isIncome) fillSelect(form.type, state.data.types, record?.type || state.data.types[0]);
  fillSelect(form.category, isIncome ? incomeCategories() : categoriesFor(form.type.value), record?.category);
  form.comment.value = record?.comment || "";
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
  const operations = allOperations()
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => ({
      Дата: formatDateRu(item.date),
      Объект: objectName(item.objectId),
      Операция: item.kind === "income" ? "Доход" : "Расход",
      Вид: item.kind === "income" ? "Доход" : item.type,
      Категория: item.category,
      "Сумма, ₽": Number(item.amount || 0),
      Комментарий: item.comment || ""
    }));
  const objects = state.data.objects.map((object) => {
    const stats = objectStats(object.id);
    const list = expensesOf(object.id);
    const row = {
      Объект: object.name,
      "Потрачено, ₽": stats.spent,
      "Получено, ₽": stats.received,
      "Результат, ₽": stats.result,
      Окупаемость: paybackText(stats.spent, stats.received),
      Записей: list.length + incomesOf(object.id).length
    };
    for (const type of state.data.types) row[type] = sumByType(list, type);
    return row;
  });
  const summaryMap = {};
  for (const item of allOperations()) {
    const key = `${item.objectId}|${item.kind}|${item.type}|${item.category}`;
    if (!summaryMap[key]) {
      summaryMap[key] = {
        Объект: objectName(item.objectId),
        Операция: item.kind === "income" ? "Доход" : "Расход",
        Вид: item.kind === "income" ? "Доход" : item.type,
        Категория: item.category,
        "Сумма, ₽": 0
      };
    }
    summaryMap[key]["Сумма, ₽"] += Number(item.amount || 0);
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(operations.length ? operations : [{ Дата: "", Объект: "", Операция: "", Вид: "", Категория: "", "Сумма, ₽": "", Комментарий: "" }]), "Операции");
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(objects.length ? objects : [{ Объект: "", "Потрачено, ₽": 0, "Получено, ₽": 0, "Результат, ₽": 0, Окупаемость: "0%", Записей: 0 }]), "Объекты");
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(Object.values(summaryMap).length ? Object.values(summaryMap) : [{ Объект: "", Операция: "", Вид: "", Категория: "", "Сумма, ₽": "" }]), "Сводка");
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
      if (password) openRecord("expense");
      return;
    }
    if (event.target.id === "addIncomeBtn") {
      const password = await ensurePassword();
      if (password) openRecord("income");
      return;
    }
    if (event.target.id === "addCategoryBtn") {
      const form = $("quickCategoryForm");
      form.reset();
      $("quickCategoryHint").textContent = currentFormKind() === "income"
        ? "Категория дохода появится в списке и сразу будет выбрана."
        : `Категория для вида «${$("expenseForm").type.value}» появится в списке и сразу будет выбрана.`;
      $("categoryDialog").showModal();
      form.category.focus();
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
      if (!confirm("Удалить объект и все его расходы и доходы?")) return;
      await mutate((data) => {
        data.objects = data.objects.filter((item) => item.id !== deleteObject);
        data.expenses = data.expenses.filter((item) => item.objectId !== deleteObject);
        data.incomes = data.incomes.filter((item) => item.objectId !== deleteObject);
      });
      return;
    }
    const editRecord = event.target.closest("[data-edit-record]");
    if (editRecord) {
      const password = await ensurePassword();
      if (!password) return;
      const kind = editRecord.dataset.kind;
      const list = kind === "income" ? state.data.incomes : state.data.expenses;
      openRecord(kind, list.find((item) => item.id === editRecord.dataset.editRecord));
      return;
    }
    const deleteRecord = event.target.closest("[data-delete-record]");
    if (deleteRecord) {
      if (!confirm("Удалить эту запись?")) return;
      const kind = deleteRecord.dataset.kind;
      const id = deleteRecord.dataset.deleteRecord;
      await mutate((data) => {
        if (kind === "income") data.incomes = data.incomes.filter((item) => item.id !== id);
        else data.expenses = data.expenses.filter((item) => item.id !== id);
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

  document.body.addEventListener("pointerdown", (event) => {
    if (event.target.matches("[data-date-picker]")) syncNativeDate(event.target);
  }, true);

  document.body.addEventListener("click", (event) => {
    if (!event.target.matches("[data-date-picker]")) return;
    const native = event.target;
    syncNativeDate(native);
    try { native.showPicker?.(); } catch { /* календарь уже открыт нажатием на поле */ }
  });

  document.body.addEventListener("change", (event) => {
    if (event.target.matches("[data-date-picker]")) {
      const text = event.target.closest(".date-field")?.querySelector("[data-date]");
      if (text) {
        text.value = formatDateRu(event.target.value);
        text.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return;
    }
    if (event.target.id === "filterObject") state.filters.objectId = event.target.value;
    if (event.target.id === "filterKind") state.filters.kind = event.target.value;
    if (event.target.id === "filterType") state.filters.type = event.target.value;
    if (event.target.id === "filterCategory") state.filters.category = event.target.value;
    if (event.target.id === "filterFrom" || event.target.id === "filterTo") {
      const raw = event.target.value.trim();
      const key = event.target.id === "filterFrom" ? "from" : "to";
      if (!raw) state.filters[key] = "";
      else {
        const iso = toIsoDate(raw);
        if (!iso) {
          toast("Введите дату в формате дд.мм.гг");
          renderJournal();
          return;
        }
        state.filters[key] = iso;
      }
    }
    if (event.target.id?.startsWith("filter")) renderJournal();
    if (event.target.name === "type" && event.target.form?.id === "expenseForm") {
      fillSelect($("expenseForm").category, categoriesFor(event.target.value));
    }
  });

  document.body.addEventListener("input", (event) => {
    if (event.target.matches("[data-date]")) maskDateInput(event.target);
    if (event.target.matches("[data-amount]")) maskAmountInput(event.target);
  });

  $("expenseForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const kind = form.kind.value === "income" ? "income" : "expense";
    const date = toIsoDate(form.date.value);
    if (!date) {
      toast("Введите дату в формате дд.мм.гг");
      return;
    }
    const amount = parseAmount(form.amount.value);
    if (!(amount > 0)) {
      toast("Введите сумму");
      return;
    }
    const record = {
      id: form.recordId.value || uid(),
      date,
      amount,
      objectId: form.objectId.value,
      category: form.category.value,
      comment: form.comment.value.trim()
    };
    if (kind === "expense") record.type = form.type.value;
    const ok = await mutate((data) => {
      const list = kind === "income" ? data.incomes : data.expenses;
      const index = list.findIndex((item) => item.id === record.id);
      if (index >= 0) list[index] = record;
      else list.push(record);
    }, {
      onLocal() {
        $("expenseDialog").close();
        toast("Сохраняю…");
      }
    });
    if (ok) toast(kind === "income" ? "Доход сохранён" : "Расход сохранён");
  });

  $("quickCategoryForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const category = event.target.category.value.trim();
    if (!category) return;
    const kind = currentFormKind();
    const type = $("expenseForm").type.value;
    const ok = await mutate((data) => {
      if (kind === "income") {
        if (!data.incomeCategories.includes(category)) data.incomeCategories.push(category);
      } else {
        if (!data.categories[type]) data.categories[type] = [];
        if (!data.categories[type].includes(category)) data.categories[type].push(category);
      }
    });
    if (ok) {
      fillSelect($("expenseForm").category, currentFormCategories(), category);
      $("categoryDialog").close();
      toast("Категория добавлена");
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
    if (event.target.id === "incomeCategoryForm") {
      event.preventDefault();
      const category = event.target.category.value.trim();
      const ok = await mutate((data) => {
        if (!data.incomeCategories.includes(category)) data.incomeCategories.push(category);
      });
      if (ok) toast("Категория дохода добавлена");
    }
  });
}

window.addEventListener("online", () => { setSyncLabel(); refresh(); });
window.addEventListener("offline", setSyncLabel);
window.addEventListener("resize", applySafeArea);
window.addEventListener("orientationchange", applySafeArea);
applySafeArea();
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installEvent = event;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

bind();
refresh();
