const STATUS_LABEL = {
  open: "Open",
  in_progress: "In Progress",
  done: "Resolved",
  closed: "Closed",
};

const CATEGORY_LABEL = {
  ticket_kendala: "Ticket / Kendala",
  catatan_evaluasi: "Catatan Evaluasi",
  meeting_notes: "Meeting Notes",
};

const PRIORITY_LABEL = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  critical: "Kritikal",
};

const ENV_LABEL = {
  development: "Development",
  sit: "SIT",
  uat: "UAT",
  production: "Production",
  other: "Other",
};

const page = document.getElementById("ticket-detail-page");
const ticketId = Number(page?.dataset.ticketId || 0);

const els = {
  code: document.getElementById("td-code"),
  title: document.getElementById("td-title"),
  sub: document.getElementById("td-sub"),
  status: document.getElementById("td-status"),
  project: document.getElementById("td-project"),
  module: document.getElementById("td-module"),
  category: document.getElementById("td-category"),
  priority: document.getElementById("td-priority"),
  environment: document.getElementById("td-environment"),
  reporter: document.getElementById("td-reporter"),
  pics: document.getElementById("td-pics"),
  created: document.getElementById("td-created"),
  description: document.getElementById("td-description"),
  attachmentsWrap: document.getElementById("td-attachments-wrap"),
  attachments: document.getElementById("td-attachments"),
  processStatus: document.getElementById("ticket-process-status"),
  processNote: document.getElementById("field-process-note"),
  processActions: document.getElementById("ticket-process-actions"),
  processDropzone: document.getElementById("process-dropzone"),
  processFiles: document.getElementById("field-process-files"),
  processFileList: document.getElementById("process-file-list"),
  historyBody: document.getElementById("ticket-history-body"),
  btnAddNote: document.getElementById("btn-add-process-note"),
  btnEditMeta: document.getElementById("btn-edit-ticket-meta"),
  error: document.getElementById("td-error"),
};

