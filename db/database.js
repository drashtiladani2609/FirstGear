// ============================================================================
// db/database.js — opens the SQLite file, applies the schema, seeds if empty.
//
// LIFECYCLE
//   server.js calls initDb() once at startup.
//   Every route uses getDb() to grab the same shared connection.
//
// WHY better-sqlite3? It is synchronous: a route can write
//   const row = db.prepare('SELECT ...').get(id)
// with no callbacks/async-await noise. That keeps the business logic easy to
// read — which matters when the GST/overlap rules get more complex in Phase 3.
// ============================================================================
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { seedDatabase } = require('./seed');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'firstgear.db');

let db = null;

function initDb({ force = false } = {}) {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  // A forced reset can be requested by the running API. Close the old
  // connection before removing its database and WAL sidecar files.
  if (db) {
    db.close();
    db = null;
  }

  // `force` is used by `npm run reset` to rebuild the demo from scratch.
  if (force) {
    for (const suffix of ['', '-wal', '-shm']) {
      const f = DB_PATH + suffix;
      if (fs.existsSync(f)) fs.rmSync(f);
    }
  }

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');   // safe + fast for a small app
  db.pragma('foreign_keys = ON');    // enforce every FOREIGN KEY in schema.sql

  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(schema);

  // Seed only when the DB is empty, so restarts never duplicate data.
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM courses').get();
  if (n === 0) {
    seedDatabase(db);
    console.log('[db] empty database detected — seeded FirstGear demo data');
  } else {
    console.log('[db] existing data found — skipping seed');
  }
  return db;
}

function getDb() {
  if (!db) initDb();
  return db;
}

module.exports = { initDb, getDb, DB_PATH, DATA_DIR };
