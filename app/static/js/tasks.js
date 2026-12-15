const api = async (path, options = {}) => {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    const message = typeof detail === "string"
      ? detail
      : Array.isArray(detail)
        ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data;
};

const STATUS_LABELS = {
  todo: "To Do",
  in_progress: "In Progress",
  review: "Review",
  done: "Done",
};

const PRIORITY_LABELS = {
  high: "Tinggi",
  medium: "Sedang",
  low: "Rendah",
};

const STATUS_ORDER = ["todo", "in_progress", "review", "done"];
const TASK_ACTIVITY_TYPES = [
  "Analisis",
  "Dokumen",
  "Review & Persetujuan",
  "Koordinasi",
  "Implementasi",
  "Testing & Validasi",
  "Monitoring & Pelaporan",
  "Remidiasi",
  "Lainnya",
];
const DEFAULT_TASK_CATEGORY = "Implementasi";
const TI_STAGES = ["Backlog", "Dev", "SIT", "UAT", "TO", "Izin", "Release"];
const IT_WORK_TYPES = new Set([
  "new_development",
  "enhancement",
  "bug_fix",
  "maintenance",
  "infrastructure",
  "security",
]);

/** Proyek TI → hanya Tahapan TI; selain itu → hanya Jenis aktivitas. */
function projectIsTiDelivery(project) {
  const wt = String(project?.work_type || "").trim().toLowerCase();
  return IT_WORK_TYPES.has(wt);
}
const PAGE_SIZE = 6;
const PROJECT_TONES = ["blue", "orange", "green", "purple", "sky"];

/** Soft status palettes (inline so CSS cache cannot erase differentiation). */
const STATUS_COLORS = {
  todo: {
    accent: "#7b8ea3",
    bg: "#f7f9fc",
    border: "#e6ebf2",
    head: "#5b6b7c",
    headBg: "#eef2f7",
    chip: "rgba(123,142,163,.14)",
  },
  in_progress: {
    accent: "#5b86e5",
    bg: "#f6f9ff",
    border: "#e0eaff",
    head: "#3d63b8",
    headBg: "#ebf2ff",
    chip: "rgba(91,134,229,.14)",
  },
  review: {
    accent: "#d4a017",
    bg: "#fffdf6",
    border: "#f3e6c0",
    head: "#9a6b00",
    headBg: "#fff6de",
    chip: "rgba(212,160,23,.14)",
  },
  done: {
    accent: "#4caf7a",
    bg: "#f5fbf7",
    border: "#d9eee3",
    head: "#2f7a52",
    headBg: "#e8f6ee",
    chip: "rgba(76,175,122,.14)",
  },
};

const state = {
  projectId: null,
  projects: [],
  users: [],
  sprintsByProject: {},
  columns: [],
  query: "",
  dragTaskId: null,
  selectedAssigneeIds: [],
  assigneeSearch: "",
  assigneeSuggestions: [],
  assigneeHighlight: -1,
  notes: [],
  noteKind: "problem",
  activeTab: "detail",
  notesEditable: false,
  documents: [],
  pendingDocs: [],
  view: "table",
  statusFilter: "",
  priorityFilter: "",
  sprintFilter: "",
  assigneeFilter: "",
  page: 1,
};

const els = {
  board: document.getElementById("kanban-board"),
  stats: document.getElementById("tasks-stats"),
  count: document.getElementById("tasks-count"),
  info: document.getElementById("tasks-project-info"),
  subtitle: document.getElementById("tasks-subtitle"),
  filter: document.getElementById("tasks-project-filter"),
  sprintFilter: document.getElementById("tasks-sprint-filter"),
  assigneeFilter: document.getElementById("tasks-assignee-filter"),
  statusFilter: document.getElementById("tasks-status-filter"),
  priorityFilter: document.getElementById("tasks-priority-filter"),
  resetFilters: document.getElementById("btn-reset-filters"),
  tableView: document.getElementById("tasks-table-view"),
  kanbanView: document.getElementById("tasks-kanban-view"),
  tableBody: document.getElementById("tasks-table-body"),
  pageMeta: document.getElementById("tasks-page-meta"),
  pager: document.getElementById("tasks-pager"),
  btnViewTable: document.getElementById("btn-view-table"),
  btnViewKanban: document.getElementById("btn-view-kanban"),
  boardTabs: document.querySelector(".tk-board-tabs"),
  search: document.getElementById("tasks-search"),
  topSearch: document.getElementById("global-search") || document.getElementById("top-search"),
  btnNew: document.getElementById("btn-new-task"),
  modal: document.getElementById("task-modal"),
  form: document.getElementById("task-form"),
  formError: document.getElementById("task-form-error"),
  modalTitle: document.getElementById("task-modal-title"),
  modalSubtitle: document.getElementById("task-modal-subtitle"),
  btnClose: document.getElementById("btn-close-task-modal"),
  btnCancel: document.getElementById("btn-cancel-task-modal"),
  btnDelete: document.getElementById("btn-delete-task"),
  fieldId: document.getElementById("task-id"),
  fieldTitle: document.getElementById("field-task-title"),
  fieldDescription: document.getElementById("field-task-description"),
  fieldProject: document.getElementById("field-task-project"),
  fieldStatus: document.getElementById("field-task-status"),
  fieldCategory: document.getElementById("field-task-category"),
  fieldCategoryWrap: document.getElementById("field-task-category-wrap"),
  fieldTiStage: document.getElementById("field-task-ti-stage"),
  fieldTiStageWrap: document.getElementById("field-task-ti-stage-wrap"),
  fieldPriority: document.getElementById("field-task-priority"),
  fieldSprint: document.getElementById("field-task-sprint"),
  fieldDue: document.getElementById("field-task-due"),
  duePicker: document.getElementById("due-datepicker"),
  dueTrigger: document.getElementById("due-datepicker-trigger"),
  dueValue: document.getElementById("due-datepicker-value"),
  duePanel: document.getElementById("due-datepicker-panel"),
  dueGrid: document.getElementById("due-datepicker-grid"),
  dueMonthLabel: document.getElementById("due-month-label"),
  duePrev: document.getElementById("due-prev-month"),
  dueNext: document.getElementById("due-next-month"),
  dueClear: document.getElementById("due-clear"),
  dueToday: document.getElementById("due-today"),
  assigneeWrap: document.getElementById("assignee-input-wrap"),
  assigneeSearch: document.getElementById("assignee-search"),
  assigneeDropdown: document.getElementById("assignee-dropdown"),
  assigneeOptions: document.getElementById("assignee-options"),
  assigneeChips: document.getElementById("assignee-chips"),
  notesPanel: document.getElementById("task-notes-panel"),
  notesList: document.getElementById("task-notes-list"),
  notesCount: document.getElementById("task-notes-count"),
  notesHint: document.getElementById("task-notes-hint"),
  notesCompose: document.getElementById("task-notes-compose"),
  noteInput: document.getElementById("task-note-input"),
  btnAddNote: document.getElementById("btn-add-note"),
  tabDetail: document.getElementById("task-tab-detail"),
  tabNotes: document.getElementById("task-tab-notes"),
  tabBtnDetail: document.getElementById("tab-btn-detail"),
  tabBtnNotes: document.getElementById("tab-btn-notes"),
  detailActions: document.getElementById("task-detail-actions"),
  docDropzone: document.getElementById("task-doc-dropzone"),
  docInput: document.getElementById("field-task-documents"),
  docList: document.getElementById("task-doc-list"),
  docHint: document.getElementById("task-doc-hint"),
};

const MONTH_NAMES = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

let dueView = new Date();
dueView.setDate(1);
dueView.setHours(0, 0, 0, 0);

function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseISODate(value) {
  if (!value) return null;
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDueDisplay(value) {
  const date = parseISODate(value);
  if (!date) return "Pilih tanggal";
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

function syncDueDisplay() {
  const value = els.fieldDue.value || "";
  els.dueValue.textContent = formatDueDisplay(value);
  els.dueValue.classList.toggle("is-placeholder", !value);
}

function setDueDate(iso) {
  els.fieldDue.value = iso || "";
  syncDueDisplay();
  if (iso) {
    const date = parseISODate(iso);
    if (date) {
      dueView = new Date(date.getFullYear(), date.getMonth(), 1);
    }
  }
  renderDueCalendar();
}

function isDueOpen() {
  return els.duePicker?.dataset.open === "true";
}

function openDuePicker() {
  if (!els.duePanel) return;
  const selected = parseISODate(els.fieldDue.value);
  dueView = selected
    ? new Date(selected.getFullYear(), selected.getMonth(), 1)
    : (() => {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), 1);
      })();
  renderDueCalendar();
  els.duePanel.hidden = false;
  els.duePicker.dataset.open = "true";
  els.dueTrigger.setAttribute("aria-expanded", "true");
}

