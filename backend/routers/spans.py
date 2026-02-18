import json
from fastapi import APIRouter, HTTPException
from backend.database import get_conn, row_to_dict
from backend.models import SpanIn, SpanOut

router = APIRouter(prefix="/spans", tags=["spans"])


@router.post("", status_code=201)
def ingest_span(span: SpanIn):
    """Receive a completed span from the SDK exporter."""
    with get_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO spans
                (span_id, trace_id, parent_span_id, name, kind,
                 start_time, end_time, status, attributes, events)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                span.span_id,
                span.trace_id,
                span.parent_span_id,
                span.name,
                span.kind,
                span.start_time,
                span.end_time,
                span.status,
                json.dumps(span.attributes),
                json.dumps([e.model_dump() for e in span.events]),
            ),
        )
        # Update trace end_time to the latest span end_time seen.
        # CASE avoids the MAX(COALESCE(...,0), ?) edge case when end_time is NULL.
        if span.end_time:
            conn.execute(
                """
                UPDATE traces
                SET end_time = CASE
                    WHEN end_time IS NULL OR ? > end_time THEN ?
                    ELSE end_time
                END
                WHERE trace_id = ?
                """,
                (span.end_time, span.end_time, span.trace_id),
            )
    return {"ok": True}


@router.get("/{trace_id}", response_model=list[SpanOut])
def get_spans(trace_id: str):
    """Return all spans for a given trace, ordered by start_time."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM spans WHERE trace_id = ? ORDER BY start_time",
            (trace_id,),
        ).fetchall()
    if not rows:
        raise HTTPException(404, f"No spans found for trace {trace_id}")
    return [SpanOut.from_row(row_to_dict(r)) for r in rows]
