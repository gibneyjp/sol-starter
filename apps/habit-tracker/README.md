# Habit API

The service that owns Sol's personal data: habits, routines, wake plan, deep work, gym, grades, travel and the inbox. FastAPI, a scheduler worker and PostgreSQL. To install it on a server, follow [docs/setup.md](../../docs/setup.md).

| Path | What is in it |
| --- | --- |
| `app/*_api.py`, `app/api.py` | Routes, under `/api/v1` |
| `app/services` | The rules, with no HTTP in them |
| `app/models.py`, `migrations` | The schema and its Alembic migration |
| `app/worker.py` | The scheduler: creates each day's habits, marks missed ones, closes forgotten workouts |
| `app/gym_catalog.json` | The exercise list, with the muscles each lift works |

Every route except `/api/v1/health` needs `Authorization: Bearer <token>`. With the service running, `/docs` lists them all.

## Tests

You need Python 3.12 or newer. The tests use a temporary SQLite database.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/ruff check .
.venv/bin/pytest -n auto
```

A few tests of database locks run only on PostgreSQL. CI runs the whole suite on both. Point them at a throwaway database whose name ends in `_test`, because every test drops and recreates the schema there:

```sh
SOL_HABITS_TEST_DATABASE_URL=postgresql+psycopg://postgres@127.0.0.1:5432/sol_habits_test .venv/bin/pytest
```
