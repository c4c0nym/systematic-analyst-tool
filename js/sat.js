/*
 * Systematic Analyst Tool (SAT) core: the structured analytic techniques as pure functions (no DOM).
 *
 * Methods follow the CIA "Tradecraft Primer: Structured Analytic Techniques for Improving
 * Intelligence Analysis" (2009) and Beebe & Pherson, "Cases in Intelligence Analysis" (2nd ed.).
 * Loaded as a classic script in the browser (window.SAT) and with require() in Node tests.
 */
(function (root, factory) {
  const translator = typeof module === 'object' && module.exports ? require('./i18n.js') : root.SATI18n;
  const forLanguage = (lang) => factory(translator.forLanguage(lang));
  const api = { ...forLanguage('en'), forLanguage };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SAT = api;
})(typeof self !== 'undefined' ? self : this, function (tr) {
  'use strict';

  // ---------------------------------------------------------------------------------------------
  // Shared
  // ---------------------------------------------------------------------------------------------
  const LEVELS = { H: tr('High'), M: tr('Medium'), L: tr('Low') };
  // Credibility x relevance weight; Medium/Medium = 1, as in the Primer's ACH example.
  const LEVEL_WEIGHT = { H: 1.5, M: 1, L: 0.5 };

  let counter = 0;
  function uid(prefix) {
    counter += 1;
    return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

  // ---------------------------------------------------------------------------------------------
  // Key Assumptions Check (Primer p. 7; Beebe & Pherson ch. 3)
  // ---------------------------------------------------------------------------------------------
  const ASSUMPTION_RATINGS = {
    solid: tr('Basically supported'),
    caveat: tr('Correct with some caveats'),
    unsupported: tr('Unsupported or questionable'),
  };

  const KAC_QUESTIONS = [
    tr('Why am I confident that this assumption is correct?'),
    tr('In what circumstances might this assumption be untrue?'),
    tr('Could it have been true in the past but no longer be true today?'),
    tr('How much confidence do I have that this assumption is valid?'),
    tr('If it turns out to be invalid, how much would that change the analytic line?'),
    tr('Is this really a key assumption, or a key uncertainty or key factor?'),
  ];

  // Phrases that usually mark an unchallenged assumption (Beebe & Pherson, Key Assumptions Check step 4).
  const ASSUMPTION_TELLS = /\b(will always|will never|would have to be|must be|based on|generally the case|obviously|clearly|certainly)\b/i;

  function assumptionSummary(assumptions) {
    const counts = { solid: 0, caveat: 0, unsupported: 0, unrated: 0 };
    for (const a of assumptions) counts[ASSUMPTION_RATINGS[a.rating] ? a.rating : 'unrated'] += 1;
    const risky = assumptions.filter(
      (a) => a.rating === 'unsupported' || (a.rating === 'caveat' && a.impact === 'H'),
    );
    return { counts, risky, total: assumptions.length };
  }

  // ---------------------------------------------------------------------------------------------
  // Quality of Information Check (Primer p. 10)
  // ---------------------------------------------------------------------------------------------
  const RELIABILITY = {
    A: tr('Completely reliable'), B: tr('Usually reliable'), C: tr('Fairly reliable'),
    D: tr('Not usually reliable'), E: tr('Unreliable'), F: tr('Reliability cannot be judged'),
  };
  const INFO_CREDIBILITY = {
    1: tr('Confirmed by other sources'), 2: tr('Probably true'), 3: tr('Possibly true'),
    4: tr('Doubtful'), 5: tr('Improbable'), 6: tr('Truth cannot be judged'),
  };
  const EVIDENCE_TYPES = [
    'Telemetry / logs', 'Forensics', 'Malware analysis', 'OSINT', 'Vendor report',
    'Government advisory', 'HUMINT', 'Dark web / closed source', 'Assumption', 'Argument / logic',
    'Absence of evidence', 'Other',
  ];

  /** Weight used by ACH for one item of evidence. */
  function evidenceWeight(e) {
    return (LEVEL_WEIGHT[e.credibility] ?? 1) * (LEVEL_WEIGHT[e.relevance] ?? 1);
  }

  function qualityChecks(evidence, ratings, hypotheses) {
    const issues = [];
    for (const e of evidence) {
      const d = diagnosticity(e.id, ratings, hypotheses);
      const label = e.text ? `"${truncate(e.text, 60)}"` : tr('Untitled evidence');
      if (d.value >= 2 && e.credibility === 'L') {
        issues.push({ id: e.id, level: 'warn', text: tr`${label} is diagnostic but has low credibility. Corroborate it before it decides the outcome.` });
      }
      if (d.value >= 2 && !e.corroborated) {
        issues.push({ id: e.id, level: 'info', text: tr`${label} is diagnostic and not corroborated by an independent source.` });
      }
      if (['D', 'E'].includes(e.reliability) || ['4', '5'].includes(String(e.infoCredibility))) {
        issues.push({ id: e.id, level: 'warn', text: tr`${label} is graded ${e.reliability || ''}${e.infoCredibility || ''}: check whether it should stay in the analysis.` });
      }
      if (!e.source) issues.push({ id: e.id, level: 'info', text: tr`${label} has no source recorded.` });
    }
    const sources = new Map();
    for (const e of evidence) if (e.source) sources.set(e.source, (sources.get(e.source) || 0) + 1);
    for (const [src, n] of sources) {
      if (evidence.length >= 4 && n / evidence.length > 0.5) {
        issues.push({ id: null, level: 'warn', text: tr`More than half of the evidence comes from one source (${src}). Multiple items are not independent corroboration.` });
      }
    }
    return issues;
  }

  // ---------------------------------------------------------------------------------------------
  // Analysis of Competing Hypotheses (Primer p. 14; Heuer; Beebe & Pherson ch. 5, 7, 8, 9)
  // ---------------------------------------------------------------------------------------------
  const ACH_RATINGS = {
    CC: { label: tr('Very consistent'), value: 2, inconsistency: 0 },
    C: { label: 'Consistent', value: 1, inconsistency: 0 },
    N: { label: tr('Neutral'), value: 0, inconsistency: 0 },
    NA: { label: tr('Not applicable'), value: null, inconsistency: 0 },
    I: { label: 'Inconsistent', value: -1, inconsistency: 1 },
    II: { label: tr('Very inconsistent'), value: -2, inconsistency: 2 },
  };

  function rating(ratings, eid, hid) {
    const code = ratings?.[eid]?.[hid];
    return ACH_RATINGS[code] ? code : '';
  }

  /**
   * Weighted inconsistency per hypothesis. ACH works by disproving: the hypothesis with the LEAST
   * inconsistent evidence is tentatively the most likely. Consistent evidence is counted for
   * information only, because evidence consistent with everything proves nothing.
   */
  function achScores(hypotheses, evidence, ratings, exclude = new Set()) {
    return hypotheses.map((h) => {
      let weighted = 0;
      let inconsistent = 0;
      let consistent = 0;
      let rated = 0;
      for (const e of evidence) {
        if (exclude.has(e.id)) continue;
        const code = rating(ratings, e.id, h.id);
        if (!code) continue;
        rated += 1;
        const r = ACH_RATINGS[code];
        if (r.inconsistency) {
          inconsistent += 1;
          weighted += r.inconsistency * evidenceWeight(e);
        }
        if (r.value > 0) consistent += 1;
      }
      return { id: h.id, inconsistency: round(weighted), inconsistent, consistent, rated };
    });
  }

  /** Sort by weighted inconsistency (ascending) with competition ranking for ties. */
  // A hypothesis nobody has rated scores 0, which would look unbeatable. It gets no rank, and
  // there is no ranking at all until at least two hypotheses can be compared.
  function achRanking(hypotheses, evidence, ratings, exclude) {
    const scores = achScores(hypotheses, evidence, ratings, exclude);
    const comparable = scores.filter((s) => s.rated).length >= Math.min(2, hypotheses.length);
    const ranked = (s) => comparable && s.rated > 0;
    scores.sort((a, b) => ranked(b) - ranked(a) || a.inconsistency - b.inconsistency);
    let rank = 0;
    scores.forEach((s, i) => {
      if (!ranked(s)) { s.rank = null; return; }
      if (i === 0 || s.inconsistency !== scores[i - 1].inconsistency) rank = i + 1;
      s.rank = rank;
    });
    return scores;
  }

  /** Empty cells in the matrix, and the hypotheses that have no rating at all. */
  function achCoverage(hypotheses, evidence, ratings) {
    let missing = 0;
    const unrated = [];
    for (const h of hypotheses) {
      const empty = evidence.filter((e) => !rating(ratings, e.id, h.id)).length;
      missing += empty;
      if (empty === evidence.length) unrated.push(h.id);
    }
    return { missing, unrated };
  }

  function leaders(ranking) {
    return ranking.filter((s) => s.rank === 1).map((s) => s.id).sort();
  }

  /**
   * How well an item of evidence discriminates between hypotheses: the spread between its most
   * and least consistent rating (0-4). Evidence rated the same everywhere has no diagnostic value
   * (Primer footnote 5).
   */
  function diagnosticity(eid, ratings, hypotheses) {
    const values = hypotheses
      .map((h) => rating(ratings, eid, h.id))
      .filter((c) => c && ACH_RATINGS[c].value !== null)
      .map((c) => ACH_RATINGS[c].value);
    if (values.length < 2) return { value: 0, label: tr('Unrated') };
    const spread = Math.max(...values) - Math.min(...values);
    const label = spread >= 3 ? tr('High') : spread === 2 ? tr('Medium') : spread === 1 ? tr('Low') : tr('None');
    return { value: spread, label };
  }

  /**
   * Sensitivity analysis: which items of evidence would change the conclusion if they proved
   * wrong, misleading or deceptive? Each item is removed in turn and the leader recomputed.
   */
  function achSensitivity(hypotheses, evidence, ratings) {
    const base = achRanking(hypotheses, evidence, ratings);
    const baseLead = leaders(base).join(',');
    const critical = [];
    for (const e of evidence) {
      const without = achRanking(hypotheses, evidence, ratings, new Set([e.id]));
      const lead = leaders(without);
      if (lead.join(',') !== baseLead) critical.push({ evidenceId: e.id, newLeaders: lead });
    }
    return critical;
  }

  function achSummary(hypotheses, evidence, ratings) {
    const ranking = achRanking(hypotheses, evidence, ratings);
    const rated = ranking.some((s) => s.rank !== null);
    const lead = rated ? leaders(ranking) : [];
    const second = ranking.find((s) => s.rank > 1);
    const margin = lead.length === 1 && second ? round(second.inconsistency - ranking[0].inconsistency) : 0;
    const diag = evidence.map((e) => ({ id: e.id, ...diagnosticity(e.id, ratings, hypotheses) }));
    return {
      ranking,
      ...achCoverage(hypotheses, evidence, ratings),
      leaders: lead,
      margin,
      critical: rated ? achSensitivity(hypotheses, evidence, ratings) : [],
      nonDiagnostic: diag.filter((d) => d.label === tr('None')).map((d) => d.id),
      diagnosticity: Object.fromEntries(diag.map((d) => [d.id, d])),
    };
  }

  function achWarnings(hypotheses, evidence, ratings) {
    const w = [];
    if (hypotheses.length < 3) w.push(tr('Use at least three hypotheses. ACH is about ruling alternatives out, and two hypotheses rarely cover the possibilities.'));
    if (hypotheses.length && !hypotheses.some((h) => h.deception)) {
      w.push(tr('No hypothesis covers deception or a false flag. In attribution, consider adding one (e.g. an actor posing as another).'));
    }
    const { missing, unrated } = achCoverage(hypotheses, evidence, ratings);
    if (evidence.length && unrated.length) w.push(tr`${unrated.length} hypothesis(es) have no ratings and are left out of the ranking.`);
    if (missing) w.push(tr`The matrix is incomplete: ${missing} cell(s) are not rated.`);
    const empty = [];
    for (const e of evidence) {
      if (hypotheses.every((h) => !rating(ratings, e.id, h.id))) empty.push(e);
    }
    if (empty.length) w.push(tr`${empty.length} item(s) of evidence are not rated against any hypothesis yet.`);
    const nd = evidence.filter((e) => diagnosticity(e.id, ratings, hypotheses).label === tr('None'));
    if (evidence.length && nd.length / evidence.length > 0.5) {
      w.push(tr('Most of the evidence is non-diagnostic (consistent with every hypothesis). Look for evidence that would disprove one of them.'));
    }
    return w;
  }

  // ---------------------------------------------------------------------------------------------
  // Key drivers and key uncertainties (Outside-In Thinking, Primer p. 30; Alternative Futures p. 34)
  // ---------------------------------------------------------------------------------------------
  const DRIVER_CATEGORIES = {
    social: tr('Social'), technological: tr('Technological'), economic: tr('Economic'),
    environmental: tr('Environmental'), political: tr('Political'), adversary: tr('Adversary / actor'),
    defender: tr('Our own posture'),
  };

  const DRIVER_CLASSES = {
    critical: { label: tr('Critical uncertainty'), hint: tr('High impact, high uncertainty: use it as a scenario axis.') },
    predetermined: { label: tr('Key driver (predetermined)'), hint: tr('High impact, fairly predictable: build it into every scenario.') },
    watch: { label: tr('Watch'), hint: tr('Uncertain but lower impact: monitor for change.') },
    background: { label: tr('Background'), hint: tr('Low impact and fairly predictable.') },
  };

  function classifyDriver(d) {
    const impact = Number(d.impact) || 0;
    const uncertainty = Number(d.uncertainty) || 0;
    if (impact >= 4 && uncertainty >= 4) return 'critical';
    if (impact >= 4) return 'predetermined';
    if (uncertainty >= 4) return 'watch';
    return 'background';
  }

  /** Drivers proposed as scenario axes: critical uncertainties first, then impact x uncertainty. */
  function suggestScenarioDrivers(drivers, max = 4) {
    return [...drivers]
      .sort((a, b) => {
        const ca = classifyDriver(a) === 'critical' ? 1 : 0;
        const cb = classifyDriver(b) === 'critical' ? 1 : 0;
        return cb - ca || b.impact * b.uncertainty - a.impact * a.uncertainty;
      })
      .slice(0, Math.min(max, drivers.length))
      .map((d) => d.id);
  }

  // ---------------------------------------------------------------------------------------------
  // Multiple Scenarios Generation (Beebe & Pherson ch. 12) / Alternative Futures (Primer p. 34)
  // ---------------------------------------------------------------------------------------------
  const ENDS = ['low', 'high'];

  function quadrantKey(xId, yId, xEnd, yEnd) {
    return `${xId}|${yId}|${xEnd}|${yEnd}`;
  }

  /** Every pair of drivers forms one 2x2 futures matrix: n drivers give n(n-1)/2 matrices. */
  function scenarioMatrices(drivers, selectedIds) {
    const chosen = selectedIds.map((id) => drivers.find((d) => d.id === id)).filter(Boolean);
    const matrices = [];
    for (let i = 0; i < chosen.length; i += 1) {
      for (let j = i + 1; j < chosen.length; j += 1) {
        const x = chosen[i];
        const y = chosen[j];
        const quadrants = [];
        for (const yEnd of ['high', 'low']) {
          for (const xEnd of ENDS) quadrants.push({ key: quadrantKey(x.id, y.id, xEnd, yEnd), xEnd, yEnd });
        }
        matrices.push({ id: `${x.id}|${y.id}`, x, y, quadrants });
      }
    }
    return matrices;
  }

  function matrixCount(n) {
    return n < 2 ? 0 : (n * (n - 1)) / 2;
  }

  /** "One vote for every three things being considered" (Beebe & Pherson, step 6). */
  function votesPerParticipant(nScenarios) {
    return Math.max(1, Math.floor(nScenarios / 3));
  }

  const CASE_TYPES = { best: tr('Best case'), worst: tr('Worst case'), wildcard: 'Wildcard' };
  const DESCRIPTION_LIMIT = 120;
  const CASE_COLORS = { best: '#29976d', worst: '#da604c', wildcard: '#8264c7' };
  const validColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const validCase = (type) => typeof type === 'string' && Object.hasOwn(CASE_TYPES, type);

  function scenarioColor(s) {
    if (validColor(s.color)) return s.color;
    if (validCase(s.caseType)) return CASE_COLORS[s.caseType];
    return isWildcard(s) ? CASE_COLORS.wildcard : '#4187ad';
  }

  function defaultPosition(caseType) {
    return caseType === 'best' ? 0 : caseType === 'worst' ? 3 : 1;
  }

  function isWildcard(s) {
    if (validCase(s.caseType)) return s.caseType === 'wildcard';
    return Number(s.plausibility) > 0 && Number(s.plausibility) <= 2 && Number(s.impact) >= 4;
  }

  function scenarioAttention(s) {
    return (Number(s.plausibility) || 0) * (Number(s.impact) || 0);
  }

  function describeQuadrant(key, drivers) {
    const [xId, yId, xEnd, yEnd] = key.split('|');
    const x = drivers.find((d) => d.id === xId);
    const y = drivers.find((d) => d.id === yId);
    if (!x || !y) return key;
    return `${x[xEnd] || `${tr(xEnd)} ${x.name}`} + ${y[yEnd] || `${tr(yEnd)} ${y.name}`}`;
  }

  /** Scenarios that have content, ordered by attention (plausibility x impact). */
  function scenarioList(scenarios, drivers, selectedIds) {
    const live = new Set(scenarioMatrices(drivers, selectedIds).flatMap((m) => m.quadrants.map((q) => q.key)));
    return Object.entries(scenarios || {})
      .filter(([key, s]) => s && (key.startsWith('custom:') || (live.has(key) && (s.title || s.description || s.story || s.selected))))
      .map(([key, s]) => {
        const caseType = validCase(s.caseType) ? s.caseType : isWildcard(s) ? 'wildcard' : '';
        const quadrant = key.startsWith('custom:') ? (live.has(s.quadrant) ? s.quadrant : '') : key;
        return {
          ...s, key, caseType, caseLabel: CASE_TYPES[caseType] || '',
          quadrant, axes: quadrant ? describeQuadrant(quadrant, drivers) : '',
          attention: scenarioAttention(s), wildcard: caseType === 'wildcard',
        };
      })
      .sort((a, b) => b.attention - a.attention)
      .map((s, i) => ({ ...s, code: 'S' + (i + 1), name: s.title || s.axes || s.caseLabel || tr('Untitled scenario') }));
  }

  const OVERVIEW_COLUMNS = ['ID', 'Scenario', tr('Case type'), tr('Plausibility'), 'Impact', tr('Attention')];
  function scenarioOverview(state) {
    return scenarioList(state.scenarios, state.drivers, state.scenarioDrivers).filter((s) => s.selected);
  }

  /** Driver pairs keep their axes. Standalone cards have user-selected positions. */
  function scenarioPlots(state, selected = scenarioOverview(state)) {
    const plots = [];
    for (const { x, y, quadrants } of scenarioMatrices(state.drivers, state.scenarioDrivers)) {
      const cells = quadrants.map((q) => selected.filter((s) => s.quadrant === q.key));
      if (cells.some((cell) => cell.length)) plots.push({ x, y, cells });
    }
    const cells = [[], [], [], []];
    for (const s of selected) {
      if (!s.quadrant) cells[s.position ?? defaultPosition(s.caseType)].push(s);
    }
    if (cells.some((cell) => cell.length)) plots.push({ cells });
    return plots;
  }

  function matrixTable({ x, y, cells }) {
    const label = (cell) => cell.map((s) => s.code + ' · ' + s.name + (s.description ? ' — ' + s.description : '')).join('\n') || '—';
    if (!x) return table([tr('Left'), tr('Right')], [
      [label(cells[0]), label(cells[1])], [label(cells[2]), label(cells[3])],
    ]);
    return table([`↑ ${y.name || tr('Driver')} / ${x.name || tr('Driver')} →`, x.low || tr('Low'), x.high || tr('High')], [
      [y.high || tr('High'), label(cells[0]), label(cells[1])],
      [y.low || tr('Low'), label(cells[2]), label(cells[3])],
    ]);
  }

  function scenarioTable(selected) {
    const meter = (n) => Number.isInteger(n) && n >= 1 && n <= 5
      ? '■'.repeat(n) + '□'.repeat(5 - n) + ' ' + n + '/5' : '—';
    return table(OVERVIEW_COLUMNS, selected.map((x) => [
      x.code, x.name, x.caseLabel || '—', meter(x.plausibility), meter(x.impact), x.attention || '—',
    ]));
  }

  // ---------------------------------------------------------------------------------------------
  // Indicators and the Indicators Validator (Primer p. 12; Beebe & Pherson ch. 12, 14)
  // ---------------------------------------------------------------------------------------------
  const LIKELIHOOD = {
    HL: tr('Highly likely to appear'), L: tr('Likely to appear'), C: tr('Could appear'),
    U: tr('Unlikely to appear'), HU: tr('Highly unlikely to appear'),
  };

  // Points an alternative scenario earns, by the indicator's likelihood in its home scenario.
  const VALIDATOR_POINTS = {
    HL: { HL: 0, L: 1, C: 2, U: 4, HU: 6 },
    L: { HL: 0, L: 0, C: 1, U: 3, HU: 5 },
  };

  const INDICATOR_CRITERIA = {
    observable: tr('Observable and collectible'),
    valid: tr('Valid'),
    reliable: tr('Reliable'),
    stable: tr('Stable'),
    unique: tr('Unique'),
  };

  const INDICATOR_STATUS = { none: tr('Not observed'), emerging: tr('Emerging'), observed: tr('Observed') };

  /** Diagnostic power of an indicator: high when likely at home and unlikely everywhere else. */
  function validateIndicator(ind, frameIds) {
    const home = ind.homeRating === 'L' ? 'L' : 'HL';
    const others = frameIds.filter((id) => id !== ind.home);
    let score = 0;
    let rated = 0;
    for (const id of others) {
      const r = ind.ratings?.[id];
      if (VALIDATOR_POINTS[home][r] === undefined) continue;
      score += VALIDATOR_POINTS[home][r];
      rated += 1;
    }
    const max = VALIDATOR_POINTS[home].HU * others.length;
    const ratio = max ? score / max : 0;
    let label = tr('Non-diagnostic');
    if (rated === 0 && others.length) label = tr('Unrated');
    else if (ratio >= 0.6) label = tr('High');
    else if (ratio >= 0.3) label = tr('Medium');
    else if (ratio > 0) label = tr('Low');
    const failed = Object.keys(INDICATOR_CRITERIA).filter((c) => ind.criteria && ind.criteria[c] === false);
    return { score, max, ratio: round(ratio), label, complete: rated === others.length, failed };
  }

  /** Which scenario or hypothesis do the observed indicators point to? */
  function indicatorMomentum(indicators, frameIds) {
    const weight = { observed: 1, emerging: 0.5 };
    const out = Object.fromEntries(frameIds.map((id) => [id, { observed: 0, emerging: 0, total: 0, score: 0 }]));
    for (const ind of indicators) {
      if (!out[ind.home]) continue;
      const m = out[ind.home];
      m.total += 1;
      const w = weight[ind.status] || 0;
      if (ind.status === 'observed') m.observed += 1;
      if (ind.status === 'emerging') m.emerging += 1;
      // Non-diagnostic indicators still count a little: they show activity, not direction.
      m.score += w * Math.max(validateIndicator(ind, frameIds).ratio, 0.1);
    }
    for (const id of frameIds) out[id].score = round(out[id].score);
    return out;
  }

  // How much an indicator is expected in a scenario, from 0 (highly unlikely) to 1 (highly likely).
  const EXPECTED = { HL: 1, L: 0.75, C: 0.5, U: 0.25, HU: 0 };
  const STATUS_WEIGHT = { observed: 1, emerging: 0.5, none: 0 };
  const validStatus = (v) => typeof v === 'string' && Object.hasOwn(INDICATOR_STATUS, v);

  const validDay = (v) => typeof v === 'string' && eventTime({ date: v }) !== null;

  /** Status history: one entry per day, oldest first. The last entry is always the current status. */
  function indicatorLog(ind, fallbackDate = '') {
    const days = new Map();
    for (const row of arr(ind.log)) {
      if (validStatus(obj(row).status) && validDay(obj(row).date)) days.set(row.date, row.status);
    }
    const log = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, status]) => ({ date, status }));
    const now = validStatus(ind.status) ? ind.status : 'none';
    if (log.length && log[log.length - 1].status !== now) { // changed by a version without a history
      const last = log[log.length - 1].date;
      const date = validDay(fallbackDate) && fallbackDate > last ? fallbackDate : last;
      return indicatorLog({ status: now, log: [...log, { date, status: now }] });
    }
    return log;
  }

  /** Record a status from a day onwards. Later entries go, because the new status is the current one. */
  function setIndicatorStatus(ind, status, date) {
    const log = indicatorLog(ind).filter((row) => row.date < date);
    // Going back to what it was before (a correction, or a second click on the same day) leaves no trace.
    if ((log.length ? log[log.length - 1].status : 'none') !== status) log.push({ date, status });
    ind.status = status;
    ind.log = log;
    return ind;
  }

  function indicatorStatusAt(ind, date) {
    const log = date ? indicatorLog(ind) : [];
    if (!log.length) return validStatus(ind.status) ? ind.status : 'none';
    const past = log.filter((row) => row.date <= date);
    return past.length ? past[past.length - 1].status : 'none';
  }

  const MOVEMENT_NOTE = '_The number shows how far the observed and emerging indicators move each one up or down. It is not a probability._';

  /**
   * What each indicator does to every scenario (or hypothesis). An indicator pulls towards the worlds
   * where it is expected and away from the others: push = status weight × (expected here − average over
   * the rated worlds). Expected everywhere alike means it moves nothing, however often it is seen.
   */
  function indicatorMovement(indicators, frameIds, date) {
    const items = [];
    const unrated = [];
    const totals = Object.fromEntries(frameIds.map((id) => [id, { toward: 0, away: 0, net: 0 }]));
    const reach = Object.fromEntries(frameIds.map((id) => [id, { toward: 0, away: 0 }]));
    indicators.forEach((ind, index) => {
      if (!frameIds.includes(ind.home)) return;
      const status = indicatorStatusAt(ind, date);
      const expected = {};
      for (const id of frameIds) {
        const code = id === ind.home ? (ind.homeRating === 'L' ? 'L' : 'HL') : obj(ind.ratings)[id];
        if (typeof code === 'string' && Object.hasOwn(EXPECTED, code)) expected[id] = EXPECTED[code];
      }
      const rated = Object.values(expected);
      const row = { id: ind.id, index, code: `I${index + 1}`, text: str(ind.text), home: ind.home, status, full: {}, push: {}, spread: 0 };
      if (rated.length < 2) {
        if (status !== 'none') unrated.push(row);
      } else {
        const mean = rated.reduce((a, b) => a + b, 0) / rated.length;
        for (const [id, value] of Object.entries(expected)) {
          const full = value - mean;
          row.full[id] = full;
          row.push[id] = full * STATUS_WEIGHT[status];
          reach[id][full > 0 ? 'toward' : 'away'] += Math.abs(full);
          totals[id][full > 0 ? 'toward' : 'away'] += Math.abs(row.push[id]);
        }
        row.spread = Math.max(...rated) - Math.min(...rated);
      }
      items.push(row);
    });
    for (const t of Object.values(totals)) {
      t.net = round(t.toward - t.away);
      t.toward = round(t.toward);
      t.away = round(t.away);
    }
    // The ends of the scale: every indicator observed. It stays put while statuses change.
    const scale = Math.max(0, ...Object.values(reach).flatMap((v) => [v.toward, v.away]));
    const best = Math.max(0, ...Object.values(totals).map((t) => t.net));
    return {
      items, totals, scale, unrated,
      leaders: best > 0 ? frameIds.filter((id) => totals[id].net === best) : [],
      next: items.filter((i) => i.status === 'none' && i.spread > 0).sort((a, b) => b.spread - a.spread)[0] || null,
    };
  }

  /** The days on which something changed, for the frame on screen. */
  function indicatorDays(indicators, frameIds) {
    return [...new Set(indicators.filter((i) => frameIds.includes(i.home)).flatMap((i) => indicatorLog(i).map((row) => row.date)))].sort();
  }

  // ---------------------------------------------------------------------------------------------
  // Deception Detection: MOM, POP, MOSES, EVE (Beebe & Pherson ch. 4, 5)
  // Every question is phrased so that "yes" points TOWARDS deception.
  // ---------------------------------------------------------------------------------------------
  const DECEPTION_CHECKLIST = [
    {
      id: 'when', title: tr('When to worry'), hint: tr('Is there a case for running Deception Detection at all?'),
      questions: [
        ['w1', tr('Does the potential deceiver have a history of deception, false flags or persona use?')],
        ['w2', tr('Did key information arrive at a critical moment, when someone has much to gain or lose?')],
        ['w3', tr('Does information come from a source whose bona fides are questionable?')],
        ['w4', tr('Does the analysis hinge on a single critical item of information?')],
        ['w5', tr('Would accepting the information require changing a key assumption or judgment?')],
        ['w6', tr('Would accepting it make us spend or divert significant resources?')],
        ['w7', tr('Could the deceiver see how we react (a feedback channel, public reporting, vendor blogs)?')],
      ],
    },
    {
      id: 'mom', title: tr('MOM: Motive, Opportunity and Means'), hint: tr('Could they deceive us, and would it pay?'),
      questions: [
        ['m1', tr('Does the potential deceiver have a motive to mislead us (e.g. hide attribution, blame another actor)?')],
        ['m2', tr('Do they have channels to feed us information (leak sites, personas, planted artefacts, sock puppets)?')],
        ['m3', tr('Would being caught cost them little?')],
        ['m4', tr('Could they establish credibility without giving up anything sensitive?')],
        ['m5', tr('Do they have a way to monitor whether the deception is working?')],
      ],
    },
    {
      id: 'pop', title: tr('POP: Past Opposition Practices'), hint: tr('Does this fit how they have deceived before?'),
      questions: [
        ['p1', tr('Has this adversary (or its sponsor) used deception or false flags before?')],
        ['p2', tr('Does the current situation fit the pattern of earlier deceptions?')],
        ['p3', tr('Are there historical precedents of similar actors doing this?')],
        ['p4', tr('Have circumstances changed in a way that makes deception more attractive now?')],
      ],
    },
    {
      id: 'moses', title: tr('MOSES: Manipulability of Sources'), hint: tr('Could our sources be controlled?'),
      questions: [
        ['s1', tr('Is the source vulnerable to control or manipulation by the potential deceiver (e.g. an actor-run channel)?')],
        ['s2', tr('Is the basis for judging the source reliable weak or unclear?')],
        ['s3', tr('Does the source have only indirect access to the information?')],
        ['s4', tr('Is the source\'s track record poor, short or unknown?')],
        ['s5', tr('Could the source have its own reasons to report faulty information (attention, sales, an agenda)?')],
      ],
    },
    {
      id: 'eve', title: tr('EVE: Evaluation of Evidence'), hint: tr('Does the evidence itself hold up?'),
      questions: [
        ['e1', tr('Is the full chain of evidence (collection, parsing, translation, enrichment) unchecked?')],
        ['e2', tr('Does the critical evidence fail to check out, or has it not been checked?')],
        ['e3', tr('Does evidence from one type of collection conflict with another (e.g. telemetry vs. claims)?')],
        ['e4', tr('Is evidence you would expect to see notable by its absence?')],
        ['e5', tr('Is independent corroboration missing?')],
        ['e6', tr('Are attribution artefacts (language settings, time zones, strings, reused tools) easy to plant?')],
      ],
    },
  ];

  function deceptionAssessment(answers = {}) {
    const groups = DECEPTION_CHECKLIST.map((g) => {
      const tally = { yes: 0, no: 0, unknown: 0, open: 0 };
      for (const [qid] of g.questions) {
        const a = answers[qid];
        if (a === 'yes' || a === 'no' || a === 'unknown') tally[a] += 1;
        else tally.open += 1;
      }
      return { id: g.id, title: g.title, ...tally, total: g.questions.length };
    });
    const sum = (k) => groups.reduce((n, g) => n + g[k], 0);
    const yes = sum('yes');
    const no = sum('no');
    const unknown = sum('unknown');
    const total = sum('total');
    const answered = yes + no + unknown;
    const share = yes + no ? yes / (yes + no) : 0;
    let level = tr('Insufficient');
    if (answered >= total * 0.3 && yes + no > 0) level = share >= 0.6 ? tr('High') : share >= 0.3 ? tr('Moderate') : tr('Low');
    return { groups, yes, no, unknown, answered, total, share: round(share), level };
  }

  // ---------------------------------------------------------------------------------------------
  // Getting Started Checklist (Beebe & Pherson ch. 3)
  // ---------------------------------------------------------------------------------------------
  const GETTING_STARTED = [
    ['prompt', tr('What prompted the analysis?'), tr('An alert, a report, a claim, a customer request, a perceived change?')],
    ['customer', tr('Who is the customer and what do they need?'), tr('What decision will they make with it, and in what form do they need it?')],
    ['importance', tr('Why does it matter, and how can analysis help?'), tr('What is at stake if we get it wrong?')],
    ['known', tr('What do we already know, and what would answer the question?'), tr('Existing reporting, telemetry, earlier cases, experts to ask.')],
    ['deadline', tr('When is it needed?'), tr('A deadline shapes which techniques are realistic.')],
  ];

  // ---------------------------------------------------------------------------------------------
  // Starbursting (Beebe & Pherson ch. 1, 9, 15)
  // ---------------------------------------------------------------------------------------------
  // Circleboarding: the same six questions as the star, answered, plus "So what?" for the client.
  const CIRCLE_POINTS = [
    ['who', tr('Who?'), tr('Who is involved or affected: actors, victims, owners, decision makers.')],
    ['what', tr('What?'), tr('What happened or is happening, and what is still unknown.')],
    ['how', tr('How?'), tr('How it was or will be done: methods, tools, access.')],
    ['when', tr('When?'), tr('When it started, how long it lasts, what the timing says.')],
    ['where', tr('Where?'), tr('Where it happens: systems, sectors, regions, networks.')],
    ['why', tr('Why?'), tr('Why it happens: motive, intent, opportunity.')],
    ['sowhat', tr('So what?'), tr('What this means for the client, and what they should care about or do.')],
  ];
  /** One point per line; a line that ends in a question mark is still open. */
  function circlePoints(text) {
    return str(text).split(/\r?\n/).map((t) => t.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean)
      .map((t) => ({ text: t, open: /\?\s*$/.test(t) }));
  }
  function circleboardFilled(cb = {}) {
    return CIRCLE_POINTS.filter(([k]) => String(cb[k] || '').trim()).length;
  }

  const STARBURST_POINTS = ['who', 'what', 'how', 'when', 'where', 'why'];
  const STARBURST_SUPPORT = {
    evidence: tr('Evidence answers it'),
    indirect: tr('Only indirect evidence or assumptions'),
    none: tr('No evidence at all'),
  };

  function starburstSummary(starburst = {}) {
    const counts = { evidence: 0, indirect: 0, none: 0, open: 0 };
    const gaps = [];
    for (const p of STARBURST_POINTS) {
      for (const q of arr(starburst[p])) {
        if (!q.text) continue;
        if (STARBURST_SUPPORT[q.support]) counts[q.support] += 1;
        else counts.open += 1;
        if (q.support === 'none') gaps.push({ point: p, text: q.text });
      }
    }
    return { counts, gaps, total: counts.evidence + counts.indirect + counts.none + counts.open };
  }

  // ---------------------------------------------------------------------------------------------
  // Chronologies and Timelines (Beebe & Pherson ch. 2, 5, 7, 8)
  // ---------------------------------------------------------------------------------------------
  function eventTime(e) {
    if (!e.date || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return null;
    const t = /^\d{2}:\d{2}$/.test(e.time || '') ? e.time : '00:00';
    const ms = Date.parse(`${e.date}T${t}:00Z`);
    if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== e.date) return null; // e.g. 2026-02-31
    return ms;
  }

  /** Dated events in order, undated ones last (they still need a date). */
  function timelineSorted(events) {
    return [...events].sort((a, b) => {
      const ta = eventTime(a);
      const tb = eventTime(b);
      if (ta === null && tb === null) return 0;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return ta - tb;
    });
  }

  function humanDuration(ms) {
    const h = ms / 3600000;
    if (h < 48) return tr`${round(h, 1)} hours`;
    const d = h / 24;
    if (d < 60) return tr`${Math.round(d)} days`;
    return tr`${round(d / 30.4, 1)} months`;
  }

  /**
   * Unusually long quiet periods between events: at least three times the median interval.
   * A gap is a question ("what happened here?"), not a finding.
   */
  function timelineGaps(events) {
    const dated = timelineSorted(events).filter((e) => eventTime(e) !== null);
    if (dated.length < 4) return [];
    const steps = [];
    for (let i = 1; i < dated.length; i += 1) {
      steps.push({ after: dated[i - 1], before: dated[i], ms: eventTime(dated[i]) - eventTime(dated[i - 1]) });
    }
    const sorted = steps.map((s) => s.ms).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const threshold = Math.max(median * 3, 3600000);
    return steps.filter((s) => s.ms >= threshold).map((s) => ({ ...s, label: humanDuration(s.ms) }));
  }

  // ---------------------------------------------------------------------------------------------
  // Multiple Hypotheses Generator (Beebe & Pherson ch. 7, 9, 10, 11)
  // ---------------------------------------------------------------------------------------------
  const MHG_COMPONENTS = ['who', 'what', 'how', 'when', 'where', 'why'];
  const MHG_LIMIT = 200;

  function mhgOptions(component = {}) {
    const alts = str(component.alts).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const lead = str(component.lead).trim();
    return [...new Set([lead, ...alts].filter(Boolean))];
  }

  /**
   * Every combination of the alternatives for each component. Components with a single value
   * are "givens" (the same in every hypothesis) and are left out of the permutations.
   */
  function mhgPermutations(mhg = {}) {
    const comps = obj(mhg.components);
    const varying = MHG_COMPONENTS.map((c) => [c, mhgOptions(comps[c])]).filter(([, opts]) => opts.length > 1);
    const givens = MHG_COMPONENTS.map((c) => [c, mhgOptions(comps[c])]).filter(([, opts]) => opts.length === 1);
    if (!varying.length) return { permutations: [], givens, total: 0, truncated: false };
    const total = varying.reduce((n, [, opts]) => n * opts.length, 1);
    const out = [];
    const walk = (i, parts) => {
      if (out.length >= MHG_LIMIT) return;
      if (i === varying.length) {
        const key = varying.map(([c]) => `${c}=${parts[c]}`).join('|');
        const isLead = varying.every(([c, opts]) => parts[c] === opts[0] && str(comps[c].lead).trim() === opts[0]);
        const score = Number(obj(mhg.scores)[key]) || 0;
        out.push({ key, parts: { ...parts }, isLead, score, text: varying.map(([c]) => `${tr(c[0].toUpperCase() + c.slice(1) + '?').slice(0, -1)}: ${parts[c]}`).join(' · ') });
        return;
      }
      const [c, opts] = varying[i];
      for (const o of opts) walk(i + 1, { ...parts, [c]: o });
    };
    walk(0, {});
    return { permutations: out, givens, total, truncated: total > out.length };
  }

  /** Turn a permutation into a hypothesis sentence for the ACH matrix. */
  function mhgSentence(perm, givens = []) {
    const p = { ...Object.fromEntries(givens.map(([c, o]) => [c, o[0]])), ...perm.parts };
    const bits = [p.who, p.what, p.how && `via ${p.how}`, p.where && tr`at ${p.where}`, p.when && `(${p.when})`, p.why && tr`for ${p.why}`];
    return bits.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  // ---------------------------------------------------------------------------------------------
  // Cross-Impact Matrix (Heuer & Pherson): how each driver pushes the others
  // ---------------------------------------------------------------------------------------------
  const IMPACT_VALUES = [[2, '++'], [1, '+'], [0, '0'], [-1, '−'], [-2, '−−']];

  /**
   * Active sum = how strongly a driver influences the others (row); passive sum = how strongly it is
   * influenced (column). Drivers that influence much and are influenced little are levers; ones
   * that mostly react make good indicators.
   */
  function crossImpactSummary(drivers, matrix = {}) {
    const ids = drivers.map((d) => d.id);
    const active = Object.fromEntries(ids.map((id) => [id, 0]));
    const passive = Object.fromEntries(ids.map((id) => [id, 0]));
    let filled = 0;
    for (const r of ids) {
      for (const c of ids) {
        if (r === c) continue;
        const v = Number(obj(matrix[r])[c]) || 0;
        if (v) filled += 1;
        active[r] += Math.abs(v);
        passive[c] += Math.abs(v);
      }
    }
    const med = (vals) => { const s = [...vals].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
    const ma = med(Object.values(active));
    const mp = med(Object.values(passive));
    const roles = {};
    for (const id of ids) {
      const hiA = active[id] > ma;
      const hiP = passive[id] > mp;
      roles[id] = !filled ? 'unrated' : hiA && !hiP ? 'lever' : hiA && hiP ? 'relay' : !hiA && hiP ? 'reactive' : 'buffer';
    }
    return { active, passive, roles, filled };
  }

  const CROSS_IMPACT_ROLES = {
    lever: { label: tr('Lever'), hint: tr('Drives the others but is little affected: a strong scenario axis or point of intervention.') },
    relay: { label: tr('Relay'), hint: tr('Drives and is driven: changes here ripple through the system and can amplify.') },
    reactive: { label: tr('Reactive'), hint: tr('Mostly affected by the others: a good indicator that the system is moving.') },
    buffer: { label: 'Buffer', hint: tr('Weakly connected: changes here stay local.') },
    unrated: { label: tr('Not rated'), hint: '' },
  };

  // ---------------------------------------------------------------------------------------------
  // Decision support: Force Field Analysis, SWOT, Pros-Cons-Faults-and-Fixes, Decision Matrix
  // (Beebe & Pherson ch. 4, 6, 10, 17)
  // ---------------------------------------------------------------------------------------------
  function forceFieldSummary(ff = {}) {
    const factors = arr(ff.factors).filter((f) => f.text);
    const side = (s) => factors.filter((f) => f.side === s);
    const total = (list) => list.reduce((n, f) => n + (Number(f.strength) || 0), 0);
    const forList = side('for');
    const againstList = side('against');
    const forTotal = total(forList);
    const againstTotal = total(againstList);
    const notes = [];
    const nf = forList.length;
    const na = againstList.length;
    if (nf && na && Math.max(nf, na) >= 2 * Math.min(nf, na)) {
      notes.push(tr('One side has at least twice as many factors as the other. Totals partly reflect how many factors were listed, so balance the lists before comparing them.'));
    }
    if (factors.some((f) => Number(f.strength) === 5)) {
      notes.push(tr('A single strength-5 factor can be decisive on its own (e.g. a confession or a verified log). Discuss it separately from the totals.'));
    }
    const balance = forTotal === againstTotal ? 'balanced' : forTotal > againstTotal ? 'for' : 'against';
    return { forTotal, againstTotal, forCount: nf, againstCount: na, balance, notes };
  }

  function pcffSummary(pcff = {}) {
    const pros = arr(pcff.pros).filter((p) => p.text);
    const cons = arr(pcff.cons).filter((c) => c.text);
    return {
      pros: pros.length,
      cons: cons.length,
      unfixedCons: cons.filter((c) => !str(c.fix).trim()),
      unfaultedPros: pros.filter((p) => !str(p.fault).trim()),
    };
  }

  /** Weighted score per option: sum over criteria of weight x value (Beebe & Pherson ch. 17). */
  function decisionMatrixScores(m = {}) {
    const criteria = arr(m.criteria);
    const options = arr(m.options);
    const values = obj(m.values);
    const totals = Object.fromEntries(options.map((o) => [o.id, 0]));
    const warnings = [];
    const weightSum = criteria.reduce((n, c) => n + (Number(c.weight) || 0), 0);
    if (criteria.length && weightSum !== 100) warnings.push(tr`The criterion weights add up to ${weightSum}, not 100.`);
    for (const c of criteria) {
      let rowSum = 0;
      for (const o of options) {
        const v = Number(obj(values[c.id])[o.id]) || 0;
        rowSum += v;
        totals[o.id] += (Number(c.weight) || 0) * v;
      }
      if (options.length && rowSum !== 10) warnings.push(tr`"${truncate(c.text, 40) || tr('A criterion')}" distributes ${rowSum} points across the options instead of 10.`);
    }
    const ranked = options.map((o) => ({ id: o.id, text: o.text, total: totals[o.id] })).sort((a, b) => b.total - a.total);
    return { totals, ranked, weightSum, warnings };
  }

  // ---------------------------------------------------------------------------------------------
  // Key judgments in estimative language (ODNI ICD 203)
  // ---------------------------------------------------------------------------------------------
  const ICD203 = [
    { key: 'almost_no_chance', term: tr('Almost no chance'), alt: tr('Remote'), range: '1-5%' },
    { key: 'very_unlikely', term: tr('Very unlikely'), alt: tr('Highly improbable'), range: '5-20%' },
    { key: 'unlikely', term: tr('Unlikely'), alt: tr('Improbable'), range: '20-45%' },
    { key: 'even', term: tr('Roughly even chance'), alt: tr('Roughly even odds'), range: '45-55%' },
    { key: 'likely', term: tr('Likely'), alt: tr('Probable'), range: '55-80%' },
    { key: 'very_likely', term: tr('Very likely'), alt: tr('Highly probable'), range: '80-95%' },
    { key: 'almost_certain', term: tr('Almost certain'), alt: tr('Nearly certain'), range: '95-99%' },
  ];
  const CONFIDENCE = { low: tr('Low'), moderate: tr('Moderate'), high: tr('High') };
  const HEDGES = /\b(may|might|could|possibly|perhaps|potentially|probably|it is possible|cannot be ruled out|we believe)\b/i;

  function judgmentLabel(j) {
    const band = ICD203.find((b) => b.key === j.likelihood);
    const conf = CONFIDENCE[j.confidence];
    const parts = [];
    if (band) parts.push(`${band.term} (${band.range})`);
    if (conf) parts.push(tr`${conf.toLowerCase()} confidence`);
    return parts.join(', ');
  }

  function judgmentSentence(j) {
    const label = judgmentLabel(j);
    return `${label ? `${label}: ` : ''}${str(j.text).trim()}`;
  }

  function judgmentChecks(j) {
    const issues = [];
    if (!j.text) return issues;
    if (!j.likelihood) issues.push(tr('Give it a likelihood term so readers know how probable you think it is.'));
    if (!j.confidence) issues.push(tr('State your confidence: it describes the quality of the evidence and reasoning, not the probability.'));
    if (HEDGES.test(j.text)) issues.push(tr('Hedge words ("may", "could", "possibly"…) blur the likelihood. Let the estimative term carry it instead.'));
    if (j.confidence === 'high' && !str(j.basis).trim()) issues.push(tr('High confidence needs a stated basis.'));
    if ((j.likelihood === 'almost_certain' || j.likelihood === 'almost_no_chance') && j.confidence === 'low') {
      issues.push(tr('An extreme likelihood with low confidence is unusual. Check whether the evidence supports that probability.'));
    }
    return issues;
  }

  // ---------------------------------------------------------------------------------------------
  // Structured Self-Critique (Beebe & Pherson ch. 1, 2, 4; after Heuer & Pherson)
  // ---------------------------------------------------------------------------------------------
  const SELF_CRITIQUE = [
    ['sc1', tr('Alternative hypotheses'), tr('Have we considered the full set of alternative explanations, including the ones that contradict the consensus?')],
    ['sc2', tr('Key assumptions'), tr('Are the key assumptions explicit and supported? Do any need a caveat, and how much would the judgment change if one failed?')],
    ['sc3', tr('Critical evidence'), tr('Does the judgment rest on one critical item or one stream of reporting? What if it were wrong?')],
    ['sc4', tr('Anomalies'), tr('Is there contradictory or anomalous information that was overlooked or explained away?')],
    ['sc5', tr('Deception'), tr('Does anyone have motive, opportunity and means to deceive us?')],
    ['sc6', tr('Absence of evidence'), tr('Is something missing that we would expect to see, and does that affect the key judgment?')],
    ['sc7', tr('Pitfalls'), tr('Have mindset, confirmation bias, satisficing, premature closure, anchoring or a historical analogy ("this looks like group X") crept in?')],
    ['sc8', tr('Confidence'), tr('Given the answers above, should the key judgment or our confidence in it change?')],
  ];
  const SELF_CRITIQUE_STATUS = { ok: tr('Holds up'), concern: tr('Concern') };

  // ---------------------------------------------------------------------------------------------
  // Key uncertainties and collection requirements
  // ---------------------------------------------------------------------------------------------
  function keyUncertainties(state) {
    const out = [];
    for (const a of state.assumptions) {
      if (a.rating === 'unsupported' && a.text) {
        out.push({ origin: tr('Key Assumptions Check'), text: a.text, impact: a.impact || 'M',
          requirement: tr`Collect information that confirms or refutes: ${a.text}` });
      }
    }
    for (const d of state.drivers) {
      if (classifyDriver(d) === 'critical' && d.name) {
        out.push({ origin: tr('Key drivers'), text: `${d.name} (${d.low || tr('low')} ↔ ${d.high || tr('high')})`, impact: 'H',
          requirement: tr`Monitor which way "${d.name}" is moving. Use the scenario indicators.` });
      }
    }
    if (state.hypotheses.length && state.evidence.length) {
      const s = achSummary(state.hypotheses, state.evidence, state.ratings);
      for (const c of s.critical) {
        const e = state.evidence.find((x) => x.id === c.evidenceId);
        if (e) {
          out.push({ origin: tr('ACH sensitivity'), text: e.text, impact: 'H',
            requirement: tr`Corroborate or re-verify; the conclusion changes if this item is wrong: ${e.text}` });
        }
      }
      for (const h of state.hypotheses) {
        if (h.missing) {
          out.push({ origin: tr('ACH: expected but not seen'), text: `${h.text}: ${h.missing}`, impact: 'M',
            requirement: tr`Search for the missing evidence: ${h.missing}` });
        }
      }
    }
    for (const g of starburstSummary(state.starburst).gaps) {
      out.push({ origin: tr('Starbursting'), text: `${tr(g.point[0].toUpperCase() + g.point.slice(1) + '?')} ${g.text}`, impact: 'M',
        requirement: tr`No evidence answers this yet: ${g.text}` });
    }
    for (const g of timelineGaps(arr(state.timeline))) {
      out.push({ origin: tr('Chronology'), text: tr`${g.label} without events between "${truncate(g.after.text, 50)}" and "${truncate(g.before.text, 50)}"`, impact: 'M',
        requirement: tr('Find out what happened in this period (logs, reporting, interviews), or confirm that nothing did.') });
    }
    for (const [id, title, question] of SELF_CRITIQUE) {
      const a = obj(state.selfCritique)[id];
      if (a && a.status === 'concern') {
        out.push({ origin: tr('Structured Self-Critique'), text: `${title}: ${a.note || question}`, impact: 'H',
          requirement: a.note ? tr`Resolve before publishing: ${a.note}` : tr`Resolve before publishing: ${question}` });
      }
    }
    for (const g of state.gaps || []) {
      if (g.text) out.push({ origin: tr('Intelligence gap'), text: g.text, impact: g.impact || 'M', requirement: g.requirement || tr`Task collection: ${g.text}` });
    }
    const order = { H: 0, M: 1, L: 2 };
    return out.sort((a, b) => order[a.impact] - order[b.impact]);
  }

  // ---------------------------------------------------------------------------------------------
  // Analytic confidence: a transparent heuristic the analyst can overrule.
  // ---------------------------------------------------------------------------------------------
  function analyticConfidence(state) {
    const reasons = [];
    let score = 0;
    const { hypotheses, evidence, ratings } = state;
    if (!hypotheses.length || !evidence.length) {
      return { level: tr('Not assessed'), score: 0, reasons: [tr('Add hypotheses and evidence and rate the ACH matrix first.')] };
    }
    const s = achSummary(hypotheses, evidence, ratings);
    if (!s.leaders.length) {
      const text = s.ranking.some((r) => r.rated) ? tr('Rate at least two hypotheses before drawing a conclusion.') : tr('The ACH matrix is not rated yet.');
      return { level: tr('Not assessed'), score: 0, reasons: [{ sign: -1, text }] };
    }
    if (s.leaders.length !== 1) {
      score -= 2;
      reasons.push({ sign: -1, text: tr`${s.leaders.length} hypotheses share the lowest inconsistency score; the evidence does not separate them.` });
    } else if (s.margin >= 2) {
      score += 2;
      reasons.push({ sign: 1, text: tr`The leading hypothesis is clearly ahead (margin ${s.margin}).` });
    } else if (s.margin >= 1) {
      score += 1;
      reasons.push({ sign: 1, text: tr`The leading hypothesis is ahead, but narrowly (margin ${s.margin}).` });
    } else {
      reasons.push({ sign: -1, text: tr`The leading hypothesis is barely ahead (margin ${s.margin}).` });
      score -= 1;
    }
    if (s.critical.length) {
      score -= 1;
      reasons.push({ sign: -1, text: tr`${s.critical.length} item(s) of evidence would change the conclusion on their own if they were wrong or planted.` });
    }
    const diag = evidence.filter((e) => s.diagnosticity[e.id].value >= 2);
    if (diag.length) {
      const strong = diag.filter((e) => e.credibility === 'H').length / diag.length;
      if (strong >= 0.5) { score += 1; reasons.push({ sign: 1, text: tr('Most diagnostic evidence has high credibility.') }); }
      else if (diag.some((e) => e.credibility === 'L')) { score -= 1; reasons.push({ sign: -1, text: tr('Some diagnostic evidence has low credibility.') }); }
    } else {
      score -= 1;
      reasons.push({ sign: -1, text: tr('There is little diagnostic evidence.') });
    }
    const risky = state.assumptions.filter((a) => a.rating === 'unsupported' && a.impact === 'H');
    if (risky.length) {
      score -= 1;
      reasons.push({ sign: -1, text: tr`${risky.length} high-impact assumption(s) are unsupported.` });
    }
    const dec = deceptionAssessment(state.deception?.answers);
    if (dec.level === tr('High')) { score -= 1; reasons.push({ sign: -1, text: tr('Deception Detection shows a high concern.') }); }
    if (s.missing) reasons.push({ sign: -1, text: tr`The matrix is incomplete (${s.missing} empty cell(s)), so confidence cannot be higher than Moderate.` });
    const level = score >= 2 && !s.missing ? tr('High') : score >= 0 ? tr('Moderate') : tr('Low');
    return { level, score, reasons };
  }

  // ---------------------------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------------------------
  const TLP = ['TLP:CLEAR', 'TLP:GREEN', 'TLP:AMBER', 'TLP:AMBER+STRICT', 'TLP:RED'];

  /** Only TLP 2.0 labels. An unrecognised marking becomes the most restrictive one. */
  function normalizeTlp(value) {
    const label = String(value ?? '').replace(/\s+/g, '').toUpperCase();
    if (!label) return 'TLP:AMBER';
    if (label === 'TLP:WHITE') return 'TLP:CLEAR'; // TLP 1.0 name
    return TLP.includes(label) ? label : 'TLP:RED';
  }

  function emptyState() {
    return {
      version: 1,
      meta: { title: '', question: '', analyticLine: '', horizon: '', analyst: '', tlp: 'TLP:AMBER', updated: '' },
      assumptions: [],
      evidence: [],
      hypotheses: [],
      ratings: {},
      drivers: [],
      scenarioDrivers: [],
      scenarios: {},
      indicatorFrame: 'scenarios',
      indicators: [],
      deception: { answers: {}, notes: '' },
      challenge: {
        devil: { judgment: '', target: '', case: '', verdict: '' },
        whatif: { event: '', triggers: '', pathway: '', indicators: '', consequences: '' },
        hilp: { outcome: '', pathways: '', triggers: '', indicators: '', deflectors: '' },
        premortem: { failure: '', causes: '', checks: '' },
        redhat: { actor: '', situation: '', questions: '', decision: '' },
      },
      gaps: [],
      start: Object.fromEntries(GETTING_STARTED.map(([k]) => [k, ''])),
      starburst: Object.fromEntries(STARBURST_POINTS.map((p) => [p, []])),
      circleboard: Object.fromEntries(CIRCLE_POINTS.map(([k]) => [k, ''])),
      timeline: [],
      mhg: { components: Object.fromEntries(MHG_COMPONENTS.map((c) => [c, { lead: '', alts: '' }])), scores: {} },
      crossImpact: {},
      decision: {
        forceField: { question: '', factors: [] },
        swot: { objective: '', strengths: '', weaknesses: '', opportunities: '', threats: '', useS: '', improveW: '', exploitO: '', mitigateT: '' },
        pcff: { action: '', pros: [], cons: [] },
        matrix: { question: '', criteria: [], options: [], values: {} },
      },
      judgments: [],
      selfCritique: {},
    };
  }

  /** Copy only the known string fields of a flat object. */
  function strings(template, source) {
    const out = { ...template };
    for (const k of Object.keys(template)) if (obj(source)[k] != null) out[k] = str(source[k]);
    return out;
  }

  const arr = (v) => (Array.isArray(v) ? v : []);
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

  function normalizeScenario(value, key) {
    const row = obj(value);
    const rating = (n) => /^[1-5]$/.test(str(n)) ? Number(n) : 0;
    const result = {
      ...row, title: str(row.title), story: str(row.story), selected: row.selected === true,
      description: str(row.description).slice(0, DESCRIPTION_LIMIT),
      color: validColor(row.color) ? row.color : '',
      plausibility: rating(row.plausibility), impact: rating(row.impact),
      caseType: validCase(row.caseType) ? row.caseType : '',
    };
    if (key.startsWith('custom:') && ![0, 1, 2, 3].includes(row.position)) {
      // Preserve the last location of a saved standalone card from the score-based layout.
      result.position = result.impact && result.plausibility
        ? (result.impact >= 3 ? 0 : 2) + (result.plausibility >= 3 ? 1 : 0)
        : defaultPosition(result.caseType);
    }
    return result;
  }

  /** Accept anything that looks like a saved project and fill in what is missing. */
  function normalize(input) {
    const base = emptyState();
    const s = obj(input);
    const meta = { ...base.meta };
    for (const k of Object.keys(meta)) if (s.meta && s.meta[k] != null) meta[k] = str(s.meta[k]);
    meta.tlp = normalizeTlp(meta.tlp);
    const withId = (prefix) => (x) => ({ ...obj(x), id: str(obj(x).id) || uid(prefix) });
    const challenge = {};
    for (const [k, v] of Object.entries(base.challenge)) {
      challenge[k] = { ...v };
      for (const f of Object.keys(v)) if (s.challenge?.[k]?.[f] != null) challenge[k][f] = str(s.challenge[k][f]);
    }
    return {
      ...base,
      meta,
      assumptions: arr(s.assumptions).map(withId('a')),
      evidence: arr(s.evidence).map(withId('e')),
      hypotheses: arr(s.hypotheses).map(withId('h')),
      ratings: obj(s.ratings),
      drivers: arr(s.drivers).map(withId('d')),
      scenarioDrivers: arr(s.scenarioDrivers).map(str),
      scenarios: Object.fromEntries(Object.entries(obj(s.scenarios)).map(([key, row]) => [key, normalizeScenario(row, key)])),
      indicatorFrame: s.indicatorFrame === 'hypotheses' ? 'hypotheses' : 'scenarios',
      indicators: arr(s.indicators).map(withId('i')).map((i) => ({ ...i, log: indicatorLog(i, meta.updated.slice(0, 10)) })),
      deception: { answers: obj(s.deception?.answers), notes: str(s.deception?.notes) },
      challenge,
      gaps: arr(s.gaps).map(withId('g')),
      start: strings(base.start, s.start),
      starburst: Object.fromEntries(STARBURST_POINTS.map((p) => [p, arr(obj(s.starburst)[p]).map(withId('q'))])),
      circleboard: Object.fromEntries(CIRCLE_POINTS.map(([k]) => [k, str(obj(s.circleboard)[k])])),
      timeline: arr(s.timeline).map(withId('t')),
      mhg: {
        components: Object.fromEntries(MHG_COMPONENTS.map((c) => [c, strings(base.mhg.components[c], obj(obj(s.mhg).components)[c])])),
        scores: obj(obj(s.mhg).scores),
      },
      crossImpact: obj(s.crossImpact),
      decision: {
        forceField: { question: str(obj(obj(s.decision).forceField).question), factors: arr(obj(obj(s.decision).forceField).factors).map(withId('f')) },
        swot: strings(base.decision.swot, obj(s.decision).swot),
        pcff: {
          action: str(obj(obj(s.decision).pcff).action),
          pros: arr(obj(obj(s.decision).pcff).pros).map(withId('p')),
          cons: arr(obj(obj(s.decision).pcff).cons).map(withId('c')),
        },
        matrix: {
          question: str(obj(obj(s.decision).matrix).question),
          criteria: arr(obj(obj(s.decision).matrix).criteria).map(withId('k')),
          options: arr(obj(obj(s.decision).matrix).options).map(withId('o')),
          values: obj(obj(obj(s.decision).matrix).values),
        },
      },
      judgments: arr(s.judgments).map(withId('j')),
      selfCritique: obj(s.selfCritique),
    };
  }

  /** True when nothing in the project differs from a new one. */
  function isEmptyState(state) {
    const s = normalize(state);
    s.meta.updated = '';
    s.ratings = Object.fromEntries(Object.entries(s.ratings).filter(([, row]) => Object.values(obj(row)).some(Boolean)));
    return JSON.stringify(s) === JSON.stringify(emptyState());
  }

  /** A saved project has a version and a meta block. Anything else would open as an empty project. */
  function isProjectFile(data) {
    return obj(data).version === 1 && data.meta !== undefined && obj(data.meta) === data.meta;
  }

  /** The things indicators can point to: selected scenarios, or the ACH hypotheses. */
  function indicatorFrame(state) {
    if (state.indicatorFrame === 'hypotheses') {
      return state.hypotheses.map((h, i) => ({ id: h.id, label: h.text || tr`Hypothesis ${i + 1}` }));
    }
    return scenarioOverview(state).map((s) => ({ id: s.key, label: s.name }));
  }

  // ---------------------------------------------------------------------------------------------
  // Markdown report
  // ---------------------------------------------------------------------------------------------
  function truncate(text, n) {
    const t = str(text).replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  }

  /** Neutralise raw HTML so the report is safe to paste into wikis and tickets that render it. */
  const noHtml = (text) => text.replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function cell(text) {
    return noHtml(str(text)).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>') || ' ';
  }

  function table(headers, rows) {
    const lines = [`| ${headers.map(cell).join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`];
    for (const r of rows) lines.push(`| ${r.map(cell).join(' | ')} |`);
    return lines.join('\n');
  }

  function buildReport(state, { richPreview = false } = {}) {
    const s = normalize(state);
    const m = s.meta;
    const out = [];
    const hName = (id) => {
      const i = s.hypotheses.findIndex((h) => h.id === id);
      return i < 0 ? id : `H${i + 1}: ${s.hypotheses[i].text}`;
    };
    out.push(`# ${m.title || tr('Untitled analysis')}`);
    out.push('');
    out.push(`**${m.tlp}**${m.analyst ? tr` · Analyst: ${m.analyst}` : ''}${m.updated ? tr` · Updated: ${m.updated.slice(0, 10)}` : ''}`);
    out.push('');
    if (m.question) out.push(tr`**Focal question:** ${m.question}`, '');
    if (m.horizon) out.push(tr`**Time horizon:** ${m.horizon}`, '');

    // Bottom line up front
    out.push(tr('## Bottom line'));
    out.push('');
    if (s.hypotheses.length && s.evidence.length) {
      const sum = achSummary(s.hypotheses, s.evidence, s.ratings);
      const conf = analyticConfidence(s);
      if (sum.leaders.length === 1) {
        out.push(tr`The hypothesis with the least inconsistent evidence is **${hName(sum.leaders[0])}** (analytic confidence: **${conf.level}**).`);
      } else if (sum.leaders.length > 1) {
        out.push(tr`The evidence does not separate ${sum.leaders.map(hName).join(tr(' and '))} (analytic confidence: **${conf.level}**).`);
      } else {
        out.push(sum.ranking.some((r) => r.rated)
          ? tr('_Fewer than two hypotheses are rated, so there is no conclusion._')
          : tr('_The ACH matrix is not rated yet, so there is no conclusion._'));
      }
      out.push('');
      for (const r of conf.reasons) if (r.text) out.push(`- ${r.sign > 0 ? '▲' : '▼'} ${r.text}`);
      out.push('');
    } else if (m.analyticLine) {
      out.push(m.analyticLine, '');
    } else {
      out.push(tr('_No ACH conclusion yet._'), '');
    }
    if (m.analyticLine) out.push(tr`**Prevailing analytic line going in:** ${m.analyticLine}`, '');

    const judgments = s.judgments.filter((j) => j.text);
    if (judgments.length) {
      out.push(tr('## Key judgments'), '');
      for (const j of judgments) {
        const label = judgmentLabel(j);
        out.push(`- ${label ? `**${label}:** ` : ''}${j.text}${j.basis ? tr` _Basis: ${j.basis}_` : ''}`);
      }
      out.push('', tr('_Likelihood terms follow ODNI ICD 203. Confidence describes the quality of the evidence and reasoning, not the probability._'), '');
    }

    const started = GETTING_STARTED.filter(([k]) => s.start[k]);
    if (started.length) {
      out.push(tr('## Getting started'), '');
      for (const [k, q] of started) out.push(`**${q}** ${s.start[k]}`, '');
    }

    if (circleboardFilled(s.circleboard)) {
      out.push(tr('## Circleboarding'), '');
      for (const [k, label] of CIRCLE_POINTS) {
        const points = circlePoints(s.circleboard[k]);
        if (points.length === 1) out.push(`**${label}** ${points[0].text}`, '');
        else if (points.length) out.push(`**${label}**`, '', ...points.map((p) => `- ${p.text}`), '');
      }
    }

    const sb = starburstSummary(s.starburst);
    if (sb.total) {
      out.push(tr('## Starbursting'), '');
      out.push(table(['', tr('Question'), tr('Answered by')], STARBURST_POINTS.flatMap((p) => s.starburst[p].filter((q) => q.text)
        .map((q) => [`${tr(p[0].toUpperCase() + p.slice(1) + '?')}`, q.text, STARBURST_SUPPORT[q.support] || tr('Not assessed')]))));
      out.push('');
    }

    if (s.timeline.length) {
      out.push(tr('## Chronology'), '');
      out.push(table([tr('When'), tr('Event'), tr('Source'), tr('Confidence')], timelineSorted(s.timeline)
        .map((e) => [`${e.date || tr('undated')}${e.time ? ` ${e.time}` : ''}`, e.text, e.source, LEVELS[e.confidence] || ''])));
      out.push('');
      for (const g of timelineGaps(s.timeline)) out.push(tr`- ⚠ ${g.label} with no recorded events between "${g.after.text}" and "${g.before.text}".`);
      if (timelineGaps(s.timeline).length) out.push('');
    }

    if (s.assumptions.length) {
      out.push(tr('## Key Assumptions Check'), '');
      out.push(table([tr('Assumption'), tr('Assessment'), tr('Impact if wrong'), tr('Commentary'), tr('What would change it')],
        s.assumptions.map((a) => [a.text, ASSUMPTION_RATINGS[a.rating] || tr('Unrated'), LEVELS[a.impact] || '', a.commentary, a.whatWouldChange])));
      out.push('');
    }

    if (s.hypotheses.length) {
      const sum = achSummary(s.hypotheses, s.evidence, s.ratings);
      out.push(tr('## Analysis of Competing Hypotheses'), '');
      out.push(tr('Ranked by weighted inconsistency (lower is more likely). ACH works by ruling hypotheses out, so consistent evidence is shown for information only.'), '');
      out.push(table([tr('Rank'), tr('Hypothesis'), tr('Weighted inconsistency'), tr('Inconsistent items'), tr('Consistent items')],
        sum.ranking.map((r) => [r.rank ?? '·', hName(r.id), r.rank === null ? '·' : r.inconsistency, r.inconsistent, r.consistent])));
      out.push('');
      if (s.evidence.length) {
        const ordered = [...s.evidence].sort((a, b) => sum.diagnosticity[b.id].value - sum.diagnosticity[a.id].value);
        out.push('### Matrix', '');
        out.push(table([tr('Evidence'), tr('Cred.'), 'Rel.', tr('Diagnostic'), ...s.hypotheses.map((_, i) => `H${i + 1}`)],
          ordered.map((e) => [e.text, e.credibility || 'M', e.relevance || 'M', sum.diagnosticity[e.id].label,
            ...s.hypotheses.map((h) => rating(s.ratings, e.id, h.id) || '·')])));
        out.push('');
        out.push(tr('CC very consistent · C consistent · N neutral · NA not applicable · I inconsistent · II very inconsistent'), '');
      }
      if (sum.critical.length) {
        out.push(tr('### Sensitivity'), '');
        out.push(tr('If one of these items proved wrong, misleading or planted, the leading hypothesis would change:'), '');
        for (const c of sum.critical) {
          const e = s.evidence.find((x) => x.id === c.evidenceId);
          out.push(`- ${e ? e.text : c.evidenceId} → ${c.newLeaders.map(hName).join(' / ') || tr('no conclusion')}`);
        }
        out.push('');
      }
      const gen = mhgPermutations(s.mhg);
      const credible = gen.permutations.filter((p) => p.score >= 3).sort((a, b) => b.score - a.score);
      if (gen.permutations.length) {
        out.push(tr('### Multiple Hypotheses Generator'), '');
        out.push(tr`${gen.total} permutations of the lead hypothesis were generated${gen.givens.length ? tr` (given: ${gen.givens.map(([c, o]) => `${tr(c)} = ${o[0]}`).join(', ')})` : ''}. ${credible.length} scored 3 or higher for credibility:`, '');
        for (const p of credible) out.push(`- ${p.score}/5: ${p.text}${p.isLead ? tr(' (lead hypothesis)') : ''}`);
        out.push('');
      }
      const missing = s.hypotheses.filter((h) => h.missing);
      if (missing.length) {
        out.push(tr('### Expected but not seen'), '');
        for (const h of missing) out.push(`- ${hName(h.id)}: ${h.missing}`);
        out.push('');
      }
    }

    if (s.evidence.length) {
      out.push(tr('## Quality of information'), '');
      out.push(table([tr('Evidence'), tr('Source'), 'Type', tr('Date'), tr('Grade'), tr('Corroborated')],
        s.evidence.map((e) => [e.text, e.source, EVIDENCE_TYPES.includes(e.type) ? tr(e.type) : e.type, e.date, `${e.reliability || ''}${e.infoCredibility || ''}`, e.corroborated ? tr('yes') : tr('no')])));
      out.push('');
      const issues = qualityChecks(s.evidence, s.ratings, s.hypotheses);
      for (const i of issues) out.push(`- ${i.level === 'warn' ? '⚠' : 'ℹ'} ${i.text}`);
      if (issues.length) out.push('');
    }

    if (s.drivers.length) {
      out.push(tr('## Key drivers and key uncertainties'), '');
      out.push(table([tr('Driver'), tr('Category'), tr('Range'), 'Impact', tr('Uncertainty'), tr('Class')],
        [...s.drivers].sort((a, b) => b.impact * b.uncertainty - a.impact * a.uncertainty)
          .map((d) => [d.name, DRIVER_CATEGORIES[d.category] || '', `${d.low || '?'} ↔ ${d.high || '?'}`, d.impact, d.uncertainty, DRIVER_CLASSES[classifyDriver(d)].label])));
      out.push('');
      const ci = crossImpactSummary(s.drivers, s.crossImpact);
      if (ci.filled) {
        out.push(tr('### Cross-impact'), '');
        out.push(table([tr('Driver'), tr('Influences others'), tr('Influenced by others'), tr('Role')],
          s.drivers.map((d) => [d.name, ci.active[d.id], ci.passive[d.id], CROSS_IMPACT_ROLES[ci.roles[d.id]].label])));
        out.push('');
      }
    }

    const scen = scenarioOverview(s);
    if (scen.length) {
      out.push(tr('## Scenarios'), '', scenarioTable(scen), '');
      // The rich preview replaces the overview table with the interactive view's 2×2 layout.
      if (!richPreview) {
        for (const plot of scenarioPlots(s, scen)) out.push(matrixTable(plot), '');
      }
      for (const x of scen) {
        out.push(`### ${x.code} · ${x.name}${x.caseLabel && x.name !== x.caseLabel ? ' · ' + x.caseLabel : ''}`, '');
        if (x.axes && x.axes !== x.name) out.push(`_${x.axes}_`, '');
        if (x.story) out.push(x.story, '');
      }
    }

    const frame = indicatorFrame(s);
    if (s.indicators.length && frame.length) {
      const ids = frame.map((f) => f.id);
      const label = (id) => frame.find((f) => f.id === id)?.label || tr('(removed)');
      out.push(tr('## Indicators'), '');
      out.push(table(['Indicator', tr('Points to'), tr('Diagnostic'), 'Score', 'Status'],
        s.indicators.filter((i) => ids.includes(i.home))
          .map((i) => ({ i, v: validateIndicator(i, ids) }))
          .sort((a, b) => b.v.ratio - a.v.ratio)
          .map(({ i, v }) => {
            const last = i.log[i.log.length - 1];
            return [i.text, label(i.home), v.label, `${v.score}/${v.max}`, `${INDICATOR_STATUS[i.status] || INDICATOR_STATUS.none}${last ? ` (${last.date})` : ''}`];
          })));
      out.push('');
      const mom = indicatorMomentum(s.indicators, ids);
      const move = indicatorMovement(s.indicators, ids);
      const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);
      const moving = frame.filter((f) => mom[f.id].observed + mom[f.id].emerging > 0 || move.totals[f.id].net)
        .sort((a, b) => move.totals[b.id].net - move.totals[a.id].net);
      if (moving.length) {
        out.push(tr`**What the indicators say:** ${moving.map((f) => tr`${f.label} ${signed(move.totals[f.id].net)} (${mom[f.id].observed} observed, ${mom[f.id].emerging} emerging)`).join('; ')}.`, '');
        out.push(tr(MOVEMENT_NOTE), '');
      }
    }

    const dec = deceptionAssessment(s.deception.answers);
    if (dec.answered) {
      out.push(tr('## Deception Detection'), '');
      out.push(tr`Concern: **${dec.level}** (${dec.yes} of ${dec.yes + dec.no} answered questions point to deception; ${dec.unknown} unknown).`, '');
      if (s.deception.notes) out.push(s.deception.notes, '');
    }

    const ch = s.challenge;
    const block = (title, fields) => {
      const rows = fields.filter(([, v]) => v);
      if (!rows.length) return;
      out.push(`## ${title}`, '');
      for (const [k, v] of rows) out.push(`**${k}:** ${v}`, '');
    };
    block(tr("Devil's Advocacy"), [[tr('Mainline judgment'), ch.devil.judgment], [tr('Challenged assumption'), ch.devil.target], [tr('Case against'), ch.devil.case], [tr('Outcome'), ch.devil.verdict]]);
    block(tr('What If? analysis'), [[tr('Assume this happened'), ch.whatif.event], [tr('Triggers'), ch.whatif.triggers], [tr('Pathway (thinking backwards)'), ch.whatif.pathway], [tr('Indicators'), ch.whatif.indicators], [tr('Consequences'), ch.whatif.consequences]]);
    block(tr('High-Impact/Low-Probability'), [[tr('Outcome'), ch.hilp.outcome], [tr('Pathways'), ch.hilp.pathways], [tr('Triggers'), ch.hilp.triggers], [tr('Indicators'), ch.hilp.indicators], [tr('What would deflect it'), ch.hilp.deflectors]]);
    block('Premortem', [[tr('We were wrong because'), ch.premortem.failure], [tr('Possible causes'), ch.premortem.causes], [tr('Checks we will do'), ch.premortem.checks]]);
    block(tr('Red Hat analysis'), [['Actor', ch.redhat.actor], [tr('Their situation as they see it'), ch.redhat.situation], [tr('Questions they would ask'), ch.redhat.questions], [tr('What they would decide'), ch.redhat.decision]]);

    const critique = SELF_CRITIQUE.filter(([id]) => obj(s.selfCritique[id]).status || obj(s.selfCritique[id]).note);
    if (critique.length) {
      out.push(tr('## Structured Self-Critique'), '');
      out.push(table([tr('Check'), tr('Result'), tr('Notes')], critique.map(([id, title]) => [title, SELF_CRITIQUE_STATUS[s.selfCritique[id].status] || '', s.selfCritique[id].note])));
      out.push('');
    }

    const ff = forceFieldSummary(s.decision.forceField);
    if (ff.forCount + ff.againstCount) {
      out.push(tr('## Force Field Analysis'), '');
      if (s.decision.forceField.question) out.push(tr`**Question:** ${s.decision.forceField.question}`, '');
      const factors = s.decision.forceField.factors.filter((f) => f.text);
      out.push(table([tr('For'), tr('Strength'), tr('Against'), tr('Strength')], Array.from({ length: Math.max(ff.forCount, ff.againstCount) }, (_, i) => {
        const a = factors.filter((f) => f.side === 'for')[i];
        const b = factors.filter((f) => f.side === 'against')[i];
        return [a?.text || '', a?.strength || '', b?.text || '', b?.strength || ''];
      })));
      out.push('', tr`**Total:** for ${ff.forTotal}, against ${ff.againstTotal}.`, '');
      for (const n of ff.notes) out.push(`- ${n}`);
      if (ff.notes.length) out.push('');
    }

    const sw = s.decision.swot;
    if (['strengths', 'weaknesses', 'opportunities', 'threats'].some((k) => sw[k])) {
      out.push('## SWOT', '');
      if (sw.objective) out.push(tr`**Objective:** ${sw.objective}`, '');
      out.push(table([tr('Strengths'), tr('Weaknesses'), tr('Opportunities'), tr('Threats')], [[sw.strengths, sw.weaknesses, sw.opportunities, sw.threats]]));
      out.push('');
      if (sw.useS || sw.improveW || sw.exploitO || sw.mitigateT) {
        out.push(table([tr('Use strengths'), tr('Improve weaknesses'), tr('Exploit opportunities'), tr('Mitigate threats')], [[sw.useS, sw.improveW, sw.exploitO, sw.mitigateT]]));
        out.push('');
      }
    }

    const pc = s.decision.pcff;
    if (pcffSummary(pc).pros + pcffSummary(pc).cons) {
      out.push(tr('## Pros-Cons-Faults-and-Fixes'), '');
      if (pc.action) out.push(tr`**Proposed action:** ${pc.action}`, '');
      out.push(table([tr('Pro'), tr('Fault')], pc.pros.filter((p) => p.text).map((p) => [p.text, p.fault])));
      out.push('');
      out.push(table([tr('Con'), tr('Fix')], pc.cons.filter((c) => c.text).map((c) => [c.text, c.fix])));
      out.push('');
    }

    const dm = s.decision.matrix;
    if (dm.options.length && dm.criteria.length) {
      const res = decisionMatrixScores(dm);
      out.push(tr('## Decision Matrix'), '');
      if (dm.question) out.push(tr`**Decision:** ${dm.question}`, '');
      out.push(table([tr('Criterion'), tr('Weight'), ...dm.options.map((o) => o.text)],
        [...dm.criteria.map((c) => [c.text, c.weight, ...dm.options.map((o) => obj(dm.values[c.id])[o.id] ?? '')]),
          [tr('**Total**'), '', ...dm.options.map((o) => `**${res.totals[o.id]}**`)]]));
      out.push('');
      for (const w of res.warnings) out.push(`- ⚠ ${w}`);
      if (res.warnings.length) out.push('');
      out.push(tr('_The numbers inform the decision; they do not make it._'), '');
    }

    const ku = keyUncertainties(s);
    if (ku.length) {
      out.push(tr('## Key uncertainties and collection requirements'), '');
      out.push(table([tr('Priority'), tr('Uncertainty'), tr('From'), tr('Requirement')], ku.map((k) => [LEVELS[k.impact], k.text, k.origin, k.requirement])));
      out.push('');
    }

    out.push('---', '', tr('_Structured analytic techniques based on the US Government\'s "A Tradecraft Primer" (2009) and Beebe & Pherson, "Cases in Intelligence Analysis". Scores support the analyst\'s judgment; they do not replace it._'));
    out.push('', `**${m.tlp}**`);
    // Table rows are escaped in cell(); every other line is escaped here.
    const safe = out.join('\n').split('\n').map((l) => (l.startsWith('|') ? l : noHtml(l))).join('\n');
    return `${safe}\n`;
  }

  return {
    tr, LEVELS, LEVEL_WEIGHT, uid, truncate,
    ASSUMPTION_RATINGS, KAC_QUESTIONS, ASSUMPTION_TELLS, assumptionSummary,
    RELIABILITY, INFO_CREDIBILITY, EVIDENCE_TYPES, evidenceWeight, qualityChecks,
    ACH_RATINGS, rating, achScores, achRanking, diagnosticity, achSensitivity, achSummary, achWarnings,
    DRIVER_CATEGORIES, DRIVER_CLASSES, classifyDriver, suggestScenarioDrivers,
    CASE_TYPES, DESCRIPTION_LIMIT, scenarioColor, defaultPosition, OVERVIEW_COLUMNS, scenarioOverview, scenarioPlots, scenarioTable,
    quadrantKey, scenarioMatrices, matrixCount, votesPerParticipant, isWildcard, scenarioAttention, describeQuadrant, scenarioList,
    LIKELIHOOD, VALIDATOR_POINTS, INDICATOR_CRITERIA, INDICATOR_STATUS, validateIndicator, indicatorMomentum, indicatorFrame,
    indicatorLog, setIndicatorStatus, indicatorStatusAt, indicatorMovement, indicatorDays, MOVEMENT_NOTE,
    DECEPTION_CHECKLIST, deceptionAssessment,
    keyUncertainties, analyticConfidence,
    GETTING_STARTED, CIRCLE_POINTS, circlePoints, circleboardFilled, STARBURST_POINTS, STARBURST_SUPPORT, starburstSummary,
    eventTime, timelineSorted, timelineGaps,
    MHG_COMPONENTS, MHG_LIMIT, mhgOptions, mhgPermutations, mhgSentence,
    IMPACT_VALUES, crossImpactSummary, CROSS_IMPACT_ROLES,
    forceFieldSummary, pcffSummary, decisionMatrixScores,
    ICD203, CONFIDENCE, judgmentLabel, judgmentSentence, judgmentChecks,
    SELF_CRITIQUE, SELF_CRITIQUE_STATUS,
    TLP, emptyState, normalize, isEmptyState, isProjectFile, buildReport,
  };
});
