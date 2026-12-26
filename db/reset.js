// ============================================================================
// db/reset.js — "Reset Demo Data" helper (run with `npm run reset`).
//
// Deletes the SQLite file (including its WAL/SHM sidecars) and re-creates it
// from schema.sql + seed.js. This is the backend's clean slate; Phase 5 will
// also expose it as POST /api/admin/reset for the judge demo.
// ============================================================================
const fs = require('fs');
const { initDb, DB_PATH } = require('./database');

for (const suffix of ['', '-wal', '-shm']) {
  const f = DB_PATH + suffix;
  if (fs.existsSync(f)) {
    fs.rmSync(f);
    console.log('[reset] removed', f);
  }
}

initDb();
console.log('[reset] done — fresh database at', DB_PATH);
