/* ── Config ─────────────────────────────────────────────────────────────── */
const API_BASE = "http://localhost:8000";

/* ── Utilities ──────────────────────────────────────────────────────────── */
function fmtDuration(ms) {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms.toFixed(0)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function fmtTime(ts) {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleTimeString();
}

function fmtRelative(ts) {
  if (!ts) return "";
  const diff = (Date.now() / 1000) - ts;
  if (diff < 60) return `${Math.floor(diff)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

function statusBadge(status) {
  return `<span class="badge ${status}">${status}</span>`;
}

function kindBadge(kind) {
  return `<span class="badge ${kind}">${kind}</span>`;
}

async function apiFetch(path) {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  return res.json();
}

function setStatusDot(online) {
  const dot = document.getElementById("status-dot");
  if (!dot) return;
  dot.classList.toggle("offline", !online);
  dot.title = online ? "Backend connected" : "Backend offline";
}

/* ══════════════════════════════════════════════════════════════════════════
   INDEX PAGE
══════════════════════════════════════════════════════════════════════════ */
function initIndexPage() {
  loadTraces();
  setInterval(loadTraces, 3000);
}

async function loadTraces() {
  try {
    const traces = await apiFetch("/traces");
    setStatusDot(true);
    renderTraceList(traces);
    renderStats(traces);
  } catch (e) {
    setStatusDot(false);
    document.getElementById("trace-list").innerHTML = `
      <div class="empty-state">
        <h3>Cannot reach backend</h3>
        <p>Make sure the backend is running: <code>uvicorn backend.main:app --port 8000</code></p>
      </div>`;
  }
}

function renderStats(traces) {
  const total   = traces.length;
  const running = traces.filter(t => t.status === "running").length;
  const errors  = traces.filter(t => t.status === "error").length;
  const durs    = traces.filter(t => t.duration_ms != null).map(t => t.duration_ms);
  const avg     = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : null;

  document.getElementById("stat-total").textContent   = total;
  document.getElementById("stat-running").textContent = running;
  document.getElementById("stat-errors").textContent  = errors;
  document.getElementById("stat-avg").textContent     = fmtDuration(avg);
}

function renderTraceList(traces) {
  const el = document.getElementById("trace-list");
  if (!traces.length) {
    el.innerHTML = `
      <div class="empty-state">
        <h3>No traces yet</h3>
        <p>Run the demo: <code>python demo/multi_agent_demo.py</code></p>
      </div>`;
    return;
  }

  el.innerHTML = traces.map(t => `
    <a class="trace-card" href="trace.html?id=${t.trace_id}">
      <div>
        <div class="trace-name">${escHtml(t.name)}</div>
        <div class="trace-meta">
          <span>${escHtml(t.service_name)}</span>
          <span>${fmtTime(t.start_time)}</span>
          <span>${fmtRelative(t.start_time)}</span>
        </div>
      </div>
      <div class="trace-right">
        <div>
          <div class="trace-duration">${fmtDuration(t.duration_ms)}</div>
          <div class="trace-spans">${t.span_count} spans</div>
        </div>
        ${statusBadge(t.status)}
      </div>
    </a>
  `).join("");
}

/* ══════════════════════════════════════════════════════════════════════════
   TRACE DETAIL PAGE
══════════════════════════════════════════════════════════════════════════ */
function initTracePage() {
  const params  = new URLSearchParams(window.location.search);
  const traceId = params.get("id");
  if (!traceId) {
    document.getElementById("trace-header").innerHTML = `<p style="color:var(--error)">No trace ID in URL</p>`;
    return;
  }
  loadTrace(traceId);
}

async function loadTrace(traceId) {
  try {
    const data = await apiFetch(`/traces/${traceId}`);
    setStatusDot(true);
    renderTraceHeader(data.trace);
    renderTimeline(data.trace, data.spans);
    document.getElementById("breadcrumb-name").textContent = data.trace.name;
    document.title = `AgentTrace — ${data.trace.name}`;
  } catch (e) {
    setStatusDot(false);
    document.getElementById("trace-header").innerHTML =
      `<p style="color:var(--error)">Failed to load trace: ${e.message}</p>`;
  }
}

function renderTraceHeader(trace) {
  document.getElementById("trace-header").innerHTML = `
    <h1>${escHtml(trace.name)}</h1>
    <div class="meta-group">
      <div class="val">${fmtDuration(trace.duration_ms)}</div>
      <div class="key">Duration</div>
    </div>
    <div class="meta-group">
      <div class="val">${trace.span_count}</div>
      <div class="key">Spans</div>
    </div>
    <div class="meta-group">
      <div class="val">${fmtTime(trace.start_time)}</div>
      <div class="key">Started</div>
    </div>
    ${statusBadge(trace.status)}
  `;
}

/* ── Timeline rendering ──────────────────────────────────────────────────── */
function renderTimeline(trace, spans) {
  const rulerEl = document.getElementById("timeline-ruler");
  const rowsEl  = document.getElementById("timeline-rows");

  if (!spans.length) {
    rowsEl.innerHTML = `<div class="empty-state"><p>No spans recorded yet.</p></div>`;
    return;
  }

  const traceStart = trace.start_time;
  const traceEnd   = trace.end_time || (Date.now() / 1000);
  const totalSec   = traceEnd - traceStart;

  // ── Build parent → children map ────────────────────────────────────────
  const byId       = {};
  const childrenOf = {};
  spans.forEach(s => {
    byId[s.span_id] = s;
    childrenOf[s.span_id] = [];
  });
  spans.forEach(s => {
    if (s.parent_span_id && childrenOf[s.parent_span_id]) {
      childrenOf[s.parent_span_id].push(s);
    }
  });

  // ── DFS traversal to get ordered list with depth ───────────────────────
  const ordered = [];
  const roots   = spans.filter(s => !s.parent_span_id || !byId[s.parent_span_id]);

  function traverse(span, depth) {
    ordered.push({ span, depth });
    const children = childrenOf[span.span_id] || [];
    children.sort((a, b) => a.start_time - b.start_time);
    children.forEach(c => traverse(c, depth + 1));
  }
  roots.sort((a, b) => a.start_time - b.start_time);
  roots.forEach(r => traverse(r, 0));

  // ── Ruler ──────────────────────────────────────────────────────────────
  rulerEl.innerHTML = "";
  const RULER_LABEL_PCT = 180 / rulerEl.parentElement.offsetWidth * 100; // approx gutter %
  const TICKS = 6;
  for (let i = 0; i <= TICKS; i++) {
    const pct = (i / TICKS) * 100;
    const ms  = (pct / 100) * totalSec * 1000;
    const tick = document.createElement("div");
    tick.className = "ruler-tick";
    // offset by label gutter (180px)
    tick.style.left = `calc(180px + (100% - 180px) * ${pct / 100})`;
    tick.textContent = fmtDuration(ms);
    rulerEl.appendChild(tick);
  }

  // ── Rows ───────────────────────────────────────────────────────────────
  rowsEl.innerHTML = "";
  ordered.forEach(({ span, depth }) => {
    const startOff = (span.start_time - traceStart) / totalSec;
    const durSec   = span.end_time
      ? (span.end_time - span.start_time)
      : (traceEnd - span.start_time);
    const widthPct  = Math.max(0.3, (durSec / totalSec) * 100);
    const leftPct   = startOff * 100;

    const row = document.createElement("div");
    row.className = "span-row";

    const labelIndent = depth * 12;
    const shortName   = span.name.length > 22 ? span.name.slice(0, 21) + "…" : span.name;

    row.innerHTML = `
      <div class="span-label" style="padding-left:${12 + labelIndent}px" title="${escHtml(span.name)}">
        ${escHtml(shortName)}
      </div>
      <div class="span-track">
        <div class="span-bar"
             data-kind="${span.kind}"
             data-status="${span.status}"
             data-span-id="${span.span_id}"
             style="left:${leftPct.toFixed(2)}%; width:${widthPct.toFixed(2)}%"
             title="${escHtml(span.name)} · ${fmtDuration(span.duration_ms)}">
          ${widthPct > 5 ? escHtml(span.name) : ""}
        </div>
      </div>
    `;

    const bar = row.querySelector(".span-bar");
    bar.addEventListener("click", () => showSpanDetail(span, bar));

    rowsEl.appendChild(row);
  });
}

/* ── Span detail panel ───────────────────────────────────────────────────── */
let _selectedBar = null;

function showSpanDetail(span, barEl) {
  // Highlight selected bar
  if (_selectedBar) _selectedBar.classList.remove("selected");
  _selectedBar = barEl;
  barEl.classList.add("selected");

  const panel = document.getElementById("detail-panel");

  const attrRows = Object.entries(span.attributes)
    .filter(([k]) => k !== "service.name")
    .map(([k, v]) => `
      <tr>
        <td class="attr-key">${escHtml(k)}</td>
        <td class="attr-val">${escHtml(String(v))}</td>
      </tr>
    `).join("");

  const eventHtml = (span.events || []).map(ev => {
    const relMs = ((ev.timestamp - span.start_time) * 1000).toFixed(0);
    const attrs = Object.entries(ev.attributes || {})
      .map(([k, v]) => `<div class="event-attr">${escHtml(k)}: ${escHtml(String(v))}</div>`)
      .join("");
    return `
      <div class="event-item">
        <span class="event-time">+${relMs}ms</span>
        <div class="event-name">${escHtml(ev.name)}</div>
        ${attrs}
      </div>
    `;
  }).join("");

  panel.innerHTML = `
    <div class="detail-header">
      <h3>${escHtml(span.name)}</h3>
      <div style="display:flex;gap:8px;align-items:center;margin-top:6px">
        ${kindBadge(span.kind)}
        ${statusBadge(span.status)}
        <span style="font-size:11px;color:var(--muted);margin-left:auto">${fmtDuration(span.duration_ms)}</span>
      </div>
    </div>

    ${attrRows ? `
    <div class="detail-section">
      <h4>Attributes</h4>
      <table class="attr-table">
        <tbody>${attrRows}</tbody>
      </table>
    </div>` : ""}

    ${eventHtml ? `
    <div class="detail-section">
      <h4>Events (${span.events.length})</h4>
      <div class="event-list">${eventHtml}</div>
    </div>` : `
    <div class="detail-section">
      <h4>Events</h4>
      <p style="color:var(--muted);font-size:12px">No events recorded</p>
    </div>`}

    <div class="detail-section">
      <h4>Timing</h4>
      <table class="attr-table">
        <tbody>
          <tr><td class="attr-key">span_id</td><td class="attr-val">${span.span_id}</td></tr>
          <tr><td class="attr-key">started</td><td class="attr-val">${fmtTime(span.start_time)}</td></tr>
          <tr><td class="attr-key">ended</td><td class="attr-val">${fmtTime(span.end_time)}</td></tr>
          <tr><td class="attr-key">duration</td><td class="attr-val">${fmtDuration(span.duration_ms)}</td></tr>
          ${span.parent_span_id ? `<tr><td class="attr-key">parent</td><td class="attr-val">${span.parent_span_id}</td></tr>` : ""}
        </tbody>
      </table>
    </div>
  `;
}

/* ── XSS-safe helper ─────────────────────────────────────────────────────── */
function escHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
