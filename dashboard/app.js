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

function escHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ══════════════════════════════════════════════════════════════════════════
   INDEX PAGE
══════════════════════════════════════════════════════════════════════════ */
let _allTraces   = [];
let _activeStatus = "all";
let _searchQuery  = "";

function initIndexPage() {
  loadTraces();
  setInterval(loadTraces, 3000);

  document.getElementById("search-input").addEventListener("input", e => {
    _searchQuery = e.target.value.trim().toLowerCase();
    applyFilters();
  });

  document.querySelectorAll(".filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      _activeStatus = btn.dataset.status;
      applyFilters();
    });
  });
}

async function loadTraces() {
  try {
    const [traces, stats] = await Promise.all([
      apiFetch("/traces?limit=200"),
      apiFetch("/traces/stats"),
    ]);
    setStatusDot(true);
    _allTraces = traces;
    renderStats(stats);
    applyFilters();
  } catch (e) {
    setStatusDot(false);
    document.getElementById("trace-list").innerHTML = `
      <div class="empty-state">
        <h3>Cannot reach backend</h3>
        <p>Make sure the backend is running:<br><code>uvicorn backend.main:app --port 8000</code></p>
      </div>`;
  }
}

function applyFilters() {
  let filtered = _allTraces;
  if (_activeStatus !== "all") {
    filtered = filtered.filter(t => t.status === _activeStatus);
  }
  if (_searchQuery) {
    filtered = filtered.filter(t =>
      t.name.toLowerCase().includes(_searchQuery) ||
      t.service_name.toLowerCase().includes(_searchQuery)
    );
  }
  renderTraceList(filtered);
}

function renderStats(stats) {
  document.getElementById("stat-total").textContent   = stats.total_traces;
  document.getElementById("stat-running").textContent = stats.running_traces;
  document.getElementById("stat-errors").textContent  = stats.error_traces;
  document.getElementById("stat-avg").textContent     = fmtDuration(stats.avg_duration_ms);
}