function closeDuePicker() {
  if (!els.duePanel) return;
  els.duePanel.hidden = true;
  els.duePicker.dataset.open = "false";
  els.dueTrigger.setAttribute("aria-expanded", "false");
}

function renderDueCalendar() {
  if (!els.dueGrid || !els.dueMonthLabel) return;
  const year = dueView.getFullYear();
  const month = dueView.getMonth();
  els.dueMonthLabel.textContent = `${MONTH_NAMES[month]} ${year}`;

  const first = new Date(year, month, 1);
  // Monday-first offset: Mon=0 ... Sun=6
  const startOffset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - startOffset);
  const selected = els.fieldDue.value;
  const today = toISODate(new Date());

  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const cell = new Date(start);
    cell.setDate(start.getDate() + i);
    const iso = toISODate(cell);
    const muted = cell.getMonth() !== month;
    const classes = ["datepicker-day"];
    if (muted) classes.push("is-muted");
    if (iso === today) classes.push("is-today");
    if (iso === selected) classes.push("is-selected");
    cells.push(
      `<button type="button" class="${classes.join(" ")}" data-date="${iso}" aria-label="${iso}">${cell.getDate()}</button>`
    );
  }
  els.dueGrid.innerHTML = cells.join("");
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(text) {
  return escapeHtml(text).replaceAll("'", "&#39;");
}

function tagClass(category = "") {
  return category.toLowerCase().replace(/[^a-z]/g, "");
}

function setCategorySelect(value) {
  if (!els.fieldCategory) return;
  const next = String(value || "").trim() || DEFAULT_TASK_CATEGORY;
  // Drop previous one-off legacy option (keeps select list clean).
  [...els.fieldCategory.options].forEach((opt) => {
    if (opt.dataset.legacy === "1") opt.remove();
  });
  const known = TASK_ACTIVITY_TYPES.includes(next);
  if (!known) {
    const opt = document.createElement("option");
    opt.value = next;
    opt.textContent = next;
    opt.dataset.legacy = "1";
    els.fieldCategory.appendChild(opt);
  }
  els.fieldCategory.value = next;
}

function setTiStageSelect(value) {
  if (!els.fieldTiStage) return;
  const next = String(value || "").trim();
  [...els.fieldTiStage.options].forEach((opt) => {
    if (opt.dataset.legacy === "1") opt.remove();
  });
  if (next && !TI_STAGES.includes(next)) {
    const opt = document.createElement("option");
    opt.value = next;
    opt.textContent = next;
    opt.dataset.legacy = "1";
    els.fieldTiStage.appendChild(opt);
  }
  els.fieldTiStage.value = next;
}

function syncActivityFieldsVisibility(task = null) {
  const projectId = Number(els.fieldProject?.value || 0);
  const project = state.projects.find((p) => Number(p.id) === projectId);
  const hasLegacyStage = Boolean(String(task?.ti_stage || "").trim());
  const showTi = projectIsTiDelivery(project) || hasLegacyStage;
  if (els.fieldTiStageWrap) els.fieldTiStageWrap.hidden = !showTi;
  if (els.fieldCategoryWrap) els.fieldCategoryWrap.hidden = showTi;
  if (!showTi && els.fieldTiStage) {
    els.fieldTiStage.value = "";
  }
  if (showTi && els.fieldCategory && !els.fieldCategory.value) {
    els.fieldCategory.value = DEFAULT_TASK_CATEGORY;
  }
}

function getProjectIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("project_id");
  return raw ? Number(raw) : null;
}

function getTaskDeepLinkFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const taskId = Number(params.get("task_id") || 0);
  if (!taskId) return null;
  const tab = params.get("tab") === "notes" ? "notes" : "detail";
  return { taskId, tab };
}

function findTask(taskId) {
  for (const col of state.columns) {
    const task = col.tasks.find((t) => t.id === Number(taskId));
    if (task) return task;
  }
  return null;
}

function taskAssignees(task) {
  if (Array.isArray(task.assignees) && task.assignees.length) return task.assignees;
  return task.assignee ? [task.assignee] : [];
}

function selectedAssigneeUsers() {
  const selected = new Set(state.selectedAssigneeIds.map(Number));
  return state.users.filter((u) => selected.has(Number(u.id)));
}

function availableAssignees(query = "") {
  const q = query.trim().toLowerCase();
  const selected = new Set(state.selectedAssigneeIds.map(Number));
  return state.users.filter((user) => {
    if (selected.has(Number(user.id))) return false;
    if (!q) return true;
    return (
      user.name.toLowerCase().includes(q) ||
      String(user.email || "").toLowerCase().includes(q) ||
      String(user.role || "").toLowerCase().includes(q)
    );
  });
}

function renderAssigneeChips() {
  const users = selectedAssigneeUsers();
  els.assigneeChips.innerHTML = users
    .map(
      (user) => `
    <span class="assignee-chip">
      <span>${escapeHtml(user.name)}</span>
      <button type="button" data-remove-assignee="${user.id}" aria-label="Hapus ${escapeHtml(user.name)}">×</button>
    </span>`
    )
    .join("");
  els.assigneeSearch.placeholder = users.length ? "Tambah orang…" : "Ketik nama lalu pilih…";
}

function renderAssigneeOptions() {
  state.assigneeSuggestions = availableAssignees(state.assigneeSearch).slice(0, 12);
  if (!state.assigneeSuggestions.length) {
    state.assigneeHighlight = -1;
    els.assigneeOptions.innerHTML = `<div class="assignee-empty">${
      state.assigneeSearch.trim() ? "Tidak ada nama yang cocok." : "Semua user sudah dipilih."
    }</div>`;
    return;
  }
  if (state.assigneeHighlight < 0 || state.assigneeHighlight >= state.assigneeSuggestions.length) {
    state.assigneeHighlight = 0;
  }
  els.assigneeOptions.innerHTML = state.assigneeSuggestions
    .map(
      (user, index) => `
    <button
      type="button"
      class="assignee-option${index === state.assigneeHighlight ? " active" : ""}"
      data-assignee-id="${user.id}"
      data-index="${index}"
    >
      <span>${escapeHtml(user.name)}</span>
      <small>${escapeHtml(user.role || "")}</small>
    </button>`
    )
    .join("");
}

function openAssigneeDropdown() {
  els.assigneeDropdown.hidden = false;
  els.assigneeWrap.classList.add("open");
  renderAssigneeOptions();
}

function closeAssigneeDropdown() {
  els.assigneeDropdown.hidden = true;
  els.assigneeWrap.classList.remove("open");
  state.assigneeHighlight = -1;
}

function addAssignee(userId) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return;
  if (state.selectedAssigneeIds.some((x) => Number(x) === id)) return;
  state.selectedAssigneeIds = [...state.selectedAssigneeIds.map(Number), id];
  state.assigneeSearch = "";
  els.assigneeSearch.value = "";
  renderAssigneeChips();
  openAssigneeDropdown();
  els.assigneeSearch.focus();
}

function commitAssigneeSearch() {
  const q = els.assigneeSearch.value.trim().toLowerCase();
  if (!q) return;
  const exact = state.users.find((u) => u.name.toLowerCase() === q);
  const partial = availableAssignees(q);
  if (exact) addAssignee(exact.id);
  else if (partial.length === 1) addAssignee(partial[0].id);
}

function removeAssignee(userId) {
  const id = Number(userId);
  state.selectedAssigneeIds = state.selectedAssigneeIds.filter((x) => x !== id);
  renderAssigneeChips();
  if (!els.assigneeDropdown.hidden) renderAssigneeOptions();
}

function setSelectedAssignees(task = null) {
  let ids = [];
  if (!task) {
    ids = [];
  } else if (Array.isArray(task.assignee_ids) && task.assignee_ids.length) {
    ids = task.assignee_ids;
  } else if (Array.isArray(task.assignees) && task.assignees.length) {
    ids = task.assignees.map((u) => u.id);
  } else if (task.assignee_id) {
    ids = [task.assignee_id];
  }
  state.selectedAssigneeIds = [...new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  state.assigneeSearch = "";
  els.assigneeSearch.value = "";
  renderAssigneeChips();
  closeAssigneeDropdown();
}

function allTasksFlat() {
  return state.columns.flatMap((col) =>
    (col.tasks || []).map((task) => ({ ...task, status: task.status || col.status }))
  );
}

function taskMatchesFilters(task) {
  if (state.statusFilter && task.status !== state.statusFilter) return false;
  if (state.priorityFilter && (task.priority || "medium") !== state.priorityFilter) return false;
  if (state.sprintFilter) {
    if (state.sprintFilter === "__none__") {
      if (task.sprint_id) return false;
    } else if (String(task.sprint_id || "") !== String(state.sprintFilter)) {
      return false;
    }
  }
  if (state.assigneeFilter) {
    const ids = taskAssignees(task).map((u) => String(u.id));
    if (!ids.includes(String(state.assigneeFilter))) return false;
  }
  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  const names = taskAssignees(task).map((u) => u.name).join(" ");
  const hay = `${task.title || ""} ${task.category || ""} ${task.ti_stage || ""} ${task.project_name || ""} ${task.sprint_name || ""} ${names}`.toLowerCase();
  return hay.includes(q);
}

function filteredColumns() {
  return state.columns.map((col) => {
    const tasks = (col.tasks || []).filter((task) =>
      taskMatchesFilters({ ...task, status: task.status || col.status })
    );
    return { ...col, tasks, count: tasks.length };
  });
}

function filteredTasksFlat() {
  return allTasksFlat().filter(taskMatchesFilters);
}

function projectTone(projectId) {
  const idx = Math.abs(Number(projectId) || 0) % PROJECT_TONES.length;
  return PROJECT_TONES[idx];
}

function taskCode(task) {
  const name = String(task.project_name || "TSK").replace(/[^A-Za-z0-9]/g, "");
  const prefix = (name.slice(0, 3) || "TSK").toUpperCase();
  return `${prefix}-${String(task.id).padStart(4, "0")}`;
}

function formatDueShort(value) {
  if (!value) return "—";
  try {
    return new Date(`${value}T00:00:00`).toLocaleDateString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return value;
  }
}

const ICO = {
  prioHigh: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 19V6M7.8 10.2 12 6l4.2 4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  prioMed: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
  prioLow: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v13M7.8 13.8 12 18l4.2-4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  statusTodo: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.4" stroke="currentColor" stroke-width="1.8"/></svg>`,
  statusProgress: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.4" stroke="currentColor" stroke-width="1.8"/><path d="M10.3 8.9v6.2L15.8 12l-5.5-3.1z" fill="currentColor"/></svg>`,
  statusReview: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18.8 12a6.8 6.8 0 0 1-11.4 4.9M5.2 12A6.8 6.8 0 0 1 16.6 7.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M15.8 4.4v3.2h3.2M8.2 19.6v-3.2H5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  statusDone: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.4" stroke="currentColor" stroke-width="1.8"/><path d="M8.4 12.1l2.2 2.2 4.8-4.9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  cal: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M8 3.5v3M16 3.5v3M3.5 10h17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H11l2 2h4.5A2.5 2.5 0 0 1 20 9.5v7A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-9z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
  more: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="6" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="18" r="1.5" fill="currentColor"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4.5L19 9.5 14.5 5 4 15.5V20z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12.8 6.8l4.4 4.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" stroke="currentColor" stroke-width="1.7"/><path d="M8 7l1 12a2 2 0 0 0 2 1.8h2a2 2 0 0 0 2-1.8L16 7" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
};

function priorityPill(priority) {
  const key = priority || "medium";
  const label = PRIORITY_LABELS[key] || key;
  const icon = key === "high" ? ICO.prioHigh : key === "low" ? ICO.prioLow : ICO.prioMed;
  return `<span class="tk-prio ${escapeHtml(key)}">${icon}${escapeHtml(label)}</span>`;
}

function statusCell(status) {
  const key = status || "todo";
  const label = STATUS_LABELS[key] || key;
  const icon =
    key === "done"
      ? ICO.statusDone
      : key === "review"
        ? ICO.statusReview
        : key === "in_progress"
          ? ICO.statusProgress
          : ICO.statusTodo;
  return `<span class="tk-status ${escapeHtml(key)}">${icon}${escapeHtml(label)}</span>`;
}

function normalizeView(view) {
  const key = String(view || "").toLowerCase();
  if (key === "kanban" || key === "table") return key;
  return "table";
}

function syncViewUrl(view) {
  try {
    const url = new URL(window.location.href);
    if (view === "kanban") url.searchParams.set("view", "kanban");
    else url.searchParams.delete("view");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* ignore */
  }
}

function setView(view, { persist = true } = {}) {
  state.view = normalizeView(view);
  if (els.tableView) els.tableView.hidden = state.view !== "table";
  if (els.kanbanView) els.kanbanView.hidden = state.view !== "kanban";
  const isTable = state.view === "table";
  const isKanban = state.view === "kanban";
  els.btnViewTable?.classList.toggle("is-active", isTable);
  els.btnViewKanban?.classList.toggle("is-active", isKanban);
  els.btnViewTable?.setAttribute("aria-selected", isTable ? "true" : "false");
  els.btnViewKanban?.setAttribute("aria-selected", isKanban ? "true" : "false");
  if (persist) {
    syncViewUrl(state.view);
    try {
      localStorage.setItem("pm_tasks_view", state.view);
    } catch {
      /* ignore */
    }
  }
  if (isKanban) renderBoard();
}

function resolveInitialView() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = normalizeView(params.get("view"));
  if (params.get("view")) return fromUrl;
  try {
    return normalizeView(localStorage.getItem("pm_tasks_view"));
  } catch {
    /* ignore */
  }
  return "table";
}

function renderPager(total, page, pages) {
  if (!els.pager) return;
  if (pages <= 1) {
    els.pager.innerHTML = "";
    return;
  }
  const btn = (label, target, disabled = false, active = false) =>
    `<button type="button" class="tk-page-btn${active ? " is-active" : ""}" data-page="${target}" ${disabled ? "disabled" : ""}>${label}</button>`;
  const bits = [btn("«", 1, page <= 1), btn("‹", Math.max(1, page - 1), page <= 1)];
  let start = Math.max(1, page - 1);
  let end = Math.min(pages, start + 2);
  start = Math.max(1, end - 2);
  for (let i = start; i <= end; i += 1) bits.push(btn(String(i), i, false, i === page));
  if (end < pages) {
    bits.push(`<span class="tk-page-ellipsis">…</span>`);
    bits.push(btn(String(pages), pages));
  }
  bits.push(btn("›", Math.min(pages, page + 1), page >= pages));
  bits.push(btn("»", pages, page >= pages));
  els.pager.innerHTML = bits.join("");
}

function renderTable() {
  if (!els.tableBody) return;
  const items = filteredTasksFlat();
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  if (state.page > pages) state.page = pages;
  const start = (state.page - 1) * PAGE_SIZE;
  const pageItems = items.slice(start, start + PAGE_SIZE);

  if (els.pageMeta) {
    if (!items.length) els.pageMeta.textContent = "Tidak ada task";
    else {
      const from = start + 1;
      const to = start + pageItems.length;
      els.pageMeta.textContent = `Menampilkan ${from} – ${to} dari ${items.length} task`;
    }
  }
  renderPager(items.length, state.page, pages);

  if (!pageItems.length) {
    els.tableBody.innerHTML = `<tr><td colspan="9" class="tk-empty-cell">Belum ada task. Klik <b>+ Buat Task</b> untuk menambah.</td></tr>`;
    return;
  }

  els.tableBody.innerHTML = pageItems
    .map((task) => {
      const tone = projectTone(task.project_id);
      return `
      <tr class="tk-row" data-task-id="${task.id}">
        <td><input type="checkbox" class="tk-check" aria-label="Pilih task ${escapeHtml(task.title || "")}" /></td>
        <td>
          <button type="button" class="tk-task-name" data-action="edit" data-task-id="${task.id}">
            <strong>${escapeHtml(task.title || "—")}</strong>
            <span>${escapeHtml(taskCode(task))}</span>
          </button>
        </td>
        <td>
          <span class="tk-project-pill ${tone}">
            ${ICO.folder}${escapeHtml(task.project_name || `Project #${task.project_id}`)}
          </span>
        </td>
        <td>${task.sprint_name ? `<span class="tk-sprint-pill">${escapeHtml(task.sprint_name)}</span>` : `<span class="tk-muted">—</span>`}</td>
        <td>${renderAssigneeAvatars(task)}</td>
        <td>${priorityPill(task.priority)}</td>
        <td>${statusCell(task.status)}</td>
        <td><span class="tk-due">${task.due_date ? `${ICO.cal}<span>${escapeHtml(formatDueShort(task.due_date))}</span>` : "—"}</span></td>
        <td>
          <div class="tk-row-actions">
            <button type="button" class="icon-action" data-action="edit" data-task-id="${task.id}" title="Edit task" aria-label="Edit task">${ICO.edit}</button>
            <button type="button" class="icon-action danger" data-action="delete" data-task-id="${task.id}" title="Hapus task" aria-label="Hapus task">${ICO.trash}</button>
          </div>
        </td>
      </tr>`;
    })
    .join("");
}

function fillSprintFilterOptions() {
  if (!els.sprintFilter) return;
  const map = new Map();
  for (const task of allTasksFlat()) {
    if (task.sprint_id && task.sprint_name) map.set(String(task.sprint_id), task.sprint_name);
  }
  const current = state.sprintFilter || "";
  const options = [
    `<option value="">Semua Sprint</option>`,
    `<option value="__none__"${current === "__none__" ? " selected" : ""}>Tanpa Sprint</option>`,
  ];
  [...map.entries()]
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "id"))
    .forEach(([id, name]) => {
      options.push(
        `<option value="${escapeHtml(id)}"${current === id ? " selected" : ""}>${escapeHtml(name)}</option>`
      );
    });
  els.sprintFilter.innerHTML = options.join("");
}

function fillAssigneeFilterOptions() {
  if (!els.assigneeFilter) return;
  const map = new Map();
  for (const task of allTasksFlat()) {
    for (const u of taskAssignees(task)) {
      if (u?.id) map.set(String(u.id), u.name || `User #${u.id}`);
    }
  }
  const current = state.assigneeFilter || "";
  const options = [`<option value="">Semua Anggota</option>`];
  [...map.entries()]
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "id"))
    .forEach(([id, name]) => {
      options.push(
        `<option value="${escapeHtml(id)}"${current === id ? " selected" : ""}>${escapeHtml(name)}</option>`
      );
    });
  els.assigneeFilter.innerHTML = options.join("");
}

