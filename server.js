// ============================================================================
// server.js — the Express entry point.
//
// Responsibility (Phase 1): start the DB, serve the JSON API under /api,
// and serve the static frontend from /public. Business rules arrive in
// Phase 3+ as extra route files; this file stays small.
//
// NOTE: the server binds to 0.0.0.0 (not 127.0.0.1) so it also works inside a
// cloud container / live preview. PORT comes from the environment so Render or
// Railway can inject their own port.
// ============================================================================
const path = require('path');
const express = require('express');
const config = require('./config');
const { initDb } = require('./db/database');
const apiRouter = require('./routes');
const dashboardRouter = require('./routes/dashboard');

const app = express();

// Parse JSON request bodies (needed from Phase 3 onward for POST/PUT).
app.use(express.json());

// Static frontend (HTML/CSS/vanilla JS) lives in /public.
app.use(express.static(path.join(__dirname, 'public')));

// All API routes are mounted under /api.
app.use('/api', apiRouter);
app.use('/api', dashboardRouter);

// Friendly 404 for unknown API paths.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Central error handler — keeps stack traces out of the HTTP response.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// Initialise SQLite (creates + seeds on first run) before accepting traffic.
initDb();

app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`FirstGear server running: http://localhost:${config.PORT}`);
});
