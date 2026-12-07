"""Tests for the waste report coordinate compatibility migration."""

import os
import tempfile

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text


BASELINE_REVISION = "d7209a984f11"
COORDINATE_REVISION = "a827f4d0c119"
AUTH_REVISION = "b71d3c5f84e2"


def _alembic_config(db_path: str) -> Config:
    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    config = Config(os.path.join(backend_dir, "alembic.ini"))
    config.set_main_option("script_location", os.path.join(backend_dir, "alembic"))
    config.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    return config


def _insert_report(engine) -> int:
    with engine.begin() as connection:
        user_id = connection.execute(
            text(
                "INSERT INTO users (name, email, password_hash, role, is_active) "
                "VALUES ('Migration Test', 'migration@example.test', 'hash', 'CITIZEN', 1)"
            )
        ).lastrowid
        report_id = connection.execute(
            text(
                "INSERT INTO waste_reports "
                "(user_id, category, description, location, status, priority) "
                "VALUES (:user_id, 'PLASTIC', 'Existing report for migration test', "
                "'Test location', 'SUBMITTED', 'MEDIUM')"
            ),
            {"user_id": user_id},
        ).lastrowid
    return report_id


def _revision(engine) -> str:
    with engine.connect() as connection:
        return connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one()


def test_fresh_migration_lifecycle_preserves_coordinate_data():
    with tempfile.NamedTemporaryFile(suffix=".db") as tmp:
        config = _alembic_config(tmp.name)
        engine = create_engine(f"sqlite:///{tmp.name}")

        command.upgrade(config, COORDINATE_REVISION)
        assert _revision(engine) == COORDINATE_REVISION
        report_id = _insert_report(engine)

        with engine.begin() as connection:
            connection.execute(
                text("UPDATE waste_reports SET latitude = 12.5, longitude = 77.6 WHERE id = :id"),
                {"id": report_id},
            )

        command.downgrade(config, BASELINE_REVISION)
        assert _revision(engine) == BASELINE_REVISION
        with engine.connect() as connection:
            coordinates = connection.execute(
                text("SELECT latitude, longitude FROM waste_reports WHERE id = :id"),
                {"id": report_id},
            ).one()
        assert tuple(coordinates) == (12.5, 77.6)

        command.upgrade(config, COORDINATE_REVISION)
        assert _revision(engine) == COORDINATE_REVISION
        with engine.connect() as connection:
            coordinates = connection.execute(
                text("SELECT latitude, longitude FROM waste_reports WHERE id = :id"),
                {"id": report_id},
            ).one()
        assert tuple(coordinates) == (12.5, 77.6)
        engine.dispose()


def test_legacy_baseline_copy_upgrade_adds_nullable_coordinates_and_preserves_report():
    with tempfile.NamedTemporaryFile(suffix=".db") as tmp:
        config = _alembic_config(tmp.name)
        engine = create_engine(f"sqlite:///{tmp.name}")

        command.upgrade(config, BASELINE_REVISION)
        report_id = _insert_report(engine)

        with engine.begin() as connection:
            connection.exec_driver_sql("ALTER TABLE waste_reports DROP COLUMN latitude")
            connection.exec_driver_sql("ALTER TABLE waste_reports DROP COLUMN longitude")

        before_columns = {column["name"] for column in inspect(engine).get_columns("waste_reports")}
        assert "latitude" not in before_columns
        assert "longitude" not in before_columns
        assert _revision(engine) == BASELINE_REVISION

        command.upgrade(config, COORDINATE_REVISION)

        columns = {
            column["name"]: column
            for column in inspect(engine).get_columns("waste_reports")
        }
        assert columns["latitude"]["nullable"] is True
        assert columns["longitude"]["nullable"] is True
        assert _revision(engine) == COORDINATE_REVISION

        with engine.connect() as connection:
            report = connection.execute(
                text(
                    "SELECT user_id, category, description, location, latitude, longitude "
                    "FROM waste_reports WHERE id = :id"
                ),
                {"id": report_id},
            ).one()
        assert tuple(report) == (
            1,
            "PLASTIC",
            "Existing report for migration test",
            "Test location",
            None,
            None,
        )

        with engine.begin() as connection:
            connection.execute(
                text("UPDATE waste_reports SET latitude = 12.5, longitude = 77.6 WHERE id = :id"),
                {"id": report_id},
            )
        command.downgrade(config, BASELINE_REVISION)

        with engine.connect() as connection:
            report = connection.execute(
                text("SELECT latitude, longitude FROM waste_reports WHERE id = :id"),
                {"id": report_id},
            ).one()
            report_count = connection.execute(
                text("SELECT count(*) FROM waste_reports")
            ).scalar_one()
        assert tuple(report) == (12.5, 77.6)
        assert report_count == 1
        assert _revision(engine) == BASELINE_REVISION
        engine.dispose()


def test_auth_version_upgrades_existing_accounts_and_downgrades_without_losing_reports(tmp_path):
    db_path = str(tmp_path / "auth-version.db")
    config = _alembic_config(db_path)
    engine = create_engine(f"sqlite:///{db_path}")
    command.upgrade(config, COORDINATE_REVISION)
    report_id = _insert_report(engine)

    command.upgrade(config, AUTH_REVISION)
    assert _revision(engine) == AUTH_REVISION
    with engine.begin() as connection:
        assert connection.execute(text("SELECT auth_version FROM users")).scalar_one() == 0
        connection.execute(text("UPDATE users SET auth_version = 2"))

    command.downgrade(config, COORDINATE_REVISION)
    assert "auth_version" not in {column["name"] for column in inspect(engine).get_columns("users")}
    with engine.connect() as connection:
        assert connection.execute(text("SELECT email FROM users")).scalar_one() == "migration@example.test"
        assert connection.execute(text("SELECT id FROM waste_reports")).scalar_one() == report_id

    command.upgrade(config, AUTH_REVISION)
    with engine.connect() as connection:
        assert connection.execute(text("SELECT auth_version FROM users")).scalar_one() == 0
    engine.dispose()


def test_rate_limit_migration_downgrade_and_reupgrade_preserve_users(tmp_path):
    path = str(tmp_path / "rate-limit-migration.db")
    config = _alembic_config(path)
    engine = create_engine(f"sqlite:///{path}")
    command.upgrade(config, AUTH_REVISION)
    report_id = _insert_report(engine)
    with engine.begin() as connection:
        connection.execute(text("UPDATE users SET auth_version = 7"))

    command.upgrade(config, "head")
    assert _revision(engine) == "c5924ef36ad1"
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO rate_limit_counters (window_start, category, client_ip, hits)"
            " VALUES (6000, 'auth', '192.0.2.1', 1)"
        ))
    command.downgrade(config, AUTH_REVISION)
    assert not inspect(engine).has_table("rate_limit_counters")
    command.upgrade(config, "head")
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM rate_limit_counters")).scalar_one() == 0
        assert connection.execute(text("SELECT auth_version FROM users")).scalar_one() == 7
        assert connection.execute(text("SELECT id FROM waste_reports")).scalar_one() == report_id
    engine.dispose()
