const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/mdview.js');
const S = require('../js/sat.js');
const EXAMPLE = require('../js/example.js');

test('parses headings, lists, rules and tables', () => {
  const md = ['# T', '', 'para one', 'continues', '', '- a', '- b', '', '| x | y |', '|---|---|', '| 1 | 2 \\| 3 |', '', '---', '', '_end_'].join('\n');
  const b = M.parse(md);
  assert.deepEqual(b.map((x) => x.type), ['h', 'p', 'ul', 'table', 'hr', 'p']);
  assert.equal(b[1].text, 'para one continues');
  assert.deepEqual(b[3].rows, [['1', '2 | 3']]);
});

test('inline markup becomes runs and entities are decoded', () => {
  const r = M.inline('**bold** and _it_ &lt;b&gt;');
  assert.deepEqual(r.map((x) => x.kind), ['b', 'text', 'i', 'text']);
  assert.equal(r[3].t, ' <b>');
});

test('the full example report parses into tables and sections', () => {
  const b = M.parse(S.buildReport(EXAMPLE));
  assert.ok(b.filter((x) => x.type === 'table').length >= 5);
  assert.ok(b.some((x) => x.type === 'h' && x.text === 'Bottom line'));
});
