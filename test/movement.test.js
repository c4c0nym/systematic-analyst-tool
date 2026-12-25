const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/sat.js');
const EXAMPLE = require('../js/example.js');

const ind = (id, home, ratings, status = 'none', more = {}) => ({ id, text: id, home, homeRating: 'HL', ratings, status, ...more });
const net = (m) => Object.fromEntries(Object.entries(m.totals).map(([k, t]) => [k, t.net]));

test('an indicator pulls towards the worlds where it is expected and away from the others', () => {
  const ids = ['a', 'b', 'c'];
  const m = S.indicatorMovement([ind('i1', 'a', { b: 'HU', c: 'C' }, 'observed')], ids);
  assert.deepEqual(net(m), { a: 0.5, b: -0.5, c: 0 });
  assert.deepEqual(m.leaders, ['a']);
  assert.equal(m.scale, 0.5);
  assert.deepEqual(net(S.indicatorMovement([ind('i1', 'a', { b: 'HU', c: 'C' }, 'emerging')], ids)), { a: 0.25, b: -0.25, c: 0 });
  assert.deepEqual(net(S.indicatorMovement([ind('i1', 'a', { b: 'HU', c: 'C' })], ids)), { a: 0, b: 0, c: 0 });
});

test('an indicator that is expected everywhere moves nothing, and unrated ones are reported', () => {
  const m = S.indicatorMovement([ind('i1', 'a', { b: 'HL' }, 'observed'), ind('i2', 'a', {}, 'observed'), ind('i3', 'a', { b: 'constructor' }, 'emerging'), ind('i4', 'gone', { a: 'HU' }, 'observed')], ['a', 'b']);
  assert.deepEqual(net(m), { a: 0, b: 0 });
  assert.deepEqual(m.leaders, []);
  assert.deepEqual(m.unrated.map((i) => i.code), ['I2', 'I3']);
  assert.equal(m.items.length, 3);
});

test('the scale stays the same while statuses change, and the most telling unseen indicator is next', () => {
  const list = (s) => [ind('i1', 'a', { b: 'U' }, s), ind('i2', 'a', { b: 'HU' }), ind('i3', 'b', { a: 'HU' })];
  assert.equal(S.indicatorMovement(list('none'), ['a', 'b']).scale, S.indicatorMovement(list('observed'), ['a', 'b']).scale);
  assert.equal(S.indicatorMovement(list('observed'), ['a', 'b']).next.code, 'I2');
});

test('status history: corrections leave no trace, back-dating works, the past can be replayed', () => {
  const i = ind('i1', 'a', { b: 'HU' });
  S.setIndicatorStatus(i, 'emerging', '2026-03-01');
  S.setIndicatorStatus(i, 'observed', '2026-03-05');
  assert.deepEqual(i.log, [{ date: '2026-03-01', status: 'emerging' }, { date: '2026-03-05', status: 'observed' }]);
  assert.deepEqual(['2026-02-28', '2026-03-01', '2026-03-04', '2026-03-05', undefined].map((d) => S.indicatorStatusAt(i, d)), ['none', 'emerging', 'emerging', 'observed', 'observed']);
  assert.deepEqual(net(S.indicatorMovement([i], ['a', 'b'], '2026-03-02')), { a: 0.25, b: -0.25 });
  S.setIndicatorStatus(i, 'emerging', '2026-03-05'); // the click on observed was a mistake
  assert.deepEqual(i.log, [{ date: '2026-03-01', status: 'emerging' }]);
  S.setIndicatorStatus(i, 'none', '2026-03-01');
  assert.deepEqual(i.log, []);
  assert.deepEqual(S.indicatorDays([i], ['a', 'b']), []);
});

test('a status without a date counts on every day, and imported histories are repaired', () => {
  const old = ind('i1', 'a', { b: 'HU' }, 'observed');
  assert.equal(S.indicatorStatusAt(old, '2020-01-01'), 'observed');
  const log = [{ date: '2026-03-05', status: 'emerging' }, null, { date: '2026-02-31', status: 'observed' }, { date: '2026-03-01', status: '__proto__' }, { date: '2026-03-02', status: 'none' }, { date: '<b>', status: 'none' }];
  const [fixed] = S.normalize({ version: 1, meta: { updated: '2026-03-09T10:00:00Z' }, indicators: [{ ...old, log }] }).indicators;
  assert.deepEqual(fixed.log, [{ date: '2026-03-02', status: 'none' }, { date: '2026-03-05', status: 'emerging' }, { date: '2026-03-09', status: 'observed' }]);
  assert.deepEqual(S.normalize({ indicators: [{ ...old, log: 'x' }, { log: [{ date: '2026-03-05', status: 'observed' }], status: 'emerging' }] }).indicators.map((i) => i.log.map((r) => r.status)), [[], ['emerging']]);
});

test('the report says what moves, with the day of the last change', () => {
  const md = S.buildReport(EXAMPLE);
  assert.match(md, /\*\*What the indicators say:\*\* Repeat defacement \+0\.25 \(1 observed, 1 emerging\); Coordinated disruption \+0\.25 \(0 observed, 1 emerging\); Quiet persistence −0\.5 \(0 observed, 0 emerging\)\./);
  assert.match(md, /Observed \(2026-03-02\)/);
  assert.ok(md.includes(S.MOVEMENT_NOTE));
  assert.match(S.forLanguage('nl').buildReport(EXAMPLE), /Wat de indicatoren aangeven:\*\* Repeat defacement \+0\.25 \(1 waargenomen, 1 in opkomst\)/);
});

test('circleboarding: one point per line, open questions, and a list in the report', () => {
  assert.deepEqual(S.circlePoints('- One\n\n* Who else?  \r\n  three'), [{ text: 'One', open: false }, { text: 'Who else?', open: true }, { text: 'three', open: false }]);
  assert.deepEqual(S.circlePoints(null), []);
  const state = S.emptyState();
  state.circleboard.who = 'One\nTwo';
  state.circleboard.what = 'Only this';
  const md = S.buildReport(state);
  assert.match(md, /\*\*Who\?\*\*\n\n- One\n- Two\n/);
  assert.match(md, /\*\*What\?\*\* Only this\n/);
});
