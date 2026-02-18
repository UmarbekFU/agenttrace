from contextvars import ContextVar
from typing import Optional

# Thread-safe, async-safe context storage via contextvars.
# ContextVar copies its value into child asyncio tasks automatically,
# so context propagates across asyncio.gather() with no manual plumbing.
_current_trace_id: ContextVar[Optional[str]] = ContextVar("current_trace_id", default=None)
_current_span_id: ContextVar[Optional[str]] = ContextVar("current_span_id", default=None)


def get_current_trace_id() -> Optional[str]:
    return _current_trace_id.get()


def get_current_span_id() -> Optional[str]:
    return _current_span_id.get()


def set_current_context(trace_id: str, span_id: str) -> tuple:
    """Set context and return tokens for later reset."""
    t1 = _current_trace_id.set(trace_id)
    t2 = _current_span_id.set(span_id)
    return t1, t2


def reset_context(token_trace, token_span) -> None:
    """Restore previous context values using tokens."""
    _current_trace_id.reset(token_trace)
    _current_span_id.reset(token_span)
