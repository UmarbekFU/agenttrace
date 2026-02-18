from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from typing import Optional

from backend.database import init_db, get_conn, row_to_dict
from backend.routers import traces, spans


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="AgentTrace API",
    description="Observability backend for multi-agent AI workflows",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # dashboard served from different port
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(traces.router)
app.include_router(spans.router)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/search")
def search_spans(
    q: str = Query("", description="Substring match on span name"),
    kind: Optional[str] = Query(None, description="Filter by span kind"),
    status: Optional[str] = Query(None, description="Filter by span status"),
    min_ms: Optional[float] = Query(None, description="Minimum duration in ms"),
    max_ms: Optional[float] = Query(None, description="Maximum duration in ms"),
    limit: int = Query(50, le=200),
):
    """
    Search spans across all traces. Supports substring name match and
    filtering by kind, status, and duration range.
    """
    where_clauses = []
    params: list = []

    if q:
        where_clauses.append("spans.name LIKE ?")
        params.append(f"%{q}%")
    if kind:
        where_clauses.append("spans.kind = ?")
        params.append(kind)
    if status:
        where_clauses.append("spans.status = ?")
        params.append(status)
    if min_ms is not None:
        where_clauses.append("(spans.end_time - spans.start_time) * 1000 >= ?")
        params.append(min_ms)
    if max_ms is not None:
        where_clauses.append("(spans.end_time - spans.start_time) * 1000 <= ?")
        params.append(max_ms)

    where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
    params.append(limit)

    with get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT spans.span_id, spans.trace_id, spans.name, spans.kind,
                   spans.status, spans.start_time, spans.end_time,
                   (spans.end_time - spans.start_time) * 1000 AS duration_ms,
                   traces.name AS trace_name
            FROM spans
            JOIN traces ON spans.trace_id = traces.trace_id
            {where_sql}
            ORDER BY spans.start_time DESC
            LIMIT ?
            """,
            params,
        ).fetchall()

    results = [dict(r) for r in rows]
    return {"results": results, "total": len(results)}
