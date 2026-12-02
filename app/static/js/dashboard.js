/* Dashboard home — KPI, charts, projects, activity, sprints */
const MONTH_ID = ["chart-progress-month", "chart-task-status", "chart-ticket-priority"];

let progressChart = null;
let statusChart = null;
let priorityChart = null;
let homeData = null;

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

async function api(url) {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function fmtNum(n) {
  const v = Number(n || 0);
  return new Intl.NumberFormat("id-ID").format(v);
}

function fmtPct(n) {
  return `${Math.round(Number(n || 0))}%`;
}

function growthHtml(value) {
  const n = Number(value || 0);
  const up = n >= 0;
  const cls = up ? "" : "down";
  const arrow = up ? "▲" : "▼";
  return `<span class="home-kpi-delta ${cls}">${arrow} ${Math.abs(n).toFixed(0)}% from last month</span>`;
}

function setKpi(key, value, growth, suffix = "") {
  const card = document.querySelector(`[data-kpi="${key}"]`);
  if (!card) return;
  const val = card.querySelector(".home-kpi-value");
  const delta = card.querySelector(".home-kpi-delta");
  if (val) val.textContent = `${fmtNum(value)}${suffix}`;
  if (delta) delta.outerHTML = growthHtml(growth);
}

function renderStats(stats = {}) {
  setKpi("projects", stats.total_projects, stats.total_projects_growth);
  setKpi("sprints", stats.active_sprints, stats.active_sprints_growth);
  setKpi("tasks", stats.total_tasks, stats.total_tasks_growth);
  setKpi("tickets", stats.open_tickets, stats.open_tickets_growth);
  setKpi("progress", stats.avg_progress, stats.avg_progress_growth, "%");
  setKpi("team", stats.active_team, stats.active_team_growth);
}

function chartDefaults() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: prefersReducedMotion() ? false : { duration: 420, easing: "easeOutQuart" },
    plugins: { legend: { display: false }, tooltip: { mode: "index", intersect: false } },
  };
}

function renderProgressChart(series = []) {
  const canvas = document.getElementById("chart-progress-month");
  if (!canvas || typeof Chart === "undefined") return;
  const labels = series.map((s) => s.label);
  const values = series.map((s) => Number(s.value || 0));
  if (progressChart) progressChart.destroy();
  progressChart = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          data: values,
          borderColor: "#1F5FD6",
          backgroundColor: "rgba(31,95,214,0.12)",
          fill: true,
          tension: 0.35,
          pointRadius: 3,
          pointBackgroundColor: "#1F5FD6",
          borderWidth: 2.5,
        },
      ],
    },
    options: {
      ...chartDefaults(),
      scales: {
        x: { grid: { display: false }, ticks: { color: "#7a8699", font: { size: 11 } } },
        y: {
          beginAtZero: true,
          max: 100,
          grid: { color: "#eef2f7" },
          ticks: {
            color: "#7a8699",
            font: { size: 11 },
            callback: (v) => `${v}%`,
          },
        },
      },
    },
  });
}

function renderStatusChart(status = {}) {
  const canvas = document.getElementById("chart-task-status");
  if (!canvas || typeof Chart === "undefined") return;
  const total = Number(status.total || 0);
  const parts = [
    { key: "done", label: "Done", value: Number(status.done || 0), color: "#22c55e" },
    { key: "in_progress", label: "In Progress", value: Number(status.in_progress || 0), color: "#3b82f6" },
    { key: "review", label: "Review", value: Number(status.review || 0), color: "#f59e0b" },
    { key: "todo", label: "To Do", value: Number(status.todo || 0), color: "#94a3b8" },
  ];
  document.getElementById("donut-total").textContent = fmtNum(total);
  const legend = document.getElementById("task-status-legend");
  if (legend) {
    legend.innerHTML = parts
      .map((p) => {
        const pct = total ? ((p.value / total) * 100).toFixed(1) : "0.0";
        return `<li><span class="dot" style="background:${p.color}"></span><span>${p.label}</span><strong>${pct}%</strong></li>`;
      })
      .join("");
  }
  if (statusChart) statusChart.destroy();
  statusChart = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: parts.map((p) => p.label),
      datasets: [
        {
          data: parts.map((p) => p.value),
          backgroundColor: parts.map((p) => p.color),
          borderWidth: 0,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      ...chartDefaults(),
      cutout: "72%",
    },
  });
}

