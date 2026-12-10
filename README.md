# FocusFlow

FocusFlow is a personal project and task tracker. Open a project to see its checklist, or use the overview to find unfinished work across projects. Checking off a task updates the project’s completion count.

![Desktop overview showing three open tasks, one completed task, and three projects](frontend/assets/screenshots/overview.png)

<details>
<summary>Mobile task view</summary>

<p>Tasks stay grouped by project. Search and status filters sit above the list, with workspace navigation at the bottom.</p>
<img src="frontend/assets/screenshots/tasks-mobile.png" width="310" alt="Mobile task list grouped under Website refresh and Release planning, with one task checked off">

</details>

Both screenshots show the running interface with sample data.

## How it works

The [frontend](frontend/) uses HTML, CSS, and browser-native JavaScript modules. Search and status filters run against the loaded task list, so typing a query doesn’t make a request per keystroke. The [API client](frontend/client.js) handles bearer tokens, expired sessions, and request errors.

The [FastAPI application](backend/app/main.py) stores users, projects, and tasks through SQLAlchemy. Each task belongs to a project. The API checks project ownership when creating a task and scopes project and task queries to the signed-in user. SQLite works for local development, and the repository includes a [PostgreSQL migration script](backend/scripts/migrate_sqlite_to_postgres.py).

## Run locally

Use Python 3.10 and two terminals. From the repository root, install the API dependencies in a virtual environment:

```sh
cd backend
python -m venv .venv
```

Activate it with `.\.venv\Scripts\Activate.ps1` in PowerShell or `source .venv/bin/activate` in Bash. Then run:

```sh
python -m pip install -r requirements.txt
python -c "import secrets; print(secrets.token_hex(32))"
```

Create `backend/.env` and paste the generated key in place of the placeholder:

```dotenv
DATABASE_URL=sqlite:///./focusflow.db
SECRET_KEY=<generated-key>
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=30
```

Start the API from `backend/`. It creates the tables in the local SQLite database on first startup.

```sh
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

In the second terminal, serve the frontend from the repository root:

```sh
python -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Open [FocusFlow locally](http://127.0.0.1:5500). Create an account, sign in, and create a project before adding its first task. The [interactive API docs](http://127.0.0.1:8001/docs) run alongside the app.

## Proof of work

| Check | Evidence |
| --- | --- |
| API behavior | **48 tests passed** against an isolated SQLite database. The suite covers duplicate registration, project and task ownership, task updates, and admin access. [Test suite](backend/tests/) |
| Responsive UI | All seven pages were checked in Chromium at 320, 390, and 1440 pixels with sample API responses. Interaction checks included task creation, keyboard dismissal of the account menu, the landing-page checklist, and reduced-motion preferences. [Desktop capture](frontend/assets/screenshots/overview.png) · [Mobile capture](frontend/assets/screenshots/tasks-mobile.png) |
| Database migration | The PostgreSQL migration work includes schema setup and a SQLite data-transfer script. [Implementation commit](https://github.com/harshithnayak07/Focusflow/commit/dd090b1106d2fb3cda097a56635a131739819c33) |

To reproduce the API test run, activate the virtual environment and run this from `backend/`:

```sh
python -m pytest -q
```
