(() => {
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

  const STATUS_LABEL = {
    planned: "Direncanakan",
    active: "Aktif",
    done: "Selesai",
  };

  const TASK_STATUS = [
    { value: "todo", label: "To Do" },
    { value: "in_progress", label: "In Progress" },
    { value: "review", label: "Review" },
    { value: "done", label: "Done" },
  ];

  const TASK_STATUS_LABEL = Object.fromEntries(TASK_STATUS.map((s) => [s.value, s.label]));
  const PRIO_LABEL = { high: "Tinggi", medium: "Sedang", low: "Rendah" };
  const PAGE_SIZE = 8;

  const ICON_PALETTE = [
    { bg: "#e8f0ff", fg: "#1f5fd6", glyph: "▤" },
    { bg: "#ecfdf5", fg: "#059669", glyph: "</>" },
    { bg: "#fff7ed", fg: "#ea580c", glyph: "◎" },
    { bg: "#f5f3ff", fg: "#7c3aed", glyph: "◈" },
    { bg: "#fef2f2", fg: "#dc2626", glyph: "◇" },
    { bg: "#ecfeff", fg: "#0891b2", glyph: "▣" },
  ];

  const state = {
    view: "list",
    projectId: null,
    project: null,
    projects: [],
    allSprints: [],
    sprints: [],
    selectedId: null,
    detail: null,
    backlog: [],
    projectTasks: [],
    activeTab: "board",
    boardFilter: "all",
    canManage: true,
    listTab: "",
    search: "",
    projectFilter: "",
    statusFilter: "",
    page: 1,
  };

  const els = {
    subtitle: document.getElementById("sprints-subtitle"),
    listView: document.getElementById("sp-list-view"),
    workspace: document.getElementById("sprints-workspace"),
    heroStats: document.getElementById("sp-hero-stats"),
    statusTabs: document.getElementById("sp-status-tabs"),
    search: document.getElementById("sp-search"),
    projectFilter: document.getElementById("sp-project-filter"),
    statusFilter: document.getElementById("sp-status-filter"),
    tableBody: document.getElementById("sp-table-body"),
    pageMeta: document.getElementById("sp-page-meta"),
    pager: document.getElementById("sp-pager"),
    btnNew: document.getElementById("btn-new-sprint"),
    btnNewDetail: document.getElementById("btn-new-sprint-detail"),
    btnBackList: document.getElementById("btn-back-list"),
    hero: document.getElementById("sp-hero"),
    list: document.getElementById("sprints-list"),
    count: document.getElementById("sprints-count"),
    detailEmpty: document.getElementById("sprint-detail-empty"),
    detailBody: document.getElementById("sprint-detail-body"),
    btnBack: document.getElementById("btn-back-project"),
    btnTasks: document.getElementById("btn-open-tasks"),
    modal: document.getElementById("sprint-modal"),
    form: document.getElementById("sprint-form"),
    formError: document.getElementById("sprint-form-error"),
    fieldId: document.getElementById("sprint-id"),
    fieldProject: document.getElementById("field-sprint-project"),
    fieldName: document.getElementById("field-sprint-name"),
    fieldGoal: document.getElementById("field-sprint-goal"),
    fieldStart: document.getElementById("field-sprint-start"),
    fieldEnd: document.getElementById("field-sprint-end"),
    fieldStatus: document.getElementById("field-sprint-status"),
    taskPickerWrap: document.getElementById("sprint-task-picker-wrap"),
    taskPicker: document.getElementById("sprint-task-picker"),
    btnClose: document.getElementById("btn-close-sprint-modal"),
    btnCancel: document.getElementById("btn-cancel-sprint"),
    modalTitle: document.getElementById("sprint-modal-title"),
    modalSubtitle: document.getElementById("sprint-modal-subtitle"),
  };

  function escapeHtml(text) {
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  function plusDaysISO(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function formatDate(value) {
    if (!value) return "—";
    try {
      return new Date(`${value}T00:00:00`).toLocaleDateString("id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    } catch {
      return value;
    }
  }

  function formatDateShort(value) {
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

  function periodLabel(start, end) {
    if (!start || !end) return "—";
    try {
      const a = new Date(`${start}T00:00:00`);
      const b = new Date(`${end}T00:00:00`);
      const days = Math.max(1, Math.round((b - a) / 86400000) + 1);
      const sameMonth =
        a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
      const dayA = String(a.getDate()).padStart(2, "0");
      const dayB = String(b.getDate()).padStart(2, "0");
      const monthYear = b.toLocaleDateString("id-ID", { month: "short", year: "numeric" });
      if (sameMonth) return `${dayA} – ${dayB} ${monthYear} (${days} hari)`;
      return `${formatDateShort(start)} – ${formatDateShort(end)} (${days} hari)`;
    } catch {
      return `${formatDateShort(start)} – ${formatDateShort(end)}`;
    }
  }

  function projectPrefix() {
    const name = String(state.project?.name || "PRJ").replace(/[^A-Za-z0-9]/g, "");
    return (name.slice(0, 3) || "PRJ").toUpperCase();
  }

  function taskCode(task) {
    return `${projectPrefix()}-${task.id}`;
  }

  function taskStats(tasks) {
    const list = tasks || [];
    const total = list.length;
    const done = list.filter((t) => t.status === "done").length;
    const run = list.filter((t) => t.status === "in_progress" || t.status === "review").length;
    const wait = list.filter((t) => t.status === "todo").length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { total, done, run, wait, pct };
  }

  function collectAssignees(tasks) {
    const map = new Map();
    for (const t of tasks || []) {
      const people = Array.isArray(t.assignees) && t.assignees.length
        ? t.assignees
        : t.assignee
          ? [t.assignee]
          : [];
      for (const u of people) {
        if (u?.id && !map.has(u.id)) map.set(u.id, u);
      }
    }
    return [...map.values()];
  }

  function sprintIcon(sprint) {
    const idx = Math.abs(Number(sprint.id) || 0) % ICON_PALETTE.length;
    return ICON_PALETTE[idx];
  }

  function progressTone(pct, status) {
    if (status === "done" || pct >= 100) return "green";
    if (pct >= 60) return "blue";
    return "orange";
  }

  function syncHeaderLinks() {
    const name = state.project?.name || (state.projectId ? `Project #${state.projectId}` : "");
    if (els.subtitle) {
      els.subtitle.textContent = name
        ? `Kelola sprint & modul prioritas untuk “${name}”.`
        : "Kelola sprint lintas project dalam satu daftar.";
    }
    if (els.btnBack) {
      els.btnBack.href = state.projectId ? `/projects/${state.projectId}` : "/projects";
    }
    if (els.btnTasks) {
      els.btnTasks.href = state.projectId ? `/tasks?project_id=${state.projectId}` : "/tasks";
    }
  }

  function setView(view) {
    state.view = view;
    if (els.listView) els.listView.hidden = view !== "list";
    if (els.workspace) els.workspace.hidden = view !== "detail";
  }

  function countByStatus(items) {
    const counts = { all: items.length, active: 0, planned: 0, done: 0 };
    for (const s of items) {
      if (s.status === "active") counts.active += 1;
      else if (s.status === "planned") counts.planned += 1;
      else if (s.status === "done") counts.done += 1;
    }
    return counts;
  }

  function filteredSprints() {
    const q = state.search.trim().toLowerCase();
    return state.allSprints.filter((s) => {
      if (state.listTab && s.status !== state.listTab) return false;
      if (state.statusFilter && s.status !== state.statusFilter) return false;
      if (state.projectFilter && String(s.project_id) !== String(state.projectFilter)) return false;
      if (!q) return true;
      const teamNames = (s.team || []).map((u) => u.name || "").join(" ");
      const hay = `${s.name || ""} ${s.project_name || ""} ${teamNames}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function renderHeroStats() {
    const counts = countByStatus(state.allSprints);
    const setText = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(value);
    };
    setText("kpi-total", counts.all);
    setText("kpi-active", counts.active);
    setText("kpi-planned", counts.planned);
    setText("kpi-done", counts.done);
    // Prefer updating skeleton in place so layout never collapses if JS re-renders mid-flight.
    if (!els.heroStats) return;
    if (!els.heroStats.querySelector(".sp-kpi")) {
      const cards = [
        { key: "all", label: "Total Sprint", value: counts.all, tone: "blue", icon: "⚑", id: "kpi-total" },
        { key: "active", label: "Aktif", value: counts.active, tone: "green", icon: "▶", id: "kpi-active" },
        { key: "planned", label: "Direncanakan", value: counts.planned, tone: "amber", icon: "▦", id: "kpi-planned" },
        { key: "done", label: "Selesai", value: counts.done, tone: "purple", icon: "✓", id: "kpi-done" },
      ];
      els.heroStats.innerHTML = cards
        .map(
          (c) => `
      <button type="button" class="sp-kpi" data-kpi-status="${c.key === "all" ? "" : c.key}">
        <span class="sp-kpi-ico ${c.tone}" aria-hidden="true">${c.icon}</span>
        <span>
          <span>${c.label}</span>
          <strong id="${c.id}">${c.value}</strong>
        </span>
      </button>`
        )
        .join("");
    } else {
      els.heroStats.querySelectorAll(".sp-kpi").forEach((btn) => {
        btn.disabled = false;
      });
    }
  }

  function renderTabCounts() {
    const base = state.allSprints.filter((s) => {
      if (state.projectFilter && String(s.project_id) !== String(state.projectFilter)) return false;
      return true;
    });
    const counts = countByStatus(base);
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = `(${value})`;
    };
    set("tab-count-all", counts.all);
    set("tab-count-active", counts.active);
    set("tab-count-planned", counts.planned);
    set("tab-count-done", counts.done);
    els.statusTabs?.querySelectorAll(".sp-status-tab").forEach((btn) => {
      btn.classList.toggle("is-active", (btn.dataset.status || "") === state.listTab);
    });
  }

  function fillProjectFilters() {
    const map = new Map();
    for (const p of state.projects) map.set(Number(p.id), p.name || `Project #${p.id}`);
    for (const s of state.allSprints) {
      if (!map.has(Number(s.project_id))) {
        map.set(Number(s.project_id), s.project_name || `Project #${s.project_id}`);
      }
    }
    const options = [`<option value="">Semua Project</option>`];
    [...map.entries()]
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "id"))
      .forEach(([id, name]) => {
        const selected = String(state.projectFilter) === String(id) ? " selected" : "";
        options.push(`<option value="${id}"${selected}>${escapeHtml(name)}</option>`);
      });
    if (els.projectFilter) els.projectFilter.innerHTML = options.join("");

    if (els.fieldProject) {
      const formOpts = [`<option value="">Pilih project…</option>`];
      [...map.entries()]
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "id"))
        .forEach(([id, name]) => {
          formOpts.push(`<option value="${id}">${escapeHtml(name)}</option>`);
        });
      // Prefer full project list if available
      if (state.projects.length) {
        const list = [`<option value="">Pilih project…</option>`];
        state.projects
          .slice()
          .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "id"))
          .forEach((p) => {
            list.push(`<option value="${p.id}">${escapeHtml(p.name || `Project #${p.id}`)}</option>`);
          });
        els.fieldProject.innerHTML = list.join("");
      } else {
        els.fieldProject.innerHTML = formOpts.join("");
      }
    }
  }

  function initials(name) {
    const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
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

  function avatarChip(user) {
    const name = user?.name || user?.full_name || user?.username || "?";
    if (hasPhoto(user?.avatar_url)) {
      return `<img class="sp-avatar" src="${escapeHtml(user.avatar_url)}" alt="${escapeHtml(name)}" title="${escapeHtml(name)}" />`;
    }
    return `<span class="sp-avatar sp-avatar-initials" title="${escapeHtml(name)}">${escapeHtml(initials(name))}</span>`;
  }

  function renderAvatars(users, limit = 3) {
    if (!users.length) {
      return `<span class="sp-team-empty">—</span>`;
    }
    const shown = users.slice(0, limit);
    const extra = users.length - shown.length;
    return `
      <div class="sp-avatar-row">
        ${shown.map(avatarChip).join("")}
        ${extra > 0 ? `<span class="sp-avatar-more">+${extra}</span>` : ""}
      </div>`;
  }

  function statusPill(status) {
    const label = STATUS_LABEL[status] || status;
    const icon =
      status === "done" ? "✓" : status === "planned" ? "▦" : "●";
    return `<span class="sp-status-pill ${escapeHtml(status)}"><i aria-hidden="true">${icon}</i>${escapeHtml(label)}</span>`;
  }

  function renderPager(total, page, pages) {
    if (!els.pager) return;
    if (pages <= 1) {
      els.pager.innerHTML = "";
      return;
    }
    const btn = (label, target, disabled = false, active = false) =>
      `<button type="button" class="sp-page-btn${active ? " is-active" : ""}" data-page="${target}" ${disabled ? "disabled" : ""}>${label}</button>`;
    const bits = [
      btn("«", 1, page <= 1),
      btn("‹", Math.max(1, page - 1), page <= 1),
    ];
    const windowSize = 3;
    let start = Math.max(1, page - 1);
    let end = Math.min(pages, start + windowSize - 1);
    start = Math.max(1, end - windowSize + 1);
    for (let i = start; i <= end; i += 1) bits.push(btn(String(i), i, false, i === page));
    if (end < pages) {
      bits.push(`<span class="sp-page-ellipsis">…</span>`);
      bits.push(btn(String(pages), pages));
    }
    bits.push(btn("›", Math.min(pages, page + 1), page >= pages));
    bits.push(btn("»", pages, page >= pages));
    els.pager.innerHTML = bits.join("");
  }

  function renderTable() {
    const items = filteredSprints();
    const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    const start = (state.page - 1) * PAGE_SIZE;
    const pageItems = items.slice(start, start + PAGE_SIZE);

    if (els.pageMeta) {
      if (!items.length) els.pageMeta.textContent = "Tidak ada sprint";
      else {
        const from = start + 1;
        const to = start + pageItems.length;
        els.pageMeta.textContent = `Menampilkan ${from} – ${to} dari ${items.length} sprint`;
      }
    }
    renderPager(items.length, state.page, pages);

    if (!els.tableBody) return;
    if (!pageItems.length) {
      els.tableBody.innerHTML = `
        <div class="sp-table-empty">
          <strong>Belum ada sprint</strong>
          <span>Gunakan tombol <b>+ Buat Sprint</b> untuk memulai.</span>
        </div>`;
      return;
    }

    els.tableBody.innerHTML = pageItems
      .map((s) => {
        const pct = Math.min(100, Math.max(0, Math.round(Number(s.progress) || 0)));
        const tone = progressTone(pct, s.status);
        const icon = sprintIcon(s);
        const done = Number(s.done_count || 0);
        const total = Number(s.task_count || 0);
        const team = Array.isArray(s.team) ? s.team : [];
        return `
        <article class="sp-row" data-sprint-id="${s.id}" data-project-id="${s.project_id}">
          <div class="sp-row-name">
            <span class="sp-row-ico" style="background:${icon.bg};color:${icon.fg}" aria-hidden="true">${icon.glyph}</span>
            <div>
              <strong>${escapeHtml(s.name)}</strong>
              <span>${escapeHtml(s.project_name || `Project #${s.project_id}`)}</span>
            </div>
          </div>
          <div class="sp-row-period">
            <span class="sp-period-ico" aria-hidden="true">📅</span>
            <span>${escapeHtml(periodLabel(s.start_date, s.end_date))}</span>
          </div>
          <div class="sp-row-progress">
            <div class="sp-row-progress-top">
              <strong class="is-${tone}">${pct}%</strong>
            </div>
            <div class="sp-bar is-${tone}"><span style="width:${pct}%"></span></div>
            <small>${done} dari ${total} task</small>
          </div>
          <div class="sp-row-team">${renderAvatars(team)}</div>
          <div class="sp-row-status">${statusPill(s.status)}</div>
          <div class="sp-row-actions">
            <button type="button" class="sp-icon-btn" data-action="view" title="Lihat" aria-label="Lihat">${eyeIcon()}</button>
            <button type="button" class="sp-icon-btn" data-action="edit" title="Edit" aria-label="Edit">${editIcon()}</button>
            <button type="button" class="sp-icon-btn" data-action="more" title="Lainnya" aria-label="Lainnya">${moreIcon()}</button>
          </div>
        </article>`;
      })
      .join("");
  }

  function eyeIcon() {
    return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="2.6" stroke="currentColor" stroke-width="1.7"/></svg>`;
  }
  function editIcon() {
    return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4.2L19 9.2 14.8 5 4 15.8V20z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M13.2 6.6l4.2 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
  }
  function moreIcon() {
    return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="6" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="18" r="1.5" fill="currentColor"/></svg>`;
  }

  function renderListView() {
    renderHeroStats();
    renderTabCounts();
    renderTable();
  }

  const HERO_ICONS = {
    total: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" stroke="currentColor" stroke-width="1.8"/><path d="M8 3.5v3M16 3.5v3M3.5 10h17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    done: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.25" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 12.2l2.4 2.4 5.2-5.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    run: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19.2 12a7.2 7.2 0 0 1-12.1 5.2M4.8 12A7.2 7.2 0 0 1 16.9 6.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M16.2 3.8v3.6h3.6M7.8 20.2v-3.6H4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    wait: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="13" r="7.25" stroke="currentColor" stroke-width="1.8"/><path d="M12 9.8v3.5l2.3 1.5M9.2 4.2h5.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  };

  function daysLeftLabel(endDate) {
    if (!endDate) return "";
    try {
      const end = new Date(`${endDate}T00:00:00`);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const diff = Math.round((end - today) / 86400000);
      if (Number.isNaN(diff)) return "";
      if (diff > 0) return ` (${diff} hari lagi)`;
      if (diff === 0) return " (hari ini)";
      return ` (terlambat ${Math.abs(diff)} hari)`;
    } catch {
      return "";
    }
  }

  function activeSprintSummary() {
    return (
      state.sprints.find((s) => s.id === state.selectedId) ||
      state.sprints.find((s) => s.status === "active") ||
      state.sprints[0] ||
      null
    );
  }

  function renderHero() {
    if (!els.hero) return;
    const projectName = state.project?.name || `Project #${state.projectId}`;
    const projectDesc = state.project?.description || "Sprint & modul prioritas project ini";
    const active = activeSprintSummary();
    const stats = taskStats(state.detail?.tasks || []);
    const pct = state.detail ? stats.pct : Math.round(Number(active?.progress) || 0);
    const dates = active
      ? `${formatDate(active.start_date)} – ${formatDate(active.end_date)}${daysLeftLabel(active.end_date)}`
      : "Buat sprint untuk memulai";

    els.hero.innerHTML = `
      <div class="sp-hero-project">
        <div class="sp-hero-icon" aria-hidden="true">📁</div>
        <div>
          <strong>Project: ${escapeHtml(projectName)}</strong>
          <span>${escapeHtml(projectDesc)}</span>
        </div>
      </div>
      <div class="sp-hero-active">
        <span class="sp-pill-aktif${active ? "" : " is-empty"}">${active ? "Sprint Aktif" : "Belum ada sprint"}</span>
        <span class="sp-sprint-name-pill">${escapeHtml(active?.name || "—")}</span>
        <span class="sp-hero-dates">📅 ${escapeHtml(dates)}</span>
      </div>
      <div class="sp-hero-stats-mini">
        <div class="sp-stat-mini">
          <span class="sp-stat-mini-ico total">${HERO_ICONS.total}</span>
          <div><span>Total Task</span><strong>${stats.total}</strong></div>
        </div>
        <div class="sp-stat-mini">
          <span class="sp-stat-mini-ico done">${HERO_ICONS.done}</span>
          <div><span>Selesai</span><strong>${stats.done}</strong></div>
        </div>
        <div class="sp-stat-mini">
          <span class="sp-stat-mini-ico run">${HERO_ICONS.run}</span>
          <div><span>Berjalan</span><strong>${stats.run}</strong></div>
        </div>
        <div class="sp-stat-mini">
          <span class="sp-stat-mini-ico wait">${HERO_ICONS.wait}</span>
          <div><span>Tertunda</span><strong>${stats.wait}</strong></div>
        </div>
      </div>
      <div class="sp-hero-progress">
        <div class="sp-hero-progress-label">Progress Sprint</div>
        <div class="sp-hero-progress-row">
          <strong>${pct}%</strong>
          <div class="sp-bar"><span style="width:${pct}%"></span></div>
        </div>
      </div>
    `;
  }

  function renderSidebarList() {
    if (!els.list) return;
    if (els.count) els.count.textContent = String(state.sprints.length);
    if (!state.sprints.length) {
      els.list.innerHTML = `<div class="sprints-empty" style="min-height:180px;padding:24px 12px">Belum ada sprint.<br/>Tekan <strong>+</strong> untuk menambah.</div>`;
      return;
    }
    els.list.innerHTML = state.sprints
      .map((s) => {
        const pct = Math.min(100, Math.max(0, Math.round(Number(s.progress) || 0)));
        const active = String(s.id) === String(state.selectedId) ? " is-active" : "";
        return `
        <button type="button" class="sp-sprint-card${active}" data-sprint-id="${s.id}">
          <div class="sp-sprint-card-top">
            <div class="sp-sprint-card-title">
              <span class="sp-sprint-bolt" aria-hidden="true">⚡</span>
              <div>
                <strong>${escapeHtml(s.name)}</strong>
                <span class="meta">${formatDateShort(s.start_date)} – ${formatDateShort(s.end_date)}</span>
                <span class="meta">${s.task_count || 0} Tasks</span>
              </div>
            </div>
            <span class="sp-badge ${escapeHtml(s.status)}">${STATUS_LABEL[s.status] || s.status}</span>
          </div>
          <div class="sp-bar${s.status === "done" ? " is-done" : ""}"><span style="width:${pct}%"></span></div>
        </button>`;
      })
      .join("");
  }

  function renderAssigneeChip(user) {
    if (!user) return "";
    return avatarChip(user);
  }

  const COL_ICONS = {
    todo: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 7h11M8 12h11M8 17h11M5 7h.01M5 12h.01M5 17h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    in_progress: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.25" stroke="currentColor" stroke-width="1.8"/><path d="M10.2 8.8v6.4L16 12l-5.8-3.2z" fill="currentColor"/></svg>`,
    review: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.25" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l3.5 3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    done: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.25" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 12.2l2.4 2.4 5.2-5.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  };

  const LINK_ICON = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10 14l4-4M8.5 12.5l-1.2 1.2a3.2 3.2 0 004.5 4.5l1.2-1.2M15.5 11.5l1.2-1.2a3.2 3.2 0 00-4.5-4.5L11 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  const CAL_ICON = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M8 3.5v3M16 3.5v3M3.5 10h17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
  const PRIO_ARROW = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 19V6M7.5 10.5 12 6l4.5 4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  function renderTaskCard(task) {
    const prio = task.priority || "medium";
    const people = Array.isArray(task.assignees) && task.assignees.length
      ? task.assignees
      : task.assignee
        ? [task.assignee]
        : [];
    const avatar = people[0];
    const dragAttrs = state.canManage
      ? ` draggable="true" data-task-status="${escapeHtml(task.status || "todo")}"`
      : "";
    return `
      <article class="sp-task${state.canManage ? " is-draggable" : ""}" data-task-id="${task.id}"${dragAttrs}>
        <div class="sp-task-top">
          <span class="sp-task-code">${escapeHtml(taskCode(task))}</span>
          <a class="sp-task-link" href="/tasks?project_id=${state.projectId}" draggable="false">${LINK_ICON}<span>Dari Tasks Project</span></a>
        </div>
        <h4>${escapeHtml(task.title)}</h4>
        <div class="sp-task-foot">
          <span class="sp-prio ${escapeHtml(prio)}">${PRIO_ARROW}${PRIO_LABEL[prio] || prio}</span>
          <span class="sp-due">${CAL_ICON}${task.due_date ? formatDateShort(task.due_date) : "Tanpa due"}</span>
          ${renderAssigneeChip(avatar)}
        </div>
      </article>`;
  }

  function renderBoard(tasks) {
    const filter = state.boardFilter || "all";
    return `
      <div class="sp-alert"><strong>Informasi:</strong> Task tetap ada di Tasks project dan juga muncul di Sprint. Seret kartu antar kolom untuk ubah status.</div>
      <div class="sp-board">
        ${TASK_STATUS.map((col) => {
          const items = (tasks || []).filter((t) => t.status === col.value);
          const hidden = filter !== "all" && filter !== col.value ? " hidden" : "";
          return `
            <div class="sp-col ${col.value}"${hidden} data-drop-status="${col.value}">
              <div class="sp-col-head">
                <span class="sp-col-head-left"><span class="sp-col-ico">${COL_ICONS[col.value] || ""}</span>${col.label}</span>
                <span class="n">${items.length}</span>
              </div>
              <div class="sp-col-body" data-drop-status="${col.value}">
                ${items.length ? items.map(renderTaskCard).join("") : `<div class="sp-col-empty">Kosong</div>`}
              </div>
            </div>`;
        }).join("")}
      </div>
      <div class="sp-backlog-panel">
        <h4>Belum di sprint (${state.backlog.length})</h4>
        ${
          state.backlog.length
            ? state.backlog
                .map(
                  (t) => `
              <div class="sp-backlog-item">
                <span>${escapeHtml(t.title)}</span>
                ${
                  state.canManage
                    ? `<button type="button" data-add-task="${t.id}">+ Masukkan</button>`
                    : ""
                }
              </div>`
                )
                .join("")
            : `<div class="sp-col-empty">Semua task sudah masuk sprint, atau belum ada task.</div>`
        }
      </div>`;
  }

  function renderListTab(tasks) {
    if (!(tasks || []).length) {
      return `<div class="sprints-empty" style="min-height:160px">Belum ada task di sprint ini.</div>`;
    }
    return `
      <table class="sp-list-table">
        <thead>
          <tr>
            <th>Kode</th>
            <th>Task</th>
            <th>Status</th>
            <th>Prioritas</th>
            <th>Due</th>
          </tr>
        </thead>
        <tbody>
          ${tasks
            .map(
              (t) => `
            <tr>
              <td>${escapeHtml(taskCode(t))}</td>
              <td>${escapeHtml(t.title)}</td>
              <td>
                <select data-task-status="${t.id}" ${state.canManage ? "" : "disabled"}>
                  ${TASK_STATUS.map(
                    (s) =>
                      `<option value="${s.value}"${s.value === t.status ? " selected" : ""}>${s.label}</option>`
                  ).join("")}
                </select>
              </td>
              <td>${escapeHtml(PRIO_LABEL[t.priority] || t.priority || "—")}</td>
              <td>${t.due_date ? formatDateShort(t.due_date) : "—"}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>`;
  }

  function renderReport(s, stats) {
    const overdue = s.sla_overdue;
    return `
      <div class="sp-report">
        <div class="sp-report-card">
          <h4>Ringkasan progress</h4>
          <p>${stats.done} dari ${stats.total} task selesai (${stats.pct}%). ${stats.run} sedang berjalan, ${stats.wait} masih tertunda.</p>
        </div>
        <div class="sp-report-card">
          <h4>SLA</h4>
          <p>${formatDate(s.start_date)} → ${formatDate(s.end_date)}. ${
            s.status === "done"
              ? "Sprint sudah diselesaikan."
              : overdue
                ? `Terlambat ${Math.abs(Number(s.sla_days_left) || 0)} hari dari target.`
                : `Sisa ${s.sla_days_left ?? "—"} hari menuju akhir sprint.`
          }</p>
        </div>
        <div class="sp-report-card">
          <h4>Tujuan</h4>
          <p>${escapeHtml(s.goal || "Belum diisi.")}</p>
        </div>
      </div>`;
  }

  function renderDetail() {
    if (!state.detail) {
      if (els.detailEmpty) els.detailEmpty.hidden = false;
      if (els.detailBody) {
        els.detailBody.hidden = true;
        els.detailBody.innerHTML = "";
      }
      return;
    }

    const s = state.detail;
    const tasks = s.tasks || [];
    const stats = taskStats(tasks);
    const team = collectAssignees(tasks);
    if (els.detailEmpty) els.detailEmpty.hidden = true;
    if (!els.detailBody) return;
    els.detailBody.hidden = false;

    const tab = state.activeTab || "board";
    els.detailBody.innerHTML = `
      <div class="sp-detail-head">
        <div class="sp-detail-title">
          <div class="sp-detail-title-icon" aria-hidden="true">⚡</div>
          <div>
            <h2>${escapeHtml(s.name)}</h2>
            <p>${formatDate(s.start_date)} – ${formatDate(s.end_date)} <span class="sp-badge ${escapeHtml(s.status)}">${STATUS_LABEL[s.status] || s.status}</span></p>
          </div>
        </div>
        <div class="sp-detail-actions">
          <button type="button" class="sp-btn sp-btn-outline" id="btn-edit-sprint">Edit Sprint</button>
          ${
            s.status !== "done"
              ? `<button type="button" class="sp-btn sp-btn-primary" id="btn-complete-sprint">✓ Selesaikan Sprint</button>`
              : ""
          }
          <button type="button" class="sp-btn sp-btn-ghost" id="btn-delete-sprint">Hapus</button>
        </div>
      </div>

      <div class="sp-overview">
        <div class="sp-goal-block">
          <h4>Tujuan Sprint</h4>
          <p>${escapeHtml(s.goal || "Belum ada tujuan. Edit sprint untuk menambahkan goal.")}</p>
        </div>
        <div class="sp-progress-block">
          <h4>Progress Sprint</h4>
          <div class="sp-progress-big">
            <strong>${stats.pct}%</strong>
            <span>${stats.done} dari ${stats.total} task selesai</span>
          </div>
          <div class="sp-bar"><span style="width:${stats.pct}%"></span></div>
        </div>
      </div>

      <div class="sp-meta-row">
        <div class="sp-team-block">
          <h4>Tim Sprint</h4>
          ${renderAvatars(team, 4)}
        </div>
        <div class="sp-stats-row">
          <div class="sp-stat-card"><div class="sp-stat-ico total">${HERO_ICONS.total}</div><div><span>Total Task</span><strong>${stats.total}</strong></div></div>
          <div class="sp-stat-card"><div class="sp-stat-ico done">${HERO_ICONS.done}</div><div><span>Selesai</span><strong>${stats.done}</strong></div></div>
          <div class="sp-stat-card"><div class="sp-stat-ico run">${HERO_ICONS.run}</div><div><span>Berjalan</span><strong>${stats.run}</strong></div></div>
          <div class="sp-stat-card"><div class="sp-stat-ico wait">${HERO_ICONS.wait}</div><div><span>Tertunda</span><strong>${stats.wait}</strong></div></div>
        </div>
      </div>

      <div class="sp-tabs-bar">
        <div class="sp-tabs" role="tablist">
          <button type="button" class="sp-tab${tab === "board" ? " is-active" : ""}" data-tab="board">Board</button>
          <button type="button" class="sp-tab${tab === "list" ? " is-active" : ""}" data-tab="list">Daftar Task</button>
          <button type="button" class="sp-tab${tab === "report" ? " is-active" : ""}" data-tab="report">Laporan</button>
        </div>
        ${
          tab === "board"
            ? `<select class="sp-board-filter" id="sp-board-filter" aria-label="Filter status">
                <option value="all"${state.boardFilter === "all" ? " selected" : ""}>Semua status</option>
                ${TASK_STATUS.map(
                  (s) =>
                    `<option value="${s.value}"${state.boardFilter === s.value ? " selected" : ""}>${s.label}</option>`
                ).join("")}
              </select>`
            : ""
        }
      </div>

      <div class="sp-tab-panel" data-panel="board" ${tab === "board" ? "" : "hidden"}>${renderBoard(tasks)}</div>
      <div class="sp-tab-panel" data-panel="list" ${tab === "list" ? "" : "hidden"}>${renderListTab(tasks)}</div>
      <div class="sp-tab-panel" data-panel="report" ${tab === "report" ? "" : "hidden"}>${renderReport(s, stats)}</div>
    `;
  }

  function renderDetailAll() {
    renderHero();
    renderSidebarList();
    renderDetail();
  }

  function renderTaskPicker(selectedIds = []) {
    if (!els.taskPicker) return;
    const selected = new Set(selectedIds.map(String));
    const tasks = state.projectTasks || [];
    if (!state.projectId) {
      els.taskPicker.innerHTML = `<div class="sprints-empty" style="padding:16px;min-height:auto">Pilih project terlebih dahulu.</div>`;
      return;
    }
    if (!tasks.length) {
      els.taskPicker.innerHTML = `<div class="sprints-empty" style="padding:16px;min-height:auto">Belum ada task di project ini.</div>`;
      return;
    }
    els.taskPicker.innerHTML = tasks
      .map((t) => {
        const checked = selected.has(String(t.id)) ? " checked" : "";
        const already = t.sprint_id && !selected.has(String(t.id));
        return `
          <label class="sprint-task-option${already ? " is-busy" : ""}">
            <input type="checkbox" name="sprint_task_ids" value="${t.id}"${checked}${already ? " disabled" : ""} />
            <span>
              <strong>${escapeHtml(t.title)}</strong>
              <small>${escapeHtml(TASK_STATUS_LABEL[t.status] || t.status)}${already ? " · sudah di sprint lain" : ""}</small>
            </span>
          </label>`;
      })
      .join("");
  }

  function selectedTaskIdsFromPicker() {
    return Array.from(
      els.taskPicker?.querySelectorAll('input[name="sprint_task_ids"]:checked') || []
    ).map((el) => Number(el.value));
  }

  async function loadProjects() {
    const data = await api("/api/projects?page=1&page_size=100").catch(() => ({ items: [] }));
    state.projects = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  }

  async function loadAllSprints() {
    state.allSprints = await api("/api/sprints");
    fillProjectFilters();
    renderListView();
  }

  async function loadProject() {
    if (!state.projectId) {
      state.project = null;
      return;
    }
    state.project = await api(`/api/projects/${state.projectId}`);
    syncHeaderLinks();
  }

  async function loadProjectTasks() {
    if (!state.projectId) {
      state.projectTasks = [];
      return;
    }
    state.projectTasks = await api(`/api/tasks?project_id=${state.projectId}`);
  }

  async function loadProjectSprints() {
    if (!state.projectId) {
      state.sprints = [];
      return;
    }
    state.sprints = await api(`/api/sprints?project_id=${state.projectId}`);
    if (state.selectedId && !state.sprints.some((s) => s.id === state.selectedId)) {
      state.selectedId = state.sprints[0]?.id || null;
      state.detail = null;
    } else if (!state.selectedId && state.sprints.length) {
      const preferred = state.sprints.find((s) => s.status === "active") || state.sprints[0];
      state.selectedId = preferred.id;
    }
    if (state.selectedId) await selectSprint(state.selectedId, false);
    else {
      state.detail = null;
      renderDetailAll();
    }
  }

  async function selectSprint(id, rerenderList = true) {
    state.selectedId = Number(id);
    if (rerenderList) renderSidebarList();
    state.detail = await api(`/api/sprints/${id}`);
    state.projectId = state.detail.project_id;
    state.backlog = await api(
      `/api/tasks?project_id=${state.projectId}&unassigned_sprint=true`
    );
    renderDetailAll();
  }

  async function openDetail(sprintId, projectId) {
    state.projectId = Number(projectId);
    state.selectedId = Number(sprintId);
    setView("detail");
    await loadProject();
    await loadProjectSprints();
    const url = new URL(window.location.href);
    url.searchParams.set("project_id", String(state.projectId));
    url.searchParams.set("sprint_id", String(sprintId));
    window.history.replaceState({}, "", url);
  }

  function backToList() {
    setView("list");
    state.selectedId = null;
    state.detail = null;
    const url = new URL(window.location.href);
    url.searchParams.delete("sprint_id");
    if (!state.projectFilter) url.searchParams.delete("project_id");
    window.history.replaceState({}, "", url);
    syncHeaderLinks();
    loadAllSprints().catch((err) => alert(err.message || "Gagal memuat sprint"));
  }

  async function openForm(sprint = null, presetProjectId = null) {
    els.formError.hidden = true;
    fillProjectFilters();

    if (sprint) {
      els.modalTitle.textContent = "Edit sprint";
      els.modalSubtitle.textContent = "Ubah periode SLA dan status sprint.";
      els.fieldId.value = String(sprint.id);
      els.fieldProject.value = String(sprint.project_id);
      els.fieldProject.disabled = true;
      els.fieldName.value = sprint.name || "";
      els.fieldGoal.value = sprint.goal || "";
      els.fieldStart.value = sprint.start_date || "";
      els.fieldEnd.value = sprint.end_date || "";
      els.fieldStatus.value = sprint.status || "active";
      if (els.taskPickerWrap) els.taskPickerWrap.hidden = true;
    } else {
      els.modalTitle.textContent = "Sprint baru";
      els.modalSubtitle.textContent = "Pilih project, isi periode SLA, lalu centang modul prioritas.";
      els.fieldId.value = "";
      els.fieldProject.disabled = false;
      const pid =
        presetProjectId ||
        state.projectId ||
        state.projectFilter ||
        state.projects[0]?.id ||
        "";
      els.fieldProject.value = pid ? String(pid) : "";
      els.fieldName.value = "";
      els.fieldGoal.value = "";
      els.fieldStart.value = todayISO();
      els.fieldEnd.value = plusDaysISO(14);
      els.fieldStatus.value = "planned";
      if (els.taskPickerWrap) els.taskPickerWrap.hidden = false;
      state.projectId = pid ? Number(pid) : null;
      if (state.projectId) {
        await loadProjectTasks();
        renderTaskPicker([]);
      } else {
        state.projectTasks = [];
        renderTaskPicker([]);
      }
    }

    if (els.modal && els.modal.parentElement !== document.body) {
      document.body.appendChild(els.modal);
    }
    els.modal.hidden = false;
    document.body.classList.add("modal-open");
    els.fieldName?.focus();
  }

  function closeForm() {
    if (els.modal) els.modal.hidden = true;
    document.body.classList.remove("modal-open");
    if (els.fieldProject) els.fieldProject.disabled = false;
  }

  async function saveSprint(event) {
    event.preventDefault();
    els.formError.hidden = true;
    const id = els.fieldId.value;
    const projectId = Number(els.fieldProject.value || 0);
    const payload = {
      project_id: projectId,
      name: els.fieldName.value.trim(),
      goal: els.fieldGoal.value.trim() || null,
      start_date: els.fieldStart.value,
      end_date: els.fieldEnd.value,
      status: els.fieldStatus.value,
    };
    if (!payload.name || !payload.project_id || !payload.start_date || !payload.end_date) {
      els.formError.hidden = false;
      els.formError.textContent = "Lengkapi field wajib.";
      return;
    }
    if (payload.end_date < payload.start_date) {
      els.formError.hidden = false;
      els.formError.textContent = "Tanggal selesai harus setelah tanggal mulai.";
      return;
    }
    if (!id) payload.task_ids = selectedTaskIdsFromPicker();

    try {
      let saved;
      if (id) {
        const { project_id, ...patch } = payload;
        saved = await api(`/api/sprints/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
      } else {
        saved = await api("/api/sprints", { method: "POST", body: JSON.stringify(payload) });
      }
      closeForm();
      if (state.view === "detail") {
        state.projectId = saved.project_id;
        state.selectedId = saved.id;
        await loadProjectSprints();
      }
      await loadAllSprints();
    } catch (err) {
      els.formError.hidden = false;
      els.formError.textContent = err.message || "Gagal menyimpan sprint.";
    }
  }

  async function onDetailClick(event) {
    const tabBtn = event.target.closest("[data-tab]");
    if (tabBtn) {
      state.activeTab = tabBtn.dataset.tab;
      renderDetail();
      return;
    }
    if (event.target.closest("#btn-edit-sprint") && state.detail) {
      await openForm(state.detail);
      return;
    }
    if (event.target.closest("#btn-complete-sprint") && state.detail) {
      const ok = window.confirm(`Tandai sprint “${state.detail.name}” sebagai selesai?`);
      if (!ok) return;
      await api(`/api/sprints/${state.detail.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "done" }),
      });
      await loadProjectSprints();
      await loadAllSprints();
      return;
    }
    if (event.target.closest("#btn-delete-sprint") && state.detail) {
      const ok = window.confirm(`Hapus sprint “${state.detail.name}”? Modul tetap ada di Tasks.`);
      if (!ok) return;
      await api(`/api/sprints/${state.detail.id}`, { method: "DELETE" });
      state.selectedId = null;
      state.detail = null;
      await loadProjectSprints();
      await loadAllSprints();
      return;
    }
    const addBtn = event.target.closest("[data-add-task]");
    if (addBtn && state.detail) {
      await api(`/api/sprints/${state.detail.id}/tasks`, {
        method: "POST",
        body: JSON.stringify({ task_ids: [Number(addBtn.dataset.addTask)] }),
      });
      await selectSprint(state.detail.id);
    }
  }

  async function onDetailChange(event) {
    if (event.target.id === "sp-board-filter") {
      state.boardFilter = event.target.value || "all";
      renderDetail();
      return;
    }
    const select = event.target.closest("select[data-task-status]");
    if (!select || !state.detail) return;
    try {
      await api(`/api/tasks/${Number(select.dataset.taskStatus)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: select.value }),
      });
      await selectSprint(state.detail.id);
    } catch (err) {
      alert(err.message || "Gagal mengubah status task");
      await selectSprint(state.detail.id);
    }
  }

  async function moveTaskStatus(taskId, nextStatus) {
    if (!state.detail || !state.canManage) return;
    const task = (state.detail.tasks || []).find((t) => Number(t.id) === Number(taskId));
    if (!task || task.status === nextStatus) return;
    const prev = task.status;
    task.status = nextStatus;
    renderDetail();
    try {
      await api(`/api/tasks/${Number(taskId)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await selectSprint(state.detail.id, false);
    } catch (err) {
      task.status = prev;
      renderDetail();
      alert(err.message || "Gagal mengubah status task");
    }
  }

  function onBoardDragStart(event) {
    const card = event.target.closest(".sp-task.is-draggable");
    if (!card || !state.canManage) return;
    if (event.target.closest("a, button, select, input")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/task-id", card.dataset.taskId || "");
    event.dataTransfer.setData("text/plain", card.dataset.taskId || "");
    card.classList.add("is-dragging");
    els.detailBody?.querySelectorAll(".sp-col").forEach((col) => col.classList.add("is-drop-ready"));
  }

  function onBoardDragEnd(event) {
    const card = event.target.closest(".sp-task");
    card?.classList.remove("is-dragging");
    els.detailBody?.querySelectorAll(".sp-col.is-drop-ready, .sp-col.is-drag-over").forEach((col) => {
      col.classList.remove("is-drop-ready", "is-drag-over");
    });
  }

  function onBoardDragOver(event) {
    const col = event.target.closest("[data-drop-status]");
    if (!col || !state.canManage) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    els.detailBody?.querySelectorAll(".sp-col.is-drag-over").forEach((node) => {
      if (node !== col.closest(".sp-col")) node.classList.remove("is-drag-over");
    });
    col.closest(".sp-col")?.classList.add("is-drag-over");
  }

  function onBoardDragLeave(event) {
    const col = event.target.closest(".sp-col");
    if (!col) return;
    if (col.contains(event.relatedTarget)) return;
    col.classList.remove("is-drag-over");
  }

  async function onBoardDrop(event) {
    const dropZone = event.target.closest("[data-drop-status]");
    if (!dropZone || !state.canManage) return;
    event.preventDefault();
    const nextStatus = dropZone.dataset.dropStatus;
    const taskId = event.dataTransfer.getData("text/task-id") || event.dataTransfer.getData("text/plain");
    els.detailBody?.querySelectorAll(".sp-col.is-drag-over, .sp-col.is-drop-ready").forEach((col) => {
      col.classList.remove("is-drag-over", "is-drop-ready");
    });
    if (!taskId || !nextStatus) return;
    await moveTaskStatus(taskId, nextStatus);
  }

  async function onRowAction(event) {
    const btn = event.target.closest("[data-action]");
    const row = event.target.closest(".sp-row");
    if (!row) return;
    const sprintId = Number(row.dataset.sprintId);
    const projectId = Number(row.dataset.projectId);
    const sprint = state.allSprints.find((s) => Number(s.id) === sprintId);
    const action = btn?.dataset.action;

    if (!action || action === "view") {
      await openDetail(sprintId, projectId);
      return;
    }
    if (action === "edit" && sprint) {
      await openForm(sprint);
      return;
    }
    if (action === "more" && sprint) {
      const choice = window.prompt(
        `Aksi untuk “${sprint.name}”:\n1 = Selesaikan\n2 = Hapus\n(kosongkan untuk batal)`,
        ""
      );
      if (choice === "1") {
        await api(`/api/sprints/${sprint.id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "done" }),
        });
        await loadAllSprints();
      } else if (choice === "2") {
        const ok = window.confirm(`Hapus sprint “${sprint.name}”?`);
        if (!ok) return;
        await api(`/api/sprints/${sprint.id}`, { method: "DELETE" });
        await loadAllSprints();
      }
    }
  }

  function bindListEvents() {
    els.statusTabs?.addEventListener("click", (e) => {
      const tab = e.target.closest(".sp-status-tab");
      if (!tab) return;
      state.listTab = tab.dataset.status || "";
      state.statusFilter = "";
      if (els.statusFilter) els.statusFilter.value = "";
      state.page = 1;
      renderListView();
    });

    els.heroStats?.addEventListener("click", (e) => {
      const kpi = e.target.closest("[data-kpi-status]");
      if (!kpi) return;
      state.listTab = kpi.dataset.kpiStatus || "";
      state.statusFilter = "";
      if (els.statusFilter) els.statusFilter.value = "";
      state.page = 1;
      renderListView();
    });

    els.search?.addEventListener("input", () => {
      state.search = els.search.value || "";
      state.page = 1;
      renderTable();
    });

    els.projectFilter?.addEventListener("change", () => {
      state.projectFilter = els.projectFilter.value || "";
      state.page = 1;
      const url = new URL(window.location.href);
      if (state.projectFilter) url.searchParams.set("project_id", state.projectFilter);
      else url.searchParams.delete("project_id");
      window.history.replaceState({}, "", url);
      renderListView();
    });

    els.statusFilter?.addEventListener("change", () => {
      state.statusFilter = els.statusFilter.value || "";
      if (state.statusFilter) state.listTab = state.statusFilter;
      else if (!state.listTab) state.listTab = "";
      state.page = 1;
      renderListView();
    });

    els.tableBody?.addEventListener("click", (e) => {
      onRowAction(e).catch((err) => alert(err.message || "Gagal"));
    });

    els.pager?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-page]");
      if (!btn || btn.disabled) return;
      state.page = Number(btn.dataset.page) || 1;
      renderTable();
    });

    els.btnNew?.addEventListener("click", () => {
      openForm(null, state.projectFilter || null).catch((err) =>
        alert(err.message || "Gagal membuka form")
      );
    });
  }

  function bindDetailEvents() {
    els.btnBackList?.addEventListener("click", backToList);
    els.btnNewDetail?.addEventListener("click", () => {
      openForm(null, state.projectId).catch((err) => alert(err.message || "Gagal membuka form"));
    });
    els.list?.addEventListener("click", (e) => {
      const card = e.target.closest("[data-sprint-id]");
      if (card) selectSprint(card.dataset.sprintId);
    });
    els.detailBody?.addEventListener("click", (e) => {
      onDetailClick(e).catch((err) => alert(err.message || "Gagal"));
    });
    els.detailBody?.addEventListener("change", (e) => {
      onDetailChange(e).catch((err) => alert(err.message || "Gagal"));
    });
    els.detailBody?.addEventListener("dragstart", onBoardDragStart);
    els.detailBody?.addEventListener("dragend", onBoardDragEnd);
    els.detailBody?.addEventListener("dragover", onBoardDragOver);
    els.detailBody?.addEventListener("dragleave", onBoardDragLeave);
    els.detailBody?.addEventListener("drop", (e) => {
      onBoardDrop(e).catch((err) => alert(err.message || "Gagal memindahkan task"));
    });
  }

  function bindFormEvents() {
    els.btnClose?.addEventListener("click", closeForm);
    els.btnCancel?.addEventListener("click", closeForm);
    els.form?.addEventListener("submit", saveSprint);
    els.fieldProject?.addEventListener("change", async () => {
      state.projectId = Number(els.fieldProject.value || 0) || null;
      if (!els.fieldId.value) {
        await loadProjectTasks();
        renderTaskPicker([]);
      }
    });
    els.modal?.addEventListener("click", (e) => {
      if (e.target === els.modal) closeForm();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && els.modal && !els.modal.hidden) closeForm();
    });
  }

  async function boot() {
    const params = new URLSearchParams(window.location.search);
    const projectFromUrl = Number(params.get("project_id") || 0);
    const sprintFromUrl = Number(params.get("sprint_id") || 0);

    setView("list");
    bindListEvents();
    bindDetailEvents();
    bindFormEvents();
    renderListView();

    if (projectFromUrl) {
      state.projectFilter = String(projectFromUrl);
      if (els.projectFilter) els.projectFilter.value = String(projectFromUrl);
    }

    try {
      await loadProjects();
    } catch (err) {
      console.warn("loadProjects", err);
    }

    await loadAllSprints();

    if (sprintFromUrl && projectFromUrl) {
      await openDetail(sprintFromUrl, projectFromUrl);
    } else {
      setView("list");
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    boot().catch((err) => {
      setView("list");
      renderListView();
      if (els.tableBody) {
        els.tableBody.innerHTML = `<div class="sp-table-empty"><strong>Gagal memuat</strong><span>${escapeHtml(err.message || "Error")}</span></div>`;
      }
    });
  });
})();
