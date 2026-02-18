"""
AgentTrace - OpenTelemetry-style observability for multi-agent AI workflows.

Quick start:
    from agenttrace import get_tracer

    tracer = get_tracer("my-pipeline", backend_url="http://localhost:8000")

    with tracer.start_trace("my-workflow") as trace:
        with tracer.start_span("my-agent", trace_id=trace.trace_id, kind="agent") as span:
            span.set_attribute("model", "gpt-4o")
            span.add_event("reasoning", {"thought": "..."})
"""

from .tracer import AgentTracer, Trace, get_tracer
from .span import Span, SpanEvent
from .context import get_current_trace_id, get_current_span_id

__all__ = [
    "AgentTracer",
    "Trace",
    "get_tracer",
    "Span",
    "SpanEvent",
    "get_current_trace_id",
    "get_current_span_id",
]

__version__ = "0.1.0"
