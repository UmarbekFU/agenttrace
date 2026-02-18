/* ── Config ─────────────────────────────────────────────────────────────── */
const API_BASE = "http://localhost:8000";

/* ── Utilities ──────────────────────────────────────────────────────────── */
function fmtDuration(ms) {
  if (ms == null) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}
function fmtTime(ts) {
  return ts ? new Date(ts * 1000).toLocaleTimeString() : "—";
}
function fmtRelative(ts) {
  if (!ts) return "";
  const d = (Date.now() / 1000) - ts;
  if (d < 60) return `${Math.floor(d)}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  return `${Math.floor(d / 3600)}h ago`;
}
function statusBadge(s) { return `<span class="badge ${s}">${s}</span>`; }
function kindBadge(k)   { return `<span class="badge ${k}">${k}</span>`; }
function escHtml(str) {
  return String(str)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
async function apiFetch(path) {
  const r = await fetch(`${API_BASE}${path}`);
  if (!r.ok) throw new Error(`API ${r.status}: ${path}`);
  return r.json();
}
function setStatusDot(online) {
  const d = document.getElementById("status-dot");
  if (!d) return;
  d.classList.toggle("offline", !online);
  d.title = online ? "Backend connected" : "Backend offline";
}
function copyToClipboard(text) {
  navigator.clipboard?.writeText(text).catch(() => {});
}

/* ══════════════════════════════════════════════════════════════════════════
   INDEX PAGE
══════════════════════════════════════════════════════════════════════════ */
let _allTraces    = [];
let _activeStatus = "all";
let _searchQuery  = "";
let _compareA     = null; // trace_id selected for comparison

function initIndexPage() {
  loadTraces();
  setInterval(loadTraces, 3000);

  document.getElementById("search-input")?.addEventListener("input", e => {
    _searchQuery = e.target.value.trim().toLowerCase();
    applyFilters();
  });
  document.querySelectorAll(".filter-btn").forEach(btn =>
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      _activeStatus = btn.dataset.status;
      applyFilters();
    })
  );

  // Keyboard: / to focus search
  document.addEventListener("keydown", e => {
    if (e.key === "/" && document.activeElement?.id !== "search-input") {
      e.preventDefault();
      document.getElementById("search-input")?.focus();
    }
    if (e.key === "Escape") {
      const inp = document.getElementById("search-input");
      if (inp) { inp.value = ""; _searchQuery = ""; applyFilters(); }
    }
  });

  // Analytics section toggle
  document.getElementById("analytics-toggle")?.addEventListener("click", toggleAnalytics);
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
  } catch {
    setStatusDot(false);
    document.getElementById("trace-list").innerHTML = `
      <div class="empty-state">
        <h3>Cannot reach backend</h3>
        <p>Start with: <code>uvicorn backend.main:app --port 8000</code></p>
      </div>`;
  }
}

function applyFilters() {
  let f = _allTraces;
  if (_activeStatus !== "all") f = f.filter(t => t.status === _activeStatus);
  if (_searchQuery)            f = f.filter(t =>
    t.name.toLowerCase().includes(_searchQuery) ||
    t.service_name.toLowerCase().includes(_searchQuery)
  );
  renderTraceList(f);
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
    const msg = (_activeStatus !== "all" || _searchQuery)
      ? "No matching traces — try a different filter."
      : "No traces yet. Run: <code>python demo/multi_agent_demo.py</code>";
    el.innerHTML = `<div class="empty-state"><h3>Nothing here</h3><p>${msg}</p></div>`;
    return;
  }
  el.innerHTML = traces.map(t => {
    const isSelected = _compareA === t.trace_id;
    return `
    <div class="trace-card ${isSelected ? "compare-selected" : ""}">
      <a class="trace-card-link" href="trace.html?id=${escHtml(t.trace_id)}">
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
      <button class="compare-btn ${isSelected ? "active" : ""}"
              data-id="${escHtml(t.trace_id)}"
              title="${isSelected ? "Selected for compare — pick another" : "Select for comparison"}">
        ${isSelected ? "✓ Selected" : "Compare"}
      </button>
    </div>`;
  }).join("");

  document.querySelectorAll(".compare-btn").forEach(btn =>
    btn.addEventListener("click", () => handleCompareClick(btn.dataset.id))
  );
}

function handleCompareClick(traceId) {
  if (!_compareA) {
    _compareA = traceId;
    applyFilters(); // re-render to show selection
  } else if (_compareA === traceId) {
    _compareA = null; // deselect
    applyFilters();
  } else {
    window.location.href = `compare.html?a=${_compareA}&b=${traceId}`;
  }
}

/* ── Latency analytics ───────────────────────────────────────────────────── */
let _analyticsLoaded = false;

async function toggleAnalytics() {
  const body = document.getElementById("analytics-body");
  const btn  = document.getElementById("analytics-toggle");
  if (body.style.display !== "none") {
    body.style.display = "none";
    btn.textContent = "▶ Latency Analytics";
    return;
  }
  body.style.display = "block";
  btn.textContent = "▼ Latency Analytics";
  if (_analyticsLoaded) return;
  try {
    const data = await apiFetch("/spans/stats");
    renderAnalytics(data.by_name);
    _analyticsLoaded = true;
  } catch {
    body.innerHTML = `<p style="color:var(--muted);padding:12px">Failed to load stats.</p>`;
  }
}

function renderAnalytics(byName) {
  const body = document.getElementById("analytics-body");
  if (!byName.length) {
    body.innerHTML = `<p style="color:var(--muted);padding:12px">No completed spans yet.</p>`;
    return;
  }
  const top = byName.slice(0, 12);
  const maxAvg = top[0]?.avg_ms || 1;

  body.innerHTML = top.map(row => {
    const pct = (row.avg_ms / maxAvg * 100).toFixed(1);
    const color = row.avg_ms > 2000 ? "var(--error)"
                : row.avg_ms > 500  ? "var(--running)"
                : "var(--llm)";
    return `
      <div class="analytics-row">
        <div class="analytics-name" title="${escHtml(row.name)}">${escHtml(row.name)}</div>
        <div class="analytics-bar-wrap">
          <div class="analytics-bar" style="width:${pct}%;background:${color}"></div>
        </div>
        <div class="analytics-nums">
          <span class="analytics-avg">${fmtDuration(row.avg_ms)}</span>
          <span class="analytics-p95">p95 ${fmtDuration(row.p95_ms)}</span>
          <span class="analytics-count">${row.count}×</span>
        </div>
      </div>`;
  }).join("");
}

/* ══════════════════════════════════════════════════════════════════════════
   TRACE DETAIL PAGE
══════════════════════════════════════════════════════════════════════════ */
let _pollInterval   = null;
let _lastSpanCount  = 0;
let _currentSpans   = [];
let _orderedSpans   = []; // flat ordered list for keyboard nav
let _selectedIdx    = -1;
let _collapsed      = new Set(); // collapsed span_ids (flame graph)

function initTracePage() {
  const params  = new URLSearchParams(window.location.search);
  const traceId = params.get("id");
  if (!traceId) {
    document.getElementById("trace-header").innerHTML =
      `<p style="color:var(--error)">No trace ID in URL.</p>`;
    return;
  }

  document.querySelectorAll(".tab-btn").forEach(btn =>
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-timeline").style.display = btn.dataset.tab === "timeline" ? "" : "none";
      document.getElementById("tab-graph").style.display    = btn.dataset.tab === "graph"    ? "" : "none";
    })
  );

  // Keyboard shortcuts
  document.addEventListener("keydown", e => {
    if (["input","textarea"].includes(document.activeElement?.tagName?.toLowerCase())) return;
    if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); selectSpanByDelta(1); }
    if (e.key === "k" || e.key === "ArrowUp")   { e.preventDefault(); selectSpanByDelta(-1); }
    if (e.key === "t") switchTab("timeline");
    if (e.key === "g") switchTab("graph");
    if (e.key === "c") {
      copyToClipboard(traceId);
      showToast("Trace ID copied");
    }
    if (e.key === "Escape") clearDetailPanel();
  });

  loadTrace(traceId);
}

function switchTab(name) {
  document.querySelectorAll(".tab-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === name);
  });
  document.getElementById("tab-timeline").style.display = name === "timeline" ? "" : "none";
  document.getElementById("tab-graph").style.display    = name === "graph"    ? "" : "none";
}

function selectSpanByDelta(delta) {
  if (!_orderedSpans.length) return;
  _selectedIdx = Math.max(0, Math.min(_orderedSpans.length - 1, _selectedIdx + delta));
  const span = _orderedSpans[_selectedIdx];
  const bar  = document.querySelector(`.flame-bar[data-span-id="${span.span_id}"]`);
  showSpanDetail(span, bar, "detail-panel");
  bar?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

async function loadTrace(traceId) {
  try {
    const data = await apiFetch(`/traces/${traceId}`);
    setStatusDot(true);
    renderTraceHeader(data.trace, traceId);
    renderSummary(data.spans);
    renderTimeline(data.trace, data.spans);
    renderAgentGraph(data.trace, data.spans);
    _currentSpans  = data.spans;
    _lastSpanCount = data.spans.length;
    document.getElementById("breadcrumb-name").textContent = data.trace.name;
    document.title = `AgentTrace — ${data.trace.name}`;

    if (data.trace.status === "running") {
      showLiveIndicator(true);
      if (!_pollInterval) _pollInterval = setInterval(() => refreshTrace(traceId), 2000);
    } else {
      showLiveIndicator(false);
      if (_pollInterval) { clearInterval(_pollInterval); _pollInterval = null; }
    }
  } catch (e) {
    setStatusDot(false);
    document.getElementById("trace-header").innerHTML =
      `<p style="color:var(--error)">Failed to load: ${escHtml(e.message)}</p>`;
  }
}

async function refreshTrace(traceId) {
  try {
    const data = await apiFetch(`/traces/${traceId}`);
    renderTraceHeader(data.trace, traceId);
    if (data.spans.length !== _lastSpanCount) {
      _lastSpanCount = data.spans.length;
      _currentSpans  = data.spans;
      renderSummary(data.spans);
      renderTimeline(data.trace, data.spans);
      renderAgentGraph(data.trace, data.spans);
    }
    if (data.trace.status !== "running") {
      clearInterval(_pollInterval); _pollInterval = null;
      showLiveIndicator(false);
    }
  } catch (_) {}
}

function showLiveIndicator(active) {
  let el = document.getElementById("live-indicator");
  if (!el) {
    el = document.createElement("span");
    el.id = "live-indicator";
    el.className = "live-indicator";
    document.querySelector(".breadcrumb")?.appendChild(el);
  }
  el.textContent = active ? "● Live" : "";
  el.style.display = active ? "inline" : "none";
}

/* ── Trace header ────────────────────────────────────────────────────────── */
function renderTraceHeader(trace, traceId) {
  document.getElementById("trace-header").innerHTML = `
    <h1>${escHtml(trace.name)}</h1>
    <div class="meta-group"><div class="val">${fmtDuration(trace.duration_ms)}</div><div class="key">Duration</div></div>
    <div class="meta-group"><div class="val">${trace.span_count}</div><div class="key">Spans</div></div>
    <div class="meta-group"><div class="val">${fmtTime(trace.start_time)}</div><div class="key">Started</div></div>
    ${statusBadge(trace.status)}
    <button class="copy-id-btn" onclick="copyToClipboard('${escHtml(traceId)}');showToast('Copied')"
      title="Copy trace ID">⎘</button>
  `;
}

/* ── Token & cost summary ────────────────────────────────────────────────── */
function renderSummary(spans) {
  const llm = spans.filter(s => s.kind === "llm");
  const bar = document.getElementById("summary-bar");
  if (!llm.length) { bar.style.display = "none"; return; }
  bar.style.display = "flex";
  const tokIn  = llm.reduce((a, s) => a + (s.attributes.tokens_input  || 0), 0);
  const tokOut = llm.reduce((a, s) => a + (s.attributes.tokens_output || 0), 0);
  const cost   = llm.reduce((a, s) => a + (s.attributes.cost_usd || 0), 0);
  document.getElementById("sum-tokens-in").textContent  = tokIn.toLocaleString();
  document.getElementById("sum-tokens-out").textContent = tokOut.toLocaleString();
  document.getElementById("sum-cost").textContent       = cost > 0 ? `$${cost.toFixed(4)}` : "—";
  document.getElementById("sum-llm-count").textContent  = llm.length;
  document.getElementById("sum-agents").textContent     = spans.filter(s => s.kind === "agent").length;
  document.getElementById("sum-tools").textContent      = spans.filter(s => s.kind === "tool").length;
}

/* ── Span tree builder ───────────────────────────────────────────────────── */
function buildSpanTree(spans) {
  const byId = {}, childrenOf = {};
  spans.forEach(s => { byId[s.span_id] = s; childrenOf[s.span_id] = []; });
  spans.forEach(s => {
    if (s.parent_span_id && childrenOf[s.parent_span_id])
      childrenOf[s.parent_span_id].push(s);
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

/* ── Flame graph timeline ────────────────────────────────────────────────── */
const FLAME_ROW_H = 30; // px per depth row
const FLAME_LABEL_W = 180; // px for left label gutter

function renderTimeline(trace, spans, containerId = "timeline-rows", rulerId = "timeline-ruler") {
  const rulerEl = document.getElementById(rulerId);
  const rowsEl  = document.getElementById(containerId);
  if (!spans.length) {
    if (rowsEl) rowsEl.innerHTML = `<div style="padding:32px;color:var(--muted);text-align:center">No spans yet.</div>`;
    return;
  }

  const traceStart = trace.start_time;
  const traceEnd   = trace.end_time || (Date.now() / 1000);
  const totalSec   = Math.max(traceEnd - traceStart, 0.001);

  const { ordered, childrenOf } = buildSpanTree(spans);

  // Build visible list (respecting collapsed state)
  const visible = [];
  const seenCollapsed = new Set();
  for (const { span, depth } of ordered) {
    if (seenCollapsed.has(span.parent_span_id)) {
      seenCollapsed.add(span.span_id);
      continue;
    }
    visible.push({ span, depth });
    if (_collapsed.has(span.span_id)) seenCollapsed.add(span.span_id);
  }

  _orderedSpans = visible.map(v => v.span);
  const maxDepth = Math.max(...visible.map(v => v.depth), 0);

  // Ruler
  if (rulerEl) {
    rulerEl.innerHTML = "";
    for (let i = 0; i <= 6; i++) {
      const pct = i / 6;
      const tick = document.createElement("div");
      tick.className = "ruler-tick";
      tick.style.left = `calc(${FLAME_LABEL_W}px + (100% - ${FLAME_LABEL_W}px) * ${pct})`;
      tick.textContent = fmtDuration(pct * totalSec * 1000);
      rulerEl.appendChild(tick);
    }
  }

  // Flame container
  if (!rowsEl) return;
  const containerH = (maxDepth + 1) * (FLAME_ROW_H + 4) + 8;
  rowsEl.innerHTML = `<div class="flame-container" style="height:${containerH}px"></div>`;
  const flame = rowsEl.querySelector(".flame-container");

  visible.forEach(({ span, depth }) => {
    const startOff = (span.start_time - traceStart) / totalSec;
    const durSec   = span.end_time ? (span.end_time - span.start_time) : (traceEnd - span.start_time);
    const widthPct = Math.max(0.2, (durSec / totalSec) * 100);
    const leftPct  = startOff * 100;
    const hasChildren = (childrenOf[span.span_id] || []).length > 0;
    const isCollapsed = _collapsed.has(span.span_id);

    const bar = document.createElement("div");
    bar.className = "flame-bar";
    bar.dataset.kind    = span.kind;
    bar.dataset.status  = span.status;
    bar.dataset.spanId  = span.span_id;
    bar.style.cssText   = `
      top:   ${depth * (FLAME_ROW_H + 4) + 4}px;
      left:  calc(${FLAME_LABEL_W}px + (100% - ${FLAME_LABEL_W}px) * ${leftPct / 100});
      width: calc((100% - ${FLAME_LABEL_W}px) * ${widthPct / 100});
      height:${FLAME_ROW_H}px;
    `;
    bar.title = `${span.name} · ${fmtDuration(span.duration_ms)}`;

    const label = document.createElement("div");
    label.className = "flame-label-abs";
    label.style.cssText = `top:${depth * (FLAME_ROW_H + 4) + 4}px; height:${FLAME_ROW_H}px;`;
    label.innerHTML = `
      ${hasChildren ? `<span class="collapse-btn">${isCollapsed ? "▶" : "▼"}</span>` : "<span style='display:inline-block;width:14px'></span>"}
      <span class="label-text" title="${escHtml(span.name)}">${escHtml(span.name)}</span>
    `;

    if (hasChildren) {
      label.querySelector(".collapse-btn").addEventListener("click", e => {
        e.stopPropagation();
        _collapsed.has(span.span_id) ? _collapsed.delete(span.span_id) : _collapsed.add(span.span_id);
        renderTimeline(trace, spans, containerId, rulerId);
      });
    }

    bar.addEventListener("click", () => {
      _selectedIdx = _orderedSpans.indexOf(span);
      showSpanDetail(span, bar, "detail-panel");
    });

    flame.appendChild(label);
    flame.appendChild(bar);
  });
}

/* ── Agent interaction graph (pure SVG) ─────────────────────────────────── */
const KIND_COLOR = { agent:"#3b82f6", tool:"#a855f7", llm:"#10b981", internal:"#6b7280" };

function renderAgentGraph(trace, spans) {
  const svg = document.getElementById("agent-graph");
  if (!svg) return;
  svg.innerHTML = "";

  if (!spans.length) {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("x","50%"); t.setAttribute("y","120");
    t.setAttribute("text-anchor","middle"); t.setAttribute("fill","#8b949e");
    t.setAttribute("font-size","13"); t.setAttribute("font-family","sans-serif");
    t.textContent = "No spans yet";
    svg.appendChild(t); svg.style.height = "200px"; return;
  }

  const { ordered, childrenOf, byId } = buildSpanTree(spans);
  const COL_W = 190, NODE_W = 150, NODE_H = 44, V_PAD = 12, PAD = 16;
  const colRow = {}, positions = {};

  ordered.forEach(({ span, depth }) => {
    colRow[depth] = colRow[depth] || 0;
    positions[span.span_id] = { x: PAD + depth * COL_W, y: PAD + colRow[depth]++ * (NODE_H + V_PAD) };
  });

  const maxX = Math.max(...Object.values(positions).map(p => p.x)) + NODE_W + PAD;
  const maxY = Math.max(...Object.values(positions).map(p => p.y)) + NODE_H + PAD;
  svg.setAttribute("viewBox", `0 0 ${maxX} ${maxY}`);
  svg.style.height = `${maxY}px`;

  const ns = "http://www.w3.org/2000/svg";

  // Edges
  spans.forEach(s => {
    if (!s.parent_span_id || !positions[s.parent_span_id]) return;
    const p = positions[s.parent_span_id], c = positions[s.span_id];
    const x1 = p.x + NODE_W, y1 = p.y + NODE_H/2, x2 = c.x, y2 = c.y + NODE_H/2, mx = (x1+x2)/2;
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
    path.setAttribute("fill","none"); path.setAttribute("stroke","#30363d"); path.setAttribute("stroke-width","1.5");
    svg.appendChild(path);
  });

  // Nodes
  spans.forEach(s => {
    const pos = positions[s.span_id]; if (!pos) return;
    const color = s.status === "error" ? "#ef4444" : (KIND_COLOR[s.kind] || KIND_COLOR.internal);
    const label = s.name.length > 17 ? s.name.slice(0,16)+"…" : s.name;
    const g = document.createElementNS(ns, "g"); g.style.cursor = "pointer";
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x",pos.x); rect.setAttribute("y",pos.y);
    rect.setAttribute("width",NODE_W); rect.setAttribute("height",NODE_H); rect.setAttribute("rx","7");
    rect.setAttribute("fill",color+"1a"); rect.setAttribute("stroke",color); rect.setAttribute("stroke-width","1.5");
    const accentBar = document.createElementNS(ns, "rect");
    accentBar.setAttribute("x",pos.x); accentBar.setAttribute("y",pos.y+7);
    accentBar.setAttribute("width","4"); accentBar.setAttribute("height",NODE_H-14);
    accentBar.setAttribute("rx","2"); accentBar.setAttribute("fill",color);
    const nameT = document.createElementNS(ns, "text");
    nameT.setAttribute("x",pos.x+14); nameT.setAttribute("y",pos.y+18);
    nameT.setAttribute("fill","#e6edf3"); nameT.setAttribute("font-size","11");
    nameT.setAttribute("font-weight","600"); nameT.setAttribute("font-family","sans-serif");
    nameT.textContent = label;
    const durT = document.createElementNS(ns, "text");
    durT.setAttribute("x",pos.x+14); durT.setAttribute("y",pos.y+32);
    durT.setAttribute("fill","#8b949e"); durT.setAttribute("font-size","10");
    durT.setAttribute("font-family","monospace");
    durT.textContent = s.duration_ms != null ? fmtDuration(s.duration_ms) : "…";
    g.addEventListener("mouseenter",() => rect.setAttribute("stroke-width","2.5"));
    g.addEventListener("mouseleave",() => rect.setAttribute("stroke-width","1.5"));
    g.addEventListener("click",() => { showSpanDetail(s, null, "graph-detail-panel"); });
    g.appendChild(rect); g.appendChild(accentBar); g.appendChild(nameT); g.appendChild(durT);
    svg.appendChild(g);
  });
}

/* ── Span detail panel ───────────────────────────────────────────────────── */
let _selectedBar = null;

function clearDetailPanel() {
  _selectedBar?.classList.remove("selected");
  _selectedBar = null;
  ["detail-panel","graph-detail-panel"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = `<div class="detail-empty"><div class="icon">↖</div><span>Click a span to inspect it</span></div>`;
  });
}

function showSpanDetail(span, barEl, panelId = "detail-panel") {
  _selectedBar?.classList.remove("selected");
  _selectedBar = barEl;
  barEl?.classList.add("selected");

  const panel = document.getElementById(panelId);
  if (!panel) return;

  // Error inspector — shown first if status=error
  let errorHtml = "";
  if (span.status === "error") {
    const excEvent = (span.events || []).find(e => e.name === "exception");
    const excType  = excEvent?.attributes?.type    || span.attributes?.status_message || "Error";
    const excMsg   = excEvent?.attributes?.message || "";
    const excRelMs = excEvent ? ((excEvent.timestamp - span.start_time) * 1000).toFixed(0) : null;
    errorHtml = `
      <div class="error-card">
        <div class="error-type">${escHtml(excType)}</div>
        ${excMsg ? `<div class="error-message">${escHtml(excMsg)}</div>` : ""}
        ${excRelMs ? `<div class="error-meta">Raised at +${excRelMs}ms into span</div>` : ""}
      </div>`;
  }

  // Attributes table
  const attrRows = Object.entries(span.attributes)
    .filter(([k]) => k !== "service.name")
    .map(([k, v]) => `<tr><td class="attr-key">${escHtml(k)}</td><td class="attr-val">${escHtml(String(v))}</td></tr>`)
    .join("");

  // Events (non-prompt/response/exception)
  const visibleEvents = (span.events || []).filter(e => !["prompt","response","exception"].includes(e.name));
  const eventHtml = visibleEvents.map(ev => {
    const rel = ((ev.timestamp - span.start_time) * 1000).toFixed(0);
    const attrs = Object.entries(ev.attributes || {})
      .map(([k, v]) => `<div class="event-attr">${escHtml(k)}: ${escHtml(String(v))}</div>`).join("");
    return `<div class="event-item"><span class="event-time">+${rel}ms</span><div class="event-name">${escHtml(ev.name)}</div>${attrs}</div>`;
  }).join("");

  // LLM Inspector — prompt/response bubbles for LLM spans
  let llmHtml = "";
  if (span.kind === "llm") {
    const promptEv   = (span.events || []).filter(e => e.name === "prompt");
    const responseEv = (span.events || []).find(e => e.name === "response");
    const tokIn  = span.attributes.tokens_input;
    const tokOut = span.attributes.tokens_output;
    const model  = span.attributes.model || "";

    if (promptEv.length || responseEv) {
      const bubbles = promptEv.map(ev => {
        const role    = ev.attributes.role || "user";
        const content = ev.attributes.content || "";
        const trunc   = content.length > 500;
        const preview = trunc ? content.slice(0, 500) : content;
        return `
          <div class="chat-bubble ${role}">
            <div class="bubble-role">${escHtml(role)}</div>
            <div class="bubble-content" data-full="${escHtml(content)}" data-truncated="${trunc}">
              ${escHtml(preview)}${trunc ? '<span class="show-more-btn">… show more</span>' : ""}
            </div>
          </div>`;
      }).join("");

      const respBubble = responseEv ? (() => {
        const content = responseEv.attributes.content || "";
        const trunc   = content.length > 500;
        const preview = trunc ? content.slice(0, 500) : content;
        return `
          <div class="chat-bubble assistant">
            <div class="bubble-role">assistant</div>
            <div class="bubble-content" data-full="${escHtml(content)}" data-truncated="${trunc}">
              ${escHtml(preview)}${trunc ? '<span class="show-more-btn">… show more</span>' : ""}
            </div>
          </div>`;
      })() : "";

      const effBar = (tokIn && tokOut)
        ? `<div class="token-efficiency">
            <span>Input ${tokIn.toLocaleString()} / Output ${tokOut.toLocaleString()}</span>
            <div class="eff-track">
              <div class="eff-fill" style="width:${Math.round(tokIn/(tokIn+tokOut)*100)}%"></div>
            </div>
           </div>`
        : "";

      llmHtml = `
        <div class="detail-section">
          <h4>LLM Inspector ${model ? `<span class="model-badge">${escHtml(model)}</span>` : ""}</h4>
          <div class="chat-log">${bubbles}${respBubble}</div>
          ${effBar}
        </div>`;
    }
  }

  panel.innerHTML = `
    <div class="detail-header">
      <h3>${escHtml(span.name)}</h3>
      <div style="display:flex;gap:8px;align-items:center;margin-top:6px">
        ${kindBadge(span.kind)} ${statusBadge(span.status)}
        <span style="font-size:11px;color:var(--muted);margin-left:auto">${fmtDuration(span.duration_ms)}</span>
      </div>
    </div>
    ${errorHtml}
    ${llmHtml}
    ${attrRows ? `<div class="detail-section"><h4>Attributes</h4><table class="attr-table"><tbody>${attrRows}</tbody></table></div>` : ""}
    <div class="detail-section">
      <h4>Events (${visibleEvents.length})</h4>
      ${eventHtml || `<p style="color:var(--muted);font-size:12px">No events</p>`}
    </div>
    <div class="detail-section">
      <h4>Timing</h4>
      <table class="attr-table"><tbody>
        <tr><td class="attr-key">span_id</td><td class="attr-val">${escHtml(span.span_id)}</td></tr>
        <tr><td class="attr-key">started</td><td class="attr-val">${fmtTime(span.start_time)}</td></tr>
        <tr><td class="attr-key">ended</td><td class="attr-val">${fmtTime(span.end_time)}</td></tr>
        <tr><td class="attr-key">duration</td><td class="attr-val">${fmtDuration(span.duration_ms)}</td></tr>
        ${span.parent_span_id ? `<tr><td class="attr-key">parent</td><td class="attr-val">${escHtml(span.parent_span_id)}</td></tr>` : ""}
      </tbody></table>
    </div>
  `;

  // Show-more toggles
  panel.querySelectorAll(".show-more-btn").forEach(btn =>
    btn.addEventListener("click", () => {
      const el = btn.parentElement;
      el.textContent = el.dataset.full;
    })
  );
}

/* ── Toast notification ──────────────────────────────────────────────────── */
function showToast(msg) {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 1800);
}

/* ══════════════════════════════════════════════════════════════════════════
   COMPARE PAGE
══════════════════════════════════════════════════════════════════════════ */
function initComparePage() {
  const params = new URLSearchParams(window.location.search);
  const idA = params.get("a"), idB = params.get("b");
  if (!idA || !idB) {
    document.body.innerHTML = `<p style="color:var(--error);padding:24px">Missing trace IDs in URL (?a=...&b=...)</p>`;
    return;
  }
  loadComparison(idA, idB);
}

async function loadComparison(idA, idB) {
  try {
    const [dA, dB] = await Promise.all([
      apiFetch(`/traces/${idA}`),
      apiFetch(`/traces/${idB}`),
    ]);
    setStatusDot(true);

    // Use shared time scale: both traces aligned to their own start
    // Normalize so start_time=0 for display
    const normalize = (trace, spans) => {
      const base = trace.start_time;
      return {
        trace: { ...trace, start_time: 0, end_time: trace.end_time ? trace.end_time - base : null },
        spans: spans.map(s => ({
          ...s,
          start_time: s.start_time - base,
          end_time:   s.end_time ? s.end_time - base : null,
        })),
      };
    };
    const a = normalize(dA.trace, dA.spans);
    const b = normalize(dB.trace, dB.spans);

    renderCompareHeaders(dA.trace, dB.trace);
    renderCompareDiff(dA.spans, dB.spans);
    renderTimeline(a.trace, a.spans, "timeline-rows-a", "timeline-ruler-a");
    renderTimeline(b.trace, b.spans, "timeline-rows-b", "timeline-ruler-b");

    document.title = `Compare — ${dA.trace.name} vs ${dB.trace.name}`;
  } catch (e) {
    setStatusDot(false);
    document.getElementById("compare-content").innerHTML =
      `<p style="color:var(--error)">Failed: ${escHtml(e.message)}</p>`;
  }
}

function renderCompareHeaders(tA, tB) {
  const durA = tA.duration_ms, durB = tB.duration_ms;
  const pct   = (durA && durB) ? Math.round((durB - durA) / durA * 100) : null;
  const badge = pct == null ? ""
    : pct > 0 ? `<span class="badge error">+${pct}% slower</span>`
    : pct < 0 ? `<span class="badge ok">${pct}% faster</span>`
    : `<span class="badge internal">same</span>`;
  document.getElementById("header-a").innerHTML =
    `<div class="compare-trace-name">${escHtml(tA.name)}</div>
     <div class="compare-trace-meta">${fmtDuration(durA)} · ${tA.span_count} spans · ${statusBadge(tA.status)}</div>`;
  document.getElementById("header-b").innerHTML =
    `<div class="compare-trace-name">${escHtml(tB.name)}</div>
     <div class="compare-trace-meta">${fmtDuration(durB)} · ${tB.span_count} spans · ${statusBadge(tB.status)} ${badge}</div>`;
}

function renderCompareDiff(spansA, spansB) {
  const byNameA = {}, byNameB = {};
  spansA.forEach(s => (byNameA[s.name] = byNameA[s.name] || []).push(s));
  spansB.forEach(s => (byNameB[s.name] = byNameB[s.name] || []).push(s));

  const allNames = new Set([...Object.keys(byNameA), ...Object.keys(byNameB)]);
  let slower = 0, faster = 0, onlyA = 0, onlyB = 0;

  allNames.forEach(name => {
    const a = byNameA[name]?.[0], b = byNameB[name]?.[0];
    if (a && !b) onlyA++;
    else if (!a && b) onlyB++;
    else if (a && b) {
      const diff = (b.duration_ms || 0) - (a.duration_ms || 0);
      if (diff > 50)  slower++;
      if (diff < -50) faster++;
    }
  });

  const summaryEl = document.getElementById("diff-summary");
  if (summaryEl) {
    summaryEl.innerHTML = [
      slower > 0 ? `<span class="badge error">${slower} spans slower</span>` : "",
      faster > 0 ? `<span class="badge ok">${faster} spans faster</span>` : "",
      onlyA  > 0 ? `<span class="badge internal">${onlyA} only in A</span>` : "",
      onlyB  > 0 ? `<span class="badge internal">${onlyB} only in B</span>` : "",
      (!slower && !faster && !onlyA && !onlyB) ? `<span class="badge ok">Identical structure</span>` : "",
    ].join(" ");
  }
}
