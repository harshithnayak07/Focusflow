"""One-time script to migrate FocusFlow application data from SQLite to PostgreSQL."""

import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, func, inspect, select, text

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

load_dotenv(BACKEND_DIR / ".env")

from app.database.connection import Base, engine as pg_engine  # noqa: E402
from app.models import Project, Task, User  # noqa: E402

SQLITE_DB_PATH = BACKEND_DIR / "focusflow.db"
TABLES_IN_ORDER = [
    User.__table__,
    Project.__table__,
    Task.__table__,
]


def _get_row_count(conn, table) -> int:
    return conn.execute(select(func.count()).select_from(table)).scalar_one()


def _get_pk_id_set(conn, table) -> set[int]:
    return {row[0] for row in conn.execute(select(table.c.id))}


def _reset_pg_sequence(pg_conn, table_name: str, pk_column: str = "id") -> str:
    """Inspect the PostgreSQL sequence for table.pk_column and sync it to MAX(id).

    Note: PostgreSQL sequence operations (setval) are non-transactional and are not
    rolled back if the transaction aborts. Because all inserted table rows roll back
    on failure, retrying the migration remains safe and will re-sync sequences.
    """
    seq_name = pg_conn.execute(
        text("SELECT pg_get_serial_sequence(:table_name, :pk_column)"),
        {"table_name": table_name, "pk_column": pk_column},
    ).scalar_one_or_none()

    if not seq_name:
        return "no sequence found (skipped)"

    max_id = pg_conn.execute(
        text(f'SELECT MAX("{pk_column}") FROM "{table_name}"')
    ).scalar_one()

    if max_id is None or max_id == 0:
        pg_conn.execute(
            text("SELECT setval(CAST(:seq_name AS regclass), 1, false)"),
            {"seq_name": seq_name},
        )
        return f"{seq_name} -> next=1 (empty table)"

    pg_conn.execute(
        text("SELECT setval(CAST(:seq_name AS regclass), :max_id, true)"),
        {"seq_name": seq_name, "max_id": int(max_id)},
    )
    return f"{seq_name} -> current={int(max_id)}, next={int(max_id) + 1}"


def _verify_foreign_keys(pg_conn) -> dict[str, int]:
    """Return counts of orphaned foreign keys in PostgreSQL (all should be 0)."""
    return {
        "projects.owner_id -> users.id": pg_conn.execute(
            text(
                "SELECT COUNT(*) FROM projects p "
                "LEFT JOIN users u ON p.owner_id = u.id "
                "WHERE u.id IS NULL"
            )
        ).scalar_one(),
        "tasks.owner_id -> users.id": pg_conn.execute(
            text(
                "SELECT COUNT(*) FROM tasks t "
                "LEFT JOIN users u ON t.owner_id = u.id "
                "WHERE u.id IS NULL"
            )
        ).scalar_one(),
        "tasks.project_id -> projects.id": pg_conn.execute(
            text(
                "SELECT COUNT(*) FROM tasks t "
                "LEFT JOIN projects p ON t.project_id = p.id "
                "WHERE p.id IS NULL"
            )
        ).scalar_one(),
    }