function renderPriorityChart(priority = {}) {
  const canvas = document.getElementById("chart-ticket-priority");
  if (!canvas || typeof Chart === "undefined") return;
  const parts = [
    { label: "Kritis", value: Number(priority.critical || 0), color: "#ef4444" },
    { label: "Tinggi", value: Number(priority.high || 0), color: "#f97316" },
    { label: "Sedang", value: Number(priority.medium || 0), color: "#3b82f6" },
    { label: "Rendah", value: Number(priority.low || 0), color: "#22c55e" },
  ];
  if (priorityChart) priorityChart.destroy();
  priorityChart = new Chart(canvas, {
    type: "bar",
    data: {
      labels: parts.map((p) => p.label),
      datasets: [
        {
          data: parts.map((p) => p.value),
          backgroundColor: parts.map((p) => p.color),
          borderRadius: 8,
          maxBarThickness: 34,
        },
      ],
    },
    options: {
      ...chartDefaults(),
      scales: {
        x: { grid: { display: false }, ticks: { color: "#7a8699", font: { size: 11 } } },
        y: {
          beginAtZero: true,
          grid: { color: "#eef2f7" },
          ticks: { precision: 0, color: "#7a8699", font: { size: 11 } },
        },
      },
    },
  });
}

function healthBadge(key, label) {
  return `<span class="home-badge home-badge-${key}">${label}</span>`;
}

