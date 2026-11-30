(() => {
  const $ = (id) => document.getElementById(id);

  const MONTH_SHORT = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Mei",
    "Jun",
    "Jul",
    "Agu",
    "Sep",
    "Okt",
    "Nov",
    "Des",
  ];

  const state = {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    projectId: "",
    data: null,
  };

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function parseDate(value) {
    const [y, m, d] = String(value).split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function fmtShort(dateValue) {
    const d = parseDate(dateValue);
    return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
  }

  function daysBetween(a, b) {
    return Math.round((b - a) / 86400000);
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function buildTimeAxis(rangeStart, rangeEnd) {
    const months = [];
    let cursor = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), 1);
    while (cursor <= rangeEnd) {
      const nextMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      const segStart = cursor < rangeStart ? rangeStart : cursor;
      const segEndExclusive =
        nextMonth > rangeEnd ? new Date(rangeEnd.getTime() + 86400000) : nextMonth;
      const days = Math.max(daysBetween(segStart, segEndExclusive), 1);
      months.push({
        key: `${cursor.getFullYear()}-${cursor.getMonth()}`,
        year: cursor.getFullYear(),
        monthIndex: cursor.getMonth(),
        label: MONTH_SHORT[cursor.getMonth()],
        days,
      });
      cursor = nextMonth;
      if (months.length > 48) break;
    }
    if (!months.length) {
      months.push({
        key: "m0",
        year: rangeStart.getFullYear(),
        monthIndex: rangeStart.getMonth(),
        label: MONTH_SHORT[rangeStart.getMonth()],
        days: 1,
      });
    }

    const years = [];
    for (const m of months) {
      const last = years[years.length - 1];
      if (last && last.year === m.year) {
        last.days += m.days;
        last.months += 1;
      } else {
        years.push({ year: m.year, days: m.days, months: 1 });
      }
    }

    // Long multi-year spans use quarters so labels stay readable.
    const useQuarters = months.length > 18;
    let units = months.map((m) => ({
      key: m.key,
      label: m.label,
      title: `${m.label} ${m.year}`,
      days: m.days,
      kind: "month",
    }));

    if (useQuarters) {
      const quarters = [];
      for (const m of months) {
        const q = Math.floor(m.monthIndex / 3) + 1;
        const key = `${m.year}-Q${q}`;
        const last = quarters[quarters.length - 1];
        if (last && last.key === key) {
          last.days += m.days;
        } else {
          quarters.push({
            key,
            label: `Q${q}`,
            title: `Q${q} ${m.year}`,
            days: m.days,
            kind: "quarter",
            year: m.year,
          });
        }
      }
      units = quarters;
      // Rebuild year bands from quarters
      years.length = 0;
      for (const q of units) {
        const last = years[years.length - 1];
        if (last && last.year === q.year) {
          last.days += q.days;
          last.months += 1;
        } else {
          years.push({ year: q.year, days: q.days, months: 1 });
        }
      }
    }

    return { units, years, useQuarters, monthCount: months.length };
  }

  function renderStats(summary) {
    $("tl-stats").innerHTML = `
      <article class="tl-stat">
        <div class="tl-stat-copy">
          <span>Active Projects</span>
          <strong>${summary.active_projects || 0}</strong>
        </div>
        <div class="tl-stat-ico blue" aria-hidden="true">▦</div>
      </article>
      <article class="tl-stat">
        <div class="tl-stat-copy">
          <span>Upcoming Deadlines</span>
          <strong>${summary.upcoming_deadlines || 0}</strong>
        </div>
        <div class="tl-stat-ico sky" aria-hidden="true">◔</div>
      </article>
      <article class="tl-stat">
        <div class="tl-stat-copy">
          <span>Overdue Tasks</span>
          <strong>${summary.overdue_tasks || 0}</strong>
        </div>
        <div class="tl-stat-ico red" aria-hidden="true">⚠</div>
      </article>
    `;
  }

  function renderFilter(options) {
    const select = $("tl-project-filter");
    const current = state.projectId;
    select.innerHTML =
      `<option value="">All Projects</option>` +
      (options || [])
        .map(
          (item) =>
            `<option value="${item.id}" ${String(item.id) === String(current) ? "selected" : ""}>${escapeHtml(
              item.name
            )}</option>`
        )
        .join("");
  }

  function renderGantt(data) {
    const wrap = $("tl-gantt");
    const weeks = data.week_starts || [];
    const rangeStart = parseDate(data.range_start || weeks[0] || data.today);
    const rangeEnd = parseDate(
      data.range_end || (weeks.length ? weeks[weeks.length - 1] : data.today)
    );
    if (!(rangeStart instanceof Date) || Number.isNaN(rangeStart.getTime())) {
      wrap.innerHTML = `<div class="tl-empty">Tidak ada rentang tanggal untuk ditampilkan.</div>`;
      return;
    }

    const totalDays = Math.max(daysBetween(rangeStart, rangeEnd), 1);
    const axis = buildTimeAxis(rangeStart, rangeEnd);
    const unitMin = axis.useQuarters ? 72 : 56;
    const unitCols = axis.units.map((u) => `minmax(${unitMin}px, ${u.days}fr)`).join(" ");
    const yearCols = axis.years.map((y) => `minmax(${y.months * unitMin}px, ${y.days}fr)`).join(" ");
    const chartMinWidth = Math.max(axis.units.length * unitMin, 640);

    const pct = (value) => {
      const d = parseDate(value);
      return clamp((daysBetween(rangeStart, d) / totalDays) * 100, 0, 100);
    };

    const today = parseDate(data.today);
    const showToday = today >= rangeStart && today <= rangeEnd;
    const todayLeft = showToday ? pct(data.today) : null;
    const scaleNote = axis.useQuarters
      ? "Skala kuartal (rentang panjang)"
      : "Skala bulan";

    const head = `
      <div class="tl-gantt-head">
        <div class="tl-axis-label">Project / Modul</div>
        <div class="tl-axis">
          <div class="tl-years" style="grid-template-columns:${yearCols}">
            ${axis.years
              .map(
                (y) =>
                  `<div class="tl-year" title="${y.year}">${y.year}</div>`
              )
              .join("")}
          </div>
          <div class="tl-months" style="grid-template-columns:${unitCols}">
            ${axis.units
              .map(
                (u) =>
                  `<div class="tl-month ${u.kind === "quarter" ? "is-quarter" : ""}" title="${escapeHtml(
                    u.title
                  )}">${escapeHtml(u.label)}</div>`
              )
              .join("")}
          </div>
        </div>
      </div>
    `;

    if (!(data.projects || []).length) {
      wrap.innerHTML = `${head}<div class="tl-empty">Belum ada project. Atur Start & Target Date (mis. 3 bulan) di menu Projects.</div>`;
      return;
    }

    const guideCols = axis.units
      .map(
        (u, idx) =>
          `<span class="tl-guide ${idx === 0 ? "is-first" : ""}" style="flex:${u.days} 0 0"></span>`
      )
      .join("");

    const rows = data.projects
      .map((project, index) => {
        const start = parseDate(project.start_date);
        const end = parseDate(project.end_date);
        const left = clamp((daysBetween(rangeStart, start) / totalDays) * 100, 0, 100);
        const right = clamp((daysBetween(rangeStart, end) / totalDays) * 100, 0, 100);
        const width = Math.max(right - left, 2.5);
        const progress = clamp(Number(project.progress || 0), 0, 100);
        const barColor = project.color || project.status_color || "#4f7cff";

        const modules = (project.modules || project.milestones || [])
          .map((m) => {
            const mDate = parseDate(m.date);
            if (mDate < rangeStart || mDate > rangeEnd) return "";
            const mLeft = pct(m.date);
            const tone = String(m.status || "todo");
            return `<span
              class="tl-milestone ${tone}"
              style="left:${mLeft}%"
              title="${escapeHtml(m.title)}${m.status_label ? ` · ${m.status_label}` : ""}"
            ></span>`;
          })
          .join("");

        const todayMarker = showToday
          ? `<div class="tl-today-line ${index === 0 ? "with-label" : ""}" style="left:${todayLeft}%">${
              index === 0
                ? `<span class="tl-today-label">Hari ini, ${fmtShort(data.today)}</span>`
                : ""
            }</div>`
          : "";

        return `
          <div class="tl-gantt-row">
            <div class="tl-project-label">
              <strong title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</strong>
              <span>${escapeHtml(project.code)} · ${escapeHtml(project.status_label)} · ${Math.round(progress)}%</span>
            </div>
            <div class="tl-track">
              <div class="tl-guides" aria-hidden="true">${guideCols}</div>
              ${todayMarker}
              <div class="tl-bar" style="left:${left}%;width:${width}%;--bar-color:${barColor}">
                <div class="tl-bar-fill" style="width:${progress}%;background:${barColor}"></div>
                <span class="tl-bar-label">${Math.round(progress)}%</span>
              </div>
              ${modules}
            </div>
          </div>
        `;
      })
      .join("");

    wrap.innerHTML = `
      <div class="tl-gantt" style="min-width:${chartMinWidth}px">
        ${head}
        ${rows}
        <p class="tl-hint">${scaleNote} · bar = jadwal project (Start → Target) · isi = progress · titik = deadline modul. Geser horizontal bila rentang panjang.</p>
      </div>
    `;

    // Keep "today" in view for long schedules.
    if (showToday && todayLeft != null) {
      const scroller = wrap;
      const target = (scroller.scrollWidth - scroller.clientWidth) * (todayLeft / 100);
      scroller.scrollLeft = Math.max(0, target - scroller.clientWidth * 0.25);
    }
  }

  function renderLegend(items) {
    $("tl-legend").innerHTML = (items || [])
      .map(
        (item) => `
      <div class="tl-legend-item">
        <span class="tl-legend-dot" style="background:${item.color}"></span>
        <div>
          <strong>${escapeHtml(item.label)}</strong>
          <span>${escapeHtml(item.description)}</span>
        </div>
      </div>`
      )
      .join("");
  }

  async function loadTimeline() {
    const params = new URLSearchParams({
      year: String(state.year),
      month: String(state.month),
    });
    if (state.projectId) params.set("project_id", state.projectId);

    const res = await fetch(`/api/timeline?${params.toString()}`);
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!res.ok) throw new Error("Gagal memuat timeline");
    const data = await res.json();
    state.data = data;
    state.year = data.year;
    state.month = data.month;
    $("tl-month-label").textContent = data.month_label;
    renderFilter(data.project_options || []);
    renderStats(data.summary || {});
    renderGantt(data);
    renderLegend(data.legend || []);
  }

  function shiftMonth(delta) {
    let y = state.year;
    let m = state.month + delta;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    state.year = y;
    state.month = m;
    loadTimeline().catch((err) => {
      $("tl-gantt").innerHTML = `<div class="tl-empty">${escapeHtml(err.message)}</div>`;
    });
  }

  $("btn-prev-month").addEventListener("click", () => shiftMonth(-1));
  $("btn-next-month").addEventListener("click", () => shiftMonth(1));
  $("tl-project-filter").addEventListener("change", (event) => {
    state.projectId = event.target.value;
    loadTimeline().catch((err) => {
      $("tl-gantt").innerHTML = `<div class="tl-empty">${escapeHtml(err.message)}</div>`;
    });
  });

  loadTimeline().catch((err) => {
    $("tl-gantt").innerHTML = `<div class="tl-empty">${escapeHtml(err.message)}</div>`;
  });
})();
