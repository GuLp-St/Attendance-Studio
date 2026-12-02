import os
import time
import random
import threading
from contextlib import contextmanager
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse
import psycopg2
from psycopg2.extras import RealDictCursor
from psycopg2.pool import ThreadedConnectionPool

SUPABASE_POSTGRES_URL = os.environ.get("SUPABASE_POSTGRES_URL")
if not SUPABASE_POSTGRES_URL:
    SUPABASE_POSTGRES_URL = "postgres://postgres.gzbprvnzaxknqbpxzifa:TTksSjMC4WYgaCXM@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require"

# Sanitize DSN to remove unsupported parameters added by newer Supabase pooler strings
parsed_url = urlparse(SUPABASE_POSTGRES_URL)
clean_query = urlencode([(k, v) for k, v in parse_qsl(parsed_url.query) if k != 'supa'])
SUPABASE_POSTGRES_URL = urlunparse(parsed_url._replace(query=clean_query))

_pool = None
_schema_ready = False
_schema_lock = threading.Lock()


def _get_pool():
    global _pool
    if _pool is None or _pool.closed:
        _pool = ThreadedConnectionPool(1, 3, SUPABASE_POSTGRES_URL)
    return _pool


@contextmanager
def get_db():
    """Acquire a DB connection with retry + jitter backoff on pool exhaustion."""
    max_attempts = 5
    for attempt in range(max_attempts):
        try:
            pool = _get_pool()
            conn = pool.getconn()
            conn.autocommit = True
            try:
                yield conn
            except psycopg2.OperationalError:
                _pool = None
                pool.putconn(conn, close=True)
                raise
            else:
                pool.putconn(conn)
            return
        except psycopg2.pool.PoolError:
            if attempt < max_attempts - 1:
                wait = (2 ** attempt) * 0.1 + random.uniform(0, 0.1)
                time.sleep(wait)
            else:
                raise


def query(sql, params=()):
    with get_db() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(sql, params)
            if cur.description:
                return cur.fetchall()
    return []


def query_one(sql, params=()):
    res = query(sql, params)
    return res[0] if res else None


def execute(sql, params=()):
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
        conn.commit()


def execute_batch(sql, args_list):
    if not args_list:
        return
    with get_db() as conn:
        with conn.cursor() as cur:
            psycopg2.extras.execute_batch(cur, sql, args_list)
        conn.commit()


def ensure_schema():
    """Idempotently upgrades schema for v2 (faculty timetable cache, clean indexes, drops obsolete columns)."""
    global _schema_ready
    if _schema_ready:
        return
    with _schema_lock:
        if _schema_ready:
            return
        statements = [
            # Enrich courses table with faculty, lecturers, and pre-consolidated timetable
            "ALTER TABLE courses ADD COLUMN IF NOT EXISTS faculty TEXT",
            "ALTER TABLE courses ADD COLUMN IF NOT EXISTS lecturers JSONB DEFAULT '[]'::jsonb",
            "ALTER TABLE courses ADD COLUMN IF NOT EXISTS timetable JSONB DEFAULT '[]'::jsonb",
            "CREATE INDEX IF NOT EXISTS idx_courses_semester ON courses(semester)",
            "CREATE INDEX IF NOT EXISTS idx_courses_code ON courses(code)",
            "CREATE INDEX IF NOT EXISTS idx_courses_faculty ON courses(faculty)",
            # Dedicated archive table for alumni / older students (preserved across semester resets)
            """
            CREATE TABLE IF NOT EXISTS student_archive (
                matric TEXT PRIMARY KEY,
                name TEXT,
                faculty TEXT,
                program TEXT,
                intake_year TEXT,
                status TEXT,
                password TEXT DEFAULT 'Unknown',
                cgpa REAL DEFAULT 0,
                biodata JSONB DEFAULT '{}'::jsonb,
                last_updated TIMESTAMP DEFAULT NOW()
            )
            """,
            "CREATE INDEX IF NOT EXISTS idx_archive_name ON student_archive(name)",
            "CREATE INDEX IF NOT EXISTS idx_archive_faculty ON student_archive(faculty)",
            "CREATE INDEX IF NOT EXISTS idx_archive_intake ON student_archive(intake_year)",
            # Drop obsolete brute-force / verify columns from system_config
            "ALTER TABLE system_config DROP COLUMN IF EXISTS last_scanned_id",
            "ALTER TABLE system_config DROP COLUMN IF EXISTS class_backfill_id",
            "ALTER TABLE system_config DROP COLUMN IF EXISTS scan_limit",
            "ALTER TABLE system_config DROP COLUMN IF EXISTS student_sync_batch",
            "ALTER TABLE system_config DROP COLUMN IF EXISTS act_scan_limit",
            "ALTER TABLE system_config DROP COLUMN IF EXISTS force_student_sync",
            "ALTER TABLE system_config DROP COLUMN IF EXISTS priority_students",
            # Ensure config row exists
            "INSERT INTO system_config (id) VALUES ('config') ON CONFLICT DO NOTHING",
        ]
        try:
            with get_db() as conn:
                with conn.cursor() as cur:
                    for stmt in statements:
                        cur.execute(stmt)
                conn.commit()
            _schema_ready = True
        except Exception:
            pass
