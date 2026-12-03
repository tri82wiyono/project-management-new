const api = async (path, options = {}) => {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    const message =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
          : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data;
};

const PRIORITY_LABEL = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  critical: "Kritikal",
};

const STATUS_LABEL = {
  open: "Open",
  in_progress: "In Progress",
  done: "Resolved",
  closed: "Closed",
};

const CATEGORY_LABEL = {
  ticket_kendala: "Bug",
  catatan_evaluasi: "Enhancement",
  meeting_notes: "Support",
};

const CATEGORY_TONE = {
  ticket_kendala: "bug",
  catatan_evaluasi: "enhancement",
  meeting_notes: "support",
};

const state = {
  page: 1,
  pageSize: 6,
  q: "",
  projectId: "",
  moduleName: "",
  status: "",
  recordType: "",
  priority: "",
  projects: [],
  users: [],
  filterModules: [],
  selectedPicIds: [],
  modules: [],
  pendingFiles: [],
  existingAttachments: [],
  suggestions: [],
  highlightIndex: -1,
  picSearch: "",
  projectSuggestions: [],
  projectHighlight: -1,
  projectSearch: "",
  filterProjectSuggestions: [],
  filterProjectHighlight: -1,
  filterProjectSearch: "",
  editingId: null,
  openMenuId: null,
  suppressBackdropCloseUntil: 0,
  stats: { total: 0, open: 0, in_progress: 0, resolved: 0 },
};

const els = {
  list: document.getElementById("tickets-list"),
  pagination: document.getElementById("tickets-pagination"),
  statsTotal: document.getElementById("stat-total"),
  statsOpen: document.getElementById("stat-open"),
  statsProgress: document.getElementById("stat-progress"),
  statsResolved: document.getElementById("stat-resolved"),
  statusTabs: document.getElementById("ticket-status-tabs"),
  search: document.getElementById("ticket-search"),
  topSearch: document.getElementById("global-search") || document.getElementById("search-input"),
  projectFilter: document.getElementById("ticket-project-filter"),
  projectFilterWrap: document.getElementById("ticket-project-filter-wrap"),
  projectFilterSearch: document.getElementById("ticket-project-filter-search"),
  projectFilterDropdown: document.getElementById("ticket-project-filter-dropdown"),
  projectFilterOptions: document.getElementById("ticket-project-filter-options"),
  moduleFilter: document.getElementById("ticket-module-filter"),
  categoryFilter: document.getElementById("ticket-category-filter"),
  statusFilter: document.getElementById("ticket-status-filter"),
  priorityFilter: document.getElementById("ticket-priority-filter"),
  resetFilters: document.getElementById("btn-reset-filters"),
  btnNew: document.getElementById("btn-new-ticket"),
  modal: document.getElementById("ticket-modal"),
  form: document.getElementById("ticket-form"),
  modalTitle: document.getElementById("ticket-modal-title"),
  modalSubtitle: document.getElementById("ticket-modal-subtitle"),
  btnClose: document.getElementById("btn-close-modal"),
  btnCancel: document.getElementById("btn-cancel-modal"),
  formError: document.getElementById("form-error"),
  ticketId: document.getElementById("ticket-id"),
  ticketNumberField: document.getElementById("ticket-number-field"),
  ticketNumber: document.getElementById("field-ticket-number"),
  recordType: document.getElementById("field-record-type"),
  project: document.getElementById("field-project"),
  projectCombo: document.getElementById("project-combobox"),
  projectSearch: document.getElementById("project-search"),
  projectDropdown: document.getElementById("project-dropdown"),
  projectOptions: document.getElementById("project-options"),
  module: document.getElementById("field-module"),
  title: document.getElementById("field-title"),
  description: document.getElementById("field-description"),
  priority: document.getElementById("field-priority"),
  environment: document.getElementById("field-environment"),
  picWrap: document.getElementById("pic-input-wrap"),
  picDropdown: document.getElementById("pic-dropdown"),
  picSearch: document.getElementById("pic-search"),
  picOptions: document.getElementById("pic-options"),
  picChips: document.getElementById("pic-chips"),
  dropzone: document.getElementById("attach-dropzone"),
  fileInput: document.getElementById("field-attachments"),
  fileList: document.getElementById("attach-file-list"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTarget(value) {
  if (!value) return "";
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

function debounce(fn, wait = 280) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function safeUrl(url) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (value.startsWith("/") || value.startsWith("https://") || value.startsWith("http://")) {
    return value;
  }
  return "";
}

function availableUsers(query = "") {
  const q = query.trim().toLowerCase();
  return state.users.filter((u) => {
    if (state.selectedPicIds.includes(u.id)) return false;
    if (!q) return true;
    return (
      String(u.name || "").toLowerCase().includes(q) ||
      String(u.email || "").toLowerCase().includes(q)
    );
  });
}

function syncPicPlaceholder() {
  if (!els.picSearch) return;
  els.picSearch.placeholder = state.selectedPicIds.length
    ? "Tambah PIC…"
    : "Ketik nama lalu pilih…";
}

function renderPicChips() {
  if (!els.picChips) return;
  const users = state.users.filter((u) => state.selectedPicIds.includes(u.id));
  els.picChips.innerHTML = users
    .map(
      (user) => `
    <span class="pic-chip">
      <span>${escapeHtml(user.name)}</span>
      <button type="button" data-remove-pic="${user.id}" aria-label="Hapus ${escapeHtml(user.name)}">×</button>
    </span>`
    )
    .join("");
  syncPicPlaceholder();
}

function renderPicOptions() {
  state.suggestions = availableUsers(state.picSearch).slice(0, 12);
  if (!state.suggestions.length) {
    els.picOptions.innerHTML = `<div class="pic-empty">${
      state.picSearch.trim() ? "Tidak ada hasil" : "Semua user sudah dipilih"
    }</div>`;
    return;
  }
  els.picOptions.innerHTML = state.suggestions
    .map(
      (user, index) => `
      <button
        type="button"
        class="pic-option${index === state.highlightIndex ? " active" : ""}"
        role="option"
        data-pic-id="${user.id}"
      >
        <strong>${escapeHtml(user.name)}</strong>
        <span>${escapeHtml(user.email || user.role || "")}</span>
      </button>`
    )
    .join("");
}

function openPicDropdown() {
  els.picDropdown.hidden = false;
  els.picWrap.classList.add("open");
  els.picSearch.setAttribute("aria-expanded", "true");
  state.highlightIndex = state.suggestions.length ? 0 : -1;
  renderPicOptions();
}

function closePicDropdown() {
  if (!els.picDropdown || !els.picWrap || !els.picSearch) return;
  els.picDropdown.hidden = true;
  els.picWrap.classList.remove("open");
  els.picSearch.setAttribute("aria-expanded", "false");
  state.highlightIndex = -1;
}

function addPic(userId) {
  const id = Number(userId);
  if (!id || state.selectedPicIds.includes(id)) return;
  state.selectedPicIds.push(id);
  state.picSearch = "";
  els.picSearch.value = "";
  renderPicChips();
  renderPicOptions();
  els.picSearch.focus();
}

function removePic(userId) {
  const id = Number(userId);
  state.selectedPicIds = state.selectedPicIds.filter((x) => x !== id);
  renderPicChips();
  if (!els.picDropdown.hidden) renderPicOptions();
}

function projectById(id) {
  const n = Number(id);
  if (!n) return null;
  return state.projects.find((p) => Number(p.id) === n) || null;
}

function filterProjects(query = "") {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return state.projects.slice(0, 40);
  return state.projects
    .filter((p) => {
      const name = String(p.name || "").toLowerCase();
      const code = String(p.code || p.project_code || "").toLowerCase();
      return name.includes(q) || code.includes(q);
    })
    .slice(0, 40);
}

function setFormProject(projectId, { syncSearch = true, reloadModules = true, moduleName = "" } = {}) {
  const id = projectId ? String(projectId) : "";
  if (els.project) els.project.value = id;
  const project = projectById(id);
  if (syncSearch && els.projectSearch) {
    els.projectSearch.value = project?.name || "";
    state.projectSearch = els.projectSearch.value;
  }
  if (reloadModules) {
    loadModulesForProject(id, moduleName);
  }
}

function renderFormProjectOptions() {
  if (!els.projectOptions) return;
  state.projectSuggestions = filterProjects(state.projectSearch);
  if (!state.projectSuggestions.length) {
    els.projectOptions.innerHTML = `<div class="tk-combobox-empty">${
      state.projectSearch.trim() ? "Project tidak ditemukan" : "Belum ada project"
    }</div>`;
    return;
  }
  els.projectOptions.innerHTML = state.projectSuggestions
    .map((p, index) => {
      const active = index === state.projectHighlight ? " active" : "";
      return `<button type="button" class="tk-combobox-option${active}" role="option" data-project-id="${p.id}">${escapeHtml(
        p.name
      )}</button>`;
    })
    .join("");
}

function openFormProjectDropdown() {
  if (!els.projectDropdown || !els.projectSearch) return;
  els.projectDropdown.hidden = false;
  els.projectSearch.setAttribute("aria-expanded", "true");
  state.projectHighlight = state.projectSuggestions.length ? 0 : -1;
  renderFormProjectOptions();
}

function closeFormProjectDropdown() {
  if (!els.projectDropdown || !els.projectSearch) return;
  els.projectDropdown.hidden = true;
  els.projectSearch.setAttribute("aria-expanded", "false");
  state.projectHighlight = -1;
  // Restore label for selected project if user typed without picking.
  const selected = projectById(els.project?.value);
  if (selected && els.projectSearch.value.trim() !== selected.name) {
    els.projectSearch.value = selected.name;
    state.projectSearch = selected.name;
  } else if (!selected && els.projectSearch && !els.project?.value) {
    // keep typed text
  }
}

function setFilterProject(projectId, { syncSearch = true } = {}) {
  const id = projectId ? String(projectId) : "";
  state.projectId = id;
  if (els.projectFilter) els.projectFilter.value = id;
  const project = projectById(id);
  if (syncSearch && els.projectFilterSearch) {
    els.projectFilterSearch.value = project?.name || "";
    state.filterProjectSearch = els.projectFilterSearch.value;
  }
}

function renderFilterProjectOptions() {
  if (!els.projectFilterOptions) return;
  const matches = filterProjects(state.filterProjectSearch);
  const rows = [{ id: "", name: "Semua project" }, ...matches];
  state.filterProjectSuggestions = rows;
  els.projectFilterOptions.innerHTML = rows
    .map((p, index) => {
      const active = index === state.filterProjectHighlight ? " active" : "";
      const label = p.id ? escapeHtml(p.name) : "Semua project";
      return `<button type="button" class="tkm-combobox-option${active}" role="option" data-filter-project-id="${p.id}">${label}</button>`;
    })
    .join("");
}

function openFilterProjectDropdown() {
  if (!els.projectFilterDropdown || !els.projectFilterSearch) return;
  els.projectFilterDropdown.hidden = false;
  els.projectFilterSearch.setAttribute("aria-expanded", "true");
  state.filterProjectHighlight = 0;
  renderFilterProjectOptions();
}

function closeFilterProjectDropdown() {
  if (!els.projectFilterDropdown || !els.projectFilterSearch) return;
  els.projectFilterDropdown.hidden = true;
  els.projectFilterSearch.setAttribute("aria-expanded", "false");
  state.filterProjectHighlight = -1;
  const selected = projectById(state.projectId);
  if (selected) {
    els.projectFilterSearch.value = selected.name;
    state.filterProjectSearch = selected.name;
  } else if (!state.projectId) {
    els.projectFilterSearch.value = "";
    state.filterProjectSearch = "";
  }
}

async function loadAllProjects() {
  const items = [];
  let page = 1;
  let pages = 1;
  do {
    const res = await api(`/api/projects?page=${page}&page_size=100`);
    items.push(...(res.items || []));
    pages = Number(res.pages || 1);
    page += 1;
  } while (page <= pages && page <= 20);
  return items;
}

function fillModuleFilter() {
  const current = state.moduleName;
  const options = state.filterModules
    .map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
    .join("");
  els.moduleFilter.innerHTML = `<option value="">Semua Modul</option>${options}`;
  if (current && state.filterModules.includes(current)) {
    els.moduleFilter.value = current;
  } else {
    state.moduleName = "";
    els.moduleFilter.value = "";
  }
}

function renderModules(selected = "") {
  if (!els.module) return;
  const projectId = els.project?.value || "";
  if (!projectId) {
    els.module.disabled = true;
    els.module.innerHTML = `<option value="">Pilih project dulu…</option>`;
    return;
  }

  const options = [...state.modules];
  const selectedValue = (selected || "").trim();
  const selectedKey = selectedValue.toLowerCase();
  if (selectedValue && !options.some((m) => String(m).toLowerCase() === selectedKey)) {
    options.unshift(selectedValue);
  }

  if (!options.length) {
    els.module.disabled = true;
    els.module.innerHTML = `<option value="">Belum ada modul di project ini</option>`;
    return;
  }

  els.module.disabled = false;
  els.module.innerHTML =
    `<option value="">Pilih modul…</option>` +
    options.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
  if (selectedValue) {
    els.module.value = selectedValue;
    if (els.module.value !== selectedValue) {
      const match = options.find((m) => String(m).toLowerCase() === selectedKey);
      if (match) els.module.value = match;
    }
  } else {
    els.module.value = "";
  }
}

async function loadModulesForProject(projectId, selected = "") {
  state.modules = [];
  if (!projectId) {
    renderModules();
    return;
  }
  try {
    const data = await api(`/api/tickets/modules?project_id=${projectId}`);
    state.modules = data.modules || [];
  } catch {
    state.modules = [];
  }
  renderModules(selected);
}

async function loadFilterModules() {
  try {
    const params = new URLSearchParams();
    if (state.projectId) params.set("project_id", state.projectId);
    const qs = params.toString();
    const data = await api(`/api/tickets/modules${qs ? `?${qs}` : ""}`);
    state.filterModules = data.modules || [];
  } catch {
    state.filterModules = [];
  }
  fillModuleFilter();
}

function renderAttachments() {
  if (!els.fileList) return;
  const pending = state.pendingFiles.map((file, index) => ({
    kind: "pending",
    index,
    name: file.name,
    size: file.size,
  }));
  const existing = state.existingAttachments.map((a) => ({
    kind: "existing",
    id: a.id,
    name: a.original_name,
    size: a.size_bytes,
    url: a.download_url,
  }));
  const items = [...existing, ...pending];
  if (!items.length) {
    els.fileList.hidden = true;
    els.fileList.innerHTML = "";
    return;
  }
  els.fileList.hidden = false;
  els.fileList.innerHTML = items
    .map((item) => {
      const sizeKb = item.size ? `${Math.max(1, Math.round(item.size / 1024))} KB` : "";
      const link =
        item.kind === "existing" && item.url
          ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a>`
          : `<span>${escapeHtml(item.name)}</span>`;
      const removeAttr =
        item.kind === "pending"
          ? `data-remove-pending="${item.index}"`
          : `data-remove-existing="${item.id}"`;
      return `<li>${link}<em>${sizeKb}</em><button type="button" ${removeAttr} aria-label="Hapus">×</button></li>`;
    })
    .join("");
}

function addPendingFiles(fileList) {
  const incoming = Array.from(fileList || []);
  const maxTotal = 5;
  const room = maxTotal - (state.existingAttachments.length + state.pendingFiles.length);
  if (room <= 0) {
    showError(`Maksimal ${maxTotal} lampiran`);
    return;
  }
  state.pendingFiles.push(...incoming.slice(0, room));
  renderAttachments();
}

function showError(message) {
  if (!els.formError) return;
  els.formError.hidden = !message;
  els.formError.textContent = message || "";
}

function priorityBadge(priority) {
  const icons = {
    low: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 5v13M7.8 13.8 12 18l4.2-4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    medium: `<svg viewBox="0 0 24 24" fill="none"><path d="M7 12h10" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
    high: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 19V6M7.8 10.2 12 6l4.2 4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    critical: `<svg viewBox="0 0 24 24" fill="none"><path d="M13 3 5 14h6l-1 7 8-11h-6l1-7z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
  };
  return `<span class="tk-prio prio-${escapeHtml(priority)}">${icons[priority] || ""}${escapeHtml(
    PRIORITY_LABEL[priority] || priority
  )}</span>`;
}

function statusBadge(status) {
  const icons = {
    open: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.8"/></svg>`,
    in_progress: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.8"/><path d="M10.3 9v6l5-3-5-3z" fill="currentColor"/></svg>`,
    done: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.8"/><path d="m8.5 12.1 2.1 2.1 4.6-4.7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    closed: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.8"/><path d="M9 9l6 6M15 9l-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  };
  return `<span class="tk-status status-${escapeHtml(status)}">${icons[status] || ""}${escapeHtml(
    STATUS_LABEL[status] || status
  )}</span>`;
}

function categoryPill(recordType) {
  const tone = CATEGORY_TONE[recordType] || "support";
  const label = CATEGORY_LABEL[recordType] || recordType || "—";
  return `<span class="tkm-cat tkm-cat-${tone}">${escapeHtml(label)}</span>`;
}

function typeIcon(recordType) {
  if (recordType === "ticket_kendala") {
    return `<span class="tkm-type-ico is-bug" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="13" r="5.5" stroke="currentColor" stroke-width="1.7"/><path d="M12 4v3M8 6l2 2M16 6l-2 2M5 13h2M17 13h2M8.2 18.2 9.8 16.6M15.8 16.6l1.6 1.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>`;
  }
  if (recordType === "meeting_notes") {
    return `<span class="tkm-type-ico is-support" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M4 11a8 8 0 0 1 16 0v2a3 3 0 0 1-3 3h-1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M8 20h8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M12 16v4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>`;
  }
  return `<span class="tkm-type-ico is-enhance" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 4v16M4 12h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>`;
}

function personCell(name, role = "") {
  if (!name) return `<span class="tk-muted">—</span>`;
  return `<div class="tkm-person"><div><strong>${escapeHtml(name)}</strong>${
    role ? `<span>${escapeHtml(role)}</span>` : ""
  }</div></div>`;
}

function assigneeCell(item) {
  const pics = item.pics || [];
  if (!pics.length) return `<span class="tk-muted">—</span>`;
  const first = pics[0];
  const extra = pics.length > 1 ? ` +${pics.length - 1}` : "";
  return personCell(`${first.name}${extra}`, first.role || "PIC");
}

function formatSlaHours(hours) {
  if (hours == null || Number.isNaN(Number(hours))) return null;
  const value = Math.max(0, Number(hours));
  if (value < 1) {
    const minutes = Math.max(1, Math.round(value * 60));
    return `${minutes} menit`;
  }
  const rounded = Math.round(value * 10) / 10;
  const label = Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace(".", ",");
  return `${label} jam`;
}

function slaCell(item) {
  const label = formatSlaHours(item?.sla_hours);
  if (!label) return `<span class="tk-muted">—</span>`;
  const done = Boolean(item?.sla_completed);
  const tone = done ? "is-done" : "is-running";
  const sub = done ? "input → close" : "berjalan";
  return `<div class="tkm-sla ${tone}"><strong><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.4" stroke="currentColor" stroke-width="1.7"/><path d="M12 8.5V12l2.5 1.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>${escapeHtml(
    label
  )}</strong><span>${escapeHtml(sub)}</span></div>`;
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

function hasPhoto(url) {
  const value = String(url || "").trim().toLowerCase();
  if (!value) return false;
  if (value.includes("dicebear.com")) return false;
  if (value.startsWith("data:image/svg")) return false;
  return true;
}

function syncStatusTabs() {
  const active = state.status || "";
  document.querySelectorAll("[data-status-tab]").forEach((btn) => {
    btn.classList.toggle("is-active", (btn.dataset.statusTab || "") === active);
  });
  if (els.statusFilter) els.statusFilter.value = active;
}

function closeActionMenus() {
  state.openMenuId = null;
}

function mountModalToBody() {
  if (!els.modal) return;
  if (els.modal.parentElement !== document.body) {
    document.body.appendChild(els.modal);
  }
}

function openModal(edit = null) {
  if (!els.modal) return;
  closeActionMenus();
  mountModalToBody();
  state.editingId = edit?.id || null;
  state.selectedPicIds = edit?.pic_ids ? [...edit.pic_ids] : [];
  state.pendingFiles = [];
  state.existingAttachments = edit?.attachments ? [...edit.attachments] : [];
  state.picSearch = "";
  if (els.picSearch) els.picSearch.value = "";
  if (els.ticketId) els.ticketId.value = edit?.id || "";
  if (els.ticketNumberField && els.ticketNumber) {
    if (edit?.ticket_number) {
      els.ticketNumberField.hidden = false;
      els.ticketNumber.value = edit.ticket_number;
    } else {
      els.ticketNumberField.hidden = true;
      els.ticketNumber.value = "";
    }
  }
  if (els.recordType) els.recordType.value = edit?.record_type || "ticket_kendala";
  setFormProject(edit?.project_id || "", {
    syncSearch: true,
    reloadModules: true,
    moduleName: edit?.module_name || "",
  });
  closeFormProjectDropdown();
  if (els.title) els.title.value = edit?.title || "";
  if (els.description) els.description.value = edit?.description || "";
  if (els.priority) els.priority.value = edit?.priority || "medium";
  if (els.environment) els.environment.value = edit?.environment || "development";
  if (els.modalTitle) els.modalTitle.textContent = edit ? "Edit Tiket" : "Tambah Tiket";
  if (els.modalSubtitle) {
    els.modalSubtitle.textContent = edit
      ? "Perbarui detail pencatatan tiket."
      : "Isi detail pencatatan untuk project yang dipilih.";
  }
  showError("");
  renderPicChips();
  closePicDropdown();
  renderAttachments();
  state.suppressBackdropCloseUntil = Date.now() + 800;
  els.modal.hidden = false;
  els.modal.classList.add("is-open");
  document.body.classList.add("tk-modal-open");
  // Focus first field so the open button doesn't keep focus / receive the next key/click.
  window.setTimeout(() => {
    if (els.projectSearch && !els.project?.value) els.projectSearch.focus();
    else if (els.module && !els.module.disabled && !els.module.value) els.module.focus();
    else if (els.title) els.title.focus();
  }, 0);
}

function closeModal() {
  if (!els.modal) return;
  els.modal.classList.remove("is-open");
  els.modal.hidden = true;
  document.body.classList.remove("tk-modal-open");
  state.editingId = null;
  state.pendingFiles = [];
  state.existingAttachments = [];
  state.suppressBackdropCloseUntil = 0;
  showError("");
}

function renderStats(stats) {
  state.stats = {
    total: stats?.total ?? 0,
    open: stats?.open ?? 0,
    in_progress: stats?.in_progress ?? 0,
    resolved: stats?.resolved ?? 0,
  };
  if (els.statsTotal) els.statsTotal.textContent = String(state.stats.total);
  if (els.statsOpen) els.statsOpen.textContent = String(state.stats.open);
  if (els.statsProgress) els.statsProgress.textContent = String(state.stats.in_progress);
  if (els.statsResolved) els.statsResolved.textContent = String(state.stats.resolved);
  const setTab = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = `(${value})`;
  };
  setTab("tab-total", state.stats.total);
  setTab("tab-open", state.stats.open);
  setTab("tab-progress", state.stats.in_progress);
  setTab("tab-resolved", state.stats.resolved);
  syncStatusTabs();
}

function renderRows(items) {
  if (!items.length) {
    els.list.innerHTML = `<tr><td colspan="9" class="tickets-empty">Belum ada tiket. Klik “+ Buat Ticket” untuk menambah.</td></tr>`;
    return;
  }
  els.list.innerHTML = items
    .map((item) => {
      const desc = String(item.description || item.module_name || "").trim();
      return `
      <tr data-id="${item.id}">
        <td class="ticket-title-cell">
          <a class="tkm-ticket-main" href="/tickets/${item.id}" title="Buka proses &amp; history">
            ${typeIcon(item.record_type)}
            <span>
              <em>${escapeHtml(item.ticket_number || "—")}</em>
              <strong>${escapeHtml(item.title)}</strong>
              ${desc ? `<small>${escapeHtml(desc)}</small>` : ""}
            </span>
          </a>
        </td>
        <td class="tk-clip" title="${escapeHtml(item.project_name || "")}">${escapeHtml(item.project_name || "—")}</td>
        <td>${categoryPill(item.record_type)}</td>
        <td>${personCell(item.created_by_name || "—", "Pelapor")}</td>
        <td>${assigneeCell(item)}</td>
        <td>${priorityBadge(item.priority)}</td>
        <td>${statusBadge(item.status)}</td>
        <td>${slaCell(item)}</td>
        <td class="col-actions">
          <div class="tkm-row-actions">
            <a class="tkm-icon-btn" href="/tickets/${item.id}" title="Proses &amp; history" aria-label="Detail">
              <svg viewBox="0 0 24 24" fill="none"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.7"/></svg>
            </a>
            <button type="button" class="tkm-icon-btn" data-edit="${item.id}" title="Edit data" aria-label="Edit">
              <svg viewBox="0 0 24 24" fill="none"><path d="M4 20h4.2L19 9.2 14.8 5 4 15.8V20z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M13.2 6.6l4.2 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
            </button>
            <button type="button" class="tkm-icon-btn is-danger" data-delete="${item.id}" title="Hapus" aria-label="Hapus">
              <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="6" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="18" r="1.4" fill="currentColor"/></svg>
            </button>
          </div>
        </td>
      </tr>`;
    })
    .join("");
}

function renderPagination(data) {
  const { page, pages, total, page_size: pageSize } = data;
  const start = total ? (page - 1) * pageSize + 1 : 0;
  const end = Math.min(page * pageSize, total);
  const info = `Menampilkan ${start} - ${end} dari ${total} ticket`;

  const pageButtons = [];
  const windowStart = Math.max(1, page - 2);
  const windowEnd = Math.min(pages || 1, windowStart + 4);
  for (let i = windowStart; i <= windowEnd; i += 1) {
    pageButtons.push(
      `<button type="button" class="tk-page-btn${i === page ? " is-active" : ""}" data-page="${i}">${i}</button>`
    );
  }

  const sizeOpts = [6, 10, 20]
    .map(
      (n) =>
        `<option value="${n}"${Number(pageSize) === n ? " selected" : ""}>${n} per halaman</option>`
    )
    .join("");

  els.pagination.innerHTML = `
    <span class="tk-page-info">${info}</span>
    <div class="tk-page-controls">
      <select class="tkm-page-size" id="ticket-page-size" aria-label="Jumlah per halaman">${sizeOpts}</select>
      <button type="button" class="tk-page-btn" data-page="${page - 1}" ${
        page <= 1 ? "disabled" : ""
      } aria-label="Sebelumnya">‹</button>
      ${pageButtons.join("")}
      <button type="button" class="tk-page-btn" data-page="${page + 1}" ${
        page >= (pages || 1) ? "disabled" : ""
      } aria-label="Berikutnya">›</button>
    </div>
  `;
}

async function loadStats() {
  try {
    const stats = await api("/api/tickets/stats");
    renderStats(stats);
  } catch {
    renderStats({ total: 0, open: 0, in_progress: 0, resolved: 0 });
  }
}

async function loadTickets() {
  const params = new URLSearchParams({
    page: String(state.page),
    page_size: String(state.pageSize),
  });
  if (state.q) params.set("q", state.q);
  if (state.projectId) params.set("project_id", state.projectId);
  if (state.moduleName) params.set("module_name", state.moduleName);
  if (state.status) params.set("status", state.status);
  if (state.recordType) params.set("record_type", state.recordType);
  if (state.priority) params.set("priority", state.priority);

  const data = await api(`/api/tickets?${params.toString()}`);
  renderRows(data.items || []);
  renderPagination(data);
}

function setStatusTab(status) {
  state.status = status || "";
  state.page = 1;
  syncStatusTabs();
  loadTickets().catch(console.error);
}

async function refreshAll() {
  await Promise.all([loadTickets(), loadStats(), loadFilterModules()]);
}

async function uploadPending(ticketId) {
  if (!state.pendingFiles.length) return;
  const form = new FormData();
  state.pendingFiles.forEach((file) => form.append("files", file));
  const res = await fetch(`/api/tickets/${ticketId}/attachments`, {
    method: "POST",
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    throw new Error(
      typeof detail === "string" ? detail : `Upload lampiran gagal (${res.status})`
    );
  }
}

async function saveTicket(event) {
  event.preventDefault();
  showError("");

  const projectId = Number(els.project.value);
  if (!projectId) {
    showError("Project wajib dipilih");
    return;
  }
  const moduleName = (els.module?.value || "").trim();
  if (!moduleName) {
    showError(
      els.module?.disabled
        ? "Project belum punya modul. Tambah task/modul di project dulu."
        : "Modul wajib dipilih dari project"
    );
    return;
  }
  if (!els.title.value.trim()) {
    showError("Judul kendala wajib diisi");
    return;
  }
  if (!state.selectedPicIds.length) {
    showError("Pilih minimal satu PIC");
    return;
  }

  const payload = {
    record_type: els.recordType.value,
    project_id: projectId,
    module_name: moduleName,
    title: els.title.value.trim(),
    description: els.description.value.trim() || null,
    priority: els.priority.value,
    environment: els.environment.value,
    pic_ids: state.selectedPicIds,
  };

  try {
    let ticket;
    if (state.editingId) {
      ticket = await api(`/api/tickets/${state.editingId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      ticket = await api("/api/tickets", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    await uploadPending(ticket.id);
    closeModal();
    await refreshAll();
  } catch (err) {
    showError(err.message || "Gagal menyimpan ticket");
  }
}

async function editTicket(id) {
  try {
    const ticket = await api(`/api/tickets/${id}`);
    openModal(ticket);
  } catch (err) {
    if (window.pmNotice) {
      await window.pmNotice({
        title: "Gagal memuat",
        message: err.message || "Gagal memuat ticket",
        tone: "danger",
        icon: "!",
        okText: "Mengerti",
      });
    } else {
      alert(err.message || "Gagal memuat ticket");
    }
  }
}

async function deleteTicket(id) {
  const ok = window.pmConfirm
    ? await window.pmConfirm({
        title: "Hapus ticket?",
        message: "Ticket akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.",
        tone: "danger",
        icon: "!",
        okText: "Hapus",
        cancelText: "Batal",
      })
    : window.confirm("Hapus ticket ini?");
  if (!ok) return;
  try {
    await api(`/api/tickets/${id}`, { method: "DELETE" });
    closeActionMenus();
    await refreshAll();
  } catch (err) {
    if (window.pmNotice) {
      await window.pmNotice({
        title: "Gagal menghapus",
        message: err.message || "Gagal menghapus ticket",
        tone: "danger",
        icon: "!",
        okText: "Mengerti",
      });
    } else {
      alert(err.message || "Gagal menghapus ticket");
    }
  }
}

function bindEvents() {
  const onSearch = debounce(() => {
    state.q = (els.search.value || els.topSearch?.value || "").trim();
    state.page = 1;
    loadTickets().catch(console.error);
  });

  els.search?.addEventListener("input", onSearch);
  els.topSearch?.addEventListener("input", () => {
    if (els.search) els.search.value = els.topSearch.value;
    onSearch();
  });

  els.moduleFilter?.addEventListener("change", () => {
    state.moduleName = els.moduleFilter.value;
    state.page = 1;
    loadTickets().catch(console.error);
  });
  els.categoryFilter?.addEventListener("change", () => {
    state.recordType = els.categoryFilter.value;
    state.page = 1;
    loadTickets().catch(console.error);
  });
  els.statusFilter?.addEventListener("change", () => {
    setStatusTab(els.statusFilter.value);
  });
  els.priorityFilter?.addEventListener("change", () => {
    state.priority = els.priorityFilter.value;
    state.page = 1;
    loadTickets().catch(console.error);
  });
  els.resetFilters?.addEventListener("click", () => {
    state.q = "";
    state.projectId = "";
    state.moduleName = "";
    state.status = "";
    state.recordType = "";
    state.priority = "";
    state.page = 1;
    if (els.search) els.search.value = "";
    if (els.topSearch) els.topSearch.value = "";
    setFilterProject("", { syncSearch: true });
    closeFilterProjectDropdown();
    if (els.moduleFilter) els.moduleFilter.value = "";
    if (els.categoryFilter) els.categoryFilter.value = "";
    if (els.statusFilter) els.statusFilter.value = "";
    if (els.priorityFilter) els.priorityFilter.value = "";
    syncStatusTabs();
    loadFilterModules().then(() => loadTickets()).catch(console.error);
  });

  document.querySelectorAll("[data-status-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setStatusTab(btn.dataset.statusTab || ""));
  });

  els.btnNew?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openModal();
  });
  els.btnClose?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeModal();
  });
  els.btnCancel?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeModal();
  });
  // Backdrop click closed the modal immediately for some users; disable it.
  // Close only via × / Batal / Escape.
  els.form?.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    saveTicket(e);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.modal && !els.modal.hidden) {
      if (els.projectDropdown && !els.projectDropdown.hidden) {
        closeFormProjectDropdown();
        return;
      }
      if (els.picDropdown && !els.picDropdown.hidden) {
        closePicDropdown();
        return;
      }
      closeModal();
    }
  });

  els.projectSearch?.addEventListener("focus", () => {
    state.projectSearch = els.projectSearch.value;
    openFormProjectDropdown();
  });
  els.projectSearch?.addEventListener("input", () => {
    state.projectSearch = els.projectSearch.value;
    // Typing clears current selection until user picks again.
    if (els.project?.value) {
      els.project.value = "";
      loadModulesForProject("", "");
    }
    openFormProjectDropdown();
  });
  els.projectSearch?.addEventListener("keydown", (e) => {
    if (els.projectDropdown?.hidden) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        openFormProjectDropdown();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      state.projectHighlight = Math.min(
        state.projectHighlight + 1,
        state.projectSuggestions.length - 1
      );
      renderFormProjectOptions();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.projectHighlight = Math.max(state.projectHighlight - 1, 0);
      renderFormProjectOptions();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = state.projectSuggestions[state.projectHighlight];
      if (pick) {
        setFormProject(pick.id, { syncSearch: true, reloadModules: true });
        closeFormProjectDropdown();
      }
    } else if (e.key === "Escape") {
      closeFormProjectDropdown();
    }
  });
  els.projectOptions?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-project-id]");
    if (!btn) return;
    setFormProject(btn.dataset.projectId, { syncSearch: true, reloadModules: true });
    closeFormProjectDropdown();
  });

  els.projectFilterSearch?.addEventListener("focus", () => {
    state.filterProjectSearch = els.projectFilterSearch.value;
    openFilterProjectDropdown();
  });
  els.projectFilterSearch?.addEventListener("input", () => {
    state.filterProjectSearch = els.projectFilterSearch.value;
    openFilterProjectDropdown();
  });
  els.projectFilterSearch?.addEventListener("keydown", (e) => {
    if (els.projectFilterDropdown?.hidden) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        openFilterProjectDropdown();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      state.filterProjectHighlight = Math.min(
        state.filterProjectHighlight + 1,
        state.filterProjectSuggestions.length - 1
      );
      renderFilterProjectOptions();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.filterProjectHighlight = Math.max(state.filterProjectHighlight - 1, 0);
      renderFilterProjectOptions();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = state.filterProjectSuggestions[state.filterProjectHighlight];
      if (!pick) return;
      setFilterProject(pick.id || "", { syncSearch: true });
      closeFilterProjectDropdown();
      state.moduleName = "";
      state.page = 1;
      loadFilterModules().then(() => loadTickets()).catch(console.error);
    } else if (e.key === "Escape") {
      closeFilterProjectDropdown();
    }
  });
  els.projectFilterOptions?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter-project-id]");
    if (!btn) return;
    setFilterProject(btn.dataset.filterProjectId || "", { syncSearch: true });
    closeFilterProjectDropdown();
    state.moduleName = "";
    state.page = 1;
    loadFilterModules().then(() => loadTickets()).catch(console.error);
  });

  els.picSearch?.addEventListener("focus", openPicDropdown);
  els.picSearch?.addEventListener("input", () => {
    state.picSearch = els.picSearch.value;
    openPicDropdown();
  });
  els.picSearch?.addEventListener("keydown", (e) => {
    if (els.picDropdown.hidden) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      state.highlightIndex = Math.min(
        state.highlightIndex + 1,
        state.suggestions.length - 1
      );
      renderPicOptions();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.highlightIndex = Math.max(state.highlightIndex - 1, 0);
      renderPicOptions();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = state.suggestions[state.highlightIndex];
      if (pick) addPic(pick.id);
    } else if (e.key === "Escape") {
      closePicDropdown();
    }
  });
  els.picOptions?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pic-id]");
    if (btn) addPic(btn.dataset.picId);
  });
  els.picChips?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-pic]");
    if (btn) removePic(btn.dataset.removePic);
  });

  els.dropzone?.addEventListener("click", () => els.fileInput.click());
  els.fileInput?.addEventListener("change", () => {
    addPendingFiles(els.fileInput.files);
    els.fileInput.value = "";
  });
  els.dropzone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.dropzone.classList.add("dragover");
  });
  els.dropzone?.addEventListener("dragleave", () => {
    els.dropzone.classList.remove("dragover");
  });
  els.dropzone?.addEventListener("drop", (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("dragover");
    addPendingFiles(e.dataTransfer.files);
  });
  els.fileList?.addEventListener("click", async (e) => {
    const pending = e.target.closest("[data-remove-pending]");
    if (pending) {
      const idx = Number(pending.dataset.removePending);
      state.pendingFiles = state.pendingFiles.filter((_, i) => i !== idx);
      renderAttachments();
      return;
    }
    const existing = e.target.closest("[data-remove-existing]");
    if (existing && state.editingId) {
      const id = Number(existing.dataset.removeExisting);
      try {
        await api(`/api/tickets/${state.editingId}/attachments/${id}`, {
          method: "DELETE",
        });
        state.existingAttachments = state.existingAttachments.filter((a) => a.id !== id);
        renderAttachments();
      } catch (err) {
        showError(err.message || "Gagal menghapus lampiran");
      }
    }
  });

  els.list?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit]");
    if (editBtn) {
      editTicket(Number(editBtn.dataset.edit));
      return;
    }
    const delBtn = e.target.closest("[data-delete]");
    if (delBtn) deleteTicket(Number(delBtn.dataset.delete));
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#pic-multiselect")) closePicDropdown();
    if (!e.target.closest("#project-combobox")) closeFormProjectDropdown();
    if (!e.target.closest("#ticket-project-filter-wrap")) closeFilterProjectDropdown();
  });

  els.pagination?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    state.page = Number(btn.dataset.page);
    loadTickets().catch(console.error);
  });
  els.pagination?.addEventListener("change", (e) => {
    const select = e.target.closest("#ticket-page-size");
    if (!select) return;
    state.pageSize = Number(select.value) || 6;
    state.page = 1;
    loadTickets().catch(console.error);
  });
}

async function openEditFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const editId = Number(params.get("edit") || 0);
  if (!editId) return;
  try {
    await editTicket(editId);
    params.delete("edit");
    const next = `${window.location.pathname}${params.toString() ? `?${params}` : ""}${window.location.hash || ""}`;
    window.history.replaceState({}, "", next);
  } catch (err) {
    console.error(err);
  }
}

async function init() {
  bindEvents();
  try {
    const [projects, users] = await Promise.all([
      loadAllProjects(),
      api("/api/team?active_only=true"),
    ]);
    state.projects = projects;
    state.users = users || [];
    setFilterProject(state.projectId || "", { syncSearch: true });
    await refreshAll();
    await openEditFromQuery();
  } catch (err) {
    els.list.innerHTML = `<tr><td colspan="9" class="tickets-empty">${escapeHtml(
      err.message || "Gagal memuat data"
    )}</td></tr>`;
  }
}

init();
