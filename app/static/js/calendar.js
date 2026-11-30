/* Calendar page — month grid + upcoming + type filters */
const api = async (path) => {
  const res = await fetch(path, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Request failed: ${path}`);
  return res.json();
};

const MONTHS_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const WEEKDAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"]; // Monday-first

const TYPE_META = {
  meeting: { label: "Meeting", icon: "chat" },
  milestone: { label: "Milestone", icon: "flag" },
  deadline: { label: "Deadline", icon: "clock" },
  review: { label: "Review", icon: "check" },
  sprint: { label: "Sprint", icon: "sprint" },
};

const state = {
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
  selectedDate: null,
  view: "month",
  data: null,
  types: {
    meeting: true,
    milestone: true,
    deadline: true,
    review: true,
    sprint: true,
  },
};

const els = {
  monthText: document.getElementById("cal-month-text"),
  grid: document.getElementById("calendar-grid"),
  upcoming: document.getElementById("upcoming-list"),
  prev: document.getElementById("btn-prev-month"),
  next: document.getElementById("btn-next-month"),
  today: document.getElementById("btn-today"),
  types: document.getElementById("cal-types"),
  views: document.querySelectorAll(".cal-view-btn"),
};

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function todayKey() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

function agendaType(item) {
  const cat = String(item.category || "").toLowerCase();
  const title = String(item.title || "").toLowerCase();
  const status = String(item.status || "").toLowerCase();
  const blob = `${cat} ${title}`;

  if (/sprint|iterasi/.test(blob)) return "sprint";
  if (/review|evaluasi|uat|qa/.test(blob) || status === "review") return "review";
  if (/meeting|rapat|kick\s*off|kickoff|sync/.test(blob)) return "meeting";
  if (/milestone|go-?live|rilis|release|launch/.test(blob)) return "milestone";
  return "deadline";
}

function typeIcon(type) {
  const icons = {
    chat: `<svg viewBox="0 0 24 24" fill="none"><path d="M5 7h10a2 2 0 0 1 2 2v5H7l-2 2V7z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    flag: `<svg viewBox="0 0 24 24" fill="none"><path d="M7 20V5l9 4.5L7 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    clock: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 8.5V12l2.5 1.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none"><path d="m8.5 12.2 2.2 2.2 4.8-5.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    sprint: `<svg viewBox="0 0 24 24" fill="none"><path d="M5 15a7 7 0 0 1 12.4-4.5L19 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M19 8v4h-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  };
  const key = TYPE_META[type]?.icon || "clock";
  return icons[key] || icons.clock;
}

function deadlineMap(data) {
  return new Map((data?.days || []).map((d) => [String(d.date).slice(0, 10), d]));
}

function filterItems(items = []) {
  return items.filter((item) => state.types[agendaType(item)]);
}

function renderMonthLabel() {
  if (els.monthText) {
    els.monthText.textContent = `${MONTHS_ID[state.month - 1]} ${state.year}`;
  }
}

function pillHtml(item) {
  const type = agendaType(item);
  return `
    <a class="cal-pill ${type}" href="/tasks" title="${escapeHtml(item.title)}">
      ${typeIcon(type)}
      <span>${escapeHtml(item.title)}</span>
    </a>`;
}

function renderMonthGrid(data) {
  const map = deadlineMap(data);
  const year = data.year;
  const month = data.month;
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Monday-first: Sun=0 -> 6, Mon=1 -> 0, ...
  const startPad = (first.getUTCDay() + 6) % 7;
  const today = todayKey();
  const prevMonthDays = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();

  let html = WEEKDAYS.map((d, i) => {
    const weekend = i >= 5;
    return `<div class="cal-head${weekend ? " is-weekend" : ""}">${d}</div>`;
  }).join("");

  const cells = [];
  for (let i = 0; i < startPad; i += 1) {
    const day = prevMonthDays - startPad + i + 1;
    cells.push({ day, muted: true, key: null, weekend: false });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const wd = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const weekend = wd === 0 || wd === 6;
    cells.push({ day, muted: false, key, weekend });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ day: cells.length % 7 === 0 ? 1 : (cells[cells.length - 1].day || 0) + 1, muted: true, key: null, weekend: false });
  }
  // Fix trailing muted day numbers
  let nextDay = 1;
  for (let i = startPad + daysInMonth; i < cells.length; i += 1) {
    cells[i] = { day: nextDay, muted: true, key: null, weekend: false };
    nextDay += 1;
  }

  html += cells
    .map((cell) => {
      const entry = cell.key ? map.get(cell.key) : null;
      const items = filterItems(entry?.deadlines || []).slice(0, 3);
      const extra = Math.max(0, filterItems(entry?.deadlines || []).length - items.length);
      const classes = ["cal-day"];
      if (cell.muted) classes.push("is-muted");
      if (cell.weekend) classes.push("is-weekend");
      if (cell.key === today) classes.push("is-today");
      if (cell.key && cell.key === state.selectedDate) classes.push("is-selected");

      const attrs = cell.key
        ? `type="button" data-date="${cell.key}"`
        : `type="button" disabled`;

      return `
        <button ${attrs} class="${classes.join(" ")}">
          <span class="cal-day-num">${cell.day}</span>
          <div class="cal-events">
            ${items.map(pillHtml).join("")}
            ${extra ? `<div class="cal-more">+${extra} lagi</div>` : ""}
          </div>
        </button>`;
    })
    .join("");

  els.grid.className = "cal-grid";
  els.grid.dataset.view = "month";
  els.grid.innerHTML = html;
}

function collectMonthItems(data) {
  const items = [];
  for (const day of data?.days || []) {
    for (const d of filterItems(day.deadlines || [])) {
      items.push({ ...d, _date: String(day.date).slice(0, 10) });
    }
  }
  return items.sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
}

function renderAltView(data) {
  const items = collectMonthItems(data);
  if (state.view === "day") {
    const key = state.selectedDate || todayKey();
    const dayItems = items.filter((i) => String(i.due_date).slice(0, 10) === key);
    els.grid.className = "cal-alt";
    els.grid.dataset.view = "day";
    els.grid.innerHTML = `
      <div class="cal-alt-row">
        <div class="cal-alt-date">${escapeHtml(key)}</div>
        <div class="cal-alt-items">
          ${
            dayItems.length
              ? dayItems.map(pillHtml).join("")
              : `<div class="cal-empty">Tidak ada agenda di tanggal ini.</div>`
          }
        </div>
      </div>`;
    return;
  }

  if (state.view === "week") {
    const base = state.selectedDate ? new Date(`${state.selectedDate}T00:00:00`) : new Date();
    const day = (base.getDay() + 6) % 7;
    const start = new Date(base);
    start.setDate(base.getDate() - day);
    const rows = [];
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const dayItems = items.filter((it) => String(it.due_date).slice(0, 10) === key);
      rows.push(`
        <div class="cal-alt-row">
          <div class="cal-alt-date">${WEEKDAYS[i]} ${d.getDate()}</div>
          <div class="cal-alt-items">
            ${dayItems.length ? dayItems.map(pillHtml).join("") : `<div class="cal-empty">—</div>`}
          </div>
        </div>`);
    }
    els.grid.className = "cal-alt";
    els.grid.dataset.view = "week";
    els.grid.innerHTML = rows.join("");
    return;
  }

  // agenda list
  els.grid.className = "cal-alt";
  els.grid.dataset.view = "agenda";
  els.grid.innerHTML = items.length
    ? items
        .map((item) => {
          const key = String(item.due_date).slice(0, 10);
          return `
            <div class="cal-alt-row">
              <div class="cal-alt-date">${escapeHtml(key)}</div>
              <div class="cal-alt-items">${pillHtml(item)}</div>
            </div>`;
        })
        .join("")
    : `<div class="cal-empty">Tidak ada agenda pada bulan ini.</div>`;
}

function renderMain() {
  if (!state.data) return;
  renderMonthLabel();
  if (state.view === "month") renderMonthGrid(state.data);
  else renderAltView(state.data);
}

function renderUpcoming(data) {
  const items = filterItems(data.upcoming || []).slice(0, 6);
  if (!els.upcoming) return;
  if (!items.length) {
    els.upcoming.innerHTML = `<div class="cal-empty">Tidak ada agenda mendatang.</div>`;
    return;
  }
  els.upcoming.innerHTML = items
    .map((item) => {
      const type = agendaType(item);
      const due = new Date(`${item.due_date}T00:00:00`);
      const mon = MONTHS_SHORT[due.getMonth()] || "—";
      const day = String(due.getDate()).padStart(2, "0");
      const place = item.project_name || "Project";
      return `
        <a class="cal-up-item" href="/tasks">
          <div class="cal-up-date ${type}">
            <small>${escapeHtml(mon)}</small>
            <strong>${day}</strong>
          </div>
          <div class="cal-up-copy">
            <span class="cal-up-title">${escapeHtml(item.title)}</span>
            <div class="cal-up-meta">
              <span>
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.8"/><path d="M12 8.5V12l2.2 1.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                Due date
              </span>
              <span title="${escapeHtml(place)}">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none"><path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="11" r="2.2" stroke="currentColor" stroke-width="1.8"/></svg>
                ${escapeHtml(place)}
              </span>
            </div>
          </div>
        </a>`;
    })
    .join("");
}

function shiftMonth(delta) {
  let month = state.month + delta;
  let year = state.year;
  if (month < 1) {
    month = 12;
    year -= 1;
  } else if (month > 12) {
    month = 1;
    year += 1;
  }
  state.year = year;
  state.month = month;
  state.selectedDate = null;
  return loadCalendar();
}

async function loadCalendar() {
  const data = await api(`/api/dashboard/calendar?year=${state.year}&month=${state.month}`);
  state.data = data;
  state.year = data.year;
  state.month = data.month;

  if (!state.selectedDate) {
    const today = todayKey();
    const inMonth = today.startsWith(`${data.year}-${String(data.month).padStart(2, "0")}`);
    state.selectedDate = inMonth ? today : `${data.year}-${String(data.month).padStart(2, "0")}-01`;
  }

  renderMain();
  renderUpcoming(data);
}

function setView(view) {
  state.view = view;
  els.views.forEach((btn) => {
    const active = btn.dataset.view === view;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  renderMain();
}

function wireEvents() {
  els.prev?.addEventListener("click", () => shiftMonth(-1));
  els.next?.addEventListener("click", () => shiftMonth(1));
  els.today?.addEventListener("click", async () => {
    const now = new Date();
    state.year = now.getFullYear();
    state.month = now.getMonth() + 1;
    state.selectedDate = todayKey();
    state.view = "month";
    setView("month");
    await loadCalendar();
  });

  els.grid?.addEventListener("click", (e) => {
    const cell = e.target.closest("[data-date]");
    if (!cell || cell.disabled) return;
    // don't hijack pill links
    if (e.target.closest("a.cal-pill")) return;
    state.selectedDate = cell.dataset.date;
    renderMain();
  });

  els.views.forEach((btn) => {
    btn.addEventListener("click", () => setView(btn.dataset.view || "month"));
  });

  els.types?.addEventListener("change", (e) => {
    const input = e.target.closest("input[data-type]");
    if (!input) return;
    state.types[input.dataset.type] = Boolean(input.checked);
    renderMain();
    if (state.data) renderUpcoming(state.data);
  });
}

async function init() {
  wireEvents();
  try {
    await loadCalendar();
  } catch (err) {
    if (els.grid) {
      els.grid.innerHTML = `<div class="cal-empty">Gagal memuat calendar: ${escapeHtml(err.message)}</div>`;
    }
  }
}

init();
