from pydantic import BaseModel, Field
from typing import Optional, Any


class SpanEventIn(BaseModel):
    name: str
    timestamp: float
    attributes: dict[str, Any] = Field(default_factory=dict)


class SpanIn(BaseModel):
    span_id: str
    trace_id: str
    parent_span_id: Optional[str] = None
    name: str
    kind: str = "internal"
    start_time: float
    end_time: Optional[float] = None
    status: str = "unset"
    attributes: dict[str, Any] = Field(default_factory=dict)
    events: list[SpanEventIn] = Field(default_factory=list)


class TraceIn(BaseModel):
    trace_id: str
    name: str
    service_name: str
    start_time: float


class SpanOut(BaseModel):
    span_id: str
    trace_id: str
    parent_span_id: Optional[str]
    name: str
    kind: str
    start_time: float
    end_time: Optional[float]
    duration_ms: Optional[float]
    status: str
    attributes: dict[str, Any]
    events: list[dict]

    @classmethod
    def from_row(cls, row: dict) -> "SpanOut":
        dur = None
        if row.get("end_time") and row.get("start_time"):
            dur = (row["end_time"] - row["start_time"]) * 1000
        return cls(
            span_id=row["span_id"],
            trace_id=row["trace_id"],
            parent_span_id=row.get("parent_span_id"),
            name=row["name"],
            kind=row["kind"],
            start_time=row["start_time"],
            end_time=row.get("end_time"),
            duration_ms=dur,
            status=row["status"],
            attributes=row.get("attributes", {}),
            events=row.get("events", []),
        )


class TraceOut(BaseModel):
    trace_id: str
    name: str
    service_name: str
    start_time: float
    end_time: Optional[float]
    duration_ms: Optional[float]
    span_count: int
    status: str  # "ok", "error", or "running"

    @classmethod
    def from_row(cls, row: dict, span_count: int, has_error: bool, end_time: Optional[float]) -> "TraceOut":
        start = row["start_time"]
        dur = (end_time - start) * 1000 if end_time else None
        status = "error" if has_error else ("running" if end_time is None else "ok")
        return cls(
            trace_id=row["trace_id"],
            name=row["name"],
            service_name=row["service_name"],
            start_time=start,
            end_time=end_time,
            duration_ms=dur,
            span_count=span_count,
            status=status,
        )
