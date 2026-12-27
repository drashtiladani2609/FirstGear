// ============================================================================
// server.js — the Express entry point.
//
// Responsibility: start the DB, serve the JSON API under /api, and serve the
// static frontend from /public. Route modules keep business rules separate;
// this file stays small.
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
const phase3Router = require('./routes/phase3');
const phase4Router = require('./routes/phase4');
const phase5Router = require('./routes/phase5');
const crudRouter = require('./routes/crud');
const extraRouter = require('./routes/extra');

const app = express();

// Parse JSON request bodies (needed from Phase 3 onward for POST/PUT).
app.use(express.json());

// One shared staff login. The browser shows its own username/password box and
// then sends the login with every request. Tests switch it off.
app.use((req, res, next) => {
  if (process.env.AUTH_DISABLED === '1') return next();
  const expected = 'Basic ' + Buffer.from(`${config.ADMIN_USER}:${config.ADMIN_PASSWORD}`).toString('base64');
  if (req.headers.authorization === expected) return next();
  return res.set('WWW-Authenticate', 'Basic realm="FirstGear"').status(401).send('Login required');
});

// Static frontend (HTML/CSS/vanilla JS) lives in /public.
app.use(express.static(path.join(__dirname, 'public')));

// All API routes are mounted under /api.
app.use('/api', apiRouter);
app.use('/api', dashboardRouter);
app.use('/api', phase3Router);
app.use('/api', phase4Router);
app.use('/api', phase5Router);
app.use('/api', crudRouter);
app.use('/api', extraRouter);

// Friendly 404 for unknown API paths.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Central error handler — keeps stack traces out of the HTTP response.
// Phase 3 validation/conflict errors carry their own HTTP status and code.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = Number.isInteger(err.status) ? err.status : 500;
  if (status >= 500) console.error('[error]', err.message);
  res.status(status).json({
    error: status >= 500 ? 'Internal server error' : err.message,
    code: err.code || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    ...(err.details ? { details: err.details } : {}),
  });
});

// Local `node server.js` initialises SQLite before accepting traffic. Vercel
// imports this file as an Express function instead; its routes initialise the
// temporary database lazily on the first API request.
if (require.main === module) {
  initDb();
  app.listen(config.PORT, '0.0.0.0', () => {
    console.log(`FirstGear server running: http://localhost:${config.PORT}`);
  });
}

// Vercel's Express integration detects and uses this export.
module.exports = app;
