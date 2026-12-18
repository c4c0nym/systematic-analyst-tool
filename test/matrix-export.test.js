const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/sat.js');
const { render, wrap } = require('../js/matrix-export.js');

// Lightweight equivalents of the DOM builder and browser font measurements.
function drawing(plot, api = S) {
  const h = (tag, attrs, ...children) => ({ tag, attrs, children: children.flat() });
  const ctx = { measureText: (s) => ({ width: Array.from(s).length * 11 }) };
  const { svg, width, height } = render(plot, api, h, ctx);
  const text = svg.children.filter((node) => node.tag === 'text').map((node) => node.children[0]);
  return { svg, width, height, text };
}

test('one vector drawing per selected matrix with labels, colors and no private story or ratings', () => {
  const state = S.normalize({
    drivers: [{ id: 'a', name: 'Supply', low: 'Scarce', high: 'Abundant' }, { id: 'b', name: 'Demand' }],
    scenarioDrivers: ['a', 'b'],
    scenarios: {
      'a|b|low|high': { selected: true, title: 'Water', description: 'A & B <test>', color: '#765432',
        caseType: 'best', story: 'Private notes', plausibility: 4, impact: 3 },
      'a|b|high|low': { selected: false, title: 'Hidden' },
      'custom:c': { selected: true, title: 'Separate', caseType: 'worst' },
    },
  });
  const nl = S.forLanguage('nl');
  const plots = nl.scenarioPlots(state);
  const { svg, width, height, text } = drawing(plots[0], nl);
  assert.deepEqual([width, height], [1600, 900]);
  assert.ok(svg.children.every((s) => ['title', 'text', 'rect', 'circle', 'path'].includes(s.tag)));
  assert.ok(svg.children.some((s) => s.attrs.stroke === '#765432'));
  for (const value of ['S1', 'Water', 'A & B <test>', 'Gunstigste scenario', 'Supply', 'Scarce', 'Abundant', 'Demand', 'Hoog']) {
    assert.ok(text.includes(value), value);
  }
  assert.doesNotMatch(text.join(' '), /Private notes|Hidden|Separate|Impact|Plausibiliteit|12\/25/);
  const other = drawing(plots[1], nl);
  assert.ok(other.text.includes('Separate'));
  assert.ok(!other.text.includes('Water'));
});

test('long words and symbols wrap without discarding text or splitting surrogate pairs', () => {
  const measure = (s) => Array.from(s).length;
  assert.deepEqual(wrap('one two   three', 7, measure), ['one two', 'three']);
  assert.deepEqual(wrap('A😀BCDEF', 2, measure), ['A😀', 'BC', 'DE', 'F']);
  assert.deepEqual(wrap('x\x00y', 10, measure), ['x y']);
});

test('stacked scenarios expand the drawing and keep all labels within the canvas', () => {
  const cards = Array.from({ length: 5 }, (_, i) => ({
    code: 'S' + (i + 1), title: 'Scenario ' + (i + 1), description: 'x'.repeat(120),
  }));
  const { height, text, svg } = drawing({ cells: [cards, [], [], []] });
  assert.ok(height > 900);
  for (const card of cards) assert.ok(text.includes(card.title));
  for (const { tag, attrs } of svg.children) {
    if (tag === 'text') assert.ok(attrs.y > 0 && attrs.y < height);
    if (tag === 'rect') assert.ok(attrs.y + attrs.height <= height);
  }
});