function fillSelects() {
  els.fieldProject.innerHTML = state.projects
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
    .join("") || `<option value="">No projects</option>`;
}

async function loadSprintsForProject(projectId, selectedSprintId = "") {
  if (!els.fieldSprint) return;
  if (!projectId) {
    els.fieldSprint.innerHTML = `<option value="">— Tidak di sprint —</option>`;
    return;
  }
  const key = String(projectId);
  if (!state.sprintsByProject[key]) {
    try {
      state.sprintsByProject[key] = await api(`/api/sprints?project_id=${projectId}`);
    } catch {
      state.sprintsByProject[key] = [];
    }
  }
  const sprints = (state.sprintsByProject[key] || []).filter((s) => s.status !== "done");
  const all = state.sprintsByProject[key] || [];
  const selected = all.find((s) => String(s.id) === String(selectedSprintId));
  const options = [`<option value="">— Tidak di sprint —</option>`];
  for (const s of sprints) {
    options.push(`<option value="${s.id}">${escapeHtml(s.name)}</option>`);
  }
  if (selected && selected.status === "done") {
    options.push(
      `<option value="${selected.id}">${escapeHtml(selected.name)} (done)</option>`
    );
  }
  els.fieldSprint.innerHTML = options.join("");
  if (selectedSprintId) els.fieldSprint.value = String(selectedSprintId);
}

function nameInitials(name) {
  const parts = String(name || "?")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

function hasRealPhoto(url) {
  const value = String(url || "").trim().toLowerCase();
  if (!value) return false;
  if (value.includes("dicebear.com")) return false;
  if (value.startsWith("data:image/svg")) return false;
  return true;
}

function renderAssigneeAvatars(task) {
  const all = taskAssignees(task);
  const people = all.slice(0, 3);
  if (!people.length) return "<span></span>";
  const extra = Math.max(0, all.length - people.length);
  return `
    <div class="mini-avatar-stack" title="${escapeHtml(all.map((u) => u.name).join(", "))}">
      ${people
        .map((u) => {
          const name = u.name || "?";
          if (hasRealPhoto(u.avatar_url)) {
            return `<img class="mini-avatar" src="${escapeHtml(u.avatar_url)}" alt="${escapeHtml(name)}" title="${escapeHtml(name)}" />`;
          }
          return `<span class="mini-avatar mini-avatar-initials" title="${escapeHtml(name)}">${escapeHtml(nameInitials(name))}</span>`;
        })
        .join("")}
      ${extra ? `<span class="mini-avatar-extra">+${extra}</span>` : ""}
    </div>`;
}

function renderStats() {
  // KPIs reflect unfiltered board totals (status filter via KPI click still works separately).
  const byStatus = Object.fromEntries(
    state.columns.map((col) => [col.status, (col.tasks || []).length])
  );
  const total = STATUS_ORDER.reduce((sum, status) => sum + (byStatus[status] || 0), 0);
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };
  setText("kpi-task-total", total);
  setText("kpi-task-todo", byStatus.todo || 0);
  setText("kpi-task-progress", byStatus.in_progress || 0);
  setText("kpi-task-review", byStatus.review || 0);
  setText("kpi-task-done", byStatus.done || 0);
  els.stats?.querySelectorAll(".tk-kpi").forEach((btn) => {
    btn.disabled = false;
    const key = btn.dataset.kpiStatus || "";
    btn.classList.toggle("is-active", key === (state.statusFilter || ""));
  });
  if (els.count) {
    const visible = filteredTasksFlat().length;
    els.count.textContent = `${visible} tasks`;
  }
}

function renderBoard() {
  const cols = filteredColumns();
  const showProject = !state.projectId;

  els.board.innerHTML = cols
    .map((col) => {
      const palette = STATUS_COLORS[col.status] || STATUS_COLORS.todo;
      const colStyle = [
        `--col-bg:${palette.bg}`,
        `--col-border:${palette.border}`,
        `--col-head:${palette.head}`,
        `--col-accent:${palette.accent}`,
        `--col-chip:${palette.chip}`,
        `--col-card:#ffffff`,
        `--col-card-border:${palette.border}`,
        `--col-drop:${palette.chip}`,
        `background:${palette.bg}`,
        `border:1px solid ${palette.border}`,
        `border-top:2px solid ${palette.accent}`,
      ].join(";");
      const headStyle = [
        `background:${palette.headBg}`,
        `border:1px solid ${palette.border}`,
        `color:${palette.head}`,
      ].join(";");
      return `
    <div class="kanban-col status-${col.status}" data-status="${col.status}" style="${colStyle}">
      <div class="kanban-col-head" style="${headStyle}">
        <h3 style="color:${palette.head}">
          <span class="kanban-status-label" style="color:${palette.head}"><i class="kanban-dot" aria-hidden="true" style="background:${palette.accent};box-shadow:0 0 0 3px ${palette.chip}"></i>${STATUS_LABELS[col.status] || col.label}</span>
          <span class="kanban-count" style="color:${palette.head};background:${palette.chip}">${col.count}</span>
        </h3>
        <button type="button" class="btn-col-add" data-add-status="${col.status}" title="Add task" style="color:${palette.head};border-color:${palette.border};background:#fff">+</button>
      </div>
      <div class="kanban-dropzone" data-drop-status="${col.status}">
        ${col.tasks
          .map((task) => `
          <article
            class="task-card status-${col.status}${task.notes_count > 0 ? " has-notes" : ""}${task.has_problem ? " has-problem" : ""}"
            draggable="true"
            data-task-id="${task.id}"
            data-action="edit"
            style="border-left:3px solid ${palette.accent};border-color:${palette.border}"
          >
            <button type="button" class="task-card-delete" data-delete-task="${task.id}" title="Hapus task" aria-label="Hapus task">×</button>
            ${showProject && task.project_name
              ? `<span class="task-project">${escapeHtml(task.project_name)}</span>`
              : ""}
            <h4>${escapeHtml(task.title)}</h4>
            ${task.sprint_name
              ? `<span class="task-sprint-chip" title="Sprint">${escapeHtml(task.sprint_name)}</span>`
              : ""}
            <div class="task-card-foot">
              ${task.ti_stage
                ? `<span class="tag tag-ti-stage ${tagClass(task.ti_stage)}">${escapeHtml(task.ti_stage)}</span>`
                : `<span class="tag ${tagClass(task.category)}">${escapeHtml(task.category || DEFAULT_TASK_CATEGORY)}</span>`}
              ${task.notes_count > 0
                ? `<span class="task-note-badge${task.has_problem ? " is-problem" : ""}" data-open-notes="${task.id}" title="${task.notes_count} catatan — klik untuk buka">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M7 4h10a2 2 0 0 1 2 2v14l-4-2.5L11 20l-4-2.5V6a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
                      <path d="M9.5 9h5M9.5 12.5h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                    </svg>
                    ${task.notes_count}
                  </span>`
                : ""}
              ${task.documents_count > 0
                ? `<span class="task-doc-badge" title="${task.documents_count} dokumen">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
                      <path d="M14 3v5h5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
                    </svg>
                    ${task.documents_count}
                  </span>`
                : ""}
              ${renderAssigneeAvatars(task)}
            </div>
            <div class="task-card-hint">Drag to move · click to edit · × hapus</div>
          </article>`)
          .join("") || `<div class="kanban-empty">No tasks</div>`}
        <button
          type="button"
          class="kanban-quick-add"
          data-quick-add="${col.status}"
          title="Tambah cepat (judul saja)"
        >
          <span class="kanban-quick-add-plus" aria-hidden="true">+</span>
          <span class="kanban-quick-add-label">Tambah judul cepat…</span>
        </button>
      </div>
    </div>`;
    })
    .join("");
}

