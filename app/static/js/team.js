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

  const state = {
    members: [],
    query: "",
  };

  const els = {
    grid: document.getElementById("team-grid"),
    status: document.getElementById("team-status"),
    search: document.getElementById("team-search"),
    kpiMembers: document.getElementById("team-kpi-members"),
    kpiProjects: document.getElementById("team-kpi-projects"),
    kpiSavings: document.getElementById("team-kpi-savings"),
  };

  function escapeHtml(text) {
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function initials(name) {
    const parts = String(name || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
  }

  function formatRp(value) {
    const n = Number(value) || 0;
    return `Rp ${n.toLocaleString("id-ID")}`;
  }

  function isPlaceholderAvatar(url) {
    const avatarUrl = String(url || "").trim().toLowerCase();
    return (
      !avatarUrl ||
      avatarUrl.includes("dicebear.com") ||
      avatarUrl.startsWith("data:image/svg")
    );
  }

  function filteredMembers() {
    const q = state.query.trim().toLowerCase();
    if (!q) return state.members;
    return state.members.filter((m) => {
      const hay = `${m.name || ""} ${m.jabatan || ""} ${m.bidang_name || ""} ${m.email || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function renderKpis(roster) {
    if (els.kpiMembers) els.kpiMembers.textContent = String(roster.total_members || 0);
    if (els.kpiProjects) els.kpiProjects.textContent = String(roster.total_projects || 0);
    if (els.kpiSavings) els.kpiSavings.textContent = formatRp(roster.total_savings || 0);
  }

  function renderGrid() {
    if (!els.grid) return;
    const members = filteredMembers();
    if (!members.length) {
      els.grid.innerHTML = `<div class="team-empty">${
        state.query ? "Tidak ada PIC yang cocok dengan pencarian." : "Belum ada PIC dengan project/task."
      }</div>`;
      return;
    }

    els.grid.innerHTML = members
      .map((m, idx) => {
        const avatarUrl = String(m.avatar_url || "").trim();
        const avatarHtml = isPlaceholderAvatar(avatarUrl)
          ? `<span class="team-avatar-fallback" aria-hidden="true">${escapeHtml(initials(m.name))}</span>`
          : `<img class="team-avatar" src="${escapeHtml(avatarUrl)}" alt="" />`;
        const savings = Number(m.savings_total) || 0;
        return `
        <article class="team-card" data-tone="${idx % 6}">
          <div class="team-card-head">
            ${avatarHtml}
            <div class="team-card-identity">
              <strong title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</strong>
              <span>${escapeHtml(m.jabatan || m.role || "Member")}</span>
              ${m.bidang_name ? `<small>${escapeHtml(m.bidang_name)}</small>` : ""}
            </div>
          </div>
          <div class="team-status-row" aria-label="Status task">
            <div class="team-status-chip is-todo"><span>To Do</span><strong>${m.todo || 0}</strong></div>
            <div class="team-status-chip is-progress"><span>Progress</span><strong>${m.in_progress || 0}</strong></div>
            <div class="team-status-chip is-review"><span>Review</span><strong>${m.review || 0}</strong></div>
            <div class="team-status-chip is-done"><span>Done</span><strong>${m.done || 0}</strong></div>
          </div>
          <div class="team-card-foot">
            <div class="team-meta">
              <span>Project dikerjakan</span>
              <strong>${m.project_count || 0} project</strong>
            </div>
            <div class="team-savings${savings <= 0 ? " is-zero" : ""}">
              <span>Penghematan</span>
              <strong title="Anggaran ${formatRp(m.budget_total)} − Negosiasi ${formatRp(m.negotiation_total)}">${formatRp(savings)}</strong>
            </div>
          </div>
        </article>`;
      })
      .join("");
  }

  async function boot() {
    try {
      const roster = await api("/api/team/roster");
      state.members = Array.isArray(roster.members) ? roster.members : [];
      renderKpis(roster);
      renderGrid();
      if (els.status) els.status.hidden = true;
    } catch (err) {
      if (els.grid) {
        els.grid.innerHTML = `<div class="team-empty">Gagal memuat team: ${escapeHtml(err.message)}</div>`;
      }
      if (els.status) {
        els.status.hidden = false;
        els.status.textContent = err.message || "Gagal memuat data team.";
      }
    }
  }

  let searchTimer;
  els.search?.addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = e.target.value || "";
      renderGrid();
    }, 160);
  });

  boot();
})();
