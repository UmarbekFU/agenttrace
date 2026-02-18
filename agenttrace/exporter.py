import sys
import threading
from queue import Queue, Empty
from typing import TYPE_CHECKING

try:
    import httpx
    _HTTPX_AVAILABLE = True
except ImportError:
    _HTTPX_AVAILABLE = False

if TYPE_CHECKING:
    from .span import Span


class HttpExporter:
    """
    Non-blocking HTTP exporter for spans and traces.

    Runs a background daemon thread that drains a queue of pending exports.
    span.end() returns instantly — observability never blocks agent code.
    Silent failure if backend is down (observability must not crash production).
    """

    def __init__(self, backend_url: str):
        if not _HTTPX_AVAILABLE:
            raise ImportError("httpx is required: pip install httpx")
        self.backend_url = backend_url.rstrip("/")
        self._queue: Queue = Queue()
        self._worker = threading.Thread(target=self._drain, daemon=True)
        self._worker.start()

    def export_span(self, span: "Span") -> None:
        self._queue.put(("span", span.to_dict()))

    def export_trace(self, trace_dict: dict) -> None:
        self._queue.put(("trace", trace_dict))

    def flush(self, timeout: float = 5.0) -> None:
        """Block until queue is empty or timeout expires. Useful at process exit."""
        t = threading.Thread(target=self._queue.join, daemon=True)
        t.start()
        t.join(timeout=timeout)

    def _drain(self) -> None:
        while True:
            try:
                kind, payload = self._queue.get(timeout=1.0)
            except Empty:
                continue
            try:
                if kind == "span":
                    httpx.post(f"{self.backend_url}/spans", json=payload, timeout=2.0)
                elif kind == "trace":
                    httpx.post(f"{self.backend_url}/traces", json=payload, timeout=2.0)
            except Exception as exc:
                print(
                    f"[agenttrace] export {kind} failed: {type(exc).__name__}: {exc}",
                    file=sys.stderr,
                )
            finally:
                self._queue.task_done()
