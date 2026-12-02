(() => {
  const $ = (id) => document.getElementById(id);

  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

  const DAY_PX = 18;

  const state = {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    projectId: "",
    status: "",
    pic: "",
    view: "gantt",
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

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    const out = new Date(d);
    out.setDate(out.getDate() + n);
    return out;
  }

  function daysBetween(a, b) {
    return Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function mondayOf(d) {
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    return addDays(startOfDay(d), diff);
  }

  function sundayOf(d) {
    return addDays(mondayOf(d), 6);
  }

  function isoWeekNumber(d) {
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    return Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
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

  function barTone(health) {
    return health || "on_track";
  }

  function buildGanttScale(rangeStart, rangeEnd) {
    const windowStart = mondayOf(rangeStart);
    const windowEnd = sundayOf(rangeEnd);
    const totalDays = Math.max(daysBetween(windowStart, windowEnd) + 1, 7);

    const years = [];
    const months = [];
    const weeks = [];

    let yCursor = windowStart;
    while (yCursor <= windowEnd) {
      const year = yCursor.getFullYear();
      const yearEnd = new Date(year, 11, 31);
      const segEnd = yearEnd < windowEnd ? yearEnd : windowEnd;
      years.push({
        label: String(year),
        days: daysBetween(yCursor, segEnd) + 1,
      });
      yCursor = addDays(segEnd, 1);
    }

    let mCursor = windowStart;
    while (mCursor <= windowEnd) {
      const monthEnd = new Date(mCursor.getFullYear(), mCursor.getMonth() + 1, 0);
      const segEnd = monthEnd < windowEnd ? monthEnd : windowEnd;
      months.push({
        label: MONTH_SHORT[mCursor.getMonth()],
        title: `${MONTH_SHORT[mCursor.getMonth()]} ${mCursor.getFullYear()}`,
        days: daysBetween(mCursor, segEnd) + 1,
      });
      mCursor = addDays(segEnd, 1);
    }

    let wCursor = windowStart;
    while (wCursor <= windowEnd) {
      const weekEnd = addDays(wCursor, 6);
      const segEnd = weekEnd < windowEnd ? weekEnd : windowEnd;
      const days = daysBetween(wCursor, segEnd) + 1;
      weeks.push({
        label: `W${isoWeekNumber(wCursor)}`,
        title: `${fmtShort(wCursor.toISOString().slice(0, 10))} – ${fmtShort(segEnd.toISOString().slice(0, 10))}`,
        days,
        start: wCursor,
      });
      wCursor = addDays(segEnd, 1);
    }

    return { windowStart, windowEnd, totalDays, years, months, weeks };
  }

  function scaleCells(items, className) {
    return items
      .map(
        (item) =>
          `<div class="${className}" style="flex:0 0 ${item.days * DAY_PX}px" title="${escapeAttr(
            item.title || item.label
          )}"><span>${escapeHtml(item.label)}</span></div>`
      )
      .join("");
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

  function toYmd(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function renderGantt(projects, data) {
    if (!projects.length) {
      els.host.innerHTML = `<div class="tl-empty">Belum ada project pada filter ini.</div>`;
      return;
    }

    const rangeStart = parseDate(data.range_start);
    const rangeEnd = parseDate(data.range_end);
    const scale = buildGanttScale(rangeStart, rangeEnd);
    const { windowStart, windowEnd, totalDays, years, months, weeks } = scale;
    const canvasWidth = totalDays * DAY_PX;
    const today = data.today ? parseDate(data.today) : startOfDay(new Date());
    const showToday = today >= windowStart && today <= windowEnd;
    const todayLeft = showToday ? daysBetween(windowStart, today) * DAY_PX + DAY_PX / 2 : 0;

    // Enrich week titles with local date strings (avoid UTC shift).
    weeks.forEach((w) => {
      const end = addDays(w.start, w.days - 1);
      w.title = `${fmtShort(toYmd(w.start))} – ${fmtShort(toYmd(end))}`;
    });

    const weekGuides = weeks
      .map(
        (w, idx) =>
          `<i class="tl-gantt-guide${idx % 2 ? " is-alt" : ""}" style="flex:0 0 ${w.days * DAY_PX}px" aria-hidden="true"></i>`
      )
      .join("");

    const labelRows = projects
      .map((p) => {
        const progress = clamp(Number(p.progress || 0), 0, 100);
        return `
          <div class="tl-gantt-label-row">
            <a class="tl-project-label" href="/projects/${p.id}" title="${escapeAttr(p.name)}">
              <strong>${escapeHtml(p.name)}</strong>
              <span>${escapeHtml(p.health_label || p.status_label)} · ${Math.round(progress)}%</span>
            </a>
          </div>`;
      })
      .join("");

    const trackRows = projects
      .map((p) => {
        const start = parseDate(p.start_date);
        const end = parseDate(p.end_date);
        const leftDays = clamp(daysBetween(windowStart, start), 0, totalDays);
        const rightDays = clamp(daysBetween(windowStart, end) + 1, 0, totalDays);
        const widthDays = Math.max(rightDays - leftDays, 1);
        const left = leftDays * DAY_PX;
        const width = widthDays * DAY_PX;
        const progress = clamp(Number(p.progress || 0), 0, 100);
        const tone = barTone(p.health);
        const meta = `${fmtShort(p.start_date)} → ${fmtShort(p.end_date)}`;
        return `
          <div class="tl-gantt-track-row">
            <div class="tl-track" style="width:${canvasWidth}px">
              <a
                class="tl-bar ${tone}"
                href="/projects/${p.id}"
                style="left:${left}px;width:${width}px"
                title="${escapeAttr(`${p.name} · ${meta} · ${Math.round(progress)}%`)}"
              >${Math.round(progress)}%</a>
            </div>
          </div>`;
      })
      .join("");

    els.host.innerHTML = `
      <div class="tl-gantt">
        <div class="tl-gantt-frame">
          <aside class="tl-gantt-sidebar">
            <div class="tl-gantt-sidebar-head">
              <span>Project</span>
              <small>Tahun / Bulan / Minggu</small>
            </div>
            ${labelRows}
          </aside>
          <div class="tl-gantt-scroll">
            <div class="tl-gantt-canvas" style="width:${canvasWidth}px;min-width:${canvasWidth}px">
              <div class="tl-scale">
                <div class="tl-scale-row tl-scale-years">${scaleCells(years, "tl-scale-cell tl-scale-year")}</div>
                <div class="tl-scale-row tl-scale-months">${scaleCells(months, "tl-scale-cell tl-scale-month")}</div>
                <div class="tl-scale-row tl-scale-weeks">${scaleCells(weeks, "tl-scale-cell tl-scale-week")}</div>
              </div>
              <div class="tl-gantt-tracks" style="position:relative">
                <div class="tl-gantt-guides" style="position:absolute;inset:0;display:flex;pointer-events:none;z-index:0">${weekGuides}</div>
                ${showToday ? `<i class="tl-gantt-today" style="left:${todayLeft}px" title="Hari ini"></i>` : ""}
                ${trackRows}
              </div>
            </div>
          </div>
        </div>
        <p class="tl-hint">Header: Tahun → Bulan → Minggu (W = minggu ISO). Bar = Start → Target. Garis merah = hari ini. Geser horizontal untuk melihat rentang penuh.</p>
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
    state.view = view === "milestone" ? "milestone" : "gantt";
    els.tabs.forEach((btn) => {
      const active = btn.dataset.view === state.view;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    const titles = {
      gantt: "Gantt Schedule",
      milestone: "Daftar Milestone",
    };
    if (els.title) els.title.textContent = titles[state.view] || "Timeline";
    renderMain();
  }

  function renderMain() {
    if (!state.data) return;
    const projects = filteredProjects();
    if (els.meta) els.meta.textContent = `${projects.length} project`;
    if (state.view === "milestone") renderMilestoneView(projects);
    else renderGantt(projects, state.data);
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
      btn.addEventListener("click", () => setView(btn.dataset.view || "gantt"));
    });
  }

  wireEvents();
  loadTimeline().catch((err) => {
    if (els.host) els.host.innerHTML = `<div class="tl-empty">${escapeHtml(err.message)}</div>`;
  });
})();
