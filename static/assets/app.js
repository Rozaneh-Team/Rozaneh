/* ==========================================================================
   Rozaneh · روزنه — panel application (v1.01)
   Vanilla ES2019+, no build step, no external assets.
   ========================================================================== */
(function () {
  "use strict";

  /* ── tiny helpers ─────────────────────────────────────────────────────── */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const h = (v) =>
    v == null
      ? ""
      : String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const LS_LANG = "rozaneh.lang";
  const LS_THEME = "rozaneh.theme";

  const S = {
    meta: null,
    lang: "fa",
    theme: "slate",
    route: "dashboard",
    adminTab: "links",
    feeds: [],
    topics: [],
    dests: [],
    jobs: [],
    settings: {},
    creators: [],
    creatorSupport: {},
    feedChecks: new Set(),
    feedBulk: null,
    creatorEditToken: "",
    archive: { status: "all", q: "" },
    draft: null,
    video: { settings: null, status: null, jobs: [], polling: null, activeJob: null },
  };

  const COLORS = {
    teal: "#2dd4bf", sky: "#38bdf8", amber: "#f59e0b", rose: "#fb7185",
    violet: "#a78bfa", emerald: "#34d399", orange: "#fb923c", slate: "#94a3b8",
  };
  const ICO_CHEV = '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  const EMOJIS = ["📰", "🌍", "💹", "⚽", "🎬", "🧪", "🏛️", "💻", "🩺", "✈️", "🔥", "📡"];

  function tint(hex, a) {
    const n = parseInt((hex || "#94a3b8").slice(1), 16);
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }
  function colorOf(name) { return COLORS[name] || COLORS.slate; }
  function t(key, params) {
    const dict = I18N[S.lang] || I18N.fa;
    let out = dict[key] != null ? dict[key] : (I18N.fa[key] != null ? I18N.fa[key] : key);
    if (params) out = out.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined && params[k] !== null ? params[k] : m));
    return out;
  }
  const isFa = () => S.lang === "fa";
  function num(v) {
    const n = Number(v || 0);
    try { return n.toLocaleString(isFa() ? "fa-IR" : "en-US"); } catch (e) { return String(n); }
  }
  function fmtDate(iso, withTime) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const opt = { year: "numeric", month: "short", day: "2-digit" };
    if (withTime !== false) { opt.hour = "2-digit"; opt.minute = "2-digit"; }
    try {
      const out = d.toLocaleString(isFa() ? "fa-IR" : "en-US", opt);
      return isFa() ? out.replace(/,\s*/g, "، ") : out;
    } catch (e) { return d.toISOString(); }
  }
  function fmtTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    try { return d.toLocaleTimeString(isFa() ? "fa-IR" : "en-US", { hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return d.toISOString().slice(11, 16); }
  }
  function fmtLogTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16);
    const today = new Date().toDateString() === d.toDateString();
    const loc = isFa() ? "fa-IR" : "en-US";
    try {
      if (today) return d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
      return d.toLocaleDateString(loc, { month: "short", day: "2-digit" }) + " " +
        d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return d.toISOString().slice(5, 16).replace("T", " "); }
  }
  function relTime(iso) {
    if (!iso) return t("common.never");
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const diff = (d.getTime() - Date.now()) / 1000;
    const abs = Math.abs(diff);
    const rtf = (() => { try { return new Intl.RelativeTimeFormat(isFa() ? "fa" : "en", { numeric: "auto" }); } catch (e) { return null; } })();
    const units = [["day", 86400], ["hour", 3600], ["minute", 60]];
    for (const [unit, secs] of units) {
      if (abs >= secs || unit === "minute") {
        const val = Math.round(diff / secs);
        return rtf ? rtf.format(val, unit) : String(val) + " " + unit;
      }
    }
    return fmtDate(iso);
  }
  /* Render a Telegram-style HTML message safely inside the panel. */
  function prettyHtml(raw) {
    let out = h(String(raw || ""));
    out = out.replace(/&lt;b&gt;([\s\S]*?)&lt;\/b&gt;/gi, "<b>$1</b>");
    out = out.replace(/&lt;strong&gt;([\s\S]*?)&lt;\/strong&gt;/gi, "<b>$1</b>");
    out = out.replace(/&lt;i&gt;([\s\S]*?)&lt;\/i&gt;/gi, "<em>$1</em>");
    out = out.replace(/&lt;em&gt;([\s\S]*?)&lt;\/em&gt;/gi, "<em>$1</em>");
    out = out.replace(/&lt;code&gt;([\s\S]*?)&lt;\/code&gt;/gi, "<code>$1</code>");
    out = out.replace(
      /&lt;a\s+href=&quot;([^"&]+)&quot;[^&]*?&gt;([\s\S]*?)&lt;\/a&gt;/gi,
      (match, url, label) => /^https?:\/\//i.test(url)
        ? '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
        : label
    );
    out = out.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
    return out;
  }

  function safeJson(raw, fallback) {
    if (Array.isArray(raw)) return raw;
    if (raw == null || raw === "") return fallback;
    try { const v = JSON.parse(raw); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function uptime(sec) {
    sec = Number(sec || 0);
    const d = Math.floor(sec / 86400), hr = Math.floor((sec % 86400) / 3600), mn = Math.floor((sec % 3600) / 60);
    if (isFa()) return (d ? d + " روز " : "") + (hr ? hr + " ساعت " : "") + mn + " دقیقه";
    return (d ? d + "d " : "") + (hr ? hr + "h " : "") + mn + "m";
  }
  function bytes(n) {
    n = Number(n || 0);
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  /* ── icons ────────────────────────────────────────────────────────────── */

  const P = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
    rss: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1.4"/>',
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"/><circle cx="7" cy="7" r="1.3"/>',
    send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    sliders: '<path d="M4 21v-6M4 11V3M12 21v-9M12 8V3M20 21v-4M20 13V3"/><path d="M1.5 15h5M9.5 8h5M17.5 17h5"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    users: '<circle cx="9" cy="8" r="3.6"/><path d="M2.5 21v-1a6.5 6.5 0 0 1 13 0v1"/><path d="M16.5 4.6a3.6 3.6 0 0 1 0 6.8"/><path d="M18 21v-1a6.6 6.6 0 0 0-2-4.7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
    play: '<path d="M7 4.5 19.5 12 7 19.5z"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/>',
    moon: '<path d="M21 12.8A8.6 8.6 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
    layers: '<path d="M12 2 2 7l10 5 10-5z"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5"/>',
    activity: '<path d="M22 12h-4l-3 8-4-16-3 8H2"/>',
    database: '<ellipse cx="12" cy="5.5" rx="8.5" ry="3"/><path d="M3.5 5.5v13c0 1.7 3.8 3 8.5 3s8.5-1.3 8.5-3v-13"/><path d="M3.5 12c0 1.7 3.8 3 8.5 3s8.5-1.3 8.5-3"/>',
    key: '<circle cx="7.5" cy="16.5" r="4"/><path d="M10.5 13.5 21 3"/><path d="M16 4l3 3M18.5 6.5 21 4"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
    filter: '<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    zap: '<path d="M13 2 3 14h7l-1 8 10-12h-7z"/>',
    folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2.5"/><path d="M22 6.5 12 13.5 2 6.5"/>',
    code: '<path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/>',
    arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
    arrowDown: '<path d="M12 5v14M5 12l7 7 7-7"/>',
    sparkles: '<path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M18.5 16.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    server: '<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><path d="M6 6.5h.01M6 17.5h.01"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14M8 16a6 6 0 0 1 0-8M16 8a6 6 0 0 1 0 8"/>',
    telegram: '<path d="M21.6 3.4 2.5 10.9c-1 .4-1 1.7.1 2l4.6 1.5 1.8 5.4c.3.9 1.4 1.1 2 .4l2.4-2.5 4.6 3.4c.8.6 1.9.1 2.1-.9l3-15c.2-1-.8-1.8-1.5-1.8zM8.6 14.2l9.4-6.8-7.2 7.6-.3 3.1z"/>',
    bale: '<path d="M20.5 11.6a8.5 8.5 0 0 1-8.9 8.4 9 9 0 0 1-3.9-.9L3 21l1.8-4.6A8.4 8.4 0 0 1 12 3h.6a8.4 8.4 0 0 1 7.9 8.6z"/><path d="M8.4 9.5h7.2M8.4 13.4h4.6"/>',
    eitaa: '<path d="M3 5.5 21 12 3 18.5l2.6-6.5z"/><path d="M5.6 12 21 12"/>',
    rubika: '<path d="M12 2.4 21.6 12 12 21.6 2.4 12z"/><path d="M12 7.5 16.5 12 12 16.5 7.5 12z"/>',
    webhook: '<path d="M12 3v6"/><path d="M6.3 6.3 9 9"/><path d="M3 12h6"/><circle cx="12" cy="16" r="4"/><path d="M12 20v1"/>',
    hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
    bookmark: '<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"/>',
    message: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 21l1.9-4.6A8.4 8.4 0 0 1 12 3h1a8.4 8.4 0 0 1 8 8.5z"/>',
    video: '<rect x="2" y="5" width="15" height="14" rx="2.5"/><path d="M17 10.5 22 7v10l-5-3.5"/>',
  };
  const FILLED = {
    play: '<path d="M7 4.5 19.5 12 7 19.5z"/>',
    telegram: P.telegram,
    eitaa: P.eitaa,
    rubika: P.rubika,
    sparkles: P.sparkles,
  };
  function ico(name, cls) {
    const filled = FILLED[name];
    const body = filled || P[name] || P.grid;
    const attrs = filled
      ? 'fill="currentColor" stroke="none"'
      : 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';
    return '<svg viewBox="0 0 24 24" class="' + (cls || "") + '" aria-hidden="true" ' + attrs + ">" + body + "</svg>";
  }
  function platIcon(id) {
    const map = { telegram: "telegram", bale: "bale", eitaa: "eitaa", rubika: "rubika", webhook: "webhook" };
    return ico(map[id] || "send");
  }
  function platName(p) {
    if (!p) return "";
    return isFa() ? p.name_fa : p.name_en;
  }
  function platform(id) {
    const list = (S.meta && S.meta.platforms) || [];
    return list.find((p) => p.id === id) || { id: id, name_fa: id, name_en: id, supports_photo: false };
  }

  /* ── http ─────────────────────────────────────────────────────────────── */

  async function api(path, opts) {
    opts = opts || {};
    const init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      throw new Error("network_error");
    }
    if (res.status === 401) {
      location.replace("/login");
      throw new Error("auth_required");
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw new Error((data && data.detail) || "unknown");
    return data;
  }
  function errMsg(e) {
    const code = (e && e.message) || "unknown";
    const dict = I18N[S.lang] || I18N.fa;
    return dict["err." + code] || code;
  }

  /* ── toast / modal ────────────────────────────────────────────────────── */

  function toast(msg, kind) {
    const box = $("#toasts");
    const el = document.createElement("div");
    el.className = "toast " + (kind || "info");
    const icon = kind === "ok" ? "check" : kind === "err" ? "alert" : "info";
    el.innerHTML = '<span class="ti">' + ico(icon) + "</span><span>" + h(msg) + "</span>";
    box.appendChild(el);
    setTimeout(() => {
      el.classList.add("out");
      setTimeout(() => el.remove(), 260);
    }, kind === "err" ? 5200 : 3200);
  }

  let MODAL_ONCLOSE = null;
  function openModal(cfg) {
    const root = $("#modalRoot");
    MODAL_ONCLOSE = cfg.onClose || null;
    root.innerHTML =
      '<div class="modal-back" data-act="modal.backdrop">' +
        '<div class="modal' + (cfg.wide ? " wide" : "") + '" role="dialog" aria-modal="true">' +
          '<div class="modal-head"><h3>' + h(cfg.title || "") + "</h3>" +
            '<button class="x" data-act="modal.close" aria-label="close">' + ico("x") + "</button></div>" +
          '<div class="modal-body">' + (cfg.body || "") + "</div>" +
          (cfg.footer ? '<div class="modal-foot">' + cfg.footer + "</div>" : "") +
        "</div>" +
      "</div>";
    document.body.style.overflow = "hidden";
    if (typeof cfg.onMount === "function") {
      try { cfg.onMount(); } catch (e) { console.warn("modal onMount", e); }
    }
  }
  function closeModal() {
    $("#modalRoot").innerHTML = "";
    document.body.style.overflow = "";
    if (MODAL_ONCLOSE) { const fn = MODAL_ONCLOSE; MODAL_ONCLOSE = null; fn(); }
  }
  function confirmModal(message, onYes, danger) {
    openModal({
      title: t("common.confirm"),
      body: '<p style="margin:0;font-size:13px;line-height:1.8">' + h(message) + "</p>",
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn ' + (danger === false ? "primary" : "danger") + '" data-act="modal.yes">' + t("common.confirm") + "</button>",
    });
    $("#modalRoot").dataset.yes = "1";
    ACTIONS["modal.yes"] = async () => { closeModal(); await onYes(); };
  }

  /* ── chrome ───────────────────────────────────────────────────────────── */

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", S.theme);
    const btn = $("#themeBtn");
    if (btn) btn.innerHTML = ico("sun");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", ({slate:"#0a1120", amber:"#fdfaf3", aurora:"#120e25", ocean:"#eff8fb"})[S.theme] || "#0a1120");
  }
  function applyLang() {
    document.documentElement.setAttribute("lang", S.lang);
    document.documentElement.setAttribute("dir", isFa() ? "rtl" : "ltr");
    const title = (S.meta && S.meta.defaults && S.meta.defaults.panel_title) || t("common.app_name");
    document.title = title + " · " + t("common.app_name");
    const bn = $("#brandName"), bt = $("#brandTag");
    if (bn) bn.textContent = isFa() ? (S.meta ? S.meta.app_fa : "روزنه") : (S.meta ? S.meta.app : "Rozaneh");
    if (bt) bt.textContent = isFa() ? (S.meta ? S.meta.tagline_fa : "") : (S.meta ? S.meta.tagline : "");
    const lb = $("#langBtn");
    if (lb) lb.textContent = isFa() ? "EN" : "فا";
    const lo = $("#logoutBtn");
    if (lo) lo.innerHTML = ico("logout");
    renderNav();
  }
  function setLang(lang) {
    S.lang = lang;
    localStorage.setItem(LS_LANG, lang);
    applyLang();
    api("/api/settings", { method: "PATCH", body: { language: lang } }).catch(() => {});
    render();
  }
  function setTheme(theme) {
    S.theme = theme;
    localStorage.setItem(LS_THEME, theme);
    applyTheme();
    api("/api/settings", { method: "PATCH", body: { theme: theme } }).catch(() => {});
  }

  function nextTheme() {
    const themes = (S.meta && S.meta.themes || []).map((x) => x.id);
    const choices = themes.length ? themes : ["slate", "amber", "aurora", "ocean"];
    return choices[(choices.indexOf(S.theme) + 1) % choices.length];
  }

  function navConfig() {
    return [
      { id: "dashboard", icon: "grid", items: [
        { icon: "activity", label: "nav.sub.overview", desc: "nav.sub.overview_d", page: "dashboard" },
        { icon: "play", label: "nav.sub.run_all", desc: "nav.sub.run_all_d", act: "runAll" },
        { icon: "list", label: "nav.logs", desc: "nav.sub.logs_d", page: "logs" },
      ]},
      { id: "video", icon: "video", items: [
        { icon: "video", label: "nav.video", page: "video" },
        { icon: "plus", label: "nav.sub.video_manual", desc: "nav.sub.video_manual_d", page: "video", anchor: "videoForm" },
        { icon: "zap", label: "nav.sub.video_smart", desc: "nav.sub.video_smart_d", page: "video" },
      ]},
      { id: "live", icon: "video", items: [
        { icon: "video", label: "nav.live", page: "live" },
      ]},
      { id: "feeds", icon: "rss", items: [
        { icon: "list", label: "nav.sub.list", page: "feeds" },
        { icon: "plus", label: "nav.sub.add", desc: "nav.sub.add_d", act: "feed.new" },
        { icon: "layers", label: "nav.sub.bulk", desc: "nav.sub.bulk_d", act: "feed.bulk" },
        { icon: "search", label: "nav.sub.test_link", desc: "nav.sub.test_link_d", act: "feed.test" },
      ]},
      { id: "topics", icon: "tag", items: [
        { icon: "tag", label: "topics.title", desc: "nav.sub.keywords", page: "topics" },
        { icon: "plus", label: "nav.sub.new_topic", page: "topics", act: "topic.new" },
        { icon: "zap", label: "nav.sub.match", desc: "nav.sub.match_d", act: "topic.test" },
      ]},
      { id: "channels", icon: "send", items: [
        { icon: "send", label: "nav.channels", desc: "nav.sub.channels_d", page: "channels" },
        { icon: "plus", label: "channels.add", act: "dest.new" },
      ]},
      { id: "jobs", icon: "clock", items: [
        { icon: "clock", label: "nav.sub.jobs_list", desc: "nav.sub.job_new_d", page: "jobs" },
        { icon: "plus", label: "nav.sub.job_new", act: "job.new" },
        { icon: "eye", label: "nav.sub.dry", desc: "nav.sub.dry_d", act: "job.dryAll" },
      ]},
      { id: "archive", icon: "inbox", items: [
        { icon: "inbox", label: "nav.sub.archive_all", desc: "nav.sub.archive_all_d", page: "archive" },
        { icon: "list", label: "nav.logs", page: "logs" },
      ]},
      { id: "admin", icon: "shield", items: [
        { icon: "link", label: "nav.sub.only_links", desc: "nav.sub.only_links_d", page: "admin", tab: "links" },
        { icon: "sun", label: "nav.sub.appearance", desc: "nav.sub.appearance_d", page: "admin", tab: "appearance" },
        { icon: "database", label: "nav.sub.data", desc: "nav.sub.data_d", page: "admin", tab: "data" },
        { icon: "key", label: "nav.sub.access", desc: "nav.sub.access_d", page: "admin", tab: "access" },
      ]},
      { id: "creators", icon: "users", items: [
        { icon: "users", label: "nav.sub.team", page: "creators" },
        { icon: "mail", label: "nav.sub.contact", desc: "nav.sub.contact_d", page: "creators" },
        { icon: "alert", label: "nav.sub.bug", desc: "nav.sub.bug_d", act: "creators.bug" },
      ]},
      { id: "logs", icon: "list", items: [
        { icon: "activity", label: "nav.logs", desc: "nav.sub.logs_d", page: "logs" },
      ]},
    ];
  }

  function renderNav() {
    const nav = $("#nav");
    const mob = $("#mobileMenu");
    if (!nav || !mob) return;
    const cfg = navConfig();
    nav.innerHTML = cfg
      .map((group) => {
        const active = S.route === group.id;
        return (
          '<div class="mitem' + (active ? " active" : "") + '" data-group="' + group.id + '">' +
            '<button class="mlink" data-act="nav.go" data-page="' + group.id + '">' +
              ico(group.icon) + "<span>" + h(t("nav." + group.id)) + "</span>" +
              (group.items.length ? '<span class="caret"></span>' : "") +
            "</button>" +
            (group.items.length
              ? '<div class="dropdown">' + group.items.map((it) => dropItem(it)).join("") + "</div>"
              : "") +
          "</div>"
        );
      })
      .join("");

    mob.innerHTML =
      '<div class="mob-tools">' +
        '<button class="tool lang" data-act="lang.toggle">' + (isFa() ? "EN" : "فا") + "</button>" +
        '<button class="tool" data-act="theme.toggle">' + ico(S.theme === "slate" ? "sun" : "moon") + "</button>" +
        '<button class="tool" data-act="nav.item" data-page="settings">' + ico("sliders") + "<span>" + h(t("nav.sub.security")) + "</span></button>" +
        '<button class="tool danger" data-act="logout">' + ico("logout") + "<span>" + h(t("common.logout")) + "</span></button>" +
      "</div>" +
      cfg
      .map(
        (group) =>
          '<div class="mgroup" data-group="' + group.id + '">' +
            '<button class="mhead" data-act="mobile.toggle">' +
              "<span>" + h(t("nav." + group.id)) + "</span>" + ICO_CHEV +
            "</button>" +
            '<div class="msub">' +
              group.items.map((it) => dropItem(it, true)).join("") +
            "</div>" +
          "</div>"
      )
      .join("");
  }
  function fitNav() {
    const nav = $("#nav");
    if (!nav) return;
    document.body.classList.remove("nav-tight", "nav-compact", "nav-off");
    if (window.innerWidth <= 1180) return;
    const overflowing = () => {
      const items = Array.prototype.slice.call(nav.children);
      if (!items.length) return false;
      const box = nav.getBoundingClientRect();
      const last = items[items.length - 1].getBoundingClientRect();
      const rtl = getComputedStyle(nav).direction === "rtl";
      return rtl ? last.left < box.left - 1 : last.right > box.right + 1;
    };
    document.body.classList.add("nav-tight");
    if (!overflowing()) return;
    document.body.classList.add("nav-compact");
    if (!overflowing()) return;
    document.body.classList.add("nav-off");
  }

  function dropItem(it, mobile) {
    const label = t(it.label);
    const desc = it.desc ? t(it.desc) : "";
    let attrs = 'data-act="';
    if (it.act) attrs += it.act + '"';
    else attrs += "nav.item\" data-page=\"" + (it.page || S.route) + '"';
    if (it.tab) attrs += ' data-tab="' + it.tab + '"';
    if (it.anchor) attrs += ' data-anchor="' + it.anchor + '"';
    return (
      '<button class="ditem" ' + attrs + ">" +
        '<span class="di">' + ico(it.icon) + "</span>" +
        '<span class="dtext"><b>' + h(label) + "</b>" + (desc ? "<span>" + h(desc) + "</span>" : "") + "</span>" +
      "</button>"
    );
  }

  function wireChrome() {
    $("#langBtn").addEventListener("click", () => setLang(isFa() ? "en" : "fa"));
    $("#themeBtn").addEventListener("click", () => setTheme(nextTheme()));
    $("#logoutBtn").addEventListener("click", async () => {
      try { await api("/api/logout", { method: "POST" }); } catch (e) {}
      location.replace("/login");
    });
    const burger = $("#burger");
    const setBurger = (open) => {
      burger.innerHTML = open
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
      burger.setAttribute("aria-expanded", open ? "true" : "false");
    };
    setBurger(false);
    burger.addEventListener("click", () => {
      const open = document.body.classList.toggle("menu-open");
      setBurger(open);
    });
    const gear = document.getElementById("settingsBtn");
    if (gear) gear.addEventListener("click", () => go("settings"));

    // desktop hover / focus handled by CSS; click closes menus
    document.addEventListener("click", (ev) => {
      if (!ev.target.closest(".mitem")) $$(".mitem.open").forEach((el) => el.classList.remove("open"));
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        if ($("#modalRoot").innerHTML) closeModal();
        document.body.classList.remove("menu-open");
      }
    });
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fitNav, 120);
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitNav).catch(() => {});
    window.addEventListener("hashchange", () => {
      const route = (location.hash || "").replace(/^#\/?/, "") || "dashboard";
      if (route !== S.route) { S.route = route; renderNav(); render(null, true); }
    });
  }

  /* ── routing ──────────────────────────────────────────────────────────── */

  const PAGES = {
    dashboard: renderDashboard,
    feeds: renderFeeds,
    topics: renderTopics,
    channels: renderChannels,
    jobs: renderJobs,
    archive: renderArchive,
    // "video" is registered by static/assets/video.js through Rozaneh.registerPage
    logs: renderLogs,
    settings: renderSettings,
    admin: renderAdmin,
    creators: renderCreators,
  };

  async function go(page, tab) {
    S.route = PAGES[page] ? page : "dashboard";
    if (tab) S.adminTab = tab;
    if (location.hash !== "#/" + S.route) location.hash = "#/" + S.route;
    renderNav();
    document.body.classList.remove("menu-open");
    const anchor = arguments[2];
    await render(anchor, true);
    if (anchor) {
      const el = document.getElementById(anchor);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  async function render(anchor, navigating) {
    const view = $("#view");
    const route = S.route;
    const scrollY = window.scrollY;
    // Keep the document height while async page loaders briefly show placeholders.
    if (!navigating) view.style.minHeight = view.offsetHeight + "px";
    const fn = PAGES[route] || renderDashboard;
    try {
      await fn(view);
    } catch (e) {
      view.innerHTML =
        '<div class="card"><div class="card-body"><div class="banner bad">' + ico("alert") +
        "<span>" + h(errMsg(e)) + "</span></div></div></div>";
    }
    if (route === S.route) {
      view.style.minHeight = "";
      if (navigating) window.scrollTo({ top: 0, behavior: "auto" });
      else if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY, behavior: "auto" });
    }
  }

  function pageHead(title, sub, actions) {
    return (
      '<div class="page-head"><div><h1><span class="dot"></span>' + h(title) + "</h1><p>" + h(sub || "") + "</p></div>" +
      '<div class="page-actions">' + (actions || "") + "</div></div>"
    );
  }
  function btn(label, act, opts) {
    opts = opts || {};
    return (
      '<button class="btn ' + (opts.cls || "ghost") + (opts.sm ? " sm" : "") + '" data-act="' + act + '"' +
      (opts.id !== undefined ? ' data-id="' + opts.id + '"' : "") +
      (opts.extra || "") + ">" +
      (opts.icon ? ico(opts.icon) : "") + (label ? "<span>" + h(label) + "</span>" : "") +
      "</button>"
    );
  }
  function iconBtn(icon, act, id, cls, title) {
    return (
      '<button class="btn xs icon ' + (cls || "ghost") + '" data-act="' + act + '" data-id="' + id + '" title="' +
      h(title || "") + '">' + ico(icon) + "</button>"
    );
  }
  function toggleEl(name, on, act, id, extra) {
    return '<button type="button" class="toggle' + (on ? " on" : "") + '" data-act="' + (act || "tg") + '" data-tg="' + name +
      '"' + (id !== undefined && id !== null ? ' data-id="' + id + '"' : "") + ' aria-pressed="' +
      (on ? "true" : "false") + '"' + (extra || "") + "></button>";
  }
  function field(label, input, hint) {
    return (
      '<div class="field"><label>' + h(label) + "</label>" + input +
      (hint ? '<small class="fhint">' + h(hint) + "</small>" : "") + "</div>"
    );
  }
  function emptyBox(icon, title, text, action) {
    return (
      '<div class="empty"><div class="ei">' + ico(icon) + "</div><b>" + h(title) + "</b><p>" + h(text || "") + "</p>" +
      (action || "") + "</div>"
    );
  }
  function card(title, icon, body, extraHead) {
    return (
      '<section class="card"><div class="card-head"><h2>' + ico(icon) + h(title) + "</h2>" +
      (extraHead || "") + '</div><div class="card-body' + (extraHead === false ? " flush" : "") + '">' + body + "</div></section>"
    );
  }

  /* ── loaders ──────────────────────────────────────────────────────────── */

  async function loadFeeds() { S.feeds = (await api("/api/feeds")).feeds || []; return S.feeds; }
  async function loadTopics() { S.topics = (await api("/api/topics")).topics || []; return S.topics; }
  async function loadDests() { S.dests = (await api("/api/destinations")).destinations || []; return S.dests; }
  async function loadJobs() { S.jobs = (await api("/api/jobs")).jobs || []; return S.jobs; }
  async function loadSettings() { S.settings = (await api("/api/settings")).settings || {}; return S.settings; }

  /* ── dashboard ────────────────────────────────────────────────────────── */

  async function renderDashboard(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:40%"></div></div></div>';
    const d = await api("/api/dashboard");
    const c = d.counts || {};
    const jobs = d.jobs || [];
    const schedulerOn = d.scheduler && d.scheduler.enabled;

    const stats = [
      { k: "dash.stat.feeds", v: c.feeds, icon: "rss", cls: "" },
      { k: "dash.stat.channels", v: c.destinations, icon: "send", cls: "info" },
      { k: "dash.stat.jobs", v: c.jobs, icon: "clock", cls: "warn" },
      { k: "dash.stat.sent", v: c.sent, icon: "check", cls: "ok" },
      { k: "dash.stat.failed", v: c.failed, icon: "alert", cls: "bad" },
      { k: "dash.stat.translated", v: c.translated, icon: "globe", cls: "" },
    ]
      .map(
        (s) =>
          '<div class="stat ' + s.cls + '"><div class="si">' + ico(s.icon) + '</div><div class="sv">' + num(s.v) +
          '</div><div class="sl">' + h(t(s.k)) + "</div></div>"
      )
      .join("");

    // activity bars (last 14 days)
    const byDay = {};
    (d.activity || []).forEach((a) => { byDay[a.day] = a; });
    let bars = "";
    for (let i = 13; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400000);
      const key = dt.toISOString().slice(0, 10);
      const row = byDay[key] || { sent: 0, failed: 0, total: 0 };
      bars +=
        '<div class="barwrap" title="' + key + '"><div class="barwin"><div class="bar' + (row.total && !row.sent ? " fail" : "") +
        '" style="height:' + Math.min(100, Number(row.total) * 12 || 3) + '%"></div></div>' +
        '<small>' + key.slice(8) + "</small></div>";
    }

    const recent = (d.recent_items || []).slice(0, 6);
    const logs = (d.logs || []).slice(0, 8);
    const upcoming = d.upcoming || [];

    const headActions =
      btn(t("dash.run_all"), "runAll", { cls: "primary", icon: "play" }) +
      btn("", "reload", { cls: "ghost", icon: "refresh" });

    let html = pageHead(t("dash.title"), t("dash.subtitle"), headActions);

    if (S.settings.password_is_bootstrap) {
      html +=
        '<div class="banner">' + ico("alert") + "<span>" + h(t("settings.bootstrap_warning")) +
        '</span><a class="btn xs right" href="#/settings">' + h(t("settings.security")) + "</a></div>";
    }

    html += '<div class="stats">' + stats + "</div>";

    const left =
      (recent.length
        ? '<section class="card"><div class="card-head"><h2>' + ico("inbox") + h(t("dash.last_news")) + "</h2>" +
          '<button class="btn xs ghost" data-act="nav.item" data-page="archive">' + h(t("dash.view_all")) + "</button></div>" +
          '<div class="card-body flush"><div class="rows">' + recent.map((it) => itemRow(it, { compact: true })).join("") + "</div></div></section>"
        : '<section class="card"><div class="card-head"><h2>' + ico("inbox") + h(t("dash.last_news")) + '</h2></div><div class="card-body">' +
          emptyBox("inbox", t("dash.empty_news"), "", btn(t("nav.feeds"), "nav.item", { cls: "primary sm", extra: ' data-page="feeds"' })) + "</div></section>") +
      (logs.length
        ? '<section class="card" style="margin-top:16px"><div class="card-head"><h2>' + ico("list") + h(t("dash.recent_logs")) + "</h2>" +
          '<button class="btn xs ghost" data-act="nav.item" data-page="logs">' + h(t("dash.view_all")) + "</button></div>" +
          '<div class="card-body flush">' + logs.map(logLine).join("") + "</div></section>"
        : "");

    let right =
      '<section class="card"><div class="card-head"><h2>' + ico("clock") + h(t("dash.schedules")) + "</h2>" +
        '<span class="chip ' + (schedulerOn ? "ok" : "bad") + '"><span class="dotpulse"></span>' +
        h(schedulerOn ? t("dash.scheduler_on") : t("dash.scheduler_off")) + "</span></div>" +
        '<div class="card-body">' +
        (upcoming.length
          ? '<div class="stack">' + upcoming.map((j) =>
              '<div class="spread"><div class="inline"><span class="chip accent mono">' + h(fmtTime(j.next_run)) +
              '</span><b style="font-size:12.5px">' + h(j.name) + "</b></div>" +
              '<span class="tiny mute">' + h(relTime(j.next_run)) + "</span></div>"
            ).join("") + "</div>"
          : '<div class="tiny mute">' + h(t("dash.empty_run")) + "</div>") +
        "</div></section>" +
      '<section class="card" style="margin-top:16px"><div class="card-head"><h2>' + ico("activity") + h(t("dash.activity")) + "</h2></div>" +
        '<div class="card-body"><div class="bars">' + bars + "</div>" +
        '<div class="inline tiny mute" style="margin-top:10px"><span class="chip ok"><span class="dotpulse"></span>' + h(t("dash.stat.sent")) + " " + num(c.sent) + "</span>" +
        '<span class="chip bad">' + h(t("dash.stat.failed")) + " " + num(c.failed) + "</span></div></div></section>";

    if (!c.jobs) {
      right +=
        '<section class="card" style="margin-top:16px"><div class="card-head"><h2>' + ico("sparkles") + h(t("dash.quick_start")) + "</h2></div>" +
        '<div class="card-body"><div class="stack">' +
        [
          ["qs.feeds_t", "qs.feeds_d", "feeds", "rss"],
          ["qs.channels_t", "qs.channels_d", "channels", "send"],
          ["qs.jobs_t", "qs.jobs_d", "jobs", "clock"],
        ].map((q) =>
          '<button class="ditem" data-act="nav.item" data-page="' + q[2] + '" style="border:1px solid var(--border)">' +
            '<span class="di">' + ico(q[3]) + "</span>" +
            '<span class="dtext"><b>' + h(t("dash." + q[0])) + "</b><span>" + h(t("dash." + q[1])) + "</span></span></button>"
        ).join("") + "</div></div></section>";
    }

    html += '<div class="grid side" style="margin-top:16px"><div>' + left + '</div><div>' + right + "</div></div>";
    view.innerHTML = html;
  }

  function logLine(l) {
    const lvl = (l.level || "info").toLowerCase();
    return (
      '<div class="logline"><span class="lt">' + h(fmtLogTime(l.created_at)) + '</span>' +
      '<span class="lv ' + h(lvl) + '">' + h(lvl) + "</span>" +
      '<span class="lm">' + h(l.message) + "</span></div>"
    );
  }

  function itemRow(it, opts) {
    opts = opts || {};
    const title = isFa() && it.title_fa ? it.title_fa : it.title;
    const status = it.status || "new";
    const statusMap = { sent: ["ok", "archive.status_sent"], failed: ["bad", "archive.status_failed"], filtered: ["warn", "archive.status_filtered"], new: ["info", "archive.status_new"] };
    const st = statusMap[status] || ["info", "archive.status_new"];
    const thumb = it.image
      ? '<span class="ithumb"><img src="' + h(it.image) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'"></span>'
      : '<span class="ithumb">' + ico("image") + "</span>";
    const acts = opts.compact
      ? ""
      : '<div class="iact">' +
        iconBtn("eye", "item.preview", it.id, "ghost", t("common.preview")) +
        iconBtn("send", "item.resend", it.id, "ghost", t("archive.resend")) +
        iconBtn("trash", "item.del", it.id, "ghost", t("common.delete")) + "</div>";
    return (
      '<div class="irow">' + thumb +
        '<div class="ibody"><div class="ititle" dir="auto">' + h(title) + "</div>" +
        '<div class="isub"><span class="chip ' + st[0] + '">' + h(t(st[1])) + "</span>" +
        (it.topic ? '<span class="chip emoji-tile">' + h(String(it.topic).split("#")[0].trim()) + "</span>" : "") +
        (it.feed_title ? "<span>" + h(it.feed_title) + "</span>" : "") +
        '<span class="sep">·</span><span>' + h(relTime(it.posted_at || it.created_at)) + "</span>" +
        (it.error ? '<span class="sep">·</span><span style="color:var(--bad)">' + h(String(it.error).slice(0, 60)) + "</span>" : "") +
        "</div></div>" + acts +
      "</div>"
    );
  }

  /* ── feeds ────────────────────────────────────────────────────────────── */

  async function renderFeeds(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:35%"></div></div></div>';
    await loadFeeds();
    const rows = S.feeds.length
      ? S.feeds.map(feedRow).join("")
      : emptyBox("rss", t("feeds.empty"), t("feeds.empty_hint"), btn(t("feeds.add"), "feed.new", { cls: "primary sm", icon: "plus" }));

    view.innerHTML =
      pageHead(t("feeds.title"), t("feeds.subtitle"),
        '<div class="feed-primary-action">' + btn(t("feeds.check_all"), "feed.checkAll", { cls: "primary", icon: "refresh", extra: S.feedBulk || S.feedChecks.size || !S.feeds.length ? " disabled" : "" }) + '</div>' +
        btn(t("feeds.catalog"), "feed.catalog", { cls: "ghost", icon: "rss" }) +
        btn(t("feeds.bulk"), "feed.bulk", { cls: "ghost", icon: "layers" }) +
        btn(t("feeds.test_url"), "feed.test", { cls: "ghost", icon: "search" }) +
        btn(t("feeds.add"), "feed.new", { cls: "primary", icon: "plus" })) +
      '<div class="feed-progress" id="feedProgress" role="status" aria-live="polite">' + h(feedProgressText()) + '</div>' +
      '<section class="card"><div class="card-body flush"><div class="rows">' +
      (S.feeds.length
        ? '<div class="frow fhead"><div></div><div>' + h(t("common.source")) + "</div><div>" + h(t("common.status")) +
          '</div><div class="c-md">' + h(t("feeds.fresh")) + '</div><div class="c-md">' + h(t("feeds.last_check")) +
          '</div><div style="text-align:end">' + h(t("common.actions")) + "</div></div>"
        : "") + rows + "</div></div></section>";
  }

  function feedRow(f) {
    const col = colorOf(f.color);
    const url = f.show_url ? f.url : "••••••••••••";
    const status = f.last_status && String(f.last_status).startsWith("error")
      ? '<span class="chip bad">' + h(t("feeds.broken")) + "</span>"
      : f.last_status
        ? '<span class="chip ok">' + h(t("feeds.healthy")) + "</span>"
        : '<span class="chip">' + h(t("feeds.not_checked")) + "</span>";
    return (
      '<div class="frow" data-feed-row="' + f.id + '">' +
        '<div class="favatar" style="background:' + tint(col, 0.14) + ";border-color:" + tint(col, 0.4) + ";color:" + col + '">' + h(f.icon || "📰") + "</div>" +
        '<div class="fname"><b dir="auto">' + h(f.title) + "</b>" +
          '<span class="' + (f.show_url ? "" : "hidden_url") + '" title="' + h(f.url) + '">' + h(url) + "</span></div>" +
        "<div>" + status + "</div>" +
        '<div class="c-md"><span class="mono tiny">' + num(f.last_count || 0) + "</span></div>" +
        '<div class="c-md tiny mute">' + h(f.last_checked ? relTime(f.last_checked) : t("common.never")) + "</div>" +
        '<div class="iact" style="justify-content:flex-end">' + toggleEl("feed-enabled-" + f.id, Number(f.enabled), "feed.toggle", f.id) +
          (S.feedBulk || S.feedChecks.has(Number(f.id)) ? '<button class="btn xs icon ghost" disabled aria-label="' + h(t("feeds.check")) + '">' + ico("refresh") + '</button>' : iconBtn("refresh", "feed.check", f.id, "ghost", t("feeds.check"))) +
          iconBtn("edit", "feed.edit", f.id, "ghost", t("common.edit")) +
          iconBtn("trash", "feed.del", f.id, "ghost", t("common.delete")) + "</div>" +
      "</div>"
    );
  }

  function feedProgressText() {
    const b = S.feedBulk;
    return b ? t("feeds.check_progress", {done: num(b.done), total: num(b.total), ok: num(b.ok), failed: num(b.failed)}) : "";
  }
  function refreshFeedControls() {
    if (S.route !== "feeds") return;
    const progress = $("#feedProgress");
    if (progress) progress.textContent = feedProgressText();
    const all = $('[data-act="feed.checkAll"]');
    if (all) all.disabled = !!S.feedBulk || !!S.feedChecks.size || !S.feeds.length;
    S.feeds.forEach((feed) => {
      const row = $('[data-feed-row="' + feed.id + '"]');
      if (row) row.outerHTML = feedRow(feed);
    });
  }
  async function checkOneFeed(id) {
    id = Number(id);
    S.feedChecks.add(id);
    refreshFeedControls();
    try {
      const result = await api("/api/feeds/" + id + "/check", { method: "POST" });
      const feed = S.feeds.find((f) => Number(f.id) === id);
      if (feed) {
        feed.last_checked = new Date().toISOString();
        feed.last_status = result.ok ? "ok" : "error";
        if (result.ok) feed.last_count = result.in_window;
      }
      return result;
    } finally {
      S.feedChecks.delete(id);
      refreshFeedControls();
    }
  }

  function feedModal(feed) {
    const f = feed || { title: "", url: "", icon: "📰", color: "teal", show_url: 1, enabled: 1 };
    S.draft = { feedId: feed ? feed.id : null, color: f.color || "teal", icon: f.icon || "📰" };
    const body =
      '<form data-form="feed" id="feedForm">' +
        field(t("common.name"), '<input type="text" name="title" value="' + h(f.title) + '" placeholder="' + h(t("feeds.name_ph")) + '" dir="auto">') +
        field(t("common.url"), '<input class="ltr" type="url" name="url" value="' + h(f.url) + '" placeholder="https://example.com/rss" required>', t("feeds.url_hint")) +
        '<div class="sep-row"></div>' +
        '<div class="spread" style="margin-bottom:10px"><b style="font-size:12.5px">' + h(t("feeds.appearance")) +
          '</b><span class="tiny mute">' + h(t("feeds.appearance_hint")) + "</span></div>" +
        '<div class="form-grid">' +
          '<div class="span2">' + field(t("common.icon"),
            '<div class="inline"><input type="text" name="icon" id="feedIcon" value="' + h(f.icon) + '" style="width:74px;text-align:center;font-size:17px" maxlength="4" dir="ltr">' +
            '<span class="inline" id="emojiRow">' + EMOJIS.map((e) => '<button type="button" class="pick" data-act="feed.emoji" data-emoji="' + e + '">' + e + "</button>").join("") + "</span></div>") + "</div>" +
          '<div class="span2">' + field(t("common.color"),
            '<div class="inline" id="colorRow">' + Object.keys(COLORS).map((ck) =>
              '<button type="button" class="pick' + (ck === (f.color || "teal") ? " on" : "") + '" data-act="feed.color" data-color="' + ck + '">' +
              '<span class="color-dot" style="background:' + COLORS[ck] + '"></span>' + h(ck) + "</button>").join("") + "</div>") + "</div>" +
        "</div>" +
        '<div class="checkline"><button type="button" class="toggle' + (Number(f.show_url) ? " on" : "") + '" data-act="tg" data-tg="show_url"></button>' +
          '<span class="ct"><b>' + h(t("feeds.show_url")) + "</b><span>" + h(t("feeds.show_url_hint")) + "</span></span></div>" +
        '<div class="checkline"><button type="button" class="toggle' + (Number(f.enabled) ? " on" : "") + '" data-act="tg" data-tg="enabled"></button>' +
          '<span class="ct"><b>' + h(t("common.enabled")) + "</b></span></div>" +
      "</form>";
    openModal({
      title: feed ? t("feeds.edit_title") : t("feeds.add_title"),
      wide: true,
      body: body,
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="feedForm">' + t("common.save") + "</button>",
    });
  }

  function feedTestModal() {
    openModal({
      title: t("feeds.test_url"),
      body:
        '<form data-form="feedtest" id="feedTestForm">' +
        field(t(("common.url")), '<input class="ltr" type="url" name="url" placeholder="https://feeds.bbci.co.uk/persian/rss.xml" required>') +
        '<div id="feedTestResult"></div></form>',
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="feedTestForm">' + t("common.test") + "</button>",
    });
  }

  function bulkModal() {
    openModal({
      title: t("feeds.bulk"),
      body:
        '<form data-form="bulk" id="bulkForm">' +
        field(t("feeds.bulk_hint"), '<textarea class="code" name="text" rows="7" placeholder="https://site.ir/rss\nhttps://other.com/feed"></textarea>') +
        "</form>",
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="bulkForm">' + t("common.add") + "</button>",
    });
  }

  /* ── topics ───────────────────────────────────────────────────────────── */

  async function renderTopics(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:30%"></div></div></div>';
    await loadTopics();
    const cards = S.topics.map((tp) => {
      const kws = String(tp.keywords || "").split(/[,،]/).map((k) => k.trim()).filter(Boolean);
      return (
        '<div class="jobcard' + (Number(tp.enabled) ? "" : " off") + '">' +
          '<div class="jobtop"><div class="inline"><span class="emoji-tile" style="font-size:20px">' + h(tp.emoji || "🏷️") + "</span>" +
            '<div><b dir="auto">' + h(tp.name) + '</b><div class="tiny mute">' + h(tp.name_en || "") + "</div></div></div>" +
            toggleEl("topic-" + tp.id, Number(tp.enabled), "topic.toggle", tp.id) + "</div>" +
          '<div class="jobmeta">' + kws.slice(0, 7).map((k) => '<span class="chip">' + h(k) + "</span>").join("") +
            (kws.length > 7 ? '<span class="chip">+' + num(kws.length - 7) + "</span>" : "") + "</div>" +
          '<div class="jobfoot"><span class="tiny mute">' + h(t("topics.count_kw", { n: num(kws.length) })) + "</span><div class=\"btns\">" +
            iconBtn("edit", "topic.edit", tp.id, "ghost", t("common.edit")) +
            iconBtn("trash", "topic.del", tp.id, "ghost", t("common.delete")) + "</div></div>" +
        "</div>"
      );
    }).join("");

    view.innerHTML =
      pageHead(t("topics.title"), t("topics.subtitle"),
        btn(t("topics.test"), "topic.test", { cls: "ghost", icon: "zap" }) +
        btn(t("topics.add"), "topic.new", { cls: "primary", icon: "plus" })) +
      '<div class="grid c3">' + (cards || "") + "</div>" +
      (S.topics.length ? "" : '<section class="card"><div class="card-body">' + emptyBox("tag", t("common.empty"), "") + "</div></section>");
  }

  function topicModal(topic) {
    const tp = topic || { name: "", name_en: "", emoji: "🏷️", keywords: "", enabled: 1 };
    S.draft = { topicId: topic ? topic.id : null, emoji: tp.emoji || "🏷️" };
    openModal({
      title: topic ? t("topics.edit_title") : t("topics.add_title"),
      body:
        '<form data-form="topic" id="topicForm">' +
        '<div class="form-grid">' +
          '<div class="span2">' + field(t("topics.emoji"),
            '<div class="inline"><input type="text" name="emoji" id="topicEmoji" value="' + h(tp.emoji || "") + '" style="width:70px;text-align:center;font-size:16px" maxlength="4" dir="ltr">' +
            '<span class="inline">' + EMOJIS.map((e) => '<button type="button" class="pick" data-act="topic.emoji" data-emoji="' + e + '">' + e + "</button>").join("") + "</span></div>") + "</div>" +
          field(t("topics.name"), '<input type="text" name="name" value="' + h(tp.name) + '" dir="auto" required>') +
          field(t("topics.name_en"), '<input class="ltr" type="text" name="name_en" value="' + h(tp.name_en || "") + '">') +
          '<div class="span2">' + field(t("topics.keywords"),
            '<textarea name="keywords" rows="3" dir="auto" placeholder="' + h(t("topics.keywords_hint")) + '">' + h(tp.keywords || "") + "</textarea>", t("topics.keywords_hint")) + "</div>" +
        "</div>" +
        '<div class="checkline">' + toggleEl("enabled", Number(tp.enabled)) + '<span class="ct"><b>' + h(t("common.enabled")) + "</b></span></div>" +
        "</form>",
      wide: true,
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="topicForm">' + t("common.save") + "</button>",
    });
  }

  function topicTestModal() {
    openModal({
      title: t("topics.test"),
      body:
        '<form data-form="topictest" id="topicTestForm">' +
        field(t("topics.test_title_ph"), '<input type="text" name="title" dir="auto" required>') +
        field(t("topics.test_summary_ph"), '<textarea name="summary" rows="2" dir="auto"></textarea>') +
        '<div id="topicTestResult"></div></form>',
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="topicTestForm">' + t("common.test") + "</button>",
    });
  }

  /* ── channels ─────────────────────────────────────────────────────────── */

  async function renderChannels(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:30%"></div></div></div>';
    await loadDests();
    const cards = S.dests.map((d) => {
      const p = platform(d.platform);
      const testChip =
        d.last_test_ok === 1 ? '<span class="chip ok">' + ico("check") + h(t("channels.last_test_ok")) + "</span>"
          : d.last_test_ok === 0 ? '<span class="chip bad">' + ico("alert") + h(t("channels.last_test_fail")) + "</span>"
            : "";
      return (
        '<div class="chcard">' +
          '<div class="spread"><div class="inline"><span class="plat">' + platIcon(d.platform) + "</span>" +
            "<div><b style=\"font-size:13px\" dir=\"auto\">" + h(d.name) + '</b><div class="tiny mute">' + h(platName(p)) + "</div></div></div>" +
            toggleEl("dest-" + d.id, Number(d.enabled), "dest.toggle", d.id) + "</div>" +
          '<div><div class="kv"><span>' + h(t("channels.chat_id")) + '</span><b>' + h(d.chat_id) + "</b></div>" +
            '<div class="kv"><span>' + h(t("channels.token")) + '</span><b>' + h(d.has_token ? d.bot_token : "—") + "</b></div>" +
            '<div class="kv"><span>' + h(t("channels.topic_filter")) + '</span><b class="txt">' + h(d.topic_filter || t("channels.all_topics")) + "</b></div>" +
            (d.footer ? '<div class="kv"><span>' + h(t("channels.footer")) + '</span><b class="txt">' + h(d.footer) + "</b></div>" : "") + "</div>" +
          '<div class="jobmeta">' +
            (p.supports_photo ? '<span class="chip ok">' + ico("image") + h(t("channels.photo_badge")) + "</span>" : '<span class="chip warn">' + h(t("channels.no_photo")) + "</span>") +
            (d.has_token ? '<span class="chip ok">' + h(t("channels.connected")) + "</span>" : '<span class="chip bad">' + h(t("channels.needs_token")) + "</span>") +
            testChip + "</div>" +
          '<div class="jobfoot"><span class="tiny mute">' + h(d.last_test_at ? relTime(d.last_test_at) : "") + '</span><div class="btns">' +
            iconBtn("shield", "dest.verify", d.id, "ghost", t("channels.verify")) +
            iconBtn("radio", "dest.test", d.id, "soft", t("common.test")) +
            iconBtn("edit", "dest.edit", d.id, "ghost", t("common.edit")) +
            iconBtn("trash", "dest.del", d.id, "ghost", t("common.delete")) + "</div></div>" +
        "</div>"
      );
    }).join("");

    view.innerHTML =
      pageHead(t("channels.title"), t("channels.subtitle"),
        btn(t("channels.add"), "dest.new", { cls: "primary", icon: "plus" })) +
      (S.dests.length ? '<div class="grid c3">' + cards + "</div>"
        : '<section class="card"><div class="card-body">' +
          emptyBox("send", t("channels.empty"), t("channels.empty_hint"), btn(t("channels.add"), "dest.new", { cls: "primary sm", icon: "plus" })) +
          "</div></section>") +
      '<section class="card" style="margin-top:16px"><div class="card-head"><h2>' + ico("book") + h(t("channels.guide")) + "</h2></div>" +
        '<div class="card-body"><div class="grid c3">' +
        ((S.meta && S.meta.platforms) || []).map((p) =>
          '<div class="chcard"><div class="inline"><span class="plat">' + platIcon(p.id) + "</span><b>" + h(platName(p)) + "</b></div>" +
          '<div class="tiny mute">' + h(isFa() ? p.hint_fa : p.hint_en) + "</div>" +
          '<div class="tiny mute">' + h(isFa() ? p.token_hint_fa : p.token_hint_en) + "</div></div>"
        ).join("") + "</div></div></section>";
  }

  function platformRule(id) {
    const list = (S.meta && S.meta.platform_rules) || [];
    return list.find((r) => r.id === id) || { text: 4096, caption: 1024, html: true, photo: "url_or_upload", min_interval: 3, notes_fa: "", notes_en: "" };
  }

  function destRulesHtml(platformId) {
    const r = platformRule(platformId);
    const photoLabel = r.photo === "none" ? t("channels.rule_no_photo")
      : r.photo === "upload" ? t("channels.rule_photo_upload")
        : t("channels.rule_photo_url");
    const rows = [
      [t("channels.rule_text"), num(r.text)],
      [t("channels.rule_caption"), num(r.caption)],
      [t("channels.rule_photo"), photoLabel],
      [t("channels.rule_interval"), num(r.min_interval) + "s"],
      [t("channels.rule_format"), r.html ? "HTML" : t("channels.rule_plain")],
    ];
    return '<div class="rules-head">' + ico("shield") + "<b>" + h(t("channels.rules_title")) + "</b></div>" +
      '<div class="rules-grid">' + rows.map(([k, v]) =>
        '<div class="kv"><span>' + h(k) + '</span><b dir="auto">' + h(String(v)) + "</b></div>").join("") + "</div>" +
      '<p class="tiny mute">' + h(isFa() ? r.notes_fa : r.notes_en) + "</p>" +
      (r.doc ? '<a class="tiny link" href="' + h(r.doc) + '" target="_blank" rel="noopener">' + h(t("channels.rules_doc")) + "</a>" : "");
  }

  function destModal(dest) {
    const d = dest || { name: "", platform: "telegram", chat_id: "", bot_token: "", topic_filter: "", footer: "", parse_mode: "HTML", enabled: 1 };
    openModal({
      title: dest ? t("channels.edit_title") : t("channels.add_title"),
      body:
        '<form data-form="dest" id="destForm">' +
        '<div class="form-grid">' +
          field(t("common.name"), '<input type="text" name="name" value="' + h(d.name) + '" dir="auto">') +
          field(t("channels.platform"),
            '<select name="platform" data-dest-platform>' + ((S.meta && S.meta.platforms) || []).map((p) =>
              '<option value="' + p.id + '"' + (p.id === d.platform ? " selected" : "") + ">" + h(platName(p)) + "</option>").join("") + "</select>") +
          '<div class="span2">' + field(t("channels.chat_id"),
            '<input class="ltr" type="text" name="chat_id" value="' + h(d.chat_id) + '" placeholder="' + h(t("channels.chat_ph")) + '" required>',
            t("channels.chat_hint")) + "</div>" +
          '<div class="span2">' + field(t("channels.token"),
            '<input class="ltr" type="text" name="bot_token" value="' + h(d.bot_token || "") + '" placeholder="' + h(t("channels.token_ph")) + '">',
            t("channels.token_hint")) + "</div>" +
          field(t("channels.topic_filter"), '<input type="text" name="topic_filter" value="' + h(d.topic_filter) + '" dir="auto" placeholder="' + h(t("channels.topic_filter_ph")) + '">', t("channels.topic_filter_hint")) +
          field(t("channels.parse_mode"), '<select name="parse_mode" data-dest-mode>' + ["HTML", "TEXT"].map((m) =>
            '<option value="' + m + '"' + (m === (String(d.parse_mode || "HTML").toUpperCase() === "HTML" ? "HTML" : "TEXT") ? " selected" : "") + ">" + m + "</option>").join("") + "</select>", t("channels.parse_mode_hint")) +
          '<div class="span2">' + field(t("channels.footer"), '<input type="text" name="footer" value="' + h(d.footer) + '" dir="auto" placeholder="' + h(t("channels.footer_none")) + '">') + "</div>" +
        "</div>" +
        '<div class="rules-box" id="destRules">' + destRulesHtml(d.platform) + "</div>" +
        '<div class="checkline">' + toggleEl("enabled", Number(d.enabled)) + '<span class="ct"><b>' + h(t("common.enabled")) + "</b></span></div>" +
        "</form>",
      wide: true,
      onMount: () => {
        const form = document.getElementById("destForm");
        if (!form) return;
        const plat = form.querySelector("[data-dest-platform]");
        const rules = document.getElementById("destRules");
        const mode = form.querySelector("[data-dest-mode]");
        const sync = () => {
          const id = plat ? plat.value : "telegram";
          if (rules) rules.innerHTML = destRulesHtml(id);
          const html = platformRule(id).html;
          if (mode) {
            mode.disabled = !html;
            if (!html) mode.value = "TEXT";
            else if (!mode.value) mode.value = "HTML";
          }
        };
        if (plat) plat.addEventListener("change", sync);
        sync();
      },
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="destForm">' + t("common.save") + "</button>",
    });
  }

  /* ── jobs ─────────────────────────────────────────────────────────────── */

  async function renderJobs(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:30%"></div></div></div>';
    await Promise.all([loadJobs(), loadFeeds(), loadTopics(), loadDests()]);
    const cards = S.jobs.map(jobCard).join("");
    view.innerHTML =
      pageHead(t("jobs.title"), t("jobs.subtitle"),
        btn(t("jobs.add"), "job.new", { cls: "primary", icon: "plus" }) +
        btn(t("nav.sub.dry"), "job.dryAll", { cls: "ghost", icon: "eye" })) +
      (S.jobs.length ? '<div class="grid c2">' + cards + "</div>"
        : '<section class="card"><div class="card-body">' +
          emptyBox("clock", t("jobs.empty"), t("jobs.empty_hint"), btn(t("jobs.add"), "job.new", { cls: "primary sm", icon: "plus" })) +
          "</div></section>");
  }

  function jobCard(j) {
    const times = safeJson(j.schedule_times, []);
    const feedIds = (j.feed_ids || []).map(Number);
    const topicIds = (j.topic_ids || []).map(Number);
    const destIds = (j.destination_ids || []).map(Number);
    const liveFeeds = (S.feeds || []).filter((f) => Number(f.enabled)).map((f) => Number(f.id));
    const liveDests = (S.dests || []).filter((d) => Number(d.enabled)).map((d) => Number(d.id));
    const usableFeeds = feedIds.length ? feedIds.filter((id) => liveFeeds.indexOf(id) >= 0) : liveFeeds;
    const usableDests = destIds.length ? destIds.filter((id) => liveDests.indexOf(id) >= 0) : liveDests;

    const when = times.length
      ? times.map((x) => '<span class="tchip">' + h(x) + "</span>").join("")
      : Number(j.interval_minutes)
        ? '<span class="tchip">' + h(t("jobs.every", { n: num(j.interval_minutes) })) + "</span>"
        : '<span class="tchip">' + h(t("jobs.no_schedule")) + "</span>";

    const flags = [];
    if (Number(j.translate)) flags.push('<span class="chip accent">' + ico("globe") + h(t("jobs.translate_on")) + "</span>");
    if (Number(j.source_check)) flags.push('<span class="chip info">' + h(t("jobs.source_check")) + "</span>");
    if (Number(j.send_image)) flags.push('<span class="chip info">' + ico("image") + h(t("jobs.image_badge")) + "</span>");
    flags.push('<span class="chip">' + ico("clock") + h(t("jobs.window_chip", { n: num(j.window_hours) })) + "</span>");

    const metric = (label, value, zero) =>
      '<div class="jc-m' + (zero ? " zero" : "") + '"><b dir="ltr">' + h(String(value)) + "</b><span>" + h(label) + "</span></div>";

    const warn = (text, page, action) =>
      '<div class="jcard-warn">' + ico("alert") + "<span>" + h(text) + "</span>" +
      '<button class="btn ghost sm" data-act="nav.item" data-page="' + page + '">' + h(action) + "</button></div>";

    const warnings = [];
    if (!usableFeeds.length) warnings.push(warn(t("jobs.warn_no_feeds"), "feeds", t("jobs.fix_feeds")));
    if (!usableDests.length) warnings.push(warn(t("jobs.warn_no_channels"), "channels", t("jobs.fix_channels")));

    const cap = Number(j.max_items) > 0 ? num(j.max_items) : "∞";

    return (
      '<div class="jcard' + (Number(j.enabled) ? "" : " off") + '">' +
        '<div class="jc-head"><div class="jc-id">' +
          '<b dir="auto">' + h(j.name) + "</b>" +
          '<div class="jc-line"><span class="jc-state ' + (Number(j.enabled) ? "on" : "off") + '">' +
            h(t(Number(j.enabled) ? "jobs.state_on" : "jobs.state_off")) + "</span><span>·</span>" +
            "<span>" + h(t("dash.next_run")) + ": " + h(j.next_run ? fmtDate(j.next_run) : t("jobs.no_schedule")) + "</span>" +
          "</div></div>" +
          toggleEl("job-" + j.id, Number(j.enabled), "job.toggle", j.id) +
        "</div>" +
        '<div class="jc-when">' + when + flags.join("") + "</div>" +
        '<div class="jc-metrics">' +
          metric(t("jobs.m_feeds"), usableFeeds.length, !usableFeeds.length) +
          metric(t("jobs.m_topics"), topicIds.length, false) +
          metric(t("jobs.m_channels"), usableDests.length, !usableDests.length) +
          metric(t("jobs.m_cap"), cap, false) +
        "</div>" +
        warnings.join("") +
        '<div class="jc-foot"><span class="tiny mute">' +
          h(j.last_run ? t("jobs.last_run") + ": " + relTime(j.last_run) : "—") + "</span>" +
          '<div class="btns">' +
            iconBtn("play", "job.run", j.id, "primary", t("jobs.run_now")) +
            iconBtn("eye", "job.dry", j.id, "ghost", t("jobs.dry_run")) +
            iconBtn("edit", "job.edit", j.id, "ghost", t("common.edit")) +
            iconBtn("trash", "job.del", j.id, "ghost", t("common.delete")) +
          "</div></div>" +
      "</div>"
    );
  }

  function picker(kind, items, selected, render) {
    if (!items.length) return '<div class="picker"><span class="tiny mute">' + h(t("common.empty")) + "</span></div>";
    return (
      '<div class="picker" data-kind="' + kind + '">' +
      items.map((it) => {
        const on = selected.indexOf(Number(it.id)) >= 0;
        return (
          '<button type="button" class="pick' + (on ? " on" : "") + '" data-act="draft.pick" data-kind="' + kind + '" data-id="' + it.id + '">' +
          '<span class="tick">' + (on ? ico("check") : "") + "</span>" + render(it) + "</button>"
        );
      }).join("") + "</div>"
    );
  }

  function jobModal(job) {
    const j = job || {
      name: "", enabled: 1, schedule_times: "[]", interval_minutes: 0, window_hours: 24,
      max_items: 8, translate: 1, include_summary: 1, send_image: 1, only_unseen: 1, source_check: 0,
      feed_ids: [], topic_ids: [], destination_ids: [],
    };
    S.draft = {
      jobId: job ? job.id : null,
      times: safeJson(j.schedule_times, []).slice(),
      feed_ids: (j.feed_ids || []).map(Number),
      topic_ids: (j.topic_ids || []).map(Number),
      destination_ids: (j.destination_ids || []).map(Number),
    };
    openModal({
      title: job ? t("jobs.edit_title") : t("jobs.add_title"),
      wide: true,
      body:
        '<form data-form="job" id="jobForm">' +
        '<div class="form-grid">' +
          '<div class="span2">' + field(t("jobs.name"), '<input type="text" name="name" value="' + h(j.name) + '" placeholder="' + h(t("jobs.name_ph")) + '" dir="auto" required>') + "</div>" +
          '<div class="span2">' + field(t("jobs.schedule"),
            '<div id="timeWrap" class="inline">' + draftTimes() + "</div>" +
            '<div class="inline" style="margin-top:8px"><input type="time" name="newtime" id="newTime" style="width:130px" dir="ltr">' +
            '<button type="button" class="btn sm ghost" data-act="draft.addtime">' + ico("plus") + "<span>" + h(t("jobs.add_time")) + "</span></button></div>",
            t("jobs.schedule_hint")) + "</div>" +
          field(t("jobs.interval"), '<input class="ltr" type="number" name="interval_minutes" min="0" step="5" value="' + Number(j.interval_minutes || 0) + '">', t("jobs.interval_hint")) +
          field(t("jobs.window"), '<input class="ltr" type="number" name="window_hours" min="1" max="168" value="' + Number(j.window_hours || 24) + '">', t("jobs.window_hint")) +
          field(t("jobs.max_items"), '<input class="ltr" type="number" name="max_items" min="1" max="40" value="' + Number(j.max_items || 8) + '">') +
          '<div style="align-self:end;padding-bottom:13px"><span class="chip accent">' + ico("zap") + h(t("jobs.per_item")) + "</span></div>" +
        "</div>" +
        '<div class="sep-row"></div>' +
        '<div class="form-grid">' +
          '<div class="span2">' + field(t("jobs.feeds_pick"), '<div id="pickFeeds">' + picker("feed_ids", S.feeds, S.draft.feed_ids, (f) => h(f.title)) + "</div>", t("jobs.picks_feeds_hint")) + "</div>" +
          '<div class="span2">' + field(t("jobs.topics_pick"), '<div id="pickTopics">' + picker("topic_ids", S.topics, S.draft.topic_ids, (x) => h((x.emoji || "") + " " + x.name)) + "</div>", t("jobs.picks_topics_hint")) + "</div>" +
          '<div class="span2">' + field(t("jobs.destinations_pick"), '<div id="pickDests">' + picker("destination_ids", S.dests, S.draft.destination_ids, (d) => h(d.name + " · " + d.chat_id)) + "</div>") + "</div>" +
        "</div>" +
        '<div class="sep-row"></div>' +
        '<div class="form-grid">' +
          '<div class="checkline">' + toggleEl("translate", Number(j.translate)) + '<span class="ct"><b>' + h(t("jobs.translate")) + "</b></span></div>" +
          '<div class="checkline">' + toggleEl("include_summary", Number(j.include_summary)) + '<span class="ct"><b>' + h(t("jobs.summary")) + "</b></span></div>" +
          '<div class="checkline">' + toggleEl("send_image", Number(j.send_image)) + '<span class="ct"><b>' + h(t("jobs.image")) + "</b></span></div>" +
          '<details class="span2"><summary>' + h(t("jobs.message_options")) + '</summary><p class="tiny mute">' + h(t("jobs.message_options_hint")) + '</p><div class="form-grid">' +
          '<div class="checkline">' + toggleEl("show_topic", Number(j.show_topic == null ? 1 : j.show_topic)) + '<span class="ct"><b>' + h(t("jobs.show_topic")) + "</b></span></div>" +
          '<div class="checkline">' + toggleEl("show_hashtag", Number(j.show_hashtag == null ? 1 : j.show_hashtag)) + '<span class="ct"><b>' + h(t("jobs.show_hashtag")) + "</b></span></div>" +
          '<div class="checkline">' + toggleEl("show_link", Number(j.show_link == null ? 1 : j.show_link)) + '<span class="ct"><b>' + h(t("jobs.show_link")) + "</b></span></div>" +
          '<div class="checkline">' + toggleEl("show_source", Number(j.show_source == null ? 1 : j.show_source)) + '<span class="ct"><b>' + h(t("jobs.show_source")) + "</b></span></div>" +
          '<div class="checkline">' + toggleEl("show_signature", Number(j.show_signature == null ? 1 : j.show_signature)) + '<span class="ct"><b>' + h(t("jobs.show_signature")) + "</b></span></div>" +
          '</div></details>' +
          '<div class="checkline">' + toggleEl("only_unseen", Number(j.only_unseen)) + '<span class="ct"><b>' + h(t("jobs.unseen")) + "</b></span></div>" +
          '<div class="span2 checkline">' + toggleEl("source_check", Number(j.source_check || 0)) + '<span class="ct"><b>' + h(t("jobs.source_check")) + '</b><small>' + h(t("jobs.source_check_hint")) + "</small></span></div>" +
          '<div class="checkline">' + toggleEl("enabled", Number(j.enabled)) + '<span class="ct"><b>' + h(t("jobs.enabled")) + "</b></span></div>" +
        "</div>" +
        "</form>",
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="jobForm">' + t("common.save") + "</button>",
    });
  }

  function draftTimes() {
    if (!S.draft || !S.draft.times.length)
      return '<span class="tiny mute">' + h(t("jobs.no_time")) + "</span>";
    return S.draft.times
      .map((x) => '<span class="tchip" style="display:inline-flex;align-items:center;gap:5px">' + h(x) +
        '<button type="button" data-act="draft.rmtime" data-time="' + h(x) + '" style="border:0;background:transparent;color:inherit;cursor:pointer;padding:0;display:grid;place-items:center">' +
        '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></span>')
      .join("");
  }

  function showReport(report) {
    if (!report || report.ok === false) {
      const code = (report && report.error_code) || "unknown";
      toast(t("err." + code) !== "err." + code ? t("err." + code) : errMsg({ message: code }), "err");
      if (!report || !report.events) return;
    }
    const bars = [
      ["jobs.result_fetched", report.fetched, "acc"],
      ["jobs.result_window", report.in_window, ""],
      ["jobs.result_new", report.matched || report.new, ""],
      ["jobs.result_translated", report.translated, "acc"],
      ["jobs.result_sent", report.sent, "ok"],
      ["jobs.result_failed", report.failed, "bad"],
      ["jobs.result_skipped", report.skipped, ""],
      ["jobs.result_images", report.images, ""],
    ]
      .map((b) => '<div class="runbar ' + b[2] + (Number(b[1] || 0) === 0 ? " zero" : "") + '"><b>' +
        num(b[1] || 0) + "</b><span>" + h(t(b[0])) + "</span></div>")
      .join("");

    const events = (report.events || []).map((ev) => {
      const key = "ev." + ev.code;
      const dict = I18N[S.lang] || I18N.fa;
      const text = dict[key] ? t(key, ev.params || {}) : ev.code;
      const lvl = ev.level === "error" ? "bad" : ev.level === "warn" ? "warn" : "";
      return '<div class="list-line ' + lvl + '">' + ico(ev.level === "error" ? "alert" : ev.level === "warn" ? "info" : "check") + "<span>" + h(text) + "</span></div>";
    }).join("");

    const startEv = (report.events || []).find((e) => e.code === "run_start") || { params: {} };
    const windowH = (startEv.params || {}).window;
    const goBtn = (label, page) =>
      '<button class="btn soft sm" data-act="nav.item" data-page="' + page + '">' + h(label) + "</button>";
    const diagBox = (kind, titleKey, bodyKey, actions, params) =>
      '<div class="diag ' + kind + '"><span class="di">' + ico("alert") + "</span>" +
      '<div class="dt"><b>' + h(t(titleKey)) + "</b><p>" + h(t(bodyKey, params || {})) + "</p>" +
      (actions && actions.length ? '<div class="btns">' + actions.join("") + "</div>" : "") +
      "</div></div>";

    let diag = "";
    const code = report.error_code || "";
    if (code === "no_feeds") {
      diag = diagBox("bad", "report.diag_no_feeds_t", "report.diag_no_feeds_b", [goBtn(t("report.go_feeds"), "feeds")]);
    } else if (code === "no_destinations") {
      diag = diagBox("bad", "report.diag_no_dest_t", "report.diag_no_dest_b", [goBtn(t("report.go_channels"), "channels")]);
    } else if (!report.sent && !(report.matched > 0) && (report.in_window || 0) > 0) {
      diag = diagBox("warn", "report.diag_no_match_t", "report.diag_no_match_b",
        [goBtn(t("report.go_job"), "jobs")],
        { fetched: num(report.fetched || 0), window: num(windowH || 0) });
    }

    const previews = (report.previews || []).map((p) => {
      const msg = p.caption || p.message || p.text || "";
      return '<div class="previewbox" style="margin-bottom:8px" dir="auto">' + prettyHtml(String(msg).slice(0, 1800)) + "</div>";
    }).join("");

    openModal({
      title: t("jobs.report") + (report.dry_run ? " · " + t("jobs.dry_run") : "") + (report.job_name ? " · " + report.job_name : ""),
      wide: true,
      body:
        diag +
        '<div class="runbars">' + bars + "</div>" +
        '<div class="sep-row"></div>' + (events || '<div class="tiny mute">' + h(t("common.empty")) + "</div>") +
        (previews ? '<div class="sep-row"></div><div style="font-size:12px;font-weight:700;margin-bottom:8px">' + h(t("jobs.preview_msg")) + "</div>" + previews : ""),
      footer: '<button class="btn primary" data-act="modal.close">' + t("common.close") + "</button>",
    });
  }

  /* ── archive ──────────────────────────────────────────────────────────── */

  async function renderArchive(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:35%"></div></div></div>';
    const q = S.archive.q || "";
    const status = S.archive.status || "all";
    const data = await api("/api/items?status=" + encodeURIComponent(status) + "&q=" + encodeURIComponent(q) + "&limit=80");
    const counts = data.counts || {};
    const total = data.total || 0;
    const sent = counts.sent || 0;
    const tabs = [
      ["all", t("archive.all")],
      ["sent", t("archive.sent")],
      ["failed", t("archive.failed")],
      ["filtered", t("archive.filtered")],
    ]
      .map((x) => '<button class="tab' + (status === x[0] ? " on" : "") + '" data-act="archive.filter" data-status="' + x[0] + '">' + h(x[1]) + "</button>")
      .join("");

    view.innerHTML =
      pageHead(t("archive.title"), t("archive.subtitle", { total: num(total), sent: num(sent) }),
        '<div class="inline"><input type="search" id="archSearch" placeholder="' + h(t("archive.search_ph")) + '" value="' + h(q) + '" style="width:210px">' +
        btn(t("common.search"), "archive.search", { cls: "ghost", icon: "search" }) + "</div>" +
        btn(t("archive.clear"), "archive.clear", { cls: "danger sm", icon: "trash" })) +
      '<div class="tabs">' + tabs + "</div>" +
      '<section class="card"><div class="card-body flush"><div class="rows">' +
      ((data.items || []).length ? data.items.map((it) => itemRow(it)).join("")
        : emptyBox("inbox", t("archive.empty"), t("archive.empty_hint"))) +
      "</div></div></section>";

    const inp = $("#archSearch");
    if (inp) {
      inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ACTIONS["archive.search"](); });
      inp.addEventListener("input", () => { S.archive.q = inp.value; });
    }
  }

  /* ── logs ─────────────────────────────────────────────────────────────── */

  async function renderLogs(view) {
    const data = await api("/api/logs?limit=300");
    const logs = data.logs || [];
    view.innerHTML =
      pageHead(t("logs.title"), t("logs.subtitle"),
        btn(t("logs.send_to_creator"), "creators.bug", { cls: "ghost", icon: "alert" }) +
        btn(t("logs.refresh"), "reload", { cls: "ghost", icon: "refresh" })) +
      '<section class="card"><div class="card-body"><p class="logs-note">' + h(t("logs.scope")) + '</p>' +
      '<div class="logs-filters"><input id="logsSearch" type="search" placeholder="' + h(t("logs.search")) + '" aria-label="' + h(t("logs.search")) + '">' +
      '<select id="logsLevel" aria-label="' + h(t("logs.level")) + '"><option value="">' + h(t("logs.all_levels")) + '</option>' +
      [...new Set(logs.map((l) => l.level || "info"))].map((level) => '<option value="' + h(level) + '">' + h(level) + '</option>').join("") + '</select></div>' +
      '<div id="logsList" class="logs-list"></div></div></section>';
    const search = $("#logsSearch"), level = $("#logsLevel"), list = $("#logsList");
    function filter() {
      const q = search.value.trim().toLowerCase();
      const filtered = logs.filter((l) => (!level.value || (l.level || "info") === level.value) &&
        (!q || [l.message, l.level, l.code, l.job_id].join(" ").toLowerCase().includes(q)));
      list.innerHTML = filtered.length ? filtered.map(logLine).join("") : emptyBox("list", t("logs.empty"), "");
    }
    search.addEventListener("input", filter);
    level.addEventListener("change", filter);
    filter();
  }

  /* ── settings ─────────────────────────────────────────────────────────── */

  async function renderSettings(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:40%"></div></div></div>';
    const [s, rt] = await Promise.all([loadSettings(), api("/api/runtime")]);
    const providers = (S.meta && S.meta.translation_providers) || [];
    const provLabel = (id) => {
      const p = providers.find((x) => x.id === id);
      if (!p) return id;
      return isFa() ? p.name_fa : p.name_en;
    };
    const themes = (S.meta && S.meta.themes) || [];
    const langs = (S.meta && S.meta.languages) || [];

    const general =
      '<form data-form="settings-general" id="setGeneral">' +
      '<div class="form-grid">' +
        field(t("settings.panel_title"), '<input type="text" name="panel_title" value="' + h(s.panel_title) + '" dir="auto">') +
        field(t("common.timezone"), '<input class="ltr" type="text" name="timezone" value="' + h(s.timezone) + '" placeholder="Asia/Tehran">') +
        field(t("admin.default_theme"), '<select name="theme">' + themes.map((x) =>
          '<option value="' + x.id + '"' + (x.id === s.theme ? " selected" : "") + ">" + h(isFa() ? x.name_fa : x.name_en) + "</option>").join("") + "</select>") +
        field(t("admin.default_language"), '<select name="language">' + langs.map((x) =>
          '<option value="' + x.id + '"' + (x.id === s.language ? " selected" : "") + ">" + h(isFa() ? x.name_fa : x.name_en) + "</option>").join("") + "</select>") +
        '<div class="span2">' + field(t("settings.footer"), '<input type="text" name="global_footer" value="' + h(s.global_footer) + '" dir="auto">', t("settings.per_item_note")) + "</div>" +
        field(t("settings.max_chars"), '<input class="ltr" type="number" name="max_message_chars" min="400" max="4096" value="' + h(s.max_message_chars) + '">') +
        field(t("settings.feedback_webhook"), '<input class="ltr" type="url" name="feedback_webhook" value="' + h(s.feedback_webhook || "") + '" placeholder="https://">', t("settings.feedback_hint")) +
      "</div>" +
      '<div class="checkline">' + toggleEl("signature_enabled", Number(s.signature_enabled)) +
        '<span class="ct"><b>' + h(t("settings.signature")) + "</b></span></div>" +
      '<div class="inline" style="margin-top:4px"><button class="btn primary" data-act="submit" data-form-id="setGeneral">' + ico("check") + "<span>" + h(t("common.save")) + "</span></button></div>" +
      "</form>";

    const translation =
      '<form data-form="settings-translation" id="setTrans">' +
      '<div class="form-grid">' +
        field(t("settings.provider"), '<select name="translate_provider">' + providers.map((p) =>
          '<option value="' + p.id + '"' + (p.id === s.translate_provider ? " selected" : "") + ">" + h(provLabel(p.id)) + "</option>").join("") + "</select>", t("settings.provider_hint")) +
        field(t("settings.fallback"), '<select name="translate_fallback">' + providers.map((p) =>
          '<option value="' + p.id + '"' + (p.id === s.translate_fallback ? " selected" : "") + ">" + h(provLabel(p.id)) + "</option>").join("") + "</select>") +
        field(t("settings.base_url"), '<input class="ltr" type="url" name="deepseek_base_url" value="' + h(s.deepseek_base_url) + '">') +
        field(t("settings.model"), '<input class="ltr" type="text" name="deepseek_model" value="' + h(s.deepseek_model) + '">') +
        '<div class="span2">' + field(t("settings.api_key"),
          '<input class="ltr" type="text" name="deepseek_api_key" value="' + h(s.deepseek_api_key || "") + '" placeholder="sk-…" autocomplete="off">',
          s.deepseek_key_set ? t("settings.key_set") : t("settings.key_missing")) + "</div>" +
        '<div class="span2">' + field(t("settings.glossary"), '<textarea name="translate_glossary" rows="2" dir="auto">' + h(s.translate_glossary) + "</textarea>", t("settings.glossary_hint")) + "</div>" +
      "</div>" +
      '<div class="checkline">' + toggleEl("translate_post_edit", Number(s.translate_post_edit)) +
        '<span class="ct"><b>' + h(t("settings.post_edit")) + "</b></span></div>" +
      '<div class="checkline">' + toggleEl("translate_preserve", Number(s.translate_preserve)) +
        '<span class="ct"><b>' + h(t("settings.preserve")) + "</b></span></div>" +
      '<div class="inline" style="margin-top:4px"><button class="btn primary" data-act="submit" data-form-id="setTrans">' + ico("check") + "<span>" + h(t("common.save")) + "</span></button>" +
      '<button type="button" class="btn ghost" data-act="translate.test">' + ico("zap") + "<span>" + h(t("settings.test_translation")) + "</span></button></div>" +
      "</form>";

    const security =
      '<form data-form="settings-security" id="setSec">' +
      '<div class="form-grid">' +
        field(t("settings.current_password"), '<input class="ltr" type="password" name="current_password" autocomplete="current-password" required>') +
        field(t("settings.new_password"), '<input class="ltr" type="password" name="new_password" minlength="5" autocomplete="new-password" required>') +
      "</div>" +
      '<button class="btn primary" data-act="submit" data-form-id="setSec">' + ico("key") + "<span>" + h(t("settings.change_password")) + "</span></button>" +
      "</form>";

    const runtime =
      '<div class="stack">' +
      [["common.version", "v" + rt.version], ["settings.data_dir", rt.data_dir], ["common.timezone", rt.timezone],
       ["settings.uptime", uptime(rt.uptime_seconds)],
       ["settings.health", (rt.scheduler && rt.scheduler.enabled ? t("dash.scheduler_on") : t("dash.scheduler_off"))]]
        .map((row) => '<div class="kv"><span>' + h(t(row[0])) + '</span><b class="txt mono" dir="ltr" style="font-size:11px">' + h(row[1]) + "</b></div>")
        .join("") + "</div>";

    view.innerHTML =
      pageHead(t("settings.title"), t("settings.subtitle"), btn(t("admin.title"), "nav.item", { cls: "ghost", icon: "shield", extra: ' data-page="admin"' })) +
      '<div class="grid side"><div class="stack">' +
        card(t("settings.general"), "sliders", general) +
        card(t("settings.translation"), "globe", translation) +
        card(t("settings.security"), "shield", security) +
      "</div><div class=\"stack\">" +
        card(t("settings.publish"), "send",
          '<div class="list-line">' + ico("check") + "<span>" + h(t("settings.per_item")) + "</span></div>" +
          '<div class="list-line">' + ico("check") + "<span>" + h(t("settings.per_item_note")) + "</span></div>" +
          '<div class="list-line">' + ico("check") + "<span>" + h(t("settings.token_note")) + "</span></div>") +
        card(t("settings.runtime"), "server", runtime) +
      "</div></div>";
  }


  /* ── admin ────────────────────────────────────────────────────────────── */

  async function renderAdmin(view) {
    view.innerHTML = '<div class="card"><div class="card-body"><div class="skeleton" style="width:35%"></div></div></div>';
    const ov = await api("/api/admin/overview");
    const tabs = [
      ["links", t("admin.tab.links"), "link"],
      ["appearance", t("admin.tab.appearance"), "sun"],
      ["data", t("admin.tab.data"), "database"],
      ["access", t("admin.tab.access"), "key"],
    ]
      .map((x) => '<button class="tab' + (S.adminTab === x[0] ? " on" : "") + '" data-act="admin.tab" data-tab="' + x[0] + '">' + h(x[1]) + "</button>")
      .join("");

    let body = "";
    if (S.adminTab === "links") body = await adminLinks();
    else if (S.adminTab === "appearance") body = await adminAppearance();
    else if (S.adminTab === "data") body = adminData(ov);
    else body = adminAccess(ov);

    view.innerHTML =
      pageHead(t("admin.title"), t("admin.subtitle"),
        '<span class="chip accent mono">v' + h(ov.version) + "</span>" +
        btn("", "reload", { cls: "ghost", icon: "refresh" })) +
      (ov.password_is_bootstrap ? '<div class="banner">' + ico("alert") + "<span>" + h(t("settings.bootstrap_warning")) + "</span></div>" : "") +
      '<div class="tabs">' + tabs + "</div>" + body;
  }

  async function adminLinks() {
    await loadFeeds();
    const rows = S.feeds.map((f, idx) => {
      const col = colorOf(f.color);
      return (
        '<div class="frow" data-feed="' + f.id + '" style="grid-template-columns:34px minmax(0,1fr) 90px 132px">' +
          '<div class="favatar" style="width:30px;height:30px;background:' + tint(col, .14) + ";border-color:" + tint(col, .4) + ";color:" + col + ';font-size:14px">' + h(f.icon) + "</div>" +
          '<div class="fname"><b dir="auto">' + h(f.title) + "</b><span>" + h(f.show_url ? f.url : "••••••") + "</span></div>" +
          '<div class="inline" style="gap:6px"><span class="color-dot" style="background:' + col + '"></span>' +
          '<span class="tiny mute">' + h(f.color || "slate") + "</span></div>" +
          '<div class="iact" style="justify-content:flex-end">' +
            (idx > 0 ? iconBtn("arrowUp", "feed.up", f.id, "ghost", t("admin.move_up")) : "") +
            (idx < S.feeds.length - 1 ? iconBtn("arrowDown", "feed.down", f.id, "ghost", t("admin.move_down")) : "") +
            iconBtn("edit", "feed.edit", f.id, "ghost", t("common.edit")) +
            iconBtn("trash", "feed.del", f.id, "ghost", t("common.delete")) + "</div>" +
        "</div>"
      );
    }).join("");

    return (
      '<section class="card"><div class="card-head"><h2>' + ico("link") + h(t("nav.sub.only_links")) + "</h2>" +
        '<div class="btns">' + btn(t("feeds.bulk"), "feed.bulk", { cls: "ghost sm", icon: "layers" }) +
        btn(t("feeds.add"), "feed.new", { cls: "primary sm", icon: "plus" }) + "</div></div>" +
        '<div class="card-body"><div class="tiny mute" style="margin-bottom:12px">' + h(t("admin.links_hint")) + "</div></div>" +
        '<div class="card-body flush"><div class="rows">' +
        (S.feeds.length
          ? '<div class="frow fhead" style="grid-template-columns:34px minmax(0,1fr) 90px 132px"><div></div><div>' + h(t("common.source")) +
            "</div><div>" + h(t("admin.color")) +
            '</div><div style="text-align:end">' + h(t("common.actions")) + "</div></div>" + rows
          : emptyBox("link", t("feeds.empty"), t("feeds.empty_hint"))) +
        "</div></div></section>"
    );
  }

  async function adminAppearance() {
    const s = await loadSettings();
    const themes = (S.meta && S.meta.themes) || [];
    const langs = (S.meta && S.meta.languages) || [];
    const themeCards = themes.map((x) =>
      '<button type="button" class="pick opt' + (S.theme === x.id ? " on" : "") + '" data-act="theme.set" data-theme="' + x.id + '">' +
      '<span class="swatch ' + x.id + '"></span>' +
      "<span>" + h(isFa() ? x.name_fa : x.name_en) + "<small>" + (x.mode === "dark" ? "dark" : "light") + "</small></span>" +
      (S.theme === x.id ? '<span class="tick right">' + ico("check") + "</span>" : "") + "</button>").join("");
    const langCards = langs.map((x) =>
      '<button type="button" class="pick opt' + (S.lang === x.id ? " on" : "") + '" data-act="lang.set" data-lang="' + x.id + '">' +
      ico("globe") + "<span>" + h(isFa() ? x.name_fa : x.name_en) + "<small>" + h(x.dir.toUpperCase()) + "</small></span>" +
      (S.lang === x.id ? '<span class="tick right">' + ico("check") + "</span>" : "") + "</button>").join("");

    return (
      '<div class="grid side"><div class="stack">' +
        card(t("common.theme"), "sun", '<div class="opt-grid">' + themeCards + "</div>") +
        card(t("common.language"), "globe", '<div class="opt-grid">' + langCards + "</div>") +
      '</div><div class="stack">' +
        card(t("admin.panel_settings"), "sliders",
          '<p class="tiny mute" style="margin:0 0 12px">' + h(t("admin.panel_settings_hint")) + "</p>" +
          '<button class="btn ghost" data-act="nav.item" data-page="settings">' + ico("sliders") + "<span>" + h(t("settings.title")) + "</span></button>",
          false) +
      "</div></div>"
    );
  }

  function adminData(ov) {
    const counts = ov.counts || {};
    const rows = Object.keys(counts).map((k) =>
      '<div class="kv"><span>' + h(k) + '</span><b>' + num(counts[k]) + "</b></div>").join("");
    return (
      '<div class="grid side"><div class="stack">' +
        card(t("admin.export"), "download",
          '<p class="tiny mute" style="margin:0 0 12px">' + h(t("admin.export_hint")) + "</p>" +
          '<button class="btn primary" data-act="admin.export">' + ico("download") + "<span>" + h(t("admin.export_btn")) + "</span></button>") +
        card(t("admin.import"), "upload",
          '<form data-form="admin-import" id="setImport">' +
          '<p class="tiny mute" style="margin:0 0 8px">' + h(t("admin.import_hint")) + "</p>" +
          '<textarea class="code" name="payload" rows="7" placeholder="{ ... }"></textarea>' +
          '<button class="btn danger" data-act="submit" data-form-id="setImport" style="margin-top:10px">' + ico("upload") + "<span>" + h(t("admin.import_btn")) + "</span></button></form>") +
      '</div><div class="stack">' +
        card(t("admin.counts"), "database",
          '<div class="stack">' + rows +
          '<div class="kv"><span>' + h(t("admin.db_size")) + '</span><b>' + h(bytes(ov.db_size)) + "</b></div>" +
          '<div class="kv"><span>' + h(t("settings.uptime")) + '</span><b class="txt">' + h(uptime(ov.uptime_seconds)) + "</b></div>" +
          '<div class="kv"><span>' + h(t("common.version")) + '</span><b>v' + h(ov.version) + "</b></div>" +
          "</div>") +
        card(t("admin.danger"), "alert",
          '<p class="tiny mute" style="margin:0 0 12px">' + h(t("admin.clear_archive_hint")) + "</p>" +
          '<button class="btn danger" data-act="admin.clearArchive">' + ico("trash") + "<span>" + h(t("admin.clear_archive")) + "</span></button>") +
      "</div></div>"
    );
  }

  function adminAccess(ov) {
    const sessions = ov.sessions || [];
    return (
      '<div class="grid side"><div class="stack">' +
        card(t("settings.security"), "key",
          '<form data-form="settings-security" id="setSecAdmin">' +
          '<div class="form-grid">' +
          field(t("settings.current_password"), '<input class="ltr" type="password" name="current_password" required autocomplete="current-password">') +
          field(t("settings.new_password"), '<input class="ltr" type="password" name="new_password" minlength="5" required autocomplete="new-password">') +
          "</div><button class=\"btn primary\" data-act=\"submit\" data-form-id=\"setSecAdmin\">" + ico("key") + "<span>" + h(t("settings.change_password")) + "</span></button></form>") +
      '</div><div class="stack">' +
        card(t("admin.sessions"), "shield",
          '<div class="tiny mute" style="margin-bottom:10px">' + h(t("admin.sessions_hint")) + "</div>" +
          '<div class="stack">' + (sessions.length
            ? sessions.map((s) => '<div class="kv"><span class="mono tiny">' + h(s.token) + "</span><b class=\"txt tiny\">" + h(fmtDate(s.created_at)) + "</b></div>").join("")
            : '<div class="tiny mute">' + h(t("common.none")) + "</div>") + "</div>" +
          '<button class="btn ghost" data-act="admin.clearSessions" style="margin-top:12px">' + ico("logout") + "<span>" + h(t("admin.clear_sessions")) + "</span></button>") +
        card(t("settings.runtime"), "server",
          '<div class="kv"><span>Python</span><b>' + h(ov.python) + "</b></div>" +
          '<div class="kv"><span>' + h(t("settings.data_dir")) + '</span><b class="txt tiny mono" style="max-width:60%;overflow:hidden;text-overflow:ellipsis">' + h(ov.data_dir) + "</b></div>") +
      "</div></div>"
    );
  }

  /* ── creators ─────────────────────────────────────────────────────────── */

  function safeLink(value, prefix) {
    const v = (value || "").trim();
    if (!v) return "";
    const url = prefix && !/^https?:\/\//i.test(v) ? prefix + v.replace(/^@/, "") : v;
    return /^https?:\/\//i.test(url) ? url : "";
  }

  async function renderCreators(view) {
    const data = await api("/api/creators");
    S.creators = data.creators || [];
    S.creatorSupport = data;
    const cards = S.creators.map((c) => {
      const name = (isFa() ? c.name : (c.name_en || c.name)) || t("creators.slot" + c.slot);
      const role = isFa() ? c.role_fa : c.role_en;
      const bio = isFa() ? c.bio_fa : c.bio_en;
      const link = (value, label, prefix) => {
        const url = safeLink(value, prefix);
        return url ? '<a class="chip" href="' + h(url) + '" target="_blank" rel="noopener noreferrer">' + h(label) + '</a>' : '';
      };
      const links = link(c.github, "GitHub", "https://github.com/") + link(c.telegram, "Telegram", "https://t.me/") +
        (c.email && /^[^@\s]+@[^@\s]+$/.test(c.email) ? '<a class="chip" href="mailto:' + h(c.email) + '">' + h(c.email) + '</a>' : '') +
        link(c.website, t("creators.website")) + link(c.youtube, "YouTube") + link(c.channel, t("creators.channel"));
      const photo = safeLink(c.photo);
      return '<div class="creator">' + (photo ? '<img class="avatar-lg creator-photo" src="' + h(photo) + '" alt="' + h(name) + '" loading="lazy" referrerpolicy="no-referrer">' : '<span class="avatar-lg">' + h(name.charAt(0)) + '</span>') +
        '<div class="cmeta"><b dir="auto">' + h(name) + '</b><span class="crole">' + h(role || '') + '</span><p dir="auto">' + h(bio || '') + '</p><div class="creator-links">' + links + '</div></div></div>';
    }).join("");
    const ver = (S.meta && S.meta.version) || "1.04";
    view.innerHTML = pageHead(t("creators.title"), t("creators.subtitle"),
      btn(t("creators.login"), "creator.edit", { cls: "ghost", icon: "edit" }) + btn(t("creators.bug_report"), "creators.bug", { cls: "ghost", icon: "alert" })) +
      '<div class="grid side even"><div class="stack">' + card(t("creators.team"), "users", '<div class="stack">' + cards + '</div>') +
      '</div><div class="stack">' + card(t("creators.contact"), "mail",
        '<form data-form="feedback" id="contactForm"><div class="form-grid">' +
        field(t("creators.your_name"), '<input type="text" name="name" dir="auto" maxlength="60">') +
        field(t("creators.your_contact"), '<input type="text" name="contact" dir="auto" maxlength="80" placeholder="@username">') +
        '<div class="span2">' + field(t("creators.message"), '<textarea name="message" rows="4" dir="auto" maxlength="3000" placeholder="' + h(t("creators.message_ph")) + '" required minlength="3"></textarea>') + '</div></div>' +
        '<button class="btn primary" data-act="submit" data-form-id="contactForm">' + ico("send") + '<span>' + h(t("creators.send")) + '</span></button></form>') +
      card(t("creators.about"), "sparkles", '<p class="creator-about">' + h(t("creators.about_text")) + '</p>' +
        '<div class="kv"><span>' + h(t("common.version")) + '</span><b>v' + h(ver) + '</b></div>' +
        '<div class="kv"><span>' + h(t("creators.built_with")) + '</span><b>FastAPI · SQLite · Vanilla JS</b></div>') + '</div></div>';
  }

  function creatorLoginModal() {
    S.creatorEditToken = "";
    openModal({ title: t("creators.login"),
      body: '<form data-form="creator-login" id="creatorLoginForm"><p class="tiny mute">' + h(t("creators.password_hint")) + '</p>' +
        field(t("creators.password"), '<input type="password" name="password" required autocomplete="current-password">') + '</form>',
      footer: '<button class="btn ghost" data-act="modal.close">' + h(t("common.cancel")) + '</button><button class="btn primary" data-act="submit" data-form-id="creatorLoginForm">' + h(t("creators.login")) + '</button>' });
  }

  function creatorModal() {
    const fields = [["name", "common.name"], ["name_en", "creators.name_en"], ["role_fa", "creators.role_fa"], ["role_en", "creators.role_en"], ["bio_fa", "creators.bio_fa"], ["bio_en", "creators.bio_en"], ["github", "creators.github"], ["telegram", "creators.telegram"], ["email", "creators.email"], ["website", "creators.website"], ["photo", "creators.photo"], ["youtube", "creators.youtube"], ["channel", "creators.channel"]];
    const editors = S.creators.map((c) => '<details class="creator-editor"><summary>' + h(c.name || t("creators.slot" + c.slot)) + '</summary><div class="form-grid">' + fields.map(([key, label]) =>
      field(t(label), '<input type="text" dir="auto" name="creator' + c.slot + '_' + key + '" value="' + h(c[key] || '') + '">')).join('') + '</div></details>').join('');
    openModal({ title: t("creators.edit_all"), wide: true,
      body: '<form data-form="creator" id="creatorForm">' +
        editors +
        '<div class="support-editor"><h4>' + h(t("creators.support")) + '</h4><p class="tiny mute">' + h(t("creators.support_hint")) + '</p><div class="form-grid">' +
        field(t("creators.bot_token"), '<input type="password" name="feedback_bot_token" autocomplete="new-password" placeholder="' + h(S.creatorSupport.feedback_bot_set ? t("creators.token_keep") : '') + '">') +
        field(t("creators.chat_id"), '<input type="text" name="feedback_chat_id" dir="ltr" value="' + h(S.creatorSupport.feedback_chat_id || '') + '">') + '</div>' +
        '<label class="catalog-choice"><input type="checkbox" name="clear_feedback_bot_token" value="1"> ' + h(t("creators.token_clear")) + '</label></div></form>',
      footer: '<button class="btn ghost" data-act="modal.close">' + h(t("common.cancel")) + '</button><button class="btn primary" data-act="submit" data-form-id="creatorForm">' + h(t("common.save")) + '</button>' });
  }

  async function catalogModal() {
    const response = await fetch('/assets/source-catalog.json');
    if (!response.ok) throw new Error('network_error');
    const data = await response.json();
    const existing = new Set(S.feeds.map((f) => f.url));
    const categories = data.categories.map((category) => '<details class="catalog-category"><summary>' + h(isFa() ? category.title_fa : category.title_en) + ' <span>' + num(category.sources.length) + '</span></summary><div class="catalog-grid">' +
      category.sources.map((source) => '<label class="catalog-choice"><input type="checkbox" name="source" value="' + h(source.url) + '"' + (existing.has(source.url) ? ' disabled' : '') + '><span><b>' + h(source.name) + '</b><small dir="ltr">' + h(source.url) + '</small></span></label>').join('') + '</div></details>').join('');
    openModal({ title: t("feeds.catalog"), wide: true,
      body: '<form data-form="catalog" id="catalogForm"><p class="tiny mute">' + h(t("feeds.catalog_hint")) + '</p>' + categories + '</form>',
      footer: '<button class="btn ghost" data-act="modal.close">' + h(t("common.cancel")) + '</button><button class="btn primary" data-act="submit" data-form-id="catalogForm">' + h(t("feeds.catalog_add")) + '</button>' });
  }

  function feedbackModal(prefill) {
    openModal({
      title: t("creators.bug_report"),
      body:
        '<form data-form="feedback" data-kind="bug" id="bugForm">' +
        field(t("creators.message"), '<textarea name="message" rows="7" dir="auto" maxlength="3000" required minlength="3">' + h(prefill || "") + "</textarea>") +
        '<div class="form-grid">' +
        field(t("creators.your_name"), '<input type="text" name="name" dir="auto">') +
        field(t("creators.your_contact"), '<input type="text" name="contact" dir="auto" placeholder="@username">') +
        "</div></form>",
      footer:
        '<button class="btn ghost" data-act="modal.close">' + t("common.cancel") + "</button>" +
        '<button class="btn primary" data-act="submit" data-form-id="bugForm">' + t("creators.send") + "</button>",
    });
  }

  /* ── forms ────────────────────────────────────────────────────────────── */

  function tgVal(form, name) {
    const el = form.querySelector('[data-tg="' + name + '"]');
    return el && el.classList.contains("on") ? 1 : 0;
  }
  function fd(form) {
    const out = {};
    new FormData(form).forEach((v, k) => { out[k] = typeof v === "string" ? v.trim() : v; });
    return out;
  }

  async function submitForm(form) {
    const kind = form.dataset.form;
    const v = fd(form);

    // panel modules (static/assets/video.js …) register their own forms
    const moduleForm = window.Rozaneh && window.Rozaneh.forms && window.Rozaneh.forms[kind];
    if (moduleForm) { await moduleForm(form, v); return; }

    if (kind === "feed") {
      const payload = {
        title: v.title,
        url: v.url,
        icon: v.icon || "📰",
        color: (S.draft && S.draft.color) || "teal",
        show_url: tgVal(form, "show_url"),
        enabled: tgVal(form, "enabled"),
      };
      if (S.draft && S.draft.feedId) await api("/api/feeds/" + S.draft.feedId, { method: "PATCH", body: payload });
      else await api("/api/feeds", { method: "POST", body: payload });
      closeModal(); toast(t("common.ok"), "ok"); await render();
      return;
    }
    if (kind === "feedtest") {
      const box = $("#feedTestResult");
      box.innerHTML = '<div class="tiny mute">' + h(t("common.loading")) + "</div>";
      const r = await api("/api/feeds/test", { method: "POST", body: { url: v.url } });
      if (!r.ok) {
        box.innerHTML = '<div class="banner bad">' + ico("alert") + "<span>" + h(r.error || "") + "</span></div>";
        return;
      }
      box.innerHTML =
        '<div class="banner ok">' + ico("check") + "<span>" +
        h(t("feeds.test_ok", { n: num(r.total), w: num(r.in_window) })) + "</span></div>" +
        '<div class="tiny mute" style="margin-bottom:6px">' + h(t("feeds.samples")) + "</div>" +
        (r.samples || []).map((s) => '<div class="list-line">' + ico("link") + "<span>" + h(s.title) + "</span></div>").join("");
      return;
    }
    if (kind === "bulk") {
      const r = await api("/api/feeds/bulk", { method: "POST", body: { text: v.text } });
      closeModal(); toast(t("common.ok") + " · " + num(r.created), "ok"); await render();
      return;
    }
    if (kind === "topic") {
      const payload = { name: v.name, name_en: v.name_en, emoji: v.emoji, keywords: v.keywords, enabled: tgVal(form, "enabled") };
      if (S.draft && S.draft.topicId) await api("/api/topics/" + S.draft.topicId, { method: "PATCH", body: payload });
      else await api("/api/topics", { method: "POST", body: payload });
      closeModal(); toast(t("common.ok"), "ok"); await render();
      return;
    }
    if (kind === "topictest") {
      const r = await api("/api/topics/test", { method: "POST", body: { title: v.title, summary: v.summary } });
      const box = $("#topicTestResult");
      if (!r.matches || !r.matches.length) {
        box.innerHTML = '<div class="banner">' + ico("info") + "<span>" + h(t("topics.no_match")) + "</span></div>";
        return;
      }
      box.innerHTML =
        '<div class="banner ok">' + ico("check") + "<span>" + h(t("topics.best")) + ": " +
        h((r.matches[0].emoji || "") + " " + (isFa() ? r.matches[0].name : r.matches[0].name_en)) + "</span></div>" +
        r.matches.map((m) => '<div class="kv"><span>' + h((m.emoji || "") + " " + (isFa() ? m.name : m.name_en)) + "</span><b>" + h(t("topics.score", { n: num(m.score) })) + "</b></div>").join("");
      return;
    }
    if (kind === "dest") {
      const payload = {
        name: v.name, platform: v.platform, chat_id: v.chat_id, bot_token: v.bot_token,
        topic_filter: v.topic_filter, footer: v.footer, parse_mode: v.parse_mode, enabled: tgVal(form, "enabled"),
      };
      if (form.id === "destForm" && S.draft && S.draft.destId) await api("/api/destinations/" + S.draft.destId, { method: "PATCH", body: payload });
      else if (S.draft && S.draft.destId) await api("/api/destinations/" + S.draft.destId, { method: "PATCH", body: payload });
      else await api("/api/destinations", { method: "POST", body: payload });
      closeModal(); toast(t("common.ok"), "ok"); await render();
      return;
    }
    if (kind === "job") {
      const times = (S.draft && S.draft.times) || [];
      const payload = {
        name: v.name,
        schedule_times: times,
        interval_minutes: Number(v.interval_minutes || 0),
        window_hours: Number(v.window_hours || 24),
        max_items: Number(v.max_items || 8),
        translate: tgVal(form, "translate"),
        include_summary: tgVal(form, "include_summary"),
        send_image: tgVal(form, "send_image"),
        only_unseen: tgVal(form, "only_unseen"),
        source_check: tgVal(form, "source_check"),
        show_topic: tgVal(form, "show_topic"),
        show_hashtag: tgVal(form, "show_hashtag"),
        show_link: tgVal(form, "show_link"),
        show_source: tgVal(form, "show_source"),
        show_signature: tgVal(form, "show_signature"),
        enabled: tgVal(form, "enabled"),
      };
      if (!payload.name) { toast(t("jobs.need_name"), "err"); return; }
      if (!times.length && !payload.interval_minutes) { toast(t("jobs.need_schedule"), "err"); return; }
      if (S.draft) {
        payload.feed_ids = S.draft.feed_ids;
        payload.topic_ids = S.draft.topic_ids;
        payload.destination_ids = S.draft.destination_ids;
      }
      if (S.draft && S.draft.jobId) await api("/api/jobs/" + S.draft.jobId, { method: "PATCH", body: payload });
      else await api("/api/jobs", { method: "POST", body: payload });
      closeModal(); toast(t("common.ok"), "ok"); await render();
      return;
    }
    if (kind === "settings-general" || kind === "admin-appearance") {
      const body = {
        panel_title: v.panel_title,
        timezone: v.timezone,
      };
      if (v.theme) body.theme = v.theme;
      if (v.language) body.language = v.language;
      if (v.global_footer !== undefined) body.global_footer = v.global_footer;
      if (v.max_message_chars !== undefined) body.max_message_chars = v.max_message_chars;
      if (v.feedback_webhook !== undefined) body.feedback_webhook = v.feedback_webhook;
      if (form.querySelector('[data-tg="signature_enabled"]')) body.signature_enabled = tgVal(form, "signature_enabled");
      await api("/api/settings", { method: "PATCH", body: body });
      toast(t("settings.saved"), "ok");
      if (v.theme && v.theme !== S.theme) setTheme(v.theme);
      if (v.language && v.language !== S.lang) setLang(v.language);
      await render();
      return;
    }
    if (kind === "settings-translation") {
      await api("/api/settings", {
        method: "PATCH",
        body: {
          translate_provider: v.translate_provider,
          translate_fallback: v.translate_fallback,
          deepseek_base_url: v.deepseek_base_url,
          deepseek_model: v.deepseek_model,
          deepseek_api_key: v.deepseek_api_key,
          translate_glossary: v.translate_glossary,
          translate_post_edit: tgVal(form, "translate_post_edit"),
          translate_preserve: tgVal(form, "translate_preserve"),
        },
      });
      toast(t("settings.saved"), "ok");
      return;
    }
    if (kind === "settings-security") {
      try {
        await api("/api/password", { method: "POST", body: { current_password: v.current_password, new_password: v.new_password } });
        toast(t("settings.password_changed"), "ok");
        form.reset();
      } catch (e) { toast(errMsg(e), "err"); }
      return;
    }
    if (kind === "admin-import") {
      let payload;
      try { payload = JSON.parse(v.payload || "{}"); } catch (e) { toast(t("admin.nothing_to_import"), "err"); return; }
      const run = async () => {
        const r = await api("/api/admin/import", { method: "POST", body: { payload: payload, confirm: true } });
        toast(t("admin.import_done"), "ok"); closeModal(); await render();
      };
      confirmModal(t("admin.import_confirm"), run);
      return;
    }
    if (kind === "feedback") {
      const result = await api("/api/feedback", { method: "POST", body: { kind: form.dataset.kind || "message", name: v.name || "", contact: v.contact || "", message: v.message || "" } });
      if (result.forwarded) { form.reset(); toast(t("creators.sent"), "ok"); }
      else toast(t("creators.not_forwarded"), "err");
      return;
    }
    if (kind === "creator-login") {
      const result = await api("/api/creators/unlock", { method: "POST", body: { password: v.password } });
      S.creatorEditToken = result.edit_token;
      creatorModal();
      return;
    }
    if (kind === "creator") {
      v.edit_token = S.creatorEditToken;
      v.clear_feedback_bot_token = !!form.querySelector('[name="clear_feedback_bot_token"]:checked');
      const r = await api("/api/creators", { method: "PATCH", body: v });
      S.creators = r.creators || S.creators;
      S.creatorEditToken = "";
      closeModal(); toast(t("common.ok"), "ok"); await render();
      return;
    }
    if (kind === "catalog") {
      const urls = Array.from(form.querySelectorAll('input[name="source"]:checked')).map((el) => el.value);
      if (!urls.length) { toast(t("feeds.catalog_select"), "err"); return; }
      const r = await api("/api/feeds/bulk", { method: "POST", body: { text: urls.join("\n") } });
      closeModal(); toast(t("feeds.catalog_added", { n: num(r.created) }), "ok"); await render();
      return;
    }
  }

  /* ── actions ──────────────────────────────────────────────────────────── */

  const ACTIONS = {
    "modal.close": () => closeModal(),
    "modal.backdrop": () => closeModal(),
    "submit": (el) => {
      const form = document.getElementById(el.dataset.formId) || el.closest("form[data-form]");
      if (form) return runForm(form);
    },
    "tg": (el) => {
      const on = el.classList.toggle("on");
      el.setAttribute("aria-pressed", on ? "true" : "false");
    },
    "mobile.toggle": (el) => {
      const group = el.closest(".mgroup");
      if (group) {
        const open = group.classList.toggle("open");
        el.setAttribute("aria-expanded", open ? "true" : "false");
      }
    },
    "nav.go": (el) => go(el.dataset.page),
    "lang.toggle": () => setLang(isFa() ? "en" : "fa"),
    "theme.toggle": () => setTheme(nextTheme()),
    "logout": async () => {
      try { await api("/api/logout", { method: "POST" }); } catch (e) {}
      location.replace("/login");
    },
    "nav.item": (el) => go(el.dataset.page, el.dataset.tab, el.dataset.anchor),
    "runAll": async () => {
      const jobs = (await loadJobs()).filter((j) => Number(j.enabled));
      if (!jobs.length) { toast(t("jobs.empty"), "info"); return; }
      toast(t("common.loading"), "info");
      let last = null;
      for (const j of jobs) {
        try { last = await api("/api/jobs/" + j.id + "/run", { method: "POST", body: { dry_run: false } }); }
        catch (e) { last = { ok: false, error_code: e.message, events: [] }; }
      }
      await render();
      if (last) showReport(last);
    },

    /* feeds */
    "feed.new": () => feedModal(null),
    "feed.edit": (el) => feedModal(S.feeds.find((f) => Number(f.id) === Number(el.dataset.id))),
    "feed.bulk": () => bulkModal(),
    "feed.catalog": () => catalogModal(),
    "feed.test": () => feedTestModal(),
    "feed.emoji": (el) => {
      const input = $("#feedIcon");
      if (input) input.value = el.dataset.emoji;
      if (S.draft) S.draft.icon = el.dataset.emoji;
    },
    "feed.color": (el) => {
      if (S.draft) S.draft.color = el.dataset.color;
      $$("#colorRow .pick").forEach((b) => b.classList.toggle("on", b === el));
    },
    "feed.toggle": async (el) => {
      const id = el.dataset.id;
      const feed = S.feeds.find((f) => Number(f.id) === Number(id));
      el.classList.toggle("on");
      await api("/api/feeds/" + id, { method: "PATCH", body: { enabled: el.classList.contains("on") ? 1 : 0 } });
      if (feed) feed.enabled = el.classList.contains("on") ? 1 : 0;
    },
    "feed.check": async (el) => {
      if (S.feedBulk || S.feedChecks.has(Number(el.dataset.id))) return;
      try {
        const r = await checkOneFeed(el.dataset.id);
        if (r.ok) toast(t("feeds.test_ok", { n: num(r.total), w: num(r.in_window) }), "ok");
        else toast(r.error || t("feeds.broken"), "err");
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "feed.checkAll": async () => {
      if (S.feedBulk || S.feedChecks.size || !S.feeds.length) return;
      // Snapshot includes disabled sources too; limit parallel network work on small servers.
      const ids = S.feeds.map((f) => f.id);
      const state = S.feedBulk = {total: ids.length, done: 0, ok: 0, failed: 0};
      refreshFeedControls();
      let next = 0;
      async function worker() {
        while (next < ids.length) {
          const id = ids[next++];
          try { const r = await checkOneFeed(id); r.ok ? state.ok++ : state.failed++; }
          catch (e) { state.failed++; }
          state.done++;
          refreshFeedControls();
        }
      }
      try {
        await Promise.all(Array.from({length: Math.min(3, ids.length)}, () => worker()));
        toast(t("feeds.check_done", {ok: num(state.ok), failed: num(state.failed)}), state.failed ? "info" : "ok");
      } finally { S.feedBulk = null; refreshFeedControls(); }
    },
    "feed.del": (el) => {
      const feed = S.feeds.find((f) => Number(f.id) === Number(el.dataset.id));
      confirmModal(t("feeds.delete_confirm", { name: feed ? feed.title : "" }), async () => {
        await api("/api/feeds/" + el.dataset.id, { method: "DELETE" });
        await render();
      });
    },
    "feed.up": (el) => moveFeed(el.dataset.id, -1),
    "feed.down": (el) => moveFeed(el.dataset.id, 1),

    /* topics */
    "topic.new": () => topicModal(null),
    "topic.edit": (el) => topicModal(S.topics.find((x) => Number(x.id) === Number(el.dataset.id))),
    "topic.test": () => topicTestModal(),
    "topic.emoji": (el) => {
      const input = $("#topicEmoji");
      if (input) input.value = el.dataset.emoji;
      if (S.draft) S.draft.emoji = el.dataset.emoji;
    },
    "topic.toggle": async (el) => {
      el.classList.toggle("on");
      await api("/api/topics/" + el.dataset.id, { method: "PATCH", body: { enabled: el.classList.contains("on") ? 1 : 0 } });
    },
    "topic.del": (el) => {
      const tp = S.topics.find((x) => Number(x.id) === Number(el.dataset.id));
      confirmModal(t("topics.delete_confirm", { name: tp ? tp.name : "" }), async () => {
        await api("/api/topics/" + el.dataset.id, { method: "DELETE" });
        await render();
      });
    },

    /* destinations */
    "dest.new": () => {
      S.draft = { destId: null };
      Promise.all([loadTopics()]).then(() => destModal(null));
    },
    "dest.edit": (el) => {
      const d = S.dests.find((x) => Number(x.id) === Number(el.dataset.id));
      S.draft = { destId: d ? d.id : null };
      destModal(d);
    },
    "dest.toggle": async (el) => {
      el.classList.toggle("on");
      await api("/api/destinations/" + el.dataset.id, { method: "PATCH", body: { enabled: el.classList.contains("on") ? 1 : 0 } });
    },
    "dest.verify": async (el) => {
      toast(t("common.loading"), "info");
      try {
        const r = await api("/api/destinations/" + el.dataset.id + "/verify", { method: "POST" });
        if (r.ok) {
          const info = r.info || {};
          const who = [info.bot ? "@" + info.bot : "", info.chat || ""].filter(Boolean).join(" → ");
          toast(who ? t("channels.verify_ok_who", { who }) : t("channels.verify_ok"), "ok");
        } else {
          toast(t("channels.verify_fail", { detail: r.detail || "" }), "err");
        }
        await render();
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "dest.test": async (el) => {
      toast(t("common.loading"), "info");
      try {
        const r = await api("/api/destinations/" + el.dataset.id + "/test", { method: "POST" });
        if (r.ok) toast(t("channels.test_ok"), "ok");
        else toast(t("channels.test_fail", { detail: r.detail || "" }), "err");
        await render();
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "dest.del": (el) => {
      const d = S.dests.find((x) => Number(x.id) === Number(el.dataset.id));
      confirmModal(t("channels.delete_confirm", { name: d ? d.name : "" }), async () => {
        await api("/api/destinations/" + el.dataset.id, { method: "DELETE" });
        await render();
      });
    },

    /* jobs */
    "job.new": async () => {
      await Promise.all([loadFeeds(), loadTopics(), loadDests()]);
      jobModal(null);
    },
    "job.edit": async (el) => {
      await Promise.all([loadFeeds(), loadTopics(), loadDests()]);
      jobModal(S.jobs.find((x) => Number(x.id) === Number(el.dataset.id)));
    },
    "job.toggle": async (el) => {
      el.classList.toggle("on");
      await api("/api/jobs/" + el.dataset.id, { method: "PATCH", body: { enabled: el.classList.contains("on") ? 1 : 0 } });
    },
    "job.run": async (el) => {
      toast(t("common.loading"), "info");
      try {
        const r = await api("/api/jobs/" + el.dataset.id + "/run", { method: "POST", body: { dry_run: false } });
        await render();
        showReport(r);
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "job.dry": async (el) => {
      toast(t("common.loading"), "info");
      try {
        const r = await api("/api/jobs/" + el.dataset.id + "/run", { method: "POST", body: { dry_run: true } });
        showReport(r);
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "job.dryAll": async () => {
      await loadJobs();
      if (!S.jobs.length) { toast(t("jobs.empty"), "info"); return; }
      const j = S.jobs.find((x) => Number(x.enabled)) || S.jobs[0];
      ACTIONS["job.dry"]({ dataset: { id: j.id } });
    },
    "job.del": (el) => {
      const j = S.jobs.find((x) => Number(x.id) === Number(el.dataset.id));
      confirmModal(t("jobs.delete_confirm", { name: j ? j.name : "" }), async () => {
        await api("/api/jobs/" + el.dataset.id, { method: "DELETE" });
        await render();
      });
    },
    "draft.pick": (el) => {
      const kind = el.dataset.kind, id = Number(el.dataset.id);
      if (!S.draft || !S.draft[kind]) return;
      const arr = S.draft[kind];
      const i = arr.indexOf(id);
      if (i >= 0) arr.splice(i, 1); else arr.push(id);
      el.classList.toggle("on", i < 0);
      const tick = el.querySelector(".tick");
      if (tick) tick.innerHTML = i < 0 ? ico("check") : "";
    },
    "draft.addtime": () => {
      const inp = $("#newTime");
      if (!inp || !inp.value) return;
      if (S.draft.times.indexOf(inp.value) < 0) S.draft.times.push(inp.value);
      S.draft.times.sort();
      inp.value = "";
      $("#timeWrap").innerHTML = draftTimes();
    },
    "draft.rmtime": (el) => {
      const time = el.dataset.time;
      S.draft.times = S.draft.times.filter((x) => x !== time);
      $("#timeWrap").innerHTML = draftTimes();
    },

    /* items */
    "item.preview": async (el) => {
      try {
        const r = await api("/api/items/" + el.dataset.id + "/preview", { method: "POST", body: {} });
        openModal({
          title: t("common.preview"),
          wide: true,
          body: (r.image ? '<img src="' + h(r.image) + '" alt="" style="width:100%;max-height:220px;object-fit:cover;border-radius:12px;margin-bottom:12px">' : "") +
            '<div class="previewbox" dir="auto">' + prettyHtml(r.message || "") + "</div>",
          footer: '<button class="btn primary" data-act="modal.close">' + t("common.close") + "</button>",
        });
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "item.resend": async (el) => {
      try {
        const r = await api("/api/items/" + el.dataset.id + "/resend", { method: "POST", body: {} });
        toast(r.ok ? t("archive.resend_ok") : t("archive.resend_fail"), r.ok ? "ok" : "err");
        await render();
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "item.del": (el) => {
      confirmModal(t("archive.delete_confirm"), async () => {
        await api("/api/items/" + el.dataset.id, { method: "DELETE" });
        await render();
      });
    },
    "archive.filter": (el) => {
      S.archive.status = el.dataset.status;
      render();
    },
    "archive.search": () => {
      const inp = $("#archSearch");
      S.archive.q = inp ? inp.value : "";
      render();
    },
    "archive.clear": () => {
      confirmModal(t("archive.clear_confirm"), async () => {
        await api("/api/admin/archive/clear", { method: "POST" });
        toast(t("admin.archived_cleared"), "ok");
        await render();
      });
    },

    /* admin */
    "admin.tab": (el) => { S.adminTab = el.dataset.tab; render(); },
    "admin.icon": async (el) => {
      const v = el.value.trim() || "📰";
      await api("/api/feeds/" + el.dataset.id, { method: "PATCH", body: { icon: v } });
      toast(t("common.ok"), "ok");
    },
    "admin.color": async (el) => {
      await api("/api/feeds/" + el.dataset.id, { method: "PATCH", body: { color: el.value } });
      await render();
    },
    "admin.showurl": async (el) => {
      el.classList.toggle("on");
      await api("/api/feeds/" + el.dataset.id, { method: "PATCH", body: { show_url: el.classList.contains("on") ? 1 : 0 } });
    },
    "admin.export": async () => {
      try {
        const data = await api("/api/admin/export?include_items=0");
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "rozaneh-backup-" + new Date().toISOString().slice(0, 10) + ".json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast(t("admin.export_ready"), "ok");
      } catch (e) { toast(errMsg(e), "err"); }
    },
    "admin.clearArchive": () => {
      confirmModal(t("admin.clear_archive_hint"), async () => {
        const r = await api("/api/admin/archive/clear", { method: "POST" });
        toast(t("admin.archived_cleared") + " · " + num(r.deleted || 0), "ok");
        await render();
      });
    },
    "admin.clearSessions": () => {
      confirmModal(t("admin.sessions_hint"), async () => {
        await api("/api/admin/sessions", { method: "DELETE" });
        toast(t("admin.sessions_cleared"), "ok");
        await render();
      });
    },

    /* settings */
    "theme.set": (el) => { setTheme(el.dataset.theme); render(); },
    "lang.set": (el) => { setLang(el.dataset.lang); },
    "translate.test": async () => {
      openModal({
        title: t("settings.test_translation"),
        body: '<div id="trResult" class="tiny mute">' + h(t("common.loading")) + "</div>",
        footer: '<button class="btn primary" data-act="modal.close">' + t("common.close") + "</button>",
      });
      try {
        const r = await api("/api/translate/test", { method: "POST", body: { title: "Hello world, this is a translation test." } });
        $("#trResult").innerHTML =
          '<div class="kv"><span>provider</span><b>' + h(r.provider || "?") + "</b></div>" +
          '<div class="previewbox" dir="auto" style="margin-top:8px">' + h(r.text || r.result || JSON.stringify(r)) + "</div>";
      } catch (e) {
        $("#trResult").textContent = errMsg(e);
      }
    },

    /* creators / feedback */
    "creator.edit": () => creatorLoginModal(),
    "creators.bug": () => {
      const logs = $$(".logline .lm").slice(0, 6).map((el) => "· " + el.textContent).join("\n");
      feedbackModal(logs ? t("logs.title") + ":\n" + logs + "\n\n" : "");
    },
  };

  async function moveFeed(id, dir) {
    const ids = S.feeds.map((f) => Number(f.id));
    const i = ids.indexOf(Number(id));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]);
    await api("/api/feeds/reorder", { method: "POST", body: { ids: ids } });
    await render();
  }

  /* ── event wiring ─────────────────────────────────────────────────────── */

  const pendingForms = new WeakSet();
  async function runForm(form) {
    if (pendingForms.has(form)) return;
    if (typeof form.reportValidity === "function" && !form.reportValidity()) return;
    pendingForms.add(form);
    try { await submitForm(form); }
    finally { pendingForms.delete(form); }
  }

  function runAction(fn, el, ev) {
    try { Promise.resolve(fn(el, ev)).catch((e) => toast(errMsg(e), "err")); }
    catch (e) { toast(errMsg(e), "err"); }
  }

  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el) return;
    const name = el.dataset.act;
    // Clicks inside the dialog must keep their native behavior. Only a direct
    // click on the backdrop dismisses it; form controls use their change event.
    if (name === "modal.backdrop" && ev.target !== el) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    const fn = ACTIONS[name];
    if (!fn) return;
    ev.preventDefault();
    runAction(fn, el, ev);
  });

  document.addEventListener("change", (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    const fn = ACTIONS[el.dataset.act];
    if (fn) runAction(fn, el, ev);
  });

  document.addEventListener("submit", (ev) => {
    const form = ev.target.closest("form[data-form]");
    if (!form) return;
    ev.preventDefault();
    runForm(form).catch((e) => toast(errMsg(e), "err"));
  });

  // hover-intent dropdowns on desktop
  document.addEventListener("mouseover", (ev) => {
    const item = ev.target.closest(".mitem");
    if (!item || window.innerWidth <= 1180) return;
    $$(".mitem.open").forEach((el) => { if (el !== item) el.classList.remove("open"); });
  });

  /* ── boot ─────────────────────────────────────────────────────────────── */

  async function boot() {
    let meta;
    try {
      meta = await api("/api/meta");
    } catch (e) {
      if (e.message === "auth_required") return;
      document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif">Rozaneh · ' + h(errMsg(e)) + "</div>";
      return;
    }
    S.meta = meta;
    if (!meta.authenticated) { location.replace("/login"); return; }

    const storedLang = localStorage.getItem(LS_LANG);
    const storedTheme = localStorage.getItem(LS_THEME);
    S.lang = storedLang || (meta.defaults && meta.defaults.language) || "fa";
    S.theme = storedTheme || (meta.defaults && meta.defaults.theme) || "slate";

    const ver = $("#verChip");
    if (ver) ver.textContent = "v" + (meta.version || "1.01");

    applyTheme();
    applyLang();
    wireChrome();

    const route = (location.hash || "").replace(/^#\/?/, "") || "dashboard";
    S.route = PAGES[route] ? route : "dashboard";
    renderNav();
    await render();

    // bootstrap-password notice (once per session)
    if (meta.bootstrap_password && !sessionStorage.getItem("rozaneh.pw")) {
      sessionStorage.setItem("rozaneh.pw", "1");
      setTimeout(() => toast(t("settings.bootstrap_warning"), "info"), 900);
    }
  }

  /* Public bridge — static/assets/video.js (and any future panel module)
     builds its page with these exact helpers, so there is one source of
     truth for escaping, i18n, HTTP and rendering. */
  window.Rozaneh = {
    go: go,
    render: render,
    state: S,
    toast: toast,
    reload: () => render(),
    $: $,
    h: h,
    t: t,
    num: num,
    ico: ico,
    api: api,
    errMsg: errMsg,
    confirmModal: confirmModal,
    field: field,
    card: card,
    pageHead: pageHead,
    toggleEl: toggleEl,
    emptyBox: emptyBox,
    fmtDate: fmtDate,
    fmtLogTime: fmtLogTime,
    ICO_CHEV: ICO_CHEV,
    fd: fd,
    pages: PAGES,
    actions: ACTIONS,
    forms: {},
    registerPage: (id, fn) => { PAGES[id] = fn; },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
