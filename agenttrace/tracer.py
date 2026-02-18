import uuid
import time
import functools
import asyncio
from contextlib import contextmanager
from typing import Optional, Callable, Any

from .span import Span
from .context import (
    get_current_trace_id,
    get_current_span_id,
    set_current_context,
    reset_context,
)
from .exporter import HttpExporter


class Trace:
    def __init__(self, name: str, service_name: str):
        self.trace_id = str(uuid.uuid4()).replace("-", "")[:24]
        self.name = name
        self.service_name = service_name
        self.start_time = time.time()

    def to_dict(self) -> dict:
        return {
            "trace_id": self.trace_id,
            "name": self.name,
            "service_name": self.service_name,
            "start_time": self.start_time,
        }


class AgentTracer:
    def __init__(self, service_name: str, backend_url: str = "http://localhost:8000"):
        self.service_name = service_name
        self.backend_url = backend_url
        self.exporter = HttpExporter(backend_url)

    @contextmanager
    def start_trace(self, name: str):
        """Start a new trace. Use as a context manager."""
        trace = Trace(name=name, service_name=self.service_name)
        self.exporter.export_trace(trace.to_dict())
        try:
            yield trace
        finally:
            pass  # Trace end_time is derived from last span on the backend

    @contextmanager
    def start_span(
        self,
        name: str,
        trace_id: Optional[str] = None,
        parent_span_id: Optional[str] = None,
        kind: str = "internal",
    ):
        """
        Start a span. Auto-propagates trace_id and parent_span_id from context
        if not explicitly provided.
        """
        trace_id = trace_id or get_current_trace_id()
        parent_span_id = parent_span_id or get_current_span_id()

        span = Span(
            name=name,
            trace_id=trace_id or "",
            parent_span_id=parent_span_id,
            kind=kind,
        )
        span.set_attribute("service.name", self.service_name)

        token_trace, token_span = set_current_context(span.trace_id, span.span_id)
        try:
            yield span
            if span.status == "unset":
                span.set_status("ok")
        except Exception as e:
            span.set_status("error", str(e))
            span.add_event("exception", {
                "type": type(e).__name__,
                "message": str(e),
            })
            raise
        finally:
            span.end()
            self.exporter.export_span(span)
            reset_context(token_trace, token_span)

    def flush(self, timeout: float = 5.0) -> None:
        """Wait for all queued exports to complete. Call before process exit."""
        self.exporter.flush(timeout)

    def _make_decorator(self, name: str, kind: str, attrs: dict) -> Callable:
        """Internal factory used by agent(), tool(), llm()."""
        def decorator(fn: Callable) -> Callable:
            if asyncio.iscoroutinefunction(fn):
                @functools.wraps(fn)
                async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
                    with self.start_span(name, kind=kind) as span:
                        for k, v in attrs.items():
                            span.set_attribute(k, v)
                        return await fn(*args, **kwargs)
                return async_wrapper
            else:
                @functools.wraps(fn)
                def sync_wrapper(*args: Any, **kwargs: Any) -> Any:
                    with self.start_span(name, kind=kind) as span:
                        for k, v in attrs.items():
                            span.set_attribute(k, v)
                        return fn(*args, **kwargs)
                return sync_wrapper
        return decorator

    def agent(self, name: str, **attrs: Any) -> Callable:
        """
        Decorator that wraps a function as an agent span.

        @tracer.agent("researcher", model="gpt-4o")
        def researcher_fn(query: str) -> str: ...
        """
        return self._make_decorator(name, "agent", attrs)

    def tool(self, name: str, **attrs: Any) -> Callable:
        """
        Decorator that wraps a function as a tool span.

        @tracer.tool("web_search")
        async def search(query: str) -> dict: ...
        """
        return self._make_decorator(name, "tool", attrs)

    def llm(self, name: str, **attrs: Any) -> Callable:
        """
        Decorator that wraps a function as an LLM call span.

        @tracer.llm("gpt-4o", model="gpt-4o")
        def call_llm(prompt: str) -> str: ...
        """
        return self._make_decorator(name, "llm", attrs)


# Module-level singleton
_global_tracer: Optional[AgentTracer] = None


def get_tracer(
    service_name: str = "agent-app",
    backend_url: str = "http://localhost:8000",
) -> AgentTracer:
    """Get or create the global AgentTracer singleton."""
    global _global_tracer
    if _global_tracer is None:
        _global_tracer = AgentTracer(service_name=service_name, backend_url=backend_url)
    return _global_tracer
