// Dependency-free static frontend build for Vercel or any static host.
// The Express/SQLite backend is intentionally not part of this artifact.
const fs = require('fs');
const path = require('path');

const source = path.join(__dirname, '..', 'public');
const output = path.join(__dirname, '..', 'dist');

fs.rmSync(output, { recursive: true, force: true });
fs.cpSync(source, output, { recursive: true });
console.log(`Static frontend built: ${output}`);
