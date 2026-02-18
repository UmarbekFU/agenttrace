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
