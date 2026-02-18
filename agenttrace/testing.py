"""
agenttrace.testing — Test utilities for instrumented agent code.

Drop-in replacement for AgentTracer that captures spans in memory
without making any HTTP calls.

Usage:
    from agenttrace.testing import MockTracer

    tracer = MockTracer("my-service")

    @tracer.agent("researcher")
    def my_agent(query: str) -> str:
        return f"result for {query}"

    with tracer.start_trace("test-run") as trace:
        my_agent("topic")

    spans = tracer.get_spans()
    assert spans[0].name == "researcher"
    assert spans[0].status == "ok"
    assert spans[0].duration_ms > 0

    tracer.reset()
"""

from typing import Optional
from .span import Span
from .tracer import AgentTracer, Trace


class InMemoryCollector:
    """Replaces HttpExporter — captures spans and traces without HTTP."""

    def __init__(self):
        self._spans: list[Span] = []
        self._traces: list[dict] = []

    def export_span(self, span: Span) -> None:
        self._spans.append(span)

    def export_trace(self, trace_dict: dict) -> None:
        self._traces.append(trace_dict)

    def flush(self, timeout: float = 5.0) -> None:
        pass  # nothing to flush — already in-memory

    def reset(self) -> None:
        self._spans.clear()
        self._traces.clear()


class MockTracer(AgentTracer):
    """
    AgentTracer subclass that collects spans in memory instead of
    exporting them over HTTP. Intended for use in unit tests.
    """

    def __init__(self, service_name: str = "test-service"):
        # Bypass AgentTracer.__init__ to avoid creating an HttpExporter
        self.service_name = service_name
        self.backend_url = "mock://"
        self.exporter = InMemoryCollector()

    # ── Collector accessors ───────────────────────────────────────────────

    def get_spans(self) -> list[Span]:
        """Return a snapshot of all captured spans, in export order."""
        return list(self.exporter._spans)

    def get_traces(self) -> list[dict]:
        """Return a snapshot of all captured trace dicts."""
        return list(self.exporter._traces)

    def get_span(self, name: str) -> Optional[Span]:
        """Return the first captured span with the given name, or None."""
        return next((s for s in self.exporter._spans if s.name == name), None)

    def get_spans_by_kind(self, kind: str) -> list[Span]:
        """Return all captured spans of a given kind."""
        return [s for s in self.exporter._spans if s.kind == kind]

    def get_error_spans(self) -> list[Span]:
        """Return all captured spans with status='error'."""
        return [s for s in self.exporter._spans if s.status == "error"]

    def reset(self) -> None:
        """Clear all captured spans and traces."""
        self.exporter.reset()

    def assert_span_exists(self, name: str) -> Span:
        """Assert a span with the given name was captured. Returns the span."""
        span = self.get_span(name)
        if span is None:
            captured = [s.name for s in self.exporter._spans]
            raise AssertionError(
                f"No span named {name!r} captured. Got: {captured}"
            )
        return span

    def assert_no_errors(self) -> None:
        """Assert no captured spans have status='error'."""
        errors = self.get_error_spans()
        if errors:
            msgs = [(s.name, s.attributes.get("status_message", "")) for s in errors]
            raise AssertionError(f"Error spans found: {msgs}")
