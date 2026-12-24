const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/sat.js');
const { render } = require('../js/matrix-export.js');

function matrix() {
  const state = S.emptyState();
  state.hypotheses = [{ id: 'h1', text: 'A' }, { id: 'h2', text: 'B' }, { id: 'h3', text: 'Untested' }];
  state.evidence = [1, 2, 3].map((i) => ({ id: `e${i}`, text: `ev${i}`, credibility: 'H', relevance: 'H' }));
  state.ratings = { e1: { h1: 'C', h2: 'I' }, e2: { h1: 'I', h2: 'II' }, e3: { h1: 'C', h2: 'I' } };
  return state;
}

test('an unrated hypothesis cannot lead, and an incomplete matrix is never High confidence', () => {
  const state = matrix();
  const sum = S.achSummary(state.hypotheses, state.evidence, state.ratings);
  assert.deepEqual(sum.leaders, ['h1']);
  assert.equal(sum.ranking.find((r) => r.id === 'h3').rank, null);
  assert.deepEqual([sum.missing, sum.unrated], [3, ['h3']]);
  assert.equal(S.analyticConfidence(state).level, 'Moderate');
  assert.equal(S.achWarnings(state.hypotheses, state.evidence, state.ratings).filter((w) => /ranking|incomplete/.test(w)).length, 2);
  for (const e of state.evidence) state.ratings[e.id].h3 = 'II';
  assert.equal(S.analyticConfidence(state).level, 'High');
});

test('one rated hypothesis is not a conclusion', () => {
  const state = matrix();
  state.ratings = { e1: { h1: 'C' } };
  assert.deepEqual(S.achSummary(state.hypotheses, state.evidence, state.ratings).leaders, []);
  assert.equal(S.analyticConfidence(state).level, 'Not assessed');
  assert.match(S.buildReport(state), /Fewer than two hypotheses are rated/);
});

test('any filled section makes a project non-empty', () => {
  assert.ok(S.isEmptyState(S.emptyState()));
  const changes = [
    (s) => { s.timeline.push({ id: 't', text: 'x' }); },
    (s) => { s.circleboard.who = 'x'; },
    (s) => { s.judgments.push({ id: 'j', text: 'x' }); },
    (s) => { s.decision.swot.strengths = 'x'; },
    (s) => { s.meta.question = 'x'; },
  ];
  for (const change of changes) {
    const state = S.emptyState();
    change(state);
    assert.ok(!S.isEmptyState(state));
  }
});

test('only saved projects are accepted as files', () => {
  assert.ok(S.isProjectFile(S.emptyState()));
  for (const other of [null, [], {}, { name: 'pkg', version: '1.0.0' }, { version: 1 }, { version: 1, meta: 'x' }]) {
    assert.ok(!S.isProjectFile(other), JSON.stringify(other));
  }
});

test('TLP labels are limited to TLP 2.0 and close the report', () => {
  const tlp = (value) => S.normalize({ meta: { tlp: value } }).meta.tlp;
  assert.equal(tlp('tlp: green'), 'TLP:GREEN');
  assert.equal(tlp('TLP:WHITE'), 'TLP:CLEAR');
  assert.equal(tlp('whatever'), 'TLP:RED');
  assert.equal(tlp(undefined), 'TLP:AMBER');
  assert.ok(S.buildReport(S.emptyState()).trim().endsWith('**TLP:AMBER**'));
});

test('matrix exports carry the TLP label at the top and bottom', () => {
  const h = (tag, attrs, ...children) => ({ tag, attrs, children: children.flat() });
  const ctx = { measureText: (s) => ({ width: s.length * 11 }) };
  const { svg, height } = render({ cells: [[], [], [], []] }, S, h, ctx, 'white', 'TLP:RED');
  const labels = svg.children.filter((n) => n.tag === 'text' && n.children[0] === 'TLP:RED');
  assert.equal(labels.length, 2);
  assert.ok(labels[0].attrs.y < 48 && labels[1].attrs.y > height - 48);
});