function renderHeader() {
  const project = state.projectId
    ? state.projects.find((p) => p.id === state.projectId)
    : null;

  if (project) {
    if (els.info) {
      els.info.innerHTML = `
        <strong>${escapeHtml(project.name)}</strong>
        <span>PIC: ${escapeHtml(project.pic || "-")} · ${Math.round(project.progress || 0)}%</span>
      `;
    }
    if (els.subtitle) els.subtitle.textContent = `Task untuk project: ${project.name}`;
  } else {
    const total = state.columns.reduce((sum, col) => sum + (col.tasks || []).length, 0);
    if (els.info) {
      els.info.innerHTML = `
        <strong>Semua Project</strong>
        <span>${total} task</span>
      `;
    }
    if (els.subtitle) els.subtitle.textContent = "Kelola task lintas project dalam satu daftar.";
  }
}

function refreshListViews() {
  renderStats();
  renderTable();
  renderBoard();
}

function renderAllViews() {
  renderHeader();
  fillSprintFilterOptions();
  fillAssigneeFilterOptions();
  refreshListViews();
}

function formatNoteTime(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function selectedNoteKind() {
  return state.noteKind === "note" ? "note" : "problem";
}

function syncNoteKindButtons() {
  document.querySelectorAll(".note-kind-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.noteKind === state.noteKind);
  });
}

function setActiveTab(tab = "detail") {
  state.activeTab = tab === "notes" ? "notes" : "detail";
  const isNotes = state.activeTab === "notes";
  els.tabBtnDetail?.classList.toggle("is-active", !isNotes);
  els.tabBtnNotes?.classList.toggle("is-active", isNotes);
  els.tabBtnDetail?.setAttribute("aria-selected", String(!isNotes));
  els.tabBtnNotes?.setAttribute("aria-selected", String(isNotes));
  if (els.tabDetail) els.tabDetail.hidden = isNotes;
  if (els.tabNotes) els.tabNotes.hidden = !isNotes;
  els.form?.setAttribute("data-active-tab", state.activeTab);
  if (isNotes) {
    els.noteInput?.focus();
  } else {
    els.fieldTitle?.focus();
  }
}

function renderNotes() {
  if (!els.notesList) return;
  const count = state.notes.length;
  if (els.notesCount) els.notesCount.textContent = String(count);
  if (!state.notesEditable) {
    els.notesList.innerHTML = "";
    return;
  }
  if (!count) {
    els.notesList.innerHTML = `<div class="task-notes-empty">Belum ada catatan.<br/>Tulis problem atau update di bawah.</div>`;
    return;
  }
  els.notesList.innerHTML = state.notes
    .map(
      (note) => `
      <article class="task-note-item kind-${escapeHtml(note.kind || "problem")}">
        <div class="task-note-meta">
          <span class="task-note-kind">${note.kind === "note" ? "Catatan" : "Problem"}</span>
          <span>${escapeHtml(formatNoteTime(note.created_at))}</span>
          <button type="button" class="task-note-delete" data-delete-note="${note.id}" title="Hapus catatan">×</button>
        </div>
        <p>${escapeHtml(note.body)}</p>
      </article>`
    )
    .join("");
}

async function loadNotes(taskId) {
  if (!taskId) {
    state.notes = [];
    renderNotes();
    return;
  }
  try {
    state.notes = await api(`/api/tasks/${taskId}/notes`);
  } catch {
    state.notes = [];
  }
  renderNotes();
}

const TASK_DOC_ACCEPT = new Set([
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".png", ".jpg", ".jpeg", ".gif",
]);
const TASK_DOC_MAX = 20;
const TASK_DOC_MAX_BYTES = 10 * 1024 * 1024;

function formatDocSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function resetTaskDocuments() {
  state.documents = [];
  state.pendingDocs = [];
  if (els.docInput) els.docInput.value = "";
  renderTaskDocuments();
}