function formatDateId(iso) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function relativeTime(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "baru saja";
  if (mins < 60) return `${mins} menit lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return `${days} hari lalu`;
}

function renderProjects(rows = []) {
  const body = document.getElementById("home-projects-body");
  if (!body) return;
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="4" class="muted">Belum ada project aktif.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((p) => {
      const pct = Math.round(Number(p.progress || 0));
      return `
        <tr>
          <td>
            <a class="home-proj-name" href="/projects/${p.id}">${escapeHtml(p.name)}</a>
          </td>
          <td>
            <div class="home-progress">
              <div class="home-progress-bar"><span style="width:${pct}%"></span></div>
              <em>${pct}%</em>
            </div>
          </td>
          <td>${formatDateId(p.due_date)}</td>
          <td>${healthBadge(p.health, p.health_label || p.health)}</td>
        </tr>`;
    })
    .join("");
}

function renderActivity(items = []) {
  const host = document.getElementById("home-activity");
  if (!host) return;
  if (!items.length) {
    host.innerHTML = `<li class="muted">Belum ada aktivitas terbaru.</li>`;
    return;
  }
  host.innerHTML = items
    .map((a) => {
      const target = a.target ? ` <em>${escapeHtml(a.target)}</em>` : "";
      return `
        <li>
          <img src="${escapeAttr(a.actor_avatar)}" alt="" />
          <div>
            <p><strong>${escapeHtml(a.actor_name)}</strong> ${escapeHtml(a.action)}${target}</p>
            <small>${relativeTime(a.created_at)}</small>
          </div>
        </li>`;
    })
    .join("");
}

function renderSprintPanel(tab = "sprints") {
  const host = document.getElementById("home-sprint-list");
  if (!host || !homeData) return;
  const sprints = homeData.sprints || [];
  const deadlines = homeData.deadlines || [];
  document.getElementById("tab-sprint-count").textContent = `(${sprints.length})`;
  document.getElementById("tab-deadline-count").textContent = `(${deadlines.length})`;

  if (tab === "deadlines") {
    if (!deadlines.length) {
      host.innerHTML = `<li class="muted">Tidak ada deadline dalam waktu dekat.</li>`;
      return;
    }
    host.innerHTML = deadlines
      .map((d) => {
        const pct = Math.round(Number(d.progress || 0));
        return `
          <li>
            <div class="home-sprint-top">
              <strong>${escapeHtml(d.title)}</strong>
              <span>${formatDateId(d.due_date)}</span>
            </div>
            <small>${escapeHtml(d.project_name || "")}</small>
            <div class="home-progress slim">
              <div class="home-progress-bar"><span style="width:${pct}%"></span></div>
              <em>${pct}%</em>
            </div>
          </li>`;
      })
      .join("");
    return;
  }

  if (!sprints.length) {
    host.innerHTML = `<li class="muted">Belum ada sprint aktif.</li>`;
    return;
  }
  host.innerHTML = sprints
    .map((s) => {
      const pct = Math.round(Number(s.progress || 0));
      return `
        <li>
          <div class="home-sprint-top">
            <strong>${escapeHtml(s.name)}</strong>
            <span>${formatDateId(s.start_date)} – ${formatDateId(s.end_date)}</span>
          </div>
          <small>${escapeHtml(s.project_name || "")}</small>
          <div class="home-progress slim">
            <div class="home-progress-bar"><span style="width:${pct}%"></span></div>
            <em>${pct}%</em>
          </div>
        </li>`;
    })
    .join("");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("'", "&#39;");
}

function wireTabs() {
  const tabs = document.querySelectorAll("#home-sprint-tabs .home-tab");
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabs.forEach((b) => {
        b.classList.toggle("is-active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      renderSprintPanel(btn.dataset.tab || "sprints");
    });
  });

  const contractTabs = document.querySelectorAll("#home-contract-tabs .home-contract-tab");
  contractTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      contractTabs.forEach((b) => {
        b.classList.toggle("is-active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      renderContracts(btn.dataset.contractTab || "active");
    });
  });
}

const CONTRACT_STATUS_LABEL = {
  backlog: "Backlog",
  dev: "Dev",
  sit: "SIT",
  uat: "UAT",
  to: "TO",
  izin: "Izin",
  release: "Release",
};

function contractDaysBadge(daysLeft, tab) {
  if (daysLeft == null || Number.isNaN(Number(daysLeft))) {
    return `<span class="home-contract-badge ok">—</span>`;
  }
  const n = Number(daysLeft);
  if (tab === "overdue" || n < 0) {
    return `<span class="home-contract-badge danger">Lewat ${Math.abs(n)} hari</span>`;
  }
  if (tab === "near" || n <= 30) {
    return `<span class="home-contract-badge warn">${n} hari</span>`;
  }
  return `<span class="home-contract-badge ok">${n} hari</span>`;
}

function renderContracts(tab = "active") {
  const section = document.getElementById("home-contracts");
  const body = document.getElementById("home-contracts-body");
  const manageBtn = document.getElementById("btn-contract-viewers");
  const tabs = document.getElementById("home-contract-tabs");
  const tableWrap = section?.querySelector(".home-table-wrap");
  if (!body || !homeData) return;
  const contracts = homeData.contracts || {};
  const canView = Boolean(contracts.can_view);
  const canManage = Boolean(contracts.can_manage);
  let manageOnly = document.getElementById("home-contracts-manage-only");
  if (!manageOnly && section?.parentElement) {
    manageOnly = document.createElement("section");
    manageOnly.id = "home-contracts-manage-only";
    manageOnly.className = "home-contracts-manage-only";
    manageOnly.hidden = true;
    manageOnly.innerHTML = `
      <article class="home-panel home-contracts-manage-panel">
        <div class="home-panel-head">
          <div>
            <h2>Akses Early Warning Kontrak</h2>
            <p class="home-contracts-sub">Kartu Early Warning hanya tampil untuk user yang dicentang.</p>
          </div>
          <button type="button" class="home-link" id="btn-contract-viewers-manage-only">Kelola akses</button>
        </div>
      </article>`;
    section.parentElement.insertBefore(manageOnly, section);
    manageOnly
      .querySelector("#btn-contract-viewers-manage-only")
      ?.addEventListener("click", () => openContractViewersModal());
  }

  // Full Early Warning card: checklist viewers (+ Admin) only.
  if (section) section.hidden = !canView;
  if (manageBtn) manageBtn.hidden = !(canManage && canView);
  if (manageOnly) manageOnly.hidden = !(canManage && !canView);
  if (tabs) tabs.hidden = !canView;
  if (tableWrap) tableWrap.hidden = !canView;
  if (!canView) return;

  const counts = contracts.counts || {};
  const setCount = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = `(${Number(value || 0)})`;
  };
  setCount("contract-count-active", counts.active);
  setCount("contract-count-near", counts.near);
  setCount("contract-count-overdue", counts.overdue);

  const sub = document.getElementById("home-contracts-sub");
  if (sub) {
    const nearDays = Number(contracts.near_days || 30);
    const scope = contracts.can_view_all
      ? "Seluruh kontrak (Admin)"
      : "Kontrak sesuai checklist akses";
    sub.textContent = `${scope} · Mendekati JTO ≤ ${nearDays} hari`;
  }

  const key = tab === "near" || tab === "overdue" ? tab : "active";
  const rows = Array.isArray(contracts[key]) ? contracts[key] : [];
  if (!rows.length) {
    const empty =
      key === "near"
        ? "Tidak ada kontrak yang mendekati jatuh tempo."
        : key === "overdue"
          ? "Tidak ada kontrak yang jatuh tempo."
          : "Tidak ada kontrak yang sedang berjalan.";
    body.innerHTML = `<tr><td colspan="8" class="muted">${empty}</td></tr>`;
    return;
  }

  body.innerHTML = rows
    .map((c) => {
      const pct = Math.round(Number(c.progress || 0));
      const status = CONTRACT_STATUS_LABEL[c.status] || c.status || "—";
      const bidang = c.owner_bidang_name
        ? `<small>${escapeHtml(c.owner_bidang_name)}</small>`
        : "";
      return `
        <tr>
          <td>
            <a class="home-proj-name" href="/projects/${c.id}">${escapeHtml(c.name)}</a>
            <small>Contract</small>
          </td>
          <td>
            <strong style="font-weight:650">${escapeHtml(c.owner_division_name || "—")}</strong>
            ${bidang}
          </td>
          <td>${escapeHtml(c.pic || "—")}</td>
          <td>${formatDateId(c.start_date)}</td>
          <td>${formatDateId(c.end_date)}</td>
          <td>${contractDaysBadge(c.days_left, key)}</td>
          <td>${escapeHtml(status)}</td>
          <td>
            <div class="home-progress">
              <div class="home-progress-bar"><span style="width:${pct}%"></span></div>
              <em>${pct}%</em>
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

async function apiJson(url, options = {}) {
  const { headers, ...rest } = options;
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(headers || {}) },
    ...rest,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
          : `HTTP ${res.status}`
    );
  }
  return data;
}

