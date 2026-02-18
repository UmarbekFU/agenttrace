import time
from fastapi import APIRouter, HTTPException
from backend.database import get_conn, row_to_dict
from backend.models import TraceIn, TraceOut, SpanOut

router = APIRouter(prefix="/traces", tags=["traces"])


def _build_trace_out(trace_row: dict, conn) -> TraceOut:
    spans = conn.execute(
        "SELECT status, end_time FROM spans WHERE trace_id = ?",
        (trace_row["trace_id"],),
    ).fetchall()
    span_count = len(spans)
    has_error = any(s["status"] == "error" for s in spans)
    end_time = trace_row.get("end_time")
    return TraceOut.from_row(trace_row, span_count, has_error, end_time)


@router.get("/stats")
def get_stats():
    """Aggregate stats across all traces. Used by the dashboard stats bar."""
    with get_conn() as conn:
        row = conn.execute("""
            SELECT
                COUNT(*)                                           AS total_traces,
                COUNT(CASE WHEN end_time IS NOT NULL THEN 1 END)   AS completed_traces,
                AVG(CASE WHEN end_time IS NOT NULL
                         THEN (end_time - start_time) * 1000 END)  AS avg_duration_ms
            FROM traces
        """).fetchone()

        error_count = conn.execute("""
            SELECT COUNT(DISTINCT trace_id) FROM spans WHERE status = 'error'
        """).fetchone()[0]

        running_count = conn.execute(
            "SELECT COUNT(*) FROM traces WHERE end_time IS NULL"
        ).fetchone()[0]

        total_spans = conn.execute("SELECT COUNT(*) FROM spans").fetchone()[0]

        top_services = conn.execute("""
            SELECT service_name, COUNT(*) AS cnt
            FROM traces GROUP BY service_name ORDER BY cnt DESC LIMIT 5
        """).fetchall()

    total = row["total_traces"] or 0
    return {
        "total_traces":     total,
        "completed_traces": row["completed_traces"] or 0,
        "running_traces":   running_count,
        "error_traces":     error_count,
        "error_rate_pct":   round(error_count / total * 100, 1) if total else 0.0,
        "avg_duration_ms":  round(row["avg_duration_ms"] or 0, 1),
        "total_spans":      total_spans,
        "top_services":     [{"service": r["service_name"], "count": r["cnt"]}
                             for r in top_services],
    }


@router.delete("/old", status_code=200)
def purge_old_traces(older_than_days: int = 7):
    """Delete traces (and their spans) older than N days."""
    cutoff = time.time() - (older_than_days * 86400)
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM spans WHERE trace_id IN "
            "(SELECT trace_id FROM traces WHERE start_time < ?)", (cutoff,)
        )
        result = conn.execute(
            "DELETE FROM traces WHERE start_time < ?", (cutoff,)
        )
    return {"deleted_traces": result.rowcount}


@router.post("", status_code=201)
def create_trace(trace: TraceIn):
    """Register a new trace (called when SDK starts a trace)."""
    with get_conn() as conn:
        conn.execute(
            """
            INSERT OR IGNORE INTO traces (trace_id, name, service_name, start_time)
            VALUES (?, ?, ?, ?)
            """,
            (trace.trace_id, trace.name, trace.service_name, trace.start_time),
        )
    return {"ok": True, "trace_id": trace.trace_id}


@router.get("", response_model=list[TraceOut])
def list_traces(limit: int = 50):
    """List recent traces, newest first."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM traces ORDER BY start_time DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [_build_trace_out(row_to_dict(r), conn) for r in rows]


@router.get("/{trace_id}")
def get_trace(trace_id: str):
    """Get a single trace with all its spans."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM traces WHERE trace_id = ?", (trace_id,)
        ).fetchone()
        if not row:
            raise HTTPException(404, f"Trace {trace_id} not found")
        trace_dict = row_to_dict(row)
        trace_out = _build_trace_out(trace_dict, conn)

        span_rows = conn.execute(
            "SELECT * FROM spans WHERE trace_id = ? ORDER BY start_time",
            (trace_id,),
        ).fetchall()
        spans = [SpanOut.from_row(row_to_dict(r)) for r in span_rows]

    return {"trace": trace_out, "spans": spans}


@router.delete("/{trace_id}", status_code=204)
def delete_trace(trace_id: str):
    """Delete a trace and all its spans."""
    with get_conn() as conn:
        conn.execute("DELETE FROM spans WHERE trace_id = ?", (trace_id,))
        conn.execute("DELETE FROM traces WHERE trace_id = ?", (trace_id,))