let pendingProcessFiles = [];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateTimeId(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusLabel(status) {
  return STATUS_LABEL[status] || status || "—";
}

function showError(message) {
  if (!els.error) return;
  if (!message) {
    els.error.hidden = true;
    els.error.textContent = "";
    return;
  }
  els.error.hidden = false;
  els.error.textContent = message;
}

async function api(path, options = {}) {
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
}

async function apiForm(path, formData, method = "POST") {
  const res = await fetch(path, {
    method,
    body: formData,
  });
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
}

function renderPendingFiles() {
  if (!els.processFileList) return;
  if (!pendingProcessFiles.length) {
    els.processFileList.hidden = true;
    els.processFileList.innerHTML = "";
    return;
  }
  els.processFileList.hidden = false;
  els.processFileList.innerHTML = pendingProcessFiles
    .map(
      (file, index) => `
      <li>
        <span>${escapeHtml(file.name)} <em style="color:#94a3b8;font-style:normal">(${Math.max(
          1,
          Math.round(file.size / 1024)
        )} KB)</em></span>
        <button type="button" data-remove-file="${index}" aria-label="Hapus file">Hapus</button>
      </li>`
    )
    .join("");
}

function addPendingFiles(fileList) {
  const incoming = [...(fileList || [])];
  if (!incoming.length) return;
  const next = [...pendingProcessFiles, ...incoming];
  if (next.length > 5) {
    showError("Maksimal 5 file per unggahan");
    return;
  }
  pendingProcessFiles = next;
  showError("");
  renderPendingFiles();
}

function clearPendingFiles() {
  pendingProcessFiles = [];
  if (els.processFiles) els.processFiles.value = "";
  renderPendingFiles();
}

function appendPendingFiles(formData) {
  pendingProcessFiles.forEach((file) => formData.append("files", file, file.name));
}

function renderEventAttachments(attachments = []) {
  if (!attachments.length) return "";
  const items = attachments
    .map((file) => {
      const url = file.download_url || "#";
      const name = escapeHtml(file.original_name || "lampiran");
      if (file.is_image) {
        const preview = `${url}${url.includes("?") ? "&" : "?"}inline=1`;
        return `<a class="ticket-history-file" href="${escapeHtml(url)}" target="_blank" rel="noopener" title="${name}">
          <img class="ticket-history-thumb" src="${escapeHtml(preview)}" alt="${name}" />
          <span>${name}</span>
        </a>`;
      }
      return `<a class="ticket-history-file" href="${escapeHtml(url)}" target="_blank" rel="noopener">${name}</a>`;
    })
    .join("");
  return `<div class="ticket-history-files">${items}</div>`;
}

function historyTitle(event) {
  if (event.event_type === "created") return "Tiket dibuat";
  if (event.event_type === "note") return "Catatan progres";
  if (event.event_type === "status_change") {
    return `${statusLabel(event.from_status)} → ${statusLabel(event.to_status)}`;
  }
  return event.event_type || "Peristiwa";
}

function historyTone(event) {
  if (event.event_type === "created") return "created";
  if (event.event_type === "note") return "note";
  if (event.event_type === "status_change") {
    const to = String(event.to_status || "");
    if (to === "closed") return "closed";
    if (to === "done") return "done";
    if (to === "in_progress") return "progress";
    return "status";
  }
  return "status";
}

function renderProcessActions(actions = []) {
  if (!els.processActions) return;
  if (!actions.length) {
    els.processActions.innerHTML =
      `<p class="tk-process-done">Tiket sudah Closed. History tetap tersimpan.</p>`;
    return;
  }
  els.processActions.innerHTML = actions
    .map((action) => {
      const tone =
        action.tone === "danger" ? "danger" : action.tone === "success" ? "success" : "primary";
      return `<button type="button" class="btn tk-process-btn tk-process-btn-${tone}" data-process-to="${escapeHtml(
        action.to_status
      )}">${escapeHtml(action.label)}</button>`;
    })
    .join("");
}

const HISTORY_CELL_STYLE =
  "padding:5px 8px!important;line-height:1.25!important;vertical-align:middle!important;font-size:12px!important;white-space:normal!important";
const HISTORY_BADGE_STYLE =
  "display:inline-flex;align-items:center;min-height:0!important;height:auto!important;padding:1px 7px!important;font-size:11px!important;line-height:1.2!important;border-radius:999px;font-weight:750;white-space:nowrap";

function renderHistory(events = []) {
  if (!els.historyBody) return;
  if (!events.length) {
    els.historyBody.innerHTML = `<tr><td colspan="4" class="muted" style="${HISTORY_CELL_STYLE}">Belum ada history.</td></tr>`;
    return;
  }
  els.historyBody.innerHTML = events
    .map((event) => {
      const note = (event.note || "").trim();
      const actor = event.actor_name || "Sistem";
      const tone = historyTone(event);
      const attachments = event.attachments || [];
      const noteHtml = note ? `<div>${escapeHtml(note)}</div>` : attachments.length ? "" : "<div>—</div>";
      return (
        `<tr>` +
        `<td style="${HISTORY_CELL_STYLE}">${escapeHtml(formatDateTimeId(event.created_at))}</td>` +
        `<td style="${HISTORY_CELL_STYLE}"><span class="ticket-history-badge is-${escapeHtml(tone)}" style="${HISTORY_BADGE_STYLE}">${escapeHtml(historyTitle(event))}</span></td>` +
        `<td style="${HISTORY_CELL_STYLE}">${escapeHtml(actor)}</td>` +
        `<td style="${HISTORY_CELL_STYLE}"><div class="ticket-history-note">${noteHtml}${renderEventAttachments(attachments)}</div></td>` +
        `</tr>`
      );
    })
    .join("");
}

function renderTicket(ticket) {
  const pics = (ticket.pics || []).map((p) => p.name).filter(Boolean);
  if (els.code) els.code.textContent = ticket.ticket_number || `TKT-${ticket.id}`;
  if (els.title) els.title.textContent = ticket.title || "—";
  if (els.sub) {
    els.sub.textContent = [ticket.project_name, ticket.module_name].filter(Boolean).join(" · ") || "—";
  }
  if (els.status) els.status.textContent = statusLabel(ticket.status);
  if (els.processStatus) els.processStatus.textContent = statusLabel(ticket.status);
  if (els.project) els.project.textContent = ticket.project_name || "—";
  if (els.module) els.module.textContent = ticket.module_name || "—";
  if (els.category) els.category.textContent = CATEGORY_LABEL[ticket.record_type] || ticket.record_type || "—";
  if (els.priority) els.priority.textContent = PRIORITY_LABEL[ticket.priority] || ticket.priority || "—";
  if (els.environment) {
    els.environment.textContent = ENV_LABEL[ticket.environment] || ticket.environment || "—";
  }
  if (els.reporter) els.reporter.textContent = ticket.created_by_name || "—";
  if (els.pics) els.pics.textContent = pics.length ? pics.join(", ") : "—";
  if (els.created) els.created.textContent = formatDateTimeId(ticket.created_at);
  if (els.description) {
    els.description.textContent = (ticket.description || "").trim() || "Tidak ada deskripsi.";
  }
  if (els.btnEditMeta) {
    els.btnEditMeta.href = `/tickets?edit=${ticket.id}`;
  }
  document.title = `${ticket.ticket_number || "Tiket"} · Detail`;

  const attachments = ticket.attachments || [];
  if (els.attachmentsWrap && els.attachments) {
    if (!attachments.length) {
      els.attachmentsWrap.hidden = true;
      els.attachments.innerHTML = "";
    } else {
      els.attachmentsWrap.hidden = false;
      els.attachments.innerHTML = attachments
        .map(
          (a) =>
            `<li><a href="${escapeHtml(a.download_url || `#`)}" target="_blank" rel="noopener">${escapeHtml(
              a.original_name
            )}</a></li>`
        )
        .join("");
    }
  }

  renderProcessActions(ticket.next_actions || []);
}

async function loadHistory() {
  const data = await api(`/api/tickets/${ticketId}/history`);
  if (els.processStatus) els.processStatus.textContent = statusLabel(data.status);
  if (els.status) els.status.textContent = statusLabel(data.status);
  renderProcessActions(data.next_actions || []);
  renderHistory(data.events || []);
}

async function processTicketStatus(toStatus) {
  const note = (els.processNote?.value || "").trim();
  if ((toStatus === "done" || toStatus === "closed") && !note && !pendingProcessFiles.length) {
    showError("Isi catatan atau unggah lampiran sebelum menyelesaikan / menutup tiket");
    els.processNote?.focus();
    return;
  }
  showError("");
  const form = new FormData();
  form.append("to_status", toStatus);
  form.append("note", note);
  appendPendingFiles(form);
  const ticket = await apiForm(`/api/tickets/${ticketId}/process`, form);
  if (els.processNote) els.processNote.value = "";
  clearPendingFiles();
  renderTicket(ticket);
  await loadHistory();
}

async function addProcessNoteOnly() {
  const note = (els.processNote?.value || "").trim();
  if (!note && !pendingProcessFiles.length) {
    showError("Isi catatan atau unggah lampiran terlebih dahulu");
    els.processNote?.focus();
    return;
  }
  showError("");
  const form = new FormData();
  form.append("note", note);
  appendPendingFiles(form);
  await apiForm(`/api/tickets/${ticketId}/notes`, form);
  if (els.processNote) els.processNote.value = "";
  clearPendingFiles();
  await loadHistory();
}

function bindEvents() {
  els.processActions?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-process-to]");
    if (!btn) return;
    processTicketStatus(btn.dataset.processTo).catch((err) => {
      showError(err.message || "Gagal memproses tiket");
    });
  });
  els.btnAddNote?.addEventListener("click", () => {
    addProcessNoteOnly().catch((err) => {
      showError(err.message || "Gagal menambah catatan");
    });
  });

  els.processDropzone?.addEventListener("click", () => els.processFiles?.click());
  els.processFiles?.addEventListener("change", () => {
    addPendingFiles(els.processFiles.files);
    els.processFiles.value = "";
  });
  els.processDropzone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.processDropzone.classList.add("is-dragover");
  });
  els.processDropzone?.addEventListener("dragleave", () => {
    els.processDropzone.classList.remove("is-dragover");
  });
  els.processDropzone?.addEventListener("drop", (e) => {
    e.preventDefault();
    els.processDropzone.classList.remove("is-dragover");
    addPendingFiles(e.dataTransfer?.files);
  });
  els.processFileList?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-file]");
    if (!btn) return;
    const idx = Number(btn.dataset.removeFile);
    pendingProcessFiles = pendingProcessFiles.filter((_, i) => i !== idx);
    renderPendingFiles();
  });
}

async function boot() {
  if (!ticketId) {
    showError("ID tiket tidak valid");
    return;
  }
  bindEvents();
  try {
    const ticket = await api(`/api/tickets/${ticketId}`);
    renderTicket(ticket);
    await loadHistory();
  } catch (err) {
    if (els.title) els.title.textContent = "Tiket tidak ditemukan";
    if (els.sub) els.sub.textContent = err.message || "Gagal memuat tiket";
    showError(err.message || "Gagal memuat tiket");
    renderHistory([]);
    renderProcessActions([]);
  }
}

boot();
