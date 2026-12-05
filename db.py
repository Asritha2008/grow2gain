"""
db.py - Simple MySQL helper functions for GROW2GAIN.
Loads database credentials from .env in this folder and runs parameterized queries.
"""

from datetime import date, datetime, timezone
from decimal import Decimal
import os
import sys
from dotenv import load_dotenv
import pymysql
from pymysql.cursors import DictCursor

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

DB_HOST = os.getenv("DB_HOST", "localhost")
DB_PORT = int(os.getenv("DB_PORT", "3306"))
DB_USER = os.getenv("DB_USER", "root")
DB_PASSWORD = os.getenv("DB_PASSWORD", "")
DB_NAME = os.getenv("DB_NAME", "crop_recommendation_db")
DB_SSL_CA = os.getenv("DB_SSL_CA", "")  # leave empty locally; set on cloud databases that require TLS


def _get_connection():
    """Open a new MySQL connection using settings from .env (adds TLS when DB_SSL_CA is set)."""
    kwargs = dict(
        host=DB_HOST, port=DB_PORT, user=DB_USER, password=DB_PASSWORD,
        database=DB_NAME, charset="utf8mb4", cursorclass=DictCursor, autocommit=True,
    )
    if DB_SSL_CA:
        kwargs.update(ssl_ca=DB_SSL_CA, ssl_verify_cert=True, ssl_verify_identity=True)
    return pymysql.connect(**kwargs)


def _normalize_row(row):
    """Convert MySQL Decimal and date/datetime values so they serialize cleanly to JSON."""
    if row is None:
        return None
    clean_row = {}
    for key, value in row.items():
        if isinstance(value, Decimal):
            clean_row[key] = str(value)
        elif isinstance(value, datetime):
            if value.tzinfo is None:
                value = value.replace(tzinfo=datetime.now().astimezone().tzinfo)
            clean_row[key] = value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        elif isinstance(value, date):
            clean_row[key] = value.isoformat()
        else:
            clean_row[key] = value
    return clean_row


def _run_select(sql, params=None, fetch_one=False):
    """Run one SELECT query and return either one normalized row or all rows."""
    conn = _get_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(sql, params or ())
            if fetch_one:
                return _normalize_row(cursor.fetchone())
            return [_normalize_row(r) for r in cursor.fetchall()]
    finally:
        conn.close()


def query_all(sql, params=None):
    """Run a SELECT query with %s placeholders and return all matching rows."""
    return _run_select(sql, params, fetch_one=False)


def query_one(sql, params=None):
    """Run a SELECT query with %s placeholders and return the first row, or None."""
    return _run_select(sql, params, fetch_one=True)


def execute(sql, params=None):
    """Run an INSERT, UPDATE, or DELETE query and return (row_count, last_insert_id)."""
    conn = _get_connection()
    try:
        with conn.cursor() as cursor:
            row_count = cursor.execute(sql, params or ())
            return row_count, cursor.lastrowid
    finally:
        conn.close()


def test_connection():
    """Check that MySQL is running and reachable before starting the web server."""
    try:
        row = query_one("SELECT 1 AS ok")
        if row and row.get("ok") == 1:
            print(f"[Database] Connected to MySQL at {DB_HOST}:{DB_PORT}/{DB_NAME}")
            return True
        raise RuntimeError("Unexpected result from SELECT 1")
    except Exception as exc:
        print(f"\n[DATABASE FATAL ERROR] Cannot connect to MySQL at {DB_HOST}:{DB_PORT}/{DB_NAME}: {exc}\n")
        sys.exit(1)