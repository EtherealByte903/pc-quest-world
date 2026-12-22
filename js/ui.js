export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function fmtTime(totalSeconds) {
  const value = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(value / 3600);
  const m = Math.floor((value % 3600) / 60);
  const s = value % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function starsHTML(count, max = 3, cls = "") {
  const n = Math.max(0, Math.min(max, Number(count) || 0));
  let html = "";
  for (let i = 0; i < max; i += 1) {
    html += i < n ? "★" : '<span class="off">☆</span>';
  }
  return `<span class="stars-row ${cls}" aria-label="${n} / ${max} 星">${html}</span>`;
}

export function toast(message, kind = "info", duration = 3400) {
  const host = document.getElementById("toasts");
  if (!host) return;
  while (host.children.length >= 4) host.firstElementChild?.remove();
  const marks = { info: "i", success: "✓", warn: "!", danger: "✕" };
  const item = document.createElement("div");
  item.className = `toast ${kind}`;
  item.setAttribute("role", "status");
  item.innerHTML = `<span class="toast-mark">${marks[kind] || "i"}</span><span>${esc(message)}</span>`;
  host.appendChild(item);
  window.setTimeout(() => {
    item.classList.add("hide");
    window.setTimeout(() => item.remove(), 300);
  }, duration);
}

export function showModal({ title, bodyHtml, wide = false, actions = [], onOpen = null, dismissible = true }) {
  const host = document.getElementById("overlay-root") || document.body;
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <h3 class="modal-title">${esc(title)}</h3>
        <button class="window-close" type="button" data-modal-close aria-label="关闭">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${actions.length ? '<div class="modal-actions"></div>' : ""}
    </div>
  `;
  const modal = overlay.querySelector(".modal");
  const actionsHost = overlay.querySelector(".modal-actions");
  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (event) => {
    if (event.key === "Escape" && dismissible) {
      event.preventDefault();
      close();
    }
  };
  for (const action of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn ${action.kind || "btn-soft"}`;
    btn.textContent = action.label;
    btn.disabled = Boolean(action.disabled);
    btn.addEventListener("click", async () => {
      const keepOpen = action.onClick ? await action.onClick({ close, modal, overlay }) : undefined;
      if (action.close !== false && keepOpen !== false) close();
    });
    actionsHost?.appendChild(btn);
  }
  overlay.querySelector("[data-modal-close]")?.addEventListener("click", () => {
    if (dismissible) close();
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && dismissible) close();
  });
  document.addEventListener("keydown", onKey);
  host.appendChild(overlay);
  if (typeof onOpen === "function") onOpen({ overlay, modal, close });
  const focusable = modal.querySelector("[autofocus], button:not(:disabled), input, select");
  window.setTimeout(() => focusable?.focus?.(), 30);
  return overlay;
}

export function confirmDialog({
  title = "确认操作",
  bodyHtml = "",
  confirmLabel = "确认",
  cancelLabel = "取消",
  danger = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value, close) => {
      if (settled) return;
      settled = true;
      resolve(value);
      close?.();
    };
    const overlay = showModal({
      title,
      bodyHtml,
      actions: [
        {
          label: cancelLabel,
          kind: "btn-ghost",
          onClick: ({ close }) => {
            finish(false, close);
            return false;
          },
        },
        {
          label: confirmLabel,
          kind: danger ? "btn-danger" : "btn-primary",
          onClick: ({ close }) => {
            finish(true, close);
            return false;
          },
        },
      ],
      onOpen: ({ overlay: el }) => {
        const observer = new MutationObserver(() => {
          if (!document.body.contains(el) && !settled) {
            settled = true;
            observer.disconnect();
            resolve(false);
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      },
    });
    overlay.dataset.dialog = "confirm";
  });
}

export function formatPercent(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${Math.round(n)}%` : "—";
}

export function debounce(fn, delay = 120) {
  let timer = null;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}

export function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
}
