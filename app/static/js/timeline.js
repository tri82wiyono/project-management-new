(() => {
  const $ = (id) => document.getElementById(id);

  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

  const state = {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    projectId: "",
    status: "",
    pic: "",
    view: "roadmap",
    data: null,
  };

  const els = {
    project: $("tl-project-filter"),
    status: $("tl-status-filter"),
    pic: $("tl-pic-filter"),
    dateRange: $("tl-date-range"),
    rangeChip: $("tl-range-chip"),
    host: $("tl-view-host"),
    title: $("tl-view-title"),
    meta: $("tl-view-meta"),
    summary: $("tl-summary"),
    milestones: $("tl-milestones"),
    activity: $("tl-activity"),
    tabs: document.querySelectorAll(".tl-tab"),
  };

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function escapeAttr(value) {
    return escapeHtml(value).replaceAll("'", "&#39;");
  }

  function parseDate(value) {
    const [y, m, d] = String(value).split("-").map(Number);
    return new Date(y, m - 1, d || 1);
  }

  function fmtShort(dateValue) {
    const d = parseDate(dateValue);
    return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  }

  function fmtChip(dateValue) {
    const d = parseDate(dateValue);
    return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  }

  function daysBetween(a, b) {
    return Math.round((b - a) / 86400000);
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function picAvatar(name) {
    const seed = encodeURIComponent((name || "PIC").trim() || "PIC");
    return `https://api.dicebear.com/7.x/initials/svg?seed=${seed}&backgroundColor=1f5fd6`;
  }

  function filteredProjects() {
    const rows = state.data?.projects || [];
    return rows.filter((p) => {
      if (state.status && p.health !== state.status) return false;
      if (state.pic && p.pic !== state.pic) return false;
      return true;
    });
  }

  function roadmapMonths(rangeStart, rangeEnd) {
    // Prefer last 6 months of the visible range (mockup style)
    const end = new Date(rangeEnd.getFullYear(), rangeEnd.getMonth(), 1);
    const months = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(end.getFullYear(), end.getMonth() - i, 1);
      months.push({
        year: d.getFullYear(),
        monthIndex: d.getMonth(),
        label: MONTH_SHORT[d.getMonth()],
        start: d,
        end: new Date(d.getFullYear(), d.getMonth() + 1, 0),
      });
    }
    // If range is shorter, still show those 6 labels relative to range end
    void rangeStart;
    return months;
  }

  function barTone(health) {
    return health || "on_track";
  }

  function renderFilters(data) {
    const currentProject = state.projectId;
    els.project.innerHTML =
      `<option value="">Semua Project</option>` +
      (data.project_options || [])
        .map(
          (item) =>
            `<option value="${item.id}" ${String(item.id) === String(currentProject) ? "selected" : ""}>${escapeHtml(
              item.name
            )}</option>`
        )
        .join("");

    const pics = data.pic_options || [];
    els.pic.innerHTML =
      `<option value="">Semua Tim</option>` +
      pics
        .map(
          (name) =>
            `<option value="${escapeAttr(name)}" ${state.pic === name ? "selected" : ""}>${escapeHtml(name)}</option>`
        )
        .join("");

    if (els.status) els.status.value = state.status || "";

    const startLabel = fmtChip(data.range_start);
    const endLabel = fmtChip(data.range_end);
    if (els.dateRange) els.dateRange.value = `${startLabel} - ${endLabel}`;
    if (els.rangeChip) els.rangeChip.textContent = `${startLabel} – ${endLabel}`;
  }

  function renderRoadmap(projects, data) {
    const rangeStart = parseDate(data.range_start);
    const rangeEnd = parseDate(data.range_end);
    const months = roadmapMonths(rangeStart, rangeEnd);
    const windowStart = months[0].start;
    const windowEnd = months[months.length - 1].end;
    const totalDays = Math.max(daysBetween(windowStart, windowEnd), 1);

    if (!projects.length) {
      els.host.innerHTML = `<div class="tl-empty">Belum ada project pada filter ini.</div>`;
      return;
    }

    const headMonths = months
      .map((m) => `<th class="tl-mth">${escapeHtml(m.label)}</th>`)
      .join("");

    const rows = projects
      .map((p) => {
        const start = parseDate(p.start_date);
        const end = parseDate(p.end_date);
        const left = clamp((daysBetween(windowStart, start) / totalDays) * 100, 0, 100);
        const right = clamp((daysBetween(windowStart, end) / totalDays) * 100, 0, 100);
        const width = Math.max(right - left, 4);
        const progress = clamp(Number(p.progress || 0), 0, 100);
        const tone = barTone(p.health);
        const milestone = (p.modules || []).find((m) => m.status !== "done") || (p.modules || [])[0];
        let msHtml = "";
        if (milestone) {
          const mDate = parseDate(milestone.date);
          if (mDate >= windowStart && mDate <= windowEnd) {
            const mLeft = clamp((daysBetween(windowStart, mDate) / totalDays) * 100, 0, 100);
            msHtml = `
              <div class="tl-ms ${tone}" style="left:${mLeft}%">
                <div class="tl-ms-diamond"></div>
                <span>${escapeHtml(milestone.title.slice(0, 22))}${milestone.title.length > 22 ? "…" : ""} ${fmtShort(milestone.date).replace(/ \d{4}$/, "")}</span>
              </div>`;
          }
        }

        return `
          <tr>
            <td>
              <a class="tl-proj-name" href="/projects/${p.id}" title="${escapeAttr(p.name)}">${escapeHtml(p.name)}</a>
            </td>
            <td>
              <div class="tl-pic">
                <img src="${escapeAttr(picAvatar(p.pic))}" alt="" />
                <span>
                  <strong title="${escapeAttr(p.pic)}">${escapeHtml(p.pic || "—")}</strong>
                  <small>${escapeHtml(p.team || "IT Division")}</small>
                </span>
              </div>
            </td>
            <td>
              <span class="tl-status ${tone}"><i></i>${escapeHtml(p.health_label || p.status_label)}</span>
            </td>
            <td class="tl-track-cell" colspan="6">
              <div class="tl-bar-wrap">
                <div class="tl-bar-track"></div>
                <div class="tl-bar ${tone}" style="left:${left}%;width:${width}%">${Math.round(progress)}%</div>
                ${msHtml}
              </div>
            </td>
          </tr>`;
      })
      .join("");

    els.host.innerHTML = `
      <table class="tl-roadmap">
        <thead>
          <tr>
            <th>Project</th>
            <th>PIC / Tim</th>
            <th>Status</th>
            ${headMonths}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  function renderGantt(projects, data) {
    const rangeStart = parseDate(data.range_start);
    const rangeEnd = parseDate(data.range_end);
    const months = roadmapMonths(rangeStart, rangeEnd);
    const windowStart = months[0].start;
    const windowEnd = months[months.length - 1].end;
    const totalDays = Math.max(daysBetween(windowStart, windowEnd), 1);

    if (!projects.length) {
      els.host.innerHTML = `<div class="tl-empty">Belum ada project pada filter ini.</div>`;
      return;
    }

    const monthHead = months.map((m) => `<div class="tl-month">${escapeHtml(m.label)}</div>`).join("");
    const rows = projects
      .map((p) => {
        const start = parseDate(p.start_date);
        const end = parseDate(p.end_date);
        const left = clamp((daysBetween(windowStart, start) / totalDays) * 100, 0, 100);
        const right = clamp((daysBetween(windowStart, end) / totalDays) * 100, 0, 100);
        const width = Math.max(right - left, 4);
        const progress = clamp(Number(p.progress || 0), 0, 100);
        const tone = barTone(p.health);
        return `
          <div class="tl-gantt-row">
            <div class="tl-project-label">
              <strong title="${escapeAttr(p.name)}">${escapeHtml(p.name)}</strong>
              <span>${escapeHtml(p.health_label)} · ${Math.round(progress)}%</span>
            </div>
            <div class="tl-track">
              <div class="tl-bar ${tone}" style="left:${left}%;width:${width}%">${Math.round(progress)}%</div>
            </div>
          </div>`;
      })
      .join("");

    els.host.innerHTML = `
      <div class="tl-gantt">
        <div class="tl-gantt-head">
          <div class="tl-axis-label">Project</div>
          <div class="tl-months" style="grid-template-columns:repeat(6,minmax(0,1fr))">${monthHead}</div>
        </div>
        ${rows}
        <p class="tl-hint">Bar = jadwal project (Start → Target). Warna mengikuti status kesehatan timeline.</p>
      </div>`;
  }

  function renderMilestoneView(projects) {
    const items = [];
    for (const p of projects) {
      for (const m of p.modules || []) {
        items.push({
          ...m,
          project_name: p.name,
          project_id: p.id,
          health: p.health,
        });
      }
    }
    items.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (!items.length) {
      els.host.innerHTML = `<div class="tl-empty">Belum ada milestone/modul dengan tanggal.</div>`;
      return;
    }
    els.host.innerHTML = `
      <div class="tl-ms-view">
        ${items
          .slice(0, 40)
          .map(
            (m) => `
          <a class="tl-ms-item" href="/projects/${m.project_id}">
            <div class="tl-ms-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M7 20V5l9 4.5L7 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
            </div>
            <div class="tl-ms-copy">
              <strong>${escapeHtml(m.title)}</strong>
              <span>${escapeHtml(m.project_name)} · ${escapeHtml(m.status_label || m.status || "")}</span>
            </div>
            <div class="tl-ms-date">${fmtShort(m.date)}</div>
          </a>`
          )
          .join("")}
      </div>`;
  }

  function renderSummary(summary, projects) {
    const total = summary?.total_timeline ?? projects.length;
    const doneMs = summary?.milestones_done ?? 0;
    const onTrack = summary?.on_track ?? projects.filter((p) => p.health === "on_track").length;
    const review = summary?.need_review ?? projects.filter((p) => p.health === "review" || p.health === "delayed").length;

    els.summary.innerHTML = `
      <div class="tl-sum">
        <div class="tl-sum-ico blue" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></div>
        <div><span>Total Timeline</span><strong>${total}</strong></div>
      </div>
      <div class="tl-sum">
        <div class="tl-sum-ico green" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M7 20V5l9 4.5L7 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></div>
        <div><span>Milestone Selesai</span><strong>${doneMs}</strong></div>
      </div>
      <div class="tl-sum">
        <div class="tl-sum-ico green" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="m7.5 12.2 2.6 2.6 6-6.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
        <div><span>On Track</span><strong>${onTrack}</strong></div>
      </div>
      <div class="tl-sum">
        <div class="tl-sum-ico orange" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 8v5M12 16.5h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.8"/></svg></div>
        <div><span>Butuh Review</span><strong>${review}</strong></div>
      </div>`;
  }

  function renderUpcomingMilestones(data, projects) {
    const upcoming = data.upcoming || [];
    if (!upcoming.length) {
      // fallback from modules
      const items = [];
      for (const p of projects) {
        for (const m of p.modules || []) {
          if (m.status === "done") continue;
          items.push({ title: m.title, project_name: p.name, due_date: m.date });
        }
      }
      items.sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
      if (!items.length) {
        els.milestones.innerHTML = `<div class="tl-empty">Tidak ada milestone mendatang.</div>`;
        return;
      }
      els.milestones.innerHTML = items
        .slice(0, 5)
        .map(
          (m) => `
        <div class="tl-up-item">
          <div class="tl-up-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M7 20V5l9 4.5L7 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></div>
          <div class="tl-up-copy">
            <strong>${escapeHtml(m.title)} <em>${fmtShort(m.due_date)}</em></strong>
            <span>${escapeHtml(m.project_name || "")}</span>
          </div>
        </div>`
        )
        .join("");
      return;
    }

    els.milestones.innerHTML = upcoming
      .slice(0, 5)
      .map(
        (m) => `
      <div class="tl-up-item">
        <div class="tl-up-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M7 20V5l9 4.5L7 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></div>
        <div class="tl-up-copy">
          <strong>${escapeHtml(m.title)} <em>${fmtShort(m.due_date)}</em></strong>
          <span>${escapeHtml(m.project_name || "")}</span>
        </div>
      </div>`
      )
      .join("");
  }

  function renderActivity(projects) {
    const items = projects.slice(0, 5).map((p, idx) => {
      const kinds = ["done", "update", "flag"];
      const kind = kinds[idx % kinds.length];
      const messages = {
        done: `Milestone pada <em>${escapeHtml(p.name)}</em> selesai`,
        update: `Update progres <em>${escapeHtml(p.name)}</em> ke ${Math.round(p.progress || 0)}%`,
        flag: `Milestone baru ditambahkan di <em>${escapeHtml(p.name)}</em>`,
      };
      return { kind, message: messages[kind], who: p.pic || "Sistem", when: fmtShort(p.end_date) };
    });

    if (!items.length) {
      els.activity.innerHTML = `<div class="tl-empty">Belum ada aktivitas.</div>`;
      return;
    }

    const icons = {
      done: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="m7.5 12.2 2.6 2.6 6-6.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
      update: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M5 15.5 14.5 6l3.5 3.5L8.5 19H5v-3.5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
      flag: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M7 20V5l9 4.5L7 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    };

    els.activity.innerHTML = items
      .map(
        (a) => `
      <div class="tl-act-item">
        <div class="tl-act-ico ${a.kind}" aria-hidden="true">${icons[a.kind]}</div>
        <div class="tl-act-copy">
          <strong>${a.message}</strong>
          <span>${escapeHtml(a.who)} · ${escapeHtml(a.when)}</span>
        </div>
      </div>`
      )
      .join("");
  }

  function setView(view) {
    state.view = view;
    els.tabs.forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    const titles = {
      roadmap: "Roadmap Project",
      gantt: "Gantt Schedule",
      milestone: "Daftar Milestone",
    };
    if (els.title) els.title.textContent = titles[view] || "Timeline";
    renderMain();
  }

  function renderMain() {
    if (!state.data) return;
    const projects = filteredProjects();
    if (els.meta) els.meta.textContent = `${projects.length} project`;
    if (state.view === "gantt") renderGantt(projects, state.data);
    else if (state.view === "milestone") renderMilestoneView(projects);
    else renderRoadmap(projects, state.data);
    renderSummary(state.data.summary || {}, projects);
    renderUpcomingMilestones(state.data, projects);
    renderActivity(projects);
  }

  async function loadTimeline() {
    const params = new URLSearchParams({
      year: String(state.year),
      month: String(state.month),
    });
    if (state.projectId) params.set("project_id", state.projectId);

    const res = await fetch(`/api/timeline?${params.toString()}`, { credentials: "same-origin" });
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!res.ok) throw new Error("Gagal memuat timeline");
    const data = await res.json();
    state.data = data;
    state.year = data.year;
    state.month = data.month;
    renderFilters(data);
    renderMain();
  }

  function wireEvents() {
    els.project?.addEventListener("change", (e) => {
      state.projectId = e.target.value;
      loadTimeline().catch((err) => {
        els.host.innerHTML = `<div class="tl-empty">${escapeHtml(err.message)}</div>`;
      });
    });
    els.status?.addEventListener("change", (e) => {
      state.status = e.target.value;
      renderMain();
    });
    els.pic?.addEventListener("change", (e) => {
      state.pic = e.target.value;
      renderMain();
    });
    els.tabs.forEach((btn) => {
      btn.addEventListener("click", () => setView(btn.dataset.view || "roadmap"));
    });
  }

  wireEvents();
  loadTimeline().catch((err) => {
    if (els.host) els.host.innerHTML = `<div class="tl-empty">${escapeHtml(err.message)}</div>`;
  });
})();
