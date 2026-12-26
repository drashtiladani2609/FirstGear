# FirstGear Driving School Management System

A lightweight web application for managing a driving school in Pune. It brings enquiry tracking, learner records, lesson scheduling, vehicle and RTO records, progress notes, and billing into one HTML, CSS, and JavaScript interface backed by an Express and SQLite API.

## Features

- Enquiry capture and conversion into learner records
- Course, instructor, vehicle, and licence management
- Backend-validated lesson booking and a three-hour cancellation rule
- Vehicle breakdown reporting and lesson reassignment
- Traffic-fine tracing and RTO test booking and results
- Lesson completion and instructor progress notes
- Invoice calculation, GST, payments, balances, and printable bills
- Responsive interface built with HTML5, CSS, and vanilla JavaScript

## Technology

| Technology | Purpose |
|---|---|
| Node.js and Express | Backend server and API routes |
| SQLite through `better-sqlite3` | Local database storage |
| HTML5, CSS, and vanilla JavaScript | Responsive browser interface |
| `fetch` | Browser-to-API requests |
| Integer paise | Money storage without floating-point rounding |

## Requirements

- Node.js 20 or newer; Node.js 22.x is recommended
- npm
- Git only if you want to clone the repository

## Project directory

```text
firstgear/
├── server.js
├── config.js
├── package.json
├── package-lock.json
├── .gitignore
├── db/
│   ├── database.js
│   ├── schema.sql
│   ├── seed.js
│   ├── helpers.js
│   └── reset.js
├── routes/
│   ├── index.js
│   ├── dashboard.js
│   ├── phase3.js
│   ├── phase4.js
│   └── phase5.js
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── phase45.js
├── scripts/
│   └── build-static.js
└── data/
    └── firstgear.db
```

`data/firstgear.db` is created at runtime. The `node_modules/` and `dist/` directories are created by npm commands and are not required in the source folder.

## Folder purposes

- `server.js`: Express entry point and API router mounting.
- `config.js`: Shared application constants and server settings.
- `db/`: SQLite connection, schema, sample data, helpers, and reset utility.
- `routes/`: Backend endpoints and business rules.
- `public/`: HTML, CSS, and browser JavaScript.
- `scripts/`: Static frontend build helper.
- `data/`: Runtime SQLite database files.

## Installation and startup

1. If you extracted a ZIP, open the folder that directly contains `package.json`.
2. Open a terminal in that folder.
3. Install dependencies:

   ```bash
   npm install
   ```

4. Start the application:

   ```bash
   npm start
   ```

5. Open [http://localhost:3000](http://localhost:3000) in your browser.

On the first start, the application creates `data/firstgear.db`, applies `db/schema.sql`, and adds sample records if the database is empty. Normal restarts keep existing records.

## Install and use SQLite in CMD or PowerShell

The application does not need a separate SQLite server. `npm install` installs the `better-sqlite3` driver used by the backend.

### Install the SQLite terminal command (optional)

The `sqlite3` command is optional; it is only needed for direct terminal queries.

- **Windows:** Download the SQLite command-line shell from the [SQLite download page](https://www.sqlite.org/download.html), extract `sqlite3.exe`, and add its folder to `PATH`.
- **macOS:** Run `brew install sqlite`.
- **Ubuntu/Debian:** Run `sudo apt install sqlite3`.

### Open the database from CMD or PowerShell

Run this from the project folder that contains `data/firstgear.db`:

```powershell
sqlite3 data\firstgear.db
```

On macOS or Linux, use:

```bash
sqlite3 data/firstgear.db
```

At the SQLite prompt, list tables and inspect a table:

```sql
.tables
.schema learners
```

Display rows in a readable format:

```sql
.headers on
.mode column
SELECT * FROM learners;
```

Filter records:

```sql
SELECT id, full_name, status FROM learners WHERE status = 'Active';
```

Exit SQLite:

```sql
.exit
```

Make sure you open `data/firstgear.db`, not a new empty `firstgear.db` in the project root.

### Use Node.js instead of installing the SQLite command

If `sqlite3` is not recognized, use the dependency already installed by npm. Run this from the project folder:

```text
node -e "const db=require('better-sqlite3')('data/firstgear.db',{readonly:true}); console.table(db.prepare('SELECT * FROM learners').all()); db.close();"
```

For a filtered query:

```text
node -e "const db=require('better-sqlite3')('data/firstgear.db',{readonly:true}); console.table(db.prepare('SELECT id, full_name, status FROM learners WHERE status = ?').all('Active')); db.close();"
```

## Scripts

| Command | Purpose |
|---|---|
| `npm start` | Start the Express server |
| `npm run dev` | Start with automatic file watching |
| `npm run build` | Copy `public/` into `dist/` |
| `npm run reset` | Rebuild the sample database; erases current records |

## Main API groups

| Area | Examples |
|---|---|
| Health and dashboard | `GET /api/health`, `GET /api/dashboard` |
| Enquiries and learners | `GET/POST /api/enquiries`, `POST /api/enquiries/:id/convert` |
| Lessons | `GET/POST /api/lessons`, `POST /api/lessons/:id/cancel` |
| Fleet and RTO | `POST /api/vehicles/:id/breakdown`, `POST /api/vehicles/:id/recover`, `GET /api/rto-alerts` |
| Progress and payments | `POST /api/lessons/:id/complete`, `POST /api/lessons/:id/progress`, `POST /api/payments` |
| Bills | `GET /api/invoices`, `GET /api/invoices/:id/print` |

Scheduling, overlap checks, fees, GST, cancellation rules, and RTO calculations are performed by backend route files. The browser only sends form values and displays API responses.

## Data files

- `data/firstgear.db` is the main SQLite database.
- `data/firstgear.db-wal` and `data/firstgear.db-shm` are SQLite runtime files; keep them with the main database.
- `node_modules/` is created by `npm install`.
- `dist/` is created by `npm run build`.
- `.gitignore` excludes runtime database files, dependencies, build output, and environment files.
