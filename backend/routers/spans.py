import json
from fastapi import APIRouter, HTTPException
from backend.database import get_conn, row_to_dict
from backend.models import SpanIn, SpanOut

router = APIRouter(prefix="/spans", tags=["spans"])


@router.get("/stats")
def get_span_stats():
    """
    Latency percentiles (p50/p95/p99) grouped by span name across all traces.
    Used by the dashboard latency analytics panel.
    """
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT name,
                   (end_time - start_time) * 1000 AS duration_ms
            FROM spans
            WHERE end_time IS NOT NULL
            ORDER BY name
            """
        ).fetchall()

    # Group durations by span name (Python-side percentile calculation)
    from collections import defaultdict
    groups: dict[str, list[float]] = defaultdict(list)
    for r in rows:
        groups[r["name"]].append(r["duration_ms"])

    def percentile(lst: list[float], p: int) -> float:
        if not lst:
            return 0.0
        idx = max(0, int(len(lst) * p / 100) - 1)
        return round(sorted(lst)[idx], 1)

    result = []
    for name, durations in groups.items():
        avg = round(sum(durations) / len(durations), 1)
        result.append({
            "name":    name,
            "count":   len(durations),
            "avg_ms":  avg,
            "p50_ms":  percentile(durations, 50),
            "p95_ms":  percentile(durations, 95),
            "p99_ms":  percentile(durations, 99),
        })

    result.sort(key=lambda x: x["avg_ms"], reverse=True)
    return {"by_name": result}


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
