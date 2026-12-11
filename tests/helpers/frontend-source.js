'use strict';
// index.html is minified by the build, so tests that look for code patterns
// read the readable source parts in src/client instead.
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', '..', 'src', 'client');
module.exports = fs.readdirSync(dir).filter(name => name.endsWith('.html')).sort().map(name => fs.readFileSync(path.join(dir, name), 'utf8')).join('');
