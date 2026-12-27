# FirstGear Driving School Management System

A lightweight web application for managing a driving school in Pune. It brings enquiry tracking, learner records, lesson scheduling, vehicle and RTO records, progress notes, and billing into one HTML, CSS, and JavaScript interface backed by an Express and SQLite API.

## Features

- Enquiry capture and conversion into learner records
- Course, instructor, vehicle, and licence management
- Add, edit, and delete vehicles, vehicle documents, maintenance logs, and traffic fines
- Backend-validated lesson booking and a three-hour cancellation rule
- Vehicle breakdown reporting and lesson reassignment
- Traffic-fine tracing and RTO test booking and results
- Backend checks that required vehicle papers cover every lesson and RTO date
- Compulsory RTO office selection and learner names in traffic-fine results
- Invoice payment thresholds and bills printable only after full payment
- Available Vehicles API data with separate insurance validity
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
│   ├── paymentRules.js
│   ├── vehicleCompliance.js
│   └── reset.js
├── routes/
│   ├── index.js
│   ├── dashboard.js
│   ├── phase3.js
│   ├── phase4.js
│   ├── phase5.js
│   └── crud.js
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── phase45.js
│   └── crud.js
├── scripts/
│   └── build-static.js
├── tests/
│   ├── vehicleCompliance.test.js
│   └── paymentAndOverview.test.js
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
| `npm test` | Run vehicle-paper, payment, RTO and dashboard regression tests |
| `npm run reset` | Rebuild the sample database; erases current records |

## Main API groups

| Area | Examples |
|---|---|
| Health and dashboard | `GET /api/health`, `GET /api/dashboard` |
| Enquiries and learners | `GET/POST /api/enquiries`, `POST /api/enquiries/:id/convert` |
| Lessons | `GET/POST /api/lessons`, `POST /api/lessons/:id/cancel` |
| Fleet and RTO | `POST /api/vehicles/:id/breakdown`, `POST /api/vehicles/:id/recover`, `GET /api/rto-alerts` |
| Fleet CRUD | `GET/POST /api/vehicles`, `PUT/DELETE /api/vehicles/:id`; equivalent routes for `/api/vehicle-documents`, `/api/maintenance-logs`, and `/api/traffic-fines` |
| Progress and payments | `POST /api/lessons/:id/complete`, `POST /api/lessons/:id/progress`, `POST /api/payments` |
| Bills | `GET /api/invoices`, `GET /api/invoices/:id/print` |

Scheduling, overlap checks, fees, GST, cancellation rules, and RTO calculations are performed by backend route files. The browser only sends form values and displays API responses.

Before a lesson or RTO booking is saved, Insurance, PUC, and RC must each cover the service date. Fitness is checked when a record exists but is not required for the demo fleet. Missing, expired, and not-yet-started papers return a `409` API error. Breakdown reassignment only chooses replacements with valid papers. Existing invalid upcoming RTO bookings are shown in RTO alerts; they are not deleted or changed automatically.

### Payment and dashboard rules

- For invoice total **T** and outstanding due **D**, when **D ≤ 50% of T** the full remaining **D** is required. When **D > 50% of T**, a partial payment is allowed only when the new payment is at least **50% of T**. Exactly 50% due therefore requires full settlement.
- `GET /api/invoices/:id/print` returns `409 FULL_PAYMENT_REQUIRED` until payments cover the invoice total. The Billing UI also hides the Print link for unpaid or partially paid invoices.
- RTO booking requires a non-empty `rto_office` in both the form and `POST /api/rto-bookings`.
- Available Vehicles API data includes every Active vehicle, regardless of insurance status. Insurance validity is reported separately as valid, expired, not-yet-started, or missing; a valid renewal is preferred over an older expired policy row.
- The Overview displays Today’s lessons. The Timetable retains its **Today** and **Next 7 days** controls.

## Data files

- `data/firstgear.db` is the main SQLite database.
- `data/firstgear.db-wal` and `data/firstgear.db-shm` are SQLite runtime files; keep them with the main database.
- `node_modules/` is created by `npm install`.
- `dist/` is created by `npm run build`.
- `.gitignore` excludes runtime database files, dependencies, build output, and environment files.

## Login

The app asks for a username and password. Default: `admin` / `firstgear123`. Set `ADMIN_USER` and `ADMIN_PASSWORD` to change them. Use HTTPS if the app is put online.

## Billing, licences and records

- Converting an enquiry creates the course bill and, except for Refresher, a licence record.
- An extra lesson is billed when it is completed or cancelled late.
- Staff & Records tab: instructors, leave, fuel logs, mock tests (pass mark 70%), learner documents, licence entry and in-app notifications.
- Notifications are shown in the app only. No SMS or WhatsApp is sent.