function renderTraceList(traces) {
  const el = document.getElementById("trace-list");
  if (!traces.length) {
    const isFiltered = _activeStatus !== "all" || _searchQuery;
    el.innerHTML = isFiltered
      ? `<div class="empty-state"><h3>No matching traces</h3><p>Try a different filter.</p></div>`
      : `<div class="empty-state"><h3>No traces yet</h3><p>Run the demo: <code>python demo/multi_agent_demo.py</code></p></div>`;
    return;
  }

  el.innerHTML = traces.map(t => `
    <a class="trace-card" href="trace.html?id=${escHtml(t.trace_id)}">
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
let _pollInterval  = null;
let _lastSpanCount = 0;
let _currentSpans  = [];

function initTracePage() {
  const params  = new URLSearchParams(window.location.search);
  const traceId = params.get("id");
  if (!traceId) {
    document.getElementById("trace-header").innerHTML =
      `<p style="color:var(--error)">No trace ID in URL</p>`;
    return;
  }

  // Wire tab buttons
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const tab = btn.dataset.tab;
      document.getElementById("tab-timeline").style.display = tab === "timeline" ? "" : "none";
      document.getElementById("tab-graph").style.display    = tab === "graph"    ? "" : "none";
    });
  });

  loadTrace(traceId);
}

async function loadTrace(traceId) {
  try {
    const data = await apiFetch(`/traces/${traceId}`);
    setStatusDot(true);
    renderTraceHeader(data.trace);
    renderSummary(data.spans);
    renderTimeline(data.trace, data.spans);
    renderAgentGraph(data.trace, data.spans);
    _currentSpans = data.spans;
    document.getElementById("breadcrumb-name").textContent = data.trace.name;
    document.title = `AgentTrace — ${escHtml(data.trace.name)}`;

    // Live polling for running traces
    if (data.trace.status === "running") {
      showLiveIndicator(true);
      if (!_pollInterval) {
        _pollInterval = setInterval(() => refreshRunningTrace(traceId), 2000);
      }
    } else {
      showLiveIndicator(false);
      if (_pollInterval) { clearInterval(_pollInterval); _pollInterval = null; }
    }
  } catch (e) {
    setStatusDot(false);
    document.getElementById("trace-header").innerHTML =
      `<p style="color:var(--error)">Failed to load trace: ${escHtml(e.message)}</p>`;
  }
}

async function refreshRunningTrace(traceId) {
  try {
    const data = await apiFetch(`/traces/${traceId}`);
    renderTraceHeader(data.trace);
    // Only re-render if span count changed (prevents flicker and losing selection)
    if (data.spans.length !== _lastSpanCount) {
      _lastSpanCount = data.spans.length;
      _currentSpans  = data.spans;
      renderSummary(data.spans);
      renderTimeline(data.trace, data.spans);
      renderAgentGraph(data.trace, data.spans);
    }
    if (data.trace.status !== "running") {
      clearInterval(_pollInterval);
      _pollInterval = null;
      showLiveIndicator(false);
    }
  } catch (_) { /* silently ignore poll failures */ }
}

function showLiveIndicator(active) {
  let el = document.getElementById("live-indicator");
  if (!el) {
    el = document.createElement("span");
    el.id = "live-indicator";
    el.className = "live-indicator";
    document.querySelector(".breadcrumb").appendChild(el);
  }
  el.textContent = active ? "● Live" : "";
  el.style.display = active ? "inline" : "none";
}

/* ── Trace header ────────────────────────────────────────────────────────── */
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

/* ── Token & cost summary ────────────────────────────────────────────────── */
function renderSummary(spans) {
  const llmSpans = spans.filter(s => s.kind === "llm");
  const bar = document.getElementById("summary-bar");
  if (!llmSpans.length) { bar.style.display = "none"; return; }
  bar.style.display = "flex";

  const tokIn  = llmSpans.reduce((a, s) => a + (s.attributes.tokens_input  || 0), 0);
  const tokOut = llmSpans.reduce((a, s) => a + (s.attributes.tokens_output || 0), 0);
  const cost   = llmSpans.reduce((a, s) => a + (s.attributes.cost_usd || 0), 0);

  document.getElementById("sum-tokens-in").textContent  = tokIn.toLocaleString();
  document.getElementById("sum-tokens-out").textContent = tokOut.toLocaleString();
  document.getElementById("sum-cost").textContent       = cost > 0 ? `$${cost.toFixed(4)}` : "—";
  document.getElementById("sum-llm-count").textContent  = llmSpans.length;
  document.getElementById("sum-agents").textContent     = spans.filter(s => s.kind === "agent").length;
  document.getElementById("sum-tools").textContent      = spans.filter(s => s.kind === "tool").length;
}

/* ── Timeline rendering ──────────────────────────────────────────────────── */
function buildSpanTree(spans) {
  const byId = {}, childrenOf = {};
  spans.forEach(s => { byId[s.span_id] = s; childrenOf[s.span_id] = []; });
  spans.forEach(s => {
    if (s.parent_span_id && childrenOf[s.parent_span_id]) {
      childrenOf[s.parent_span_id].push(s);
    }
  });
  const roots = spans.filter(s => !s.parent_span_id || !byId[s.parent_span_id]);

  const ordered = [];
  function traverse(span, depth) {
    ordered.push({ span, depth });
    childrenOf[span.span_id]
      .sort((a, b) => a.start_time - b.start_time)
      .forEach(c => traverse(c, depth + 1));
  }
  roots.sort((a, b) => a.start_time - b.start_time).forEach(r => traverse(r, 0));
  return { ordered, childrenOf, byId };
}

function renderTimeline(trace, spans) {
  const rulerEl = document.getElementById("timeline-ruler");
  const rowsEl  = document.getElementById("timeline-rows");

  if (!spans.length) {
    rowsEl.innerHTML = `<div class="empty-state" style="padding:32px"><p>No spans yet.</p></div>`;
    return;
  }

  const traceStart = trace.start_time;
  const traceEnd   = trace.end_time || (Date.now() / 1000);
  const totalSec   = Math.max(traceEnd - traceStart, 0.001);

  const { ordered } = buildSpanTree(spans);

  // Ruler ticks
  rulerEl.innerHTML = "";
  for (let i = 0; i <= 6; i++) {
    const pct = i / 6;
    const tick = document.createElement("div");
    tick.className = "ruler-tick";
    tick.style.left = `calc(180px + (100% - 180px) * ${pct})`;
    tick.textContent = fmtDuration(pct * totalSec * 1000);
    rulerEl.appendChild(tick);
  }

  // Span rows
  rowsEl.innerHTML = "";
  ordered.forEach(({ span, depth }) => {
    const startOff = (span.start_time - traceStart) / totalSec;
    const durSec   = span.end_time ? (span.end_time - span.start_time) : (traceEnd - span.start_time);
    const widthPct = Math.max(0.3, (durSec / totalSec) * 100);
    const leftPct  = startOff * 100;

    const row = document.createElement("div");
    row.className = "span-row";
    const shortName = span.name.length > 22 ? span.name.slice(0, 21) + "…" : span.name;

    row.innerHTML = `
      <div class="span-label" style="padding-left:${12 + depth * 12}px" title="${escHtml(span.name)}">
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
    row.querySelector(".span-bar").addEventListener("click", e =>
      showSpanDetail(span, e.currentTarget, "detail-panel")
    );
    rowsEl.appendChild(row);
  });
}