function renderTaskDocuments() {
  if (!els.docList) return;
  const existing = state.documents || [];
  const pending = state.pendingDocs || [];
  if (!existing.length && !pending.length) {
    els.docList.innerHTML = "";
    return;
  }
  const existingHtml = existing
    .map(
      (doc) => `
      <li class="doc-file-item">
        <div class="doc-file-meta">
          <strong>${escapeHtml(doc.original_name || "Dokumen")}</strong>
          <span>${escapeHtml(formatDocSize(doc.size_bytes))}${doc.is_image ? " · gambar" : ""}</span>
        </div>
        <div class="doc-file-actions">
          <a href="${escapeHtml(doc.download_url || `#`)}" target="_blank" rel="noopener">Unduh</a>
          <button type="button" data-delete-task-doc="${doc.id}" title="Hapus">Hapus</button>
        </div>
      </li>`
    )
    .join("");
  const pendingHtml = pending
    .map(
      (file, idx) => `
      <li class="doc-file-item is-pending">
        <div class="doc-file-meta">
          <strong>${escapeHtml(file.name)}</strong>
          <span>${escapeHtml(formatDocSize(file.size))} · menunggu simpan</span>
        </div>
        <div class="doc-file-actions">
          <button type="button" data-remove-pending-doc="${idx}" title="Buang">Buang</button>
        </div>
      </li>`
    )
    .join("");
  els.docList.innerHTML = existingHtml + pendingHtml;
}

async function loadTaskDocuments(taskId) {
  if (!taskId) {
    state.documents = [];
    renderTaskDocuments();
    return;
  }
  try {
    state.documents = await api(`/api/tasks/${taskId}/documents`);
  } catch {
    state.documents = [];
  }
  renderTaskDocuments();
}

function queueTaskDocFiles(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  const total = (state.documents?.length || 0) + (state.pendingDocs?.length || 0);
  const room = Math.max(0, TASK_DOC_MAX - total);
  if (!room) {
    els.formError.hidden = false;
    els.formError.textContent = `Maksimal ${TASK_DOC_MAX} dokumen per task.`;
    return;
  }
  const accepted = [];
  for (const file of files.slice(0, room)) {
    const ext = `.${String(file.name || "").split(".").pop() || ""}`.toLowerCase();
    if (!TASK_DOC_ACCEPT.has(ext)) {
      els.formError.hidden = false;
      els.formError.textContent = `Tipe file tidak diizinkan: ${file.name}`;
      continue;
    }
    if (file.size > TASK_DOC_MAX_BYTES) {
      els.formError.hidden = false;
      els.formError.textContent = `File terlalu besar (maks 10 MB): ${file.name}`;
      continue;
    }
    accepted.push(file);
  }
  if (!accepted.length) return;
  els.formError.hidden = true;
  const taskId = els.fieldId.value;
  if (taskId) {
    uploadTaskDocuments(taskId, accepted);
  } else {
    state.pendingDocs = [...state.pendingDocs, ...accepted];
    renderTaskDocuments();
  }
}

async function uploadTaskDocuments(taskId, files) {
  if (!taskId || !files?.length) return;
  const body = new FormData();
  files.forEach((f) => body.append("files", f));
  try {
    const res = await fetch(`/api/tasks/${taskId}/documents`, { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data.detail;
      throw new Error(
        typeof detail === "string"
          ? detail
          : Array.isArray(detail)
            ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
            : `Upload gagal (${res.status})`
      );
    }
    state.documents = [...state.documents, ...(Array.isArray(data) ? data : [])];
    state.pendingDocs = [];
    if (els.docInput) els.docInput.value = "";
    renderTaskDocuments();
    await loadBoard();
  } catch (err) {
    els.formError.hidden = false;
    els.formError.textContent = err.message || "Gagal mengunggah dokumen.";
  }
}

async function deleteTaskDocument(docId) {
  const taskId = els.fieldId.value;
  if (!taskId || !docId) return;
  const ok = window.pmConfirm
    ? await window.pmConfirm({
        title: "Hapus dokumen?",
        message: "File akan dihapus dari task ini.",
        tone: "danger",
        icon: "!",
        okText: "Hapus",
        cancelText: "Batal",
      })
    : window.confirm("Hapus dokumen ini?");
  if (!ok) return;
  try {
    await api(`/api/tasks/${taskId}/documents/${docId}`, { method: "DELETE" });
    state.documents = state.documents.filter((d) => String(d.id) !== String(docId));
    renderTaskDocuments();
    await loadBoard();
  } catch (err) {
    els.formError.hidden = false;
    els.formError.textContent = err.message || "Gagal menghapus dokumen.";
  }
}

function wireTaskDocEvents() {
  if (!els.docDropzone || !els.docInput) return;
  els.docDropzone.addEventListener("click", () => els.docInput.click());
  els.docDropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      els.docInput.click();
    }
  });
  els.docInput.addEventListener("change", () => {
    queueTaskDocFiles(els.docInput.files);
    els.docInput.value = "";
  });
  ["dragenter", "dragover"].forEach((evt) => {
    els.docDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.docDropzone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    els.docDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.docDropzone.classList.remove("dragover");
    });
  });
  els.docDropzone.addEventListener("drop", (e) => {
    queueTaskDocFiles(e.dataTransfer?.files);
  });
  els.docList?.addEventListener("click", (e) => {
    const delBtn = e.target.closest("[data-delete-task-doc]");
    if (delBtn) {
      e.preventDefault();
      deleteTaskDocument(delBtn.dataset.deleteTaskDoc);
      return;
    }
    const remBtn = e.target.closest("[data-remove-pending-doc]");
    if (remBtn) {
      e.preventDefault();
      const idx = Number(remBtn.dataset.removePendingDoc);
      if (Number.isInteger(idx)) {
        state.pendingDocs.splice(idx, 1);
        renderTaskDocuments();
      }
    }
  });
}

function setNotesPanelMode(editing) {
  state.notesEditable = Boolean(editing);
  if (els.notesCompose) els.notesCompose.hidden = !editing;
  if (els.notesHint) els.notesHint.hidden = editing;
  if (els.noteInput) els.noteInput.value = "";
  state.noteKind = "problem";
  syncNoteKindButtons();
  if (!editing) {
    state.notes = [];
    if (els.notesCount) els.notesCount.textContent = "0";
  }
  renderNotes();
}

async function addNote() {
  const id = els.fieldId.value;
  if (!id) {
    setActiveTab("detail");
    els.formError.hidden = false;
    els.formError.textContent = "Simpan detail task dulu sebelum menambah catatan.";
    return;
  }
  const body = (els.noteInput?.value || "").trim();
  if (!body) {
    els.formError.hidden = false;
    els.formError.textContent = "Isi catatan terlebih dahulu.";
    return;
  }
  els.formError.hidden = true;
  els.btnAddNote.disabled = true;
  try {
    const note = await api(`/api/tasks/${id}/notes`, {
      method: "POST",
      body: JSON.stringify({ body, kind: selectedNoteKind() }),
    });
    state.notes = [note, ...state.notes];
    els.noteInput.value = "";
    renderNotes();
    await loadBoard();
  } catch (err) {
    els.formError.hidden = false;
    els.formError.textContent = err.message || "Gagal menambah catatan.";
  } finally {
    els.btnAddNote.disabled = false;
  }
}

async function deleteNote(noteId) {
  const taskId = els.fieldId.value;
  if (!taskId || !noteId) return;
  const ok = window.pmConfirm
    ? await window.pmConfirm({
        title: "Hapus catatan?",
        message: "Catatan ini akan dihapus dari task.",
        tone: "danger",
        icon: "!",
        okText: "Hapus",
        cancelText: "Batal",
      })
    : window.confirm("Hapus catatan ini?");
  if (!ok) return;
  try {
    await api(`/api/tasks/${taskId}/notes/${noteId}`, { method: "DELETE" });
    state.notes = state.notes.filter((n) => String(n.id) !== String(noteId));
    renderNotes();
    await loadBoard();
  } catch (err) {
    els.formError.hidden = false;
    els.formError.textContent = err.message || "Gagal menghapus catatan.";
  }
}

async function openModal(task = null, presetStatus = "todo", options = {}) {
  const startTab = options.tab === "notes" ? "notes" : "detail";
  els.form.reset();
  els.formError.hidden = true;
  els.formError.textContent = "";
  fillSelects();
  setSelectedAssignees(task);

  if (task) {
    els.modalTitle.textContent = "Edit Task";
    els.modalSubtitle.textContent = "Ubah detail atau catat problem di tab Catatan.";
    els.fieldId.value = task.id;
    els.fieldTitle.value = task.title || "";
    els.fieldDescription.value = task.description || "";
    els.fieldProject.value = String(task.project_id);
    els.fieldStatus.value = task.status || "todo";
    setCategorySelect(task.category || DEFAULT_TASK_CATEGORY);
    setTiStageSelect(task.ti_stage || "");
    els.fieldPriority.value = task.priority || "medium";
    setDueDate(task.due_date || "");
    els.btnDelete.hidden = false;
    setNotesPanelMode(true);
    if (els.notesCount) els.notesCount.textContent = String(task.notes_count || 0);
    loadNotes(task.id);
    resetTaskDocuments();
    loadTaskDocuments(task.id);
    await loadSprintsForProject(task.project_id, task.sprint_id || "");
    syncActivityFieldsVisibility(task);
  } else {
    els.modalTitle.textContent = "New Task";
    els.modalSubtitle.textContent = "Isi detail dulu. Catatan bisa ditambah setelah task tersimpan.";
    els.fieldId.value = "";
    els.fieldStatus.value = presetStatus || "todo";
    setCategorySelect(DEFAULT_TASK_CATEGORY);
    setTiStageSelect("");
    els.fieldPriority.value = "medium";
    els.fieldProject.value = state.projectId
      ? String(state.projectId)
      : state.projects[0]
        ? String(state.projects[0].id)
        : "";
    setDueDate("");
    els.btnDelete.hidden = true;
    setNotesPanelMode(false);
    resetTaskDocuments();
    await loadSprintsForProject(els.fieldProject.value, "");
    syncActivityFieldsVisibility();
  }

  closeDuePicker();
  // Portal to <body> so position:fixed is viewport-centered (not trapped by .page-enter).
  if (els.modal && els.modal.parentElement !== document.body) {
    document.body.appendChild(els.modal);
  }
  els.modal.hidden = false;
  document.body.classList.add("modal-open");
  setActiveTab(task && startTab === "notes" ? "notes" : "detail");
}

function closeModal() {
  closeAssigneeDropdown();
  closeDuePicker();
  els.modal.hidden = true;
  document.body.classList.remove("modal-open");
}

async function loadBoard() {
  const kanbanUrl = state.projectId
    ? `/api/dashboard/kanban?project_id=${state.projectId}`
    : "/api/dashboard/kanban";
  const requests = [api(kanbanUrl)];
  if (state.projectId) {
    requests.push(api(`/api/projects/${state.projectId}`));
  }
  const [kanban, project] = await Promise.all(requests);
  state.columns = kanban.columns || [];
  if (project) {
    const idx = state.projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) state.projects[idx] = project;
    else state.projects.push(project);
  }
  renderAllViews();
}

async function saveTask(event) {
  event.preventDefault();
  els.formError.hidden = true;
  commitAssigneeSearch();

  const id = els.fieldId.value;
  const projectId = Number(els.fieldProject.value);
  const assigneeIds = [...new Set(state.selectedAssigneeIds.map(Number).filter((n) => n > 0))];
  const payload = {
    title: els.fieldTitle.value.trim(),
    description: els.fieldDescription.value.trim() || null,
    project_id: projectId,
    status: els.fieldStatus.value,
    category: els.fieldCategoryWrap?.hidden
      ? DEFAULT_TASK_CATEGORY
      : ((els.fieldCategory.value || "").trim() || DEFAULT_TASK_CATEGORY),
    ti_stage: els.fieldTiStageWrap?.hidden
      ? null
      : ((els.fieldTiStage?.value || "").trim() || null),
    priority: els.fieldPriority.value,
    sprint_id: els.fieldSprint?.value ? Number(els.fieldSprint.value) : null,
    assignee_ids: assigneeIds,
    assignee_id: assigneeIds[0] || null,
    due_date: els.fieldDue.value || null,
  };

  if (!payload.title || !payload.project_id) {
    els.formError.hidden = false;
    els.formError.textContent = "Title dan Project wajib diisi.";
    return;
  }

  try {
    if (id) {
      await api(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
      if (state.pendingDocs.length) {
        await uploadTaskDocuments(id, state.pendingDocs);
      }
      closeModal();
    } else {
      const created = await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      // Keep modal open so user can add catatan / dokumen right away.
      els.fieldId.value = String(created.id);
      els.modalTitle.textContent = "Edit Task";
      els.modalSubtitle.textContent = "Task tersimpan. Tambahkan dokumen atau catatan bila perlu.";
      els.btnDelete.hidden = false;
      setNotesPanelMode(true);
      await loadNotes(created.id);
      if (state.pendingDocs.length) {
        await uploadTaskDocuments(created.id, state.pendingDocs);
      } else {
        await loadTaskDocuments(created.id);
      }
      setActiveTab("detail");
    }
    await loadBoard();
  } catch (err) {
    els.formError.hidden = false;
    els.formError.textContent = err.message || "Gagal menyimpan task.";
  }
}

async function deleteTask(taskId) {
  const id = taskId || els.fieldId.value;
  if (!id) return;
  const task = findTask(id);
  const title = task?.title ? `"${task.title}"` : "task ini";
  const ok = window.pmConfirm
    ? await window.pmConfirm({
        title: "Hapus task?",
        message: "Task akan dihapus dari board. Tindakan ini tidak bisa dibatalkan.",
        meta: title,
        tone: "danger",
        icon: "!",
        okText: "Hapus",
        cancelText: "Batal",
      })
    : window.confirm(`Hapus ${title}?`);
  if (!ok) return;
  try {
    await api(`/api/tasks/${id}`, { method: "DELETE" });
    if (els.modal && !els.modal.hidden && String(els.fieldId.value) === String(id)) {
      closeModal();
    }
    await loadBoard();
  } catch (err) {
    if (els.modal && !els.modal.hidden) {
      els.formError.hidden = false;
      els.formError.textContent = err.message || "Gagal menghapus task.";
      return;
    }
    if (window.pmNotice) {
      await window.pmNotice({
        title: "Gagal menghapus",
        message: err.message || "Gagal menghapus task.",
        tone: "danger",
        icon: "!",
      });
    } else {
      window.alert(err.message || "Gagal menghapus task.");
    }
  }
}

async function moveTask(taskId, nextStatus) {
  const task = findTask(taskId);
  if (!task || task.status === nextStatus) return;
  try {
    await api(`/api/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadBoard();
  } catch (err) {
    if (window.pmNotice) {
      await window.pmNotice({
        title: "Gagal memindahkan",
        message: err.message || "Gagal memindahkan task.",
        tone: "danger",
        icon: "!",
      });
    } else {
      window.alert(err.message || "Gagal memindahkan task.");
    }
  }
}

