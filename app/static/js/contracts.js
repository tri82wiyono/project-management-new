/* Early Warning Kontrak — dedicated page */
let contractsData = null;
let activeTab = "active";

const CONTRACT_STATUS_LABEL = {
  backlog: "Backlog",
  dev: "Dev",
  sit: "SIT",
  uat: "UAT",
  to: "TO",
  izin: "Izin",
  release: "Release",
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateId(iso) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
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

function contractDaysBadge(daysLeft, tab) {
  if (daysLeft == null || Number.isNaN(Number(daysLeft))) {
    return `<span class="contracts-badge ok">—</span>`;
  }
  const n = Number(daysLeft);
  if (tab === "overdue" || n < 0) {
    return `<span class="contracts-badge danger">Lewat ${Math.abs(n)} hari</span>`;
  }
  if (tab === "near" || n <= 30) {
    return `<span class="contracts-badge warn">${n} hari</span>`;
  }
  return `<span class="contracts-badge ok">${n} hari</span>`;
}

function renderContracts(tab = activeTab) {
  const panel = document.getElementById("contracts-panel");
  const manageOnly = document.getElementById("contracts-manage-only");
  const body = document.getElementById("contracts-body");
  const manageBtn = document.getElementById("btn-contract-viewers");
  if (!contractsData) return;

  const canView = Boolean(contractsData.can_view);
  const canManage = Boolean(contractsData.can_manage);

  if (panel) panel.hidden = !canView;
  if (manageOnly) manageOnly.hidden = !(canManage && !canView);
  if (manageBtn) manageBtn.hidden = !(canManage && canView);

  if (!canView) {
    if (body) body.innerHTML = "";
    return;
  }

  const counts = contractsData.counts || {};
  const setCount = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = `(${Number(value || 0)})`;
  };
  setCount("contract-count-active", counts.active);
  setCount("contract-count-near", counts.near);
  setCount("contract-count-overdue", counts.overdue);

  const sub = document.getElementById("contracts-sub");
  if (sub) {
    const nearDays = Number(contractsData.near_days || 30);
    const scope = contractsData.can_view_all
      ? "Seluruh kontrak (Admin)"
      : "Kontrak sesuai checklist akses";
    sub.textContent = `${scope} · Mendekati JTO ≤ ${nearDays} hari`;
  }

  const key = tab === "near" || tab === "overdue" ? tab : "active";
  activeTab = key;
  const rows = Array.isArray(contractsData[key]) ? contractsData[key] : [];
  if (!body) return;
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
            <a href="/projects/${c.id}">${escapeHtml(c.name)}</a>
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
            <div class="contracts-progress">
              <div class="contracts-progress-bar"><span style="width:${pct}%"></span></div>
              <em>${pct}%</em>
            </div>
          </td>
        </tr>`;
    })
    .join("");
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
        <label class="contracts-viewer-item">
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
    await loadContracts();
  } catch (e) {
    if (err) {
      err.hidden = false;
      err.textContent = e.message || "Gagal menyimpan akses.";
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function wireTabs() {
  const tabs = document.querySelectorAll("#contracts-tabs .contracts-tab");
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabs.forEach((b) => {
        b.classList.toggle("is-active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      renderContracts(btn.dataset.contractTab || "active");
    });
  });
}

function wireContractViewerManager() {
  document.getElementById("btn-contract-viewers")?.addEventListener("click", () => {
    openContractViewersModal().catch((e) => console.error(e));
  });
  document
    .getElementById("btn-contract-viewers-manage-only")
    ?.addEventListener("click", () => {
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

function showLoadError(message) {
  const body = document.getElementById("contracts-body");
  const panel = document.getElementById("contracts-panel");
  if (panel) panel.hidden = false;
  if (body) {
    body.innerHTML = `<tr><td colspan="8" class="muted">${escapeHtml(message)}</td></tr>`;
  }
}

async function loadContracts() {
  contractsData = await apiJson("/api/dashboard/contracts");
  renderContracts(activeTab);
}

async function boot() {
  wireTabs();
  wireContractViewerManager();
  try {
    await loadContracts();
  } catch (err) {
    console.error(err);
    showLoadError(err?.message || "Gagal memuat Early Warning Kontrak.");
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