/* ── Agent interaction graph (pure SVG) ─────────────────────────────────── */
const KIND_COLOR = {
  agent: "#3b82f6", tool: "#a855f7", llm: "#10b981",
  internal: "#6b7280",
};

function renderAgentGraph(trace, spans) {
  const svg = document.getElementById("agent-graph");
  svg.innerHTML = "";

  if (!spans.length) {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("x", "50%"); t.setAttribute("y", "120");
    t.setAttribute("text-anchor", "middle");
    t.setAttribute("fill", "#8b949e"); t.setAttribute("font-size", "13");
    t.setAttribute("font-family", "sans-serif");
    t.textContent = "No spans to display";
    svg.appendChild(t);
    svg.style.height = "200px";
    return;
  }

  const { ordered, childrenOf, byId } = buildSpanTree(spans);

  // Assign (col, row) positions
  const COL_W = 190, NODE_W = 150, NODE_H = 44, V_PAD = 12, PAD = 16;
  const colRow = {};
  const positions = {};

  ordered.forEach(({ span, depth }) => {
    colRow[depth] = (colRow[depth] || 0);
    positions[span.span_id] = {
      x: PAD + depth * COL_W,
      y: PAD + colRow[depth] * (NODE_H + V_PAD),
    };
    colRow[depth]++;
  });

  const maxX = Math.max(...Object.values(positions).map(p => p.x)) + NODE_W + PAD;
  const maxY = Math.max(...Object.values(positions).map(p => p.y)) + NODE_H + PAD;
  svg.setAttribute("viewBox", `0 0 ${maxX} ${maxY}`);
  svg.style.height = `${maxY}px`;

  const ns = "http://www.w3.org/2000/svg";

  // Draw edges
  spans.forEach(s => {
    if (!s.parent_span_id || !positions[s.parent_span_id]) return;
    const p = positions[s.parent_span_id];
    const c = positions[s.span_id];
    const x1 = p.x + NODE_W, y1 = p.y + NODE_H / 2;
    const x2 = c.x,          y2 = c.y + NODE_H / 2;
    const mx = (x1 + x2) / 2;
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#30363d");
    path.setAttribute("stroke-width", "1.5");
    svg.appendChild(path);
  });

  // Draw nodes
  spans.forEach(s => {
    const pos = positions[s.span_id];
    if (!pos) return;
    const color = s.status === "error" ? "#ef4444" : (KIND_COLOR[s.kind] || KIND_COLOR.internal);
    const label = s.name.length > 17 ? s.name.slice(0, 16) + "…" : s.name;
    const dur   = s.duration_ms != null ? fmtDuration(s.duration_ms) : "…";

    const g = document.createElementNS(ns, "g");
    g.style.cursor = "pointer";

    // Background rect
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", pos.x); rect.setAttribute("y", pos.y);
    rect.setAttribute("width", NODE_W); rect.setAttribute("height", NODE_H);
    rect.setAttribute("rx", "7");
    rect.setAttribute("fill", color + "1a");  // ~10% opacity
    rect.setAttribute("stroke", color); rect.setAttribute("stroke-width", "1.5");
    rect.setAttribute("class", "graph-node-rect");

    // Left-edge kind accent bar
    const bar = document.createElementNS(ns, "rect");
    bar.setAttribute("x", pos.x); bar.setAttribute("y", pos.y + 7);
    bar.setAttribute("width", "4"); bar.setAttribute("height", NODE_H - 14);
    bar.setAttribute("rx", "2"); bar.setAttribute("fill", color);

    // Name label
    const nameText = document.createElementNS(ns, "text");
    nameText.setAttribute("x", pos.x + 14); nameText.setAttribute("y", pos.y + 18);
    nameText.setAttribute("fill", "#e6edf3"); nameText.setAttribute("font-size", "11");
    nameText.setAttribute("font-weight", "600"); nameText.setAttribute("font-family", "sans-serif");
    nameText.textContent = label;

    // Duration label
    const durText = document.createElementNS(ns, "text");
    durText.setAttribute("x", pos.x + 14); durText.setAttribute("y", pos.y + 32);
    durText.setAttribute("fill", "#8b949e"); durText.setAttribute("font-size", "10");
    durText.setAttribute("font-family", "monospace");
    durText.textContent = dur;

    // Hover / click
    g.addEventListener("mouseenter", () => rect.setAttribute("stroke-width", "2.5"));
    g.addEventListener("mouseleave", () => rect.setAttribute("stroke-width", "1.5"));
    g.addEventListener("click", () => {
      document.querySelectorAll(".graph-node-rect.gsel").forEach(r => {
        r.classList.remove("gsel"); r.setAttribute("stroke-width", "1.5");
      });
      rect.classList.add("gsel"); rect.setAttribute("stroke-width", "2.5");
      showSpanDetail(s, null, "graph-detail-panel");
    });

    g.appendChild(rect); g.appendChild(bar);
    g.appendChild(nameText); g.appendChild(durText);
    svg.appendChild(g);
  });
}