function wireAssigneeEvents() {
  els.assigneeWrap.addEventListener("click", (e) => {
    if (e.target.closest("[data-remove-assignee]")) return;
    els.assigneeSearch.focus();
    openAssigneeDropdown();
  });

  els.assigneeSearch.addEventListener("focus", openAssigneeDropdown);
  els.assigneeSearch.addEventListener("input", () => {
    state.assigneeSearch = els.assigneeSearch.value;
    state.assigneeHighlight = 0;
    openAssigneeDropdown();
  });

  els.assigneeSearch.addEventListener("keydown", (e) => {
    if (e.key === "Backspace" && !els.assigneeSearch.value && state.selectedAssigneeIds.length) {
      e.preventDefault();
      removeAssignee(state.selectedAssigneeIds[state.selectedAssigneeIds.length - 1]);
      openAssigneeDropdown();
      return;
    }
    if (els.assigneeDropdown.hidden) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        openAssigneeDropdown();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!state.assigneeSuggestions.length) return;
      state.assigneeHighlight = (state.assigneeHighlight + 1) % state.assigneeSuggestions.length;
      renderAssigneeOptions();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!state.assigneeSuggestions.length) return;
      state.assigneeHighlight =
        (state.assigneeHighlight - 1 + state.assigneeSuggestions.length) % state.assigneeSuggestions.length;
      renderAssigneeOptions();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const pick = state.assigneeSuggestions[state.assigneeHighlight];
      if (pick) addAssignee(pick.id);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      closeAssigneeDropdown();
    }
  });

  els.assigneeOptions.addEventListener("mousedown", (e) => {
    const option = e.target.closest("[data-assignee-id]");
    if (!option) return;
    e.preventDefault();
    addAssignee(option.dataset.assigneeId);
  });

  els.assigneeChips.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-assignee]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    removeAssignee(btn.dataset.removeAssignee);
    els.assigneeSearch.focus();
  });

  document.addEventListener("click", (e) => {
    const box = document.getElementById("assignee-multiselect");
    if (!box || els.assigneeDropdown.hidden) return;
    if (!box.contains(e.target)) closeAssigneeDropdown();
  });
}

function wireTableEvents() {
  els.tableBody?.addEventListener("click", (e) => {
    if (e.target.closest("input[type='checkbox']")) return;
    const deleteBtn = e.target.closest("[data-action='delete']");
    if (deleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      deleteTask(deleteBtn.dataset.taskId);
      return;
    }
    const editBtn = e.target.closest("[data-action='edit']");
    if (editBtn) {
      const task = findTask(editBtn.dataset.taskId);
      if (task) openModal(task);
    }
  });

  els.pager?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    state.page = Number(btn.dataset.page) || 1;
    renderTable();
  });

  els.stats?.addEventListener("click", (e) => {
    const kpi = e.target.closest("[data-kpi-status]");
    if (!kpi || kpi.disabled) return;
    state.statusFilter = kpi.dataset.kpiStatus || "";
    if (els.statusFilter) els.statusFilter.value = state.statusFilter;
    state.page = 1;
    refreshListViews();
  });

  els.boardTabs?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-view]");
    if (!btn) return;
    setView(btn.dataset.view || "table");
  });
}

function activateQuickAdd(btn) {
  if (!btn || btn.classList.contains("is-editing")) return;
  const status = btn.dataset.quickAdd;
  btn.classList.add("is-editing");
  btn.innerHTML = `
    <input
      type="text"
      class="kanban-quick-input"
      data-quick-input="${escapeHtml(status)}"
      maxlength="200"
      placeholder="Judul modul / task…"
      aria-label="Judul cepat"
    />
  `;
  const input = btn.querySelector("[data-quick-input]");
  input?.focus();
}

function resetQuickAdd(btn, status) {
  if (!btn) return;
  btn.classList.remove("is-editing", "is-busy");
  btn.dataset.quickAdd = status;
  btn.innerHTML = `
    <span class="kanban-quick-add-plus" aria-hidden="true">+</span>
    <span class="kanban-quick-add-label">Tambah judul cepat…</span>
  `;
}

async function submitQuickAdd(input) {
  const status = input?.dataset.quickInput || "todo";
  const title = String(input.value || "").trim();
  const btn = input.closest("[data-quick-add], .kanban-quick-add");
  if (!title) {
    resetQuickAdd(btn, status);
    return;
  }

  // Tanpa project terpilih: buka modal detail (butuh pilih project).
  if (!state.projectId) {
    openModal(null, status);
    if (els.fieldTitle) els.fieldTitle.value = title;
    resetQuickAdd(btn, status);
    return;
  }

  if (btn) btn.classList.add("is-busy");
  input.disabled = true;
  try {
    const sprintId = state.sprintFilter ? Number(state.sprintFilter) : null;
    await api("/api/tasks", {
      method: "POST",
      body: JSON.stringify({
        title,
        description: null,
        project_id: Number(state.projectId),
        status,
        category: DEFAULT_TASK_CATEGORY,
        priority: "medium",
        sprint_id: Number.isFinite(sprintId) && sprintId > 0 ? sprintId : null,
        assignee_ids: [],
        assignee_id: null,
        due_date: null,
      }),
    });
    await loadBoard();
  } catch (err) {
    if (btn) btn.classList.remove("is-busy");
    input.disabled = false;
    input.focus();
    if (window.pmNotice) {
      await window.pmNotice({
        title: "Gagal menambah task",
        message: err.message || "Tidak bisa menyimpan judul cepat.",
        tone: "danger",
      });
    } else {
      window.alert(err.message || "Gagal menambah task");
    }
  }
}

