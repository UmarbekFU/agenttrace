import sqlite3
import json
from pathlib import Path

DB_PATH = Path(__file__).parent / "agenttrace.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS traces (
    trace_id     TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    service_name TEXT NOT NULL,
    start_time   REAL NOT NULL,
    end_time     REAL,
    created_at   REAL DEFAULT (unixepoch('now', 'subsec'))
);

CREATE TABLE IF NOT EXISTS spans (
    span_id        TEXT PRIMARY KEY,
    trace_id       TEXT NOT NULL,
    parent_span_id TEXT,
    name           TEXT NOT NULL,
    kind           TEXT NOT NULL DEFAULT 'internal',
    start_time     REAL NOT NULL,
    end_time       REAL,
    status         TEXT NOT NULL DEFAULT 'unset',
    attributes     TEXT NOT NULL DEFAULT '{}',
    events         TEXT NOT NULL DEFAULT '[]',
    FOREIGN KEY (trace_id) REFERENCES traces(trace_id)
);

CREATE INDEX IF NOT EXISTS idx_spans_trace_id ON spans(trace_id);
CREATE INDEX IF NOT EXISTS idx_traces_start   ON traces(start_time DESC);
"""


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")  # better concurrency
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(SCHEMA)


# ── helpers ──────────────────────────────────────────────────────────────────

def row_to_dict(row: sqlite3.Row) -> dict:
    d = dict(row)
    # Deserialize JSON blob columns
    for col in ("attributes", "events"):
        if col in d and isinstance(d[col], str):
            d[col] = json.loads(d[col])
    return d