function closeContractViewersModal() {
  const modal = document.getElementById("contract-viewers-modal");
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove("modal-open");
}

async function loadContractViewerEditor(divisionId) {
  const host = document.getElementById("contract-viewer-candidates");
  const err = document.getElementById("contract-viewers-error");
  if (err) {
    err.hidden = true;
    err.textContent = "";
  }
  if (!host || !divisionId) {
    if (host) host.innerHTML = `<p class="muted">Pilih divisi terlebih dahulu.</p>`;
    return;
  }
  host.innerHTML = `<p class="muted">Memuat user divisi…</p>`;
  try {
    const data = await apiJson(
      `/api/dashboard/contracts/viewers?division_id=${encodeURIComponent(divisionId)}`
    );
    const selected = new Set((data.viewers || []).map((u) => Number(u.id)));
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    if (!candidates.length) {
      host.innerHTML = `<p class="muted">Tidak ada user aktif di divisi ini.</p>`;
      return;
    }
    host.innerHTML = candidates
      .map((u) => {
        const checked = selected.has(Number(u.id)) ? "checked" : "";
        const labels = Array.isArray(u.labels) ? u.labels.filter(Boolean) : [];
        const labelText = labels.length
          ? ` · ${labels.map((l) => escapeHtml(l)).join(", ")}`
          : "";
        return `
        <label class="home-contract-viewer-item">
          <input type="checkbox" value="${u.id}" ${checked} />
          <span>
            <strong>${escapeHtml(u.name)}</strong>
            <small>${escapeHtml(u.email || "")}${u.role ? ` · ${escapeHtml(u.role)}` : ""}${labelText}</small>
          </span>
        </label>`;
      })
      .join("");
  } catch (e) {
    host.innerHTML = `<p class="muted">${escapeHtml(e.message || "Gagal memuat user divisi.")}</p>`;
  }
}

async function openContractViewersModal() {
  const modal = document.getElementById("contract-viewers-modal");
  const select = document.getElementById("contract-viewer-division");
  if (!modal || !select) return;
  modal.hidden = false;
  document.body.classList.add("modal-open");

  // Prefer workspace division if set; otherwise first available.
  let divisions = [];
  try {
    const stored = localStorage.getItem("pm_workspace_division_id");
    const qs = stored ? `?division_id=${encodeURIComponent(stored)}` : "";
    const ws = await apiJson(`/api/dashboard/workspace${qs}`);
    divisions = Array.isArray(ws.divisions) ? ws.divisions : [];
  } catch (_) {
    divisions = [];
  }
  if (!divisions.length) {
    select.innerHTML = `<option value="">Tidak ada divisi</option>`;
    document.getElementById("contract-viewer-candidates").innerHTML =
      `<p class="muted">Tidak ada divisi yang bisa dikelola.</p>`;
    return;
  }
  const preferred =
    Number(localStorage.getItem("pm_workspace_division_id") || 0) ||
    Number(divisions[0].id);
  select.innerHTML = divisions
    .map(
      (d) =>
        `<option value="${d.id}"${Number(d.id) === preferred ? " selected" : ""}>${escapeHtml(
          d.name
        )}</option>`
    )
    .join("");
  await loadContractViewerEditor(select.value);
}