function wireBoardEvents() {
  if (!els.board) return;
  els.board.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-add-status]");
    if (addBtn) {
      openModal(null, addBtn.dataset.addStatus);
      return;
    }
    const quickAdd = e.target.closest("[data-quick-add]");
    if (quickAdd && !quickAdd.classList.contains("is-editing")) {
      e.preventDefault();
      e.stopPropagation();
      activateQuickAdd(quickAdd);
      return;
    }
    if (e.target.closest("[data-quick-input]")) {
      e.stopPropagation();
      return;
    }
    const deleteBtn = e.target.closest("[data-delete-task]");
    if (deleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      deleteTask(deleteBtn.dataset.deleteTask);
      return;
    }
    const notesBtn = e.target.closest("[data-open-notes]");
    if (notesBtn) {
      e.preventDefault();
      e.stopPropagation();
      const task = findTask(notesBtn.dataset.openNotes);
      if (task) openModal(task, task.status, { tab: "notes" });
      return;
    }
    const card = e.target.closest("[data-task-id][data-action='edit']");
    if (!card) return;
    const task = findTask(card.dataset.taskId);
    if (task) openModal(task);
  });

  els.board.addEventListener("keydown", (e) => {
    const input = e.target.closest("[data-quick-input]");
    if (!input) return;
    if (e.key === "Enter") {
      e.preventDefault();
      submitQuickAdd(input);
    } else if (e.key === "Escape") {
      e.preventDefault();
      const status = input.dataset.quickInput || "todo";
      resetQuickAdd(input.closest(".kanban-quick-add"), status);
    }
  });

  els.board.addEventListener("focusout", (e) => {
    const input = e.target.closest?.("[data-quick-input]");
    if (!input) return;
    // Delay so Enter handler can run first / click elsewhere settles.
    window.setTimeout(() => {
      if (!input.isConnected || input.disabled) return;
      const next = document.activeElement;
      if (next && input.closest(".kanban-quick-add")?.contains(next)) return;
      const title = String(input.value || "").trim();
      if (title) submitQuickAdd(input);
      else resetQuickAdd(input.closest(".kanban-quick-add"), input.dataset.quickInput || "todo");
    }, 120);
  });

  els.board.addEventListener("dragstart", (e) => {
    const card = e.target.closest("[data-task-id]");
    if (!card) return;
    state.dragTaskId = Number(card.dataset.taskId);
    card.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(state.dragTaskId));
  });

  els.board.addEventListener("dragend", (e) => {
    const card = e.target.closest("[data-task-id]");
    card?.classList.remove("dragging");
    state.dragTaskId = null;
    els.board.querySelectorAll(".kanban-dropzone.drag-over").forEach((el) => {
      el.classList.remove("drag-over");
    });
  });

  els.board.addEventListener("dragover", (e) => {
    const zone = e.target.closest("[data-drop-status]");
    if (!zone) return;
    e.preventDefault();
    zone.classList.add("drag-over");
  });

  els.board.addEventListener("dragleave", (e) => {
    const zone = e.target.closest("[data-drop-status]");
    if (!zone) return;
    if (!zone.contains(e.relatedTarget)) zone.classList.remove("drag-over");
  });

  els.board.addEventListener("drop", async (e) => {
    const zone = e.target.closest("[data-drop-status]");
    if (!zone) return;
    e.preventDefault();
    zone.classList.remove("drag-over");
    const taskId = Number(e.dataTransfer.getData("text/plain") || state.dragTaskId);
    const nextStatus = zone.dataset.dropStatus;
    if (taskId && nextStatus) await moveTask(taskId, nextStatus);
  });
}

function wireDueDatePicker() {
  if (!els.duePicker) return;

  els.dueTrigger.addEventListener("click", (e) => {
    e.preventDefault();
    if (isDueOpen()) closeDuePicker();
    else openDuePicker();
  });

  els.duePrev.addEventListener("click", () => {
    dueView = new Date(dueView.getFullYear(), dueView.getMonth() - 1, 1);
    renderDueCalendar();
  });

  els.dueNext.addEventListener("click", () => {
    dueView = new Date(dueView.getFullYear(), dueView.getMonth() + 1, 1);
    renderDueCalendar();
  });

  els.dueGrid.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-date]");
    if (!btn) return;
    setDueDate(btn.dataset.date);
    closeDuePicker();
  });

  els.dueClear.addEventListener("click", () => {
    setDueDate("");
    closeDuePicker();
  });

  els.dueToday.addEventListener("click", () => {
    setDueDate(toISODate(new Date()));
    closeDuePicker();
  });

  document.addEventListener("mousedown", (e) => {
    if (!isDueOpen()) return;
    if (els.duePicker.contains(e.target)) return;
    closeDuePicker();
  });
}

function wireModalEvents() {
  els.btnNew.addEventListener("click", async () => {
    if (!state.projects.length) {
      if (window.pmNotice) {
        await window.pmNotice({
          title: "Belum ada project",
          message: "Buat project dulu di menu Projects sebelum menambah task.",
          tone: "warn",
          icon: "i",
        });
      } else {
        window.alert("Belum ada project. Buat project dulu di menu Projects.");
      }
      return;
    }
    openModal(null, "todo");
  });
  els.btnClose.addEventListener("click", closeModal);
  els.btnCancel.addEventListener("click", closeModal);
  els.btnDelete.addEventListener("click", () => deleteTask());
  els.form.addEventListener("submit", saveTask);
  els.fieldProject?.addEventListener("change", () => {
    delete state.sprintsByProject[String(els.fieldProject.value)];
    loadSprintsForProject(els.fieldProject.value, "");
    syncActivityFieldsVisibility();
  });
  els.tabBtnDetail?.addEventListener("click", () => setActiveTab("detail"));
  els.tabBtnNotes?.addEventListener("click", () => setActiveTab("notes"));
  document.querySelectorAll(".note-kind-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.noteKind = btn.dataset.noteKind === "note" ? "note" : "problem";
      syncNoteKindButtons();
      els.noteInput?.focus();
    });
  });
  els.btnAddNote?.addEventListener("click", addNote);
  els.notesList?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-delete-note]");
    if (!btn) return;
    deleteNote(btn.dataset.deleteNote);
  });
  els.noteInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      addNote();
    }
  });
  els.modal.addEventListener("click", (e) => {
    if (e.target === els.modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || els.modal.hidden) return;
    if (isDueOpen()) {
      closeDuePicker();
      return;
    }
    if (els.assigneeDropdown.hidden) closeModal();
  });
  wireDueDatePicker();
  syncDueDisplay();
  wireTaskDocEvents();
}

function applySearch(value) {
  state.query = value || "";
  state.page = 1;
  refreshListViews();
}

function wireFilterEvents() {
  if (els.filter) {
    els.filter.innerHTML =
      `<option value="">Semua Project</option>` +
      state.projects
        .map(
          (p) =>
            `<option value="${p.id}" ${p.id === state.projectId ? "selected" : ""}>${escapeHtml(p.name)}</option>`
        )
        .join("");

    els.filter.addEventListener("change", () => {
      const next = els.filter.value;
      window.location.href = next ? `/tasks?project_id=${next}` : "/tasks";
    });
  }

  els.sprintFilter?.addEventListener("change", () => {
    state.sprintFilter = els.sprintFilter.value || "";
    state.page = 1;
    refreshListViews();
  });
  els.assigneeFilter?.addEventListener("change", () => {
    state.assigneeFilter = els.assigneeFilter.value || "";
    state.page = 1;
    refreshListViews();
  });
  els.statusFilter?.addEventListener("change", () => {
    state.statusFilter = els.statusFilter.value || "";
    state.page = 1;
    refreshListViews();
  });
  els.priorityFilter?.addEventListener("change", () => {
    state.priorityFilter = els.priorityFilter.value || "";
    state.page = 1;
    refreshListViews();
  });
  els.resetFilters?.addEventListener("click", () => {
    state.statusFilter = "";
    state.priorityFilter = "";
    state.sprintFilter = "";
    state.assigneeFilter = "";
    state.query = "";
    state.page = 1;
    if (els.statusFilter) els.statusFilter.value = "";
    if (els.priorityFilter) els.priorityFilter.value = "";
    if (els.sprintFilter) els.sprintFilter.value = "";
    if (els.assigneeFilter) els.assigneeFilter.value = "";
    if (els.search) els.search.value = "";
    if (els.topSearch) els.topSearch.value = "";
    renderAllViews();
  });

  let searchTimer;
  const onSearchInput = (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applySearch(e.target.value || ""), 200);
  };
  els.search?.addEventListener("input", onSearchInput);
  els.topSearch?.addEventListener("input", onSearchInput);
}

async function boot() {
  state.projectId = getProjectIdFromUrl();
  setView(resolveInitialView(), { persist: true });
  const [projectsRes, users] = await Promise.all([
    api("/api/projects?page=1&page_size=100"),
    api("/api/team?active_only=true"),
  ]);
  state.projects = Array.isArray(projectsRes) ? projectsRes : projectsRes.items || [];
  state.users = users;

  wireFilterEvents();
  wireModalEvents();
  wireAssigneeEvents();
  wireTableEvents();
  wireBoardEvents();
  await loadBoard();

  const deepLink = getTaskDeepLinkFromUrl();
  if (deepLink) {
    const task = findTask(deepLink.taskId);
    if (task) openModal(task, task.status, { tab: deepLink.tab });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  boot().catch((err) => {
    if (els.tableBody) {
      els.tableBody.innerHTML = `<tr><td colspan="9" class="tk-empty-cell">Gagal memuat: ${escapeHtml(err.message)}</td></tr>`;
    }
    if (els.board) {
      els.board.innerHTML = `<div class="list-empty">Failed to load tasks: ${escapeHtml(err.message)}</div>`;
    }
  });
});