/* ── Span detail panel ───────────────────────────────────────────────────── */
let _selectedBar = null;

function showSpanDetail(span, barEl, panelId = "detail-panel") {
  if (_selectedBar) _selectedBar.classList.remove("selected");
  _selectedBar = barEl;
  if (barEl) barEl.classList.add("selected");

  const panel = document.getElementById(panelId);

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
      <table class="attr-table"><tbody>${attrRows}</tbody></table>
    </div>` : ""}

    <div class="detail-section">
      <h4>Events (${(span.events || []).length})</h4>
      ${eventHtml
        ? `<div class="event-list">${eventHtml}</div>`
        : `<p style="color:var(--muted);font-size:12px">No events recorded</p>`}
    </div>

    <div class="detail-section">
      <h4>Timing</h4>
      <table class="attr-table"><tbody>
        <tr><td class="attr-key">span_id</td><td class="attr-val">${escHtml(span.span_id)}</td></tr>
        <tr><td class="attr-key">started</td><td class="attr-val">${fmtTime(span.start_time)}</td></tr>
        <tr><td class="attr-key">ended</td><td class="attr-val">${fmtTime(span.end_time)}</td></tr>
        <tr><td class="attr-key">duration</td><td class="attr-val">${fmtDuration(span.duration_ms)}</td></tr>
        ${span.parent_span_id
          ? `<tr><td class="attr-key">parent</td><td class="attr-val">${escHtml(span.parent_span_id)}</td></tr>`
          : ""}
      </tbody></table>
    </div>
  `;
}
