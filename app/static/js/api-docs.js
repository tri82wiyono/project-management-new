(() => {
  const statusEl = document.getElementById("api-docs-copy-status");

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

  async function copySpecFromButton(btn, label) {
    const url = btn?.getAttribute("data-spec-url");
    if (!url) throw new Error("URL spek tidak ada");
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await copyText(await res.text());
    flash(`${label} disalin.`);
  }

  document.getElementById("btn-copy-spec")?.addEventListener("click", async (event) => {
    try {
      await copySpecFromButton(event.currentTarget, "API Reference");
    } catch (err) {
      flash(err.message || "Gagal menyalin dokumentasi", false);
    }
  });
})();