async function saveContractViewers() {
  const select = document.getElementById("contract-viewer-division");
  const host = document.getElementById("contract-viewer-candidates");
  const err = document.getElementById("contract-viewers-error");
  const btn = document.getElementById("btn-save-contract-viewers");
  if (!select?.value || !host) return;
  const userIds = [...host.querySelectorAll('input[type="checkbox"]:checked')].map((el) =>
    Number(el.value)
  );
  if (btn) btn.disabled = true;
  try {
    await apiJson(`/api/dashboard/contracts/viewers?division_id=${encodeURIComponent(select.value)}`, {
      method: "PUT",
      body: JSON.stringify({ user_ids: userIds }),
    });
    closeContractViewersModal();
    await loadDashboard();
  } catch (e) {
    if (err) {
      err.hidden = false;
      err.textContent = e.message || "Gagal menyimpan akses.";
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function wireContractViewerManager() {
  document.getElementById("btn-contract-viewers")?.addEventListener("click", () => {
    openContractViewersModal().catch((e) => console.error(e));
  });
  document.getElementById("btn-close-contract-viewers")?.addEventListener("click", closeContractViewersModal);
  document.getElementById("btn-cancel-contract-viewers")?.addEventListener("click", closeContractViewersModal);
  document.getElementById("btn-save-contract-viewers")?.addEventListener("click", () => {
    saveContractViewers().catch((e) => console.error(e));
  });
  document.getElementById("contract-viewer-division")?.addEventListener("change", (e) => {
    loadContractViewerEditor(e.target.value).catch((err) => console.error(err));
  });
  document.getElementById("contract-viewers-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "contract-viewers-modal") closeContractViewersModal();
  });
}

function runWhenIdle(fn) {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => fn(), { timeout: 600 });
  } else {
    setTimeout(fn, 40);
  }
}

function renderCharts() {
  if (!homeData) return;
  if (typeof Chart === "undefined") return false;
  renderProgressChart(homeData.progress_monthly || []);
  renderStatusChart(homeData.task_status || {});
  renderPriorityChart(homeData.ticket_priority || {});
  return true;
}

function scheduleCharts() {
  if (renderCharts()) {
    document.getElementById("dashboard")?.classList.add("dash-ready");
    return;
  }
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (renderCharts() || tries >= 40) {
      clearInterval(timer);
      document.getElementById("dashboard")?.classList.add("dash-ready");
    }
  }, 150);
}

function showLoadError(message) {
  const body = document.getElementById("home-projects-body");
  if (body) {
    body.innerHTML = `<tr><td colspan="4" class="muted">${escapeHtml(message)}</td></tr>`;
  }
  const activity = document.getElementById("home-activity");
  if (activity) activity.innerHTML = `<li class="muted">${escapeHtml(message)}</li>`;
  const sprints = document.getElementById("home-sprint-list");
  if (sprints) sprints.innerHTML = `<li class="muted">${escapeHtml(message)}</li>`;
  const contracts = document.getElementById("home-contracts-body");
  if (contracts) {
    contracts.innerHTML = `<tr><td colspan="8" class="muted">${escapeHtml(message)}</td></tr>`;
  }
}

function workspaceDivisionQuery() {
  try {
    const raw = localStorage.getItem("pm_workspace_division_id");
    if (raw == null || raw === "") return "";
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return "";
    return `?division_id=${encodeURIComponent(n)}`;
  } catch (_) {
    return "";
  }
}

async function loadDashboard() {
  const data = await api(`/api/dashboard/summary${workspaceDivisionQuery()}`);
  homeData = data.home || null;
  if (!homeData || !homeData.stats) {
    throw new Error("Payload dashboard tidak lengkap. Restart aplikasi lalu hard-refresh.");
  }
  renderStats(homeData.stats || {});
  renderProjects(homeData.projects || []);
  renderActivity(homeData.activity || []);
  renderSprintPanel("sprints");
  const activeContractTab =
    document.querySelector("#home-contract-tabs .home-contract-tab.is-active")?.dataset
      ?.contractTab || "active";
  renderContracts(activeContractTab);
  runWhenIdle(scheduleCharts);
}

async function boot() {
  wireTabs();
  wireContractViewerManager();
  try {
    await loadDashboard();
  } catch (err) {
    console.error(err);
    showLoadError(err?.message || "Gagal memuat dashboard. Pastikan API berjalan.");
  }
  window.addEventListener("pm:workspace-change", async () => {
    try {
      await loadDashboard();
    } catch (err) {
      console.error(err);
      showLoadError(err?.message || "Gagal memuat dashboard untuk divisi terpilih.");
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

void MONTH_ID;