def migrate_sqlite_to_postgres() -> None:
    """Copy users, projects, and tasks from SQLite into empty PostgreSQL tables."""
    if not SQLITE_DB_PATH.exists():
        raise FileNotFoundError(f"SQLite database not found: {SQLITE_DB_PATH}")

    if pg_engine.dialect.name != "postgresql":
        raise RuntimeError(
            f"Target engine must be PostgreSQL, got '{pg_engine.dialect.name}'. "
            "Check DATABASE_URL in backend/.env."
        )

    # Registered models ensure Base.metadata contains all expected tables.
    _ = Base.metadata.tables

    sqlite_url = f"sqlite:///file:{SQLITE_DB_PATH.as_posix()}?mode=ro&uri=true"
    sqlite_engine = create_engine(sqlite_url)

    try:
        # 1. Verify target tables exist in PostgreSQL before reading/migrating.
        existing_pg_tables = set(inspect(pg_engine).get_table_names())
        expected_names = [t.name for t in TABLES_IN_ORDER]
        missing_tables = [name for name in expected_names if name not in existing_pg_tables]
        if missing_tables:
            raise RuntimeError(
                f"Missing PostgreSQL tables: {', '.join(missing_tables)}. "
                "Initialize the PostgreSQL schema before migrating data."
            )

        # 2. Read all source rows and primary-key ID sets from SQLite in read-only mode.
        source_data: dict[str, list[dict]] = {}
        source_counts: dict[str, int] = {}
        source_id_sets: dict[str, set[int]] = {}
        with sqlite_engine.connect() as sqlite_conn:
            for table in TABLES_IN_ORDER:
                result = sqlite_conn.execute(select(table))
                rows = [dict(row._mapping) for row in result]
                source_data[table.name] = rows
                source_counts[table.name] = len(rows)
                source_id_sets[table.name] = {row["id"] for row in rows}

        # 3. Lock target tables, verify emptiness, copy, verify integrity, and sync sequences
        #    within one PostgreSQL transaction.
        sequence_report: dict[str, str] = {}
        dest_counts: dict[str, int] = {}
        dest_id_sets: dict[str, set[int]] = {}
        fk_orphans: dict[str, int] = {}

        with pg_engine.begin() as pg_conn:
            # Prevent concurrent writes between the emptiness check and inserts.
            pg_conn.execute(
                text('LOCK TABLE "users", "projects", "tasks" IN SHARE ROW EXCLUSIVE MODE')
            )

            non_empty = {}
            for table in TABLES_IN_ORDER:
                cnt = _get_row_count(pg_conn, table)
                if cnt > 0:
                    non_empty[table.name] = cnt
            if non_empty:
                raise RuntimeError(
                    f"Aborting: target PostgreSQL tables are not empty: {non_empty}"
                )

            for table in TABLES_IN_ORDER:
                rows = source_data[table.name]
                if rows:
                    pg_conn.execute(table.insert(), rows)

            # Verify row counts and primary-key ID sets before commit.
            for table in TABLES_IN_ORDER:
                name = table.name
                dest_counts[name] = _get_row_count(pg_conn, table)
                dest_id_sets[name] = _get_pk_id_set(pg_conn, table)

            mismatches = [
                name for name in expected_names if source_counts[name] != dest_counts[name]
            ]
            if mismatches:
                raise RuntimeError(
                    f"Row count mismatch for tables (rolling back inserted rows): "
                    f"{', '.join(mismatches)}"
                )

            id_mismatches = [
                name for name in expected_names if source_id_sets[name] != dest_id_sets[name]
            ]
            if id_mismatches:
                raise RuntimeError(
                    f"Primary-key ID set mismatch for tables (rolling back inserted rows): "
                    f"{', '.join(id_mismatches)}"
                )

            # Verify foreign-key integrity before commit.
            fk_orphans = _verify_foreign_keys(pg_conn)
            if any(count > 0 for count in fk_orphans.values()):
                raise RuntimeError(
                    f"Foreign-key integrity check failed (rolling back inserted rows): "
                    f"{fk_orphans}"
                )

            # Sync sequences after all row/FK checks pass. Note: PostgreSQL setval()
            # is non-transactional and will not roll back if a later error occurs.
            for table in TABLES_IN_ORDER:
                sequence_report[table.name] = _reset_pg_sequence(pg_conn, table.name)

        # 4. Print migration report after successful commit.
        print("=== SQLite -> PostgreSQL Migration Report ===")
        for table in TABLES_IN_ORDER:
            name = table.name
            src = source_counts[name]
            dst = dest_counts[name]
            print(
                f"- {name}: source={src}, destination={dst}, ids_match=True [OK] | "
                f"sequence: {sequence_report[name]}"
            )

        print("Foreign-key verification:")
        for label in fk_orphans:
            print(f"- {label}: OK (0 orphans)")

        print("Migration committed and verified successfully.")
    finally:
        sqlite_engine.dispose()
        pg_engine.dispose()


if __name__ == "__main__":
    migrate_sqlite_to_postgres()
