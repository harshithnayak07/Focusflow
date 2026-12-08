"""One-time script to initialize the FocusFlow PostgreSQL schema from SQLAlchemy models."""

import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import inspect

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

load_dotenv(BACKEND_DIR / ".env")

from app.database.connection import Base, engine  # noqa: E402
from app.models import Project, Task, User  # noqa: E402, F401


def create_postgres_schema() -> None:
    """Create all SQLAlchemy model tables in the configured PostgreSQL database."""
    if engine.dialect.name != "postgresql":
        raise RuntimeError(
            f"Expected a PostgreSQL engine, got '{engine.dialect.name}'. "
            "Check DATABASE_URL in backend/.env."
        )

    Base.metadata.create_all(bind=engine)

    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    model_tables = sorted(Base.metadata.tables.keys())
    created_or_verified = [t for t in model_tables if t in existing_tables]

    print("PostgreSQL schema initialization complete.")
    print("Tables:", ", ".join(created_or_verified))


if __name__ == "__main__":
    create_postgres_schema()
