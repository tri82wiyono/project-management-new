(() => {
  const statusEl = document.getElementById("api-docs-copy-status");
  const btnSpec = document.getElementById("btn-copy-spec");
  const btnPrompt = document.getElementById("btn-copy-prompt");
  const promptEl = document.getElementById("cursor-prompt-text");

  function flash(message, ok = true) {
    if (!statusEl) return;
    statusEl.hidden = false;
    statusEl.textContent = message;
    statusEl.style.color = ok ? "#15803d" : "#b91c1c";
    window.clearTimeout(flash._t);
    flash._t = window.setTimeout(() => {
      statusEl.hidden = true;
    }, 2500);
  }

  async function copyText(text) {
    if (!text) throw new Error("Kosong");
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }

  btnSpec?.addEventListener("click", async () => {
    try {
      const res = await fetch("/api-management/docs/flutter-auth-spec.md", {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await copyText(text);
      flash("Spek lengkap disalin. Tempel ke Cursor.");
    } catch (err) {
      flash(err.message || "Gagal menyalin spek", false);
    }
  });

  btnPrompt?.addEventListener("click", async () => {
    try {
      const text = (promptEl?.textContent || "").trim();
      await copyText(text);
      flash("Prompt Cursor disalin.");
    } catch (err) {
      flash(err.message || "Gagal menyalin prompt", false);
    }
  });
})();
