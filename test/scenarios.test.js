const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/sat.js');
const MD = require('../js/mdview.js');

test('overview keeps graph numbering and omits deselected and inactive quadrants', () => {
  const state = S.normalize({
    drivers: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    scenarioDrivers: ['a', 'b'],
    scenarios: {
      'a|b|low|high': { title: 'Unselected', plausibility: 5, impact: 5 },
      'a|b|high|high': { title: 'Selected world', plausibility: 2, impact: 4, selected: true },
      'b|c|low|high': { title: 'Inactive', selected: true },
    },
  });
  const [row] = S.scenarioOverview(state);
  assert.equal(row.code, 'S2');
  assert.equal(row.caseLabel, 'Wildcard');
  assert.equal(row.attention, 8);
  assert.deepEqual(S.indicatorFrame(state), [{ id: row.key, label: row.name }]);
  assert.doesNotMatch(S.buildReport(state), /Unselected|Inactive/);
  state.scenarios[row.key].selected = false;
  assert.deepEqual(S.scenarioOverview(state), []);
  assert.doesNotMatch(S.buildReport(state), /## Scenarios|Selected world/);
});

test('explicit case types take precedence over the automatic wildcard rule', () => {
  const ratings = { plausibility: 1, impact: 5 };
  assert.equal(S.isWildcard({ ...ratings, caseType: 'worst' }), false);
  assert.equal(S.isWildcard({ ...ratings, caseType: 'best' }), false);
  assert.equal(S.isWildcard({ ...ratings, caseType: '' }), true);
  assert.equal(S.isWildcard({ caseType: 'wildcard' }), true);
});

test('standalone cases survive JSON round trips without drivers, including ties and missing scores', () => {
  const rated = { selected: true, plausibility: '3', impact: 4 };
  const state = S.normalize({ scenarios: {
    'custom:a': { ...rated, caseType: 'best', title: 'A' },
    'custom:b': { ...rated, caseType: 'worst', title: 'B' },
    'custom:c': { selected: true, caseType: 'wildcard', title: 'C' },
  } });
  const saved = S.normalize(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(saved, state);
  assert.deepEqual(S.scenarioOverview(saved).map((s) => [s.caseLabel, s.attention]),
    [['Best case', 12], ['Worst case', 12], ['Wildcard', 0]]);
  assert.deepEqual(S.indicatorFrame(saved).map((s) => s.id), ['custom:a', 'custom:b', 'custom:c']);
  const [plot] = S.scenarioPlots(saved);
  assert.deepEqual(plot.cells[1].map((s) => s.name), ['A', 'B', 'C']);
  saved.scenarios['custom:a'].plausibility = 1;
  assert.equal(S.scenarioPlots(saved)[0].cells[1].length, 3);
});

test('standalone positions and card details persist across languages without requiring scores', () => {
  const row = { selected: true, title: 'Water', description: 'Limited | <effect>', caseType: 'worst', position: 2, color: '#3657ab' };
  const state = S.normalize({ scenarios: { 'custom:a': row } });
  const restored = S.normalize(JSON.parse(JSON.stringify(state)));
  for (const api of [S, S.forLanguage('nl')]) {
    const [plot] = api.scenarioPlots(restored);
    const [card] = plot.cells[2];
    assert.equal(card.description, row.description);
    assert.equal(api.scenarioColor(card), row.color);
    const md = api.buildReport(restored);
    const matrix = MD.parse(md).filter((b) => b.type === 'table').at(-1);
    assert.deepEqual(matrix.rows[1], ['S1 · Water — Limited | &lt;effect&gt;', '—']);
  }
});

test('imported card styles accept only hex colors and bounded descriptions and positions', () => {
  const state = S.normalize({ scenarios: { 'custom:a': {
    selected: true, caseType: 'best', color: 'var(--ink)', position: -1, description: 'a'.repeat(250),
  } } });
  const [card] = S.scenarioPlots(state)[0].cells[0];
  assert.equal(card.color, '');
  assert.equal(S.scenarioColor(card), S.scenarioColor({ caseType: 'best' }));
  assert.equal(card.description.length, 120);
});

test('2×2 plots preserve driver endpoints, separate pairs and stack cases in one quadrant', () => {
  const state = S.normalize({
    drivers: [
      { id: 'a', name: 'Supply', low: 'Scarce', high: 'Abundant' },
      { id: 'b', name: 'Demand', low: 'Falling', high: 'Growing' },
      { id: 'c', name: 'Cost' },
    ],
    scenarioDrivers: ['a', 'b', 'c'],
    scenarios: {
      'a|b|low|high': { selected: true, title: 'Shortage', impact: 1, plausibility: 5 },
      'a|b|high|high': { selected: true, title: 'Growth' },
      'a|b|low|low': { selected: true, title: 'Stagnation' },
      'a|b|high|low': { selected: true, title: 'Surplus' },
      'a|c|high|low': { selected: true, title: 'Cheap' },
      'custom:a': { selected: true, caseType: 'worst', quadrant: 'a|b|low|high', title: 'Shock' },
    },
  });
  const plots = S.scenarioPlots(state);
  assert.equal(plots.length, 2);
  assert.deepEqual(plots[0].cells.map((c) => c.map((s) => s.title)),
    [['Shortage', 'Shock'], ['Growth'], ['Stagnation'], ['Surplus']]);
  assert.equal(plots[1].cells[3][0].title, 'Cheap');
  const tables = MD.parse(S.buildReport(state).split('## Scenarios')[1]).filter((b) => b.type === 'table');
  assert.deepEqual(tables[1].head, ['↑ Demand / Supply →', 'Scarce', 'Abundant']);
  assert.deepEqual(tables[1].rows.map((row) => row[0]), ['Growing', 'Falling']);
  assert.match(tables[1].rows[0][1], /Shortage<br>.*Shock/);
  assert.equal(tables.length, 3);
});

test('both report languages preserve analyst text and produce a chart-ready Markdown table', () => {
  const state = S.normalize({ scenarios: {
    'custom:a': { title: 'Report | <img>', story: 'Question', caseType: 'best', selected: true, plausibility: 3, impact: 5 },
  } });
  const before = JSON.stringify(state);
  for (const [lang, label] of [['en', 'Best case'], ['nl', 'Gunstigste scenario']]) {
    const api = S.forLanguage(lang);
    const md = api.buildReport(state);
    const table = MD.parse(md).find((b) => b.type === 'table');
    assert.deepEqual(table.head, api.OVERVIEW_COLUMNS);
    assert.deepEqual(table.rows[0].slice(2), [label, '■■■□□ 3/5', '■■■■■ 5/5', '15']);
    assert.ok(md.includes('Report | &lt;img&gt; · ' + label));
    assert.match(md, /^Question$/m);
    assert.equal(JSON.stringify(state), before);
  }
});
