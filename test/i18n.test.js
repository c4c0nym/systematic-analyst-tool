const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { forLanguage } = require('../js/i18n.js');

test('interface texts have a Dutch translation', () => {
  const nl = forLanguage('nl');
  const catalogue = fs.readFileSync(path.join(__dirname, '../js/i18n.js'), 'utf8');
  const missing = [];
  for (const file of ['app.js', 'sat.js', 'graph.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');
    for (const [, raw] of source.matchAll(/\btr\('((?:[^'\\]|\\.)*)'\)/g)) {
      const text = raw.replace(/\\'/g, "'");
      // Some words are the same in both languages, so look the text up instead of comparing.
      if (/[a-z]{3}/i.test(text) && nl(text) === text && !catalogue.includes(`${JSON.stringify(text)}:`)) missing.push(`${file}: ${text}`);
    }
  }
  assert.deepEqual(missing, []);
});
