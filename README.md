# AgentTrace

**OpenTelemetry-style observability for multi-agent AI workflows.**

Multi-agent pipelines are the new normal — but when something goes wrong, where do you look? AgentTrace gives you complete visibility into every agent invocation, tool call, LLM interaction, and reasoning step across your entire workflow, with a real-time dashboard that shows you exactly what happened and when.

```
Orchestrator ──► Researcher ──► tool:web_search   [342ms]
                           ──► tool:fetch_url      [218ms]
                           ──► llm:gpt-4o          [1.2s]
             ──► Writer    ──► llm:gpt-4o          [1.8s]
             ──► Reviewer  ──► llm:gpt-4-turbo     [0.9s]
                           ──► llm:gpt-4-turbo     [0.7s]  ← revision
```

## Features

- **Context-propagating spans** — parent/child relationships across agent and tool boundaries, using Python `contextvars` (thread-safe + async-safe)
- **Non-blocking export** — background daemon thread; `span.end()` returns instantly, never slows your agents
- **Real-time dashboard** — Gantt timeline updates live as spans arrive
- **Agent interaction graph** — SVG visualization of the agent call tree
- **Token & cost summary** — totals for every LLM call in a trace
- **Search + filter** — find traces by name, service, or status
- **Decorator API** — one line to instrument any function

## Quick Start

### 1. Start the stack

```bash
git clone https://github.com/UmarbekFU/agenttrace
cd agenttrace
./start.sh
```

This installs dependencies, starts the FastAPI backend on `:8000` and serves the dashboard on `:8001`.

### 2. Instrument your code

**Decorator API** (simplest):
```python
from agenttrace import get_tracer

tracer = get_tracer("my-pipeline")

@tracer.agent("researcher", model="gpt-4o")
def researcher_agent(topic: str) -> str:
    result = search_web(topic)
    return result

@tracer.tool("web_search")
def search_web(query: str) -> dict:
    ...  # your tool implementation

@tracer.llm("gpt-4o")
def call_llm(prompt: str) -> str:
    ...  # your LLM call
```

**Context manager API** (more control):
```python
with tracer.start_trace("research-workflow") as trace:
    with tracer.start_span("researcher", trace_id=trace.trace_id, kind="agent") as span:
        span.set_attribute("model", "gpt-4o")
        span.add_event("reasoning", {"thought": "I'll search for X"})

        with tracer.start_span("web_search", trace_id=trace.trace_id,
                               parent_span_id=span.span_id, kind="tool") as t:
            t.set_attribute("query", "X")
```

### 3. View in the dashboard

```
http://localhost:8001
```

Run the demo to populate some example traces:
```bash
python demo/multi_agent_demo.py
```

## SDK Reference

### `get_tracer(service_name, backend_url)`
Returns the global `AgentTracer` singleton.

### `tracer.start_trace(name)` → context manager
Registers a new trace. Yields a `Trace` object with `.trace_id`.

### `tracer.start_span(name, trace_id, parent_span_id, kind)` → context manager
Creates a span. `trace_id` and `parent_span_id` auto-propagate from context if omitted. Yields a `Span`.

### `tracer.agent(name, **attrs)` / `.tool(name, **attrs)` / `.llm(name, **attrs)`
Decorator factories. Wrap any sync or async function as a typed span. All `**attrs` become span attributes.

### `span.set_attribute(key, value)`
Add metadata to the span (model name, token counts, etc.).

### `span.add_event(name, attributes)`
Record a timestamped event within the span (reasoning steps, decisions, tool calls).

### `span.set_status("ok" | "error", message="")`
Explicitly set span outcome. Exceptions are auto-recorded.

### `tracer.flush(timeout=5.0)`
Block until all queued exports are sent. Call before process exit.

### Span kinds
| Kind | Color | Use for |
|------|-------|---------|
| `"agent"` | Blue | Agent invocations |
| `"tool"` | Purple | Tool/function calls |
| `"llm"` | Green | LLM API calls |
| `"internal"` | Grey | Internal steps |

## Architecture

```
Your agent code
      │
  [agenttrace SDK]
  ├─ start_trace() / start_span()    context managers
  ├─ @tracer.agent / .tool / .llm    decorators
  ├─ ContextVar propagation           thread + async safe
  └─ HttpExporter (daemon thread)     non-blocking queue
      │
      │  HTTP POST /traces, /spans
      ▼
  [FastAPI backend]  ←──────────────────────────────────┐
  ├─ SQLite storage                                      │
  ├─ GET /traces/stats                                   │
  └─ DELETE /traces/old?older_than_days=7                │
      │                                                  │
      │  HTTP GET                              HTTP GET  │
      ▼                                                  │
  [Dashboard — vanilla JS, zero build step]              │
  ├─ index.html   trace list, search, filter, stats ─────┘
  └─ trace.html   Gantt timeline + agent graph + token summary
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/traces` | SDK: register new trace |
| `GET` | `/traces` | List recent traces |
| `GET` | `/traces/stats` | Aggregate stats |
| `GET` | `/traces/{id}` | Trace + all spans |
| `DELETE` | `/traces/{id}` | Delete a trace |
| `DELETE` | `/traces/old` | Purge old traces (`?older_than_days=7`) |
| `POST` | `/spans` | SDK: ingest span |
| `GET` | `/spans/{trace_id}` | All spans for a trace |
| `GET` | `/health` | Liveness probe |

Interactive docs: `http://localhost:8000/docs`

## Development

```bash
pip install -r requirements.txt

# Backend only
uvicorn backend.main:app --port 8000 --reload

# Dashboard only (static files)
python -m http.server 8001 --directory dashboard
```
