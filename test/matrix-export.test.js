const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/sat.js');
const { render, wrap } = require('../js/matrix-export.js');

// Lightweight equivalents of the DOM builder and browser font measurements.
function drawing(plot, api = S, background) {
  const h = (tag, attrs, ...children) => ({ tag, attrs, children: children.flat() });
  const ctx = { measureText: (s) => ({ width: Array.from(s).length * 11 }) };
  const { svg, width, height } = render(plot, api, h, ctx, background);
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

test('transparent exports omit the backdrop, preserve card accents and adapt the text to the slide', () => {
  const plot = {
    x: { name: 'Supply' }, y: { name: 'Demand' },
    cells: [[{ code: 'S1', color: '#765432', title: 'Water', description: 'Short note' }], [], [], []],
  };
  const white = drawing(plot);
  const hasBackdrop = (d) => d.svg.children.some(({ tag, attrs }) =>
    tag === 'rect' && attrs.width === d.width && attrs.height === d.height && attrs.fill === '#ffffff');
  assert.ok(hasBackdrop(white));
  assert.deepEqual(white, drawing(plot, S, 'white'));
  for (const mode of ['transparent-dark', 'transparent-light']) {
    const image = drawing(plot, S, mode);
    assert.ok(!hasBackdrop(image));
    assert.deepEqual(image.text, white.text);
    const nodes = image.svg.children;
    const empty = nodes.filter(({ attrs }) => attrs['stroke-dasharray']);
    assert.equal(empty.length, 3);
    assert.ok(empty.every(({ attrs }) => attrs.fill === 'none'));
    const card = nodes.find(({ tag, attrs }) => tag === 'rect' && attrs.fill === '#765432');
    assert.ok(card.attrs['fill-opacity'] > 0 && card.attrs['fill-opacity'] < 1);
    const ink = mode === 'transparent-dark' ? '#f5f9ff' : '#1d2a2e';
    for (const label of ['S1', 'Supply', 'Water']) {
      assert.equal(nodes.find((node) => node.children[0] === label).attrs.fill, ink);
    }
  }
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
