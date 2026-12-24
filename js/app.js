/* Systematic Analyst Tool (SAT) UI. Plain DOM, no dependencies; all user text is inserted as text, never as HTML. */
(function () {
  'use strict';

  const lang = document.querySelector('#language');
  try { lang.value = localStorage.getItem('sat:language') === 'nl' ? 'nl' : 'en'; } catch { lang.value = 'en'; }
  let S = window.SAT.forLanguage(lang.value);
  const tr = (...args) => S.tr(...args);
  let graph = window.SATGraph.create(S);
  const STORE_KEY = 'sat:project';
  const LEGACY_STORE_KEY = 'cti-analyst:project';   // pre-rename key: still read so saved projects survive
  const MAX_IMPORT = 5 * 1024 * 1024;

  const ui = { achRows: 'entry', achCols: 'entry', indSort: false, mhgAll: false, matrixBackground: 'white' };
  let state = loadStored();

  // -------------------------------------------------------------------------------------------
  // DOM helpers
  // -------------------------------------------------------------------------------------------
  const SVG_TAGS = new Set(['svg', 'rect', 'circle', 'text', 'line', 'g', 'path', 'title', 'polygon']);

  function h(tag, props, ...kids) {
    const el = SVG_TAGS.has(tag)
      ? document.createElementNS('http://www.w3.org/2000/svg', tag)
      : document.createElement(tag);
    let value;
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') value = v;
      else if (k === 'checked') el.checked = Boolean(v);
      else if (k === 'style') Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : String(kid));
    }
    if (value !== undefined) el.value = value; // after <option>s exist
    return el;
  }

  const $ = (sel) => document.querySelector(sel);

  /** Text field bound to obj[key]. Typing saves but does not re-render, so focus is kept. */
  function field(obj, key, opts = {}) {
    const tag = opts.multi ? 'textarea' : 'input';
    return h(tag, {
      type: opts.multi ? null : opts.type || 'text',
      value: obj[key] ?? '',
      placeholder: opts.placeholder,
      maxlength: opts.maxlength,
      rows: opts.multi ? opts.rows || 2 : null,
      'aria-label': opts.label || opts.placeholder,
      class: opts.cls,
      oninput: (ev) => {
        obj[key] = ev.target.value;
        save();
        if (opts.onInput) opts.onInput(ev.target.value, ev.target);
      },
    });
  }

  /** Select bound to obj[key]. Changing it re-renders, so derived scores update. */
  function choice(obj, key, options, opts = {}) {
    const list = Array.isArray(options) ? options : Object.entries(options);
    return h('select', {
      value: obj[key] == null ? '' : String(obj[key]),
      class: opts.cls,
      'aria-label': opts.label,
      title: opts.title,
      onchange: (ev) => {
        const v = ev.target.value;
        obj[key] = opts.number ? Number(v) || 0 : v;
        save();
        rerender();
      },
    },
    opts.blank !== undefined ? h('option', { value: '' }, opts.blank) : null,
    list.map(([v, label]) => h('option', { value: String(v) }, label)));
  }

  function labelled(label, control, hint) {
    return h('label', { class: 'field' }, h('span', {}, label), control, hint ? h('small', {}, hint) : null);
  }

  function removeBtn(onClick, what) {
    return h('button', { type: 'button', class: 'ghost small', title: tr`Remove ${tr(what)}`, 'aria-label': tr`Remove ${tr(what)}`, onclick: onClick }, '✕');
  }

  function badge(text, cls) {
    return h('span', { class: `badge ${cls || ''}` }, text);
  }

  function method(title, steps, extra) {
    return h('details', { class: 'method' },
      h('summary', {}, title),
      h('ol', {}, steps.map((s) => h('li', {}, s))),
      extra || null);
  }

  function notes(items) {
    if (!items.length) return null;
    return h('ul', { class: 'notes' }, items.map((i) => h('li', { class: i.cls || '' }, i.text)));
  }

  function bar(label, value, max, cls, right) {
    const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
    return h('div', { class: 'bar-row' },
      h('span', {}, label),
      h('div', { class: 'bar-track' }, h('div', { class: `bar-fill ${cls || ''}`, style: { width: `${pct}%` } })),
      h('span', { class: 'mono small' }, right ?? String(value)));
  }

  const hLabel = (i) => `H${i + 1}`;
  const eLabel = (i) => `E${i + 1}`;
  const levels = () => [['H', tr('High')], ['M', tr('Medium')], ['L', tr('Low')]];
  const scale5 = [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']];

  // -------------------------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------------------------
  function loadStored() {
    try {
      const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_STORE_KEY);
      if (raw) return S.normalize(JSON.parse(raw));
    } catch (err) {
      console.warn(tr('Could not read the saved project'), err);
    }
    return S.emptyState();
  }

  let saveMessage = 'Saved in this browser';
  const showSave = (message) => { saveMessage = message; $('#save-state').textContent = tr(message); };
  let saveTimer = null;
  function save() {
    state.meta.updated = new Date().toISOString();
    clearTimeout(saveTimer);
    showSave('Saving…');
    saveTimer = setTimeout(writeNow, 300);
    updateTopbar();
  }

  function writeNow() {
    saveTimer = null;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      showSave('Saved in this browser');
    } catch (err) {
      showSave('Not saved (storage unavailable)');
    }
  }

  // The save is debounced, so write a pending change at once when the page is hidden or closed.
  function flushSave() { if (saveTimer) { clearTimeout(saveTimer); writeNow(); } }
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });

  // One earlier project is kept, so replacing the current one can be undone.
  const PREVIOUS_KEY = 'sat:previous';
  let previous = null;
  try { previous = localStorage.getItem(PREVIOUS_KEY); } catch { /* storage disabled */ }
  const paintRestoreButton = () => { $('#btn-restore').hidden = !previous; };

  function replaceState(next) {
    const replacement = S.normalize(next);
    if (!isEmpty()) {
      previous = JSON.stringify(state);
      try { localStorage.setItem(PREVIOUS_KEY, previous); } catch { /* kept for this page only */ }
      paintRestoreButton();
    }
    state = replacement;
    save();
    renderNav();
    go('overview');
  }

  function slug(text) {
    return (text || 'analysis').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'analysis';
  }

  function download(name, content, type) {
    const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // -------------------------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------------------------
  const sectionsForLanguage = () => [
    { group: 'Project' },
    { id: 'overview', label: tr('Overview'), render: renderOverview },
    { id: 'graph', label: tr('Graph'), render: renderGraph },
    { group: tr('Exploration Techniques') },
    { id: 'circleboard', label: tr('Circleboarding'), render: renderCircleboard, count: () => S.circleboardFilled(state.circleboard) },
    { id: 'starburst', label: tr('Starbursting'), render: renderStarburst, count: () => S.starburstSummary(state.starburst).total },
    { id: 'timeline', label: tr('Chronology & timeline'), render: renderTimeline, count: () => state.timeline.length },
    { group: tr('Diagnostic Techniques') },
    { id: 'assumptions', label: tr('Key Assumptions Check'), render: renderAssumptions, count: () => state.assumptions.length },
    { id: 'evidence', label: tr('Quality of Information'), render: renderEvidence, count: () => state.evidence.length },
    { id: 'ach', label: tr('Competing Hypotheses'), render: renderACH, count: () => state.hypotheses.length },
    { id: 'deception', label: tr('Deception Detection'), render: renderDeception },
    { group: tr('Foresight Techniques') },
    { id: 'drivers', label: tr('Key drivers'), render: renderDrivers, count: () => state.drivers.length },
    { id: 'scenarios', label: tr('Multiple scenarios'), render: renderScenarios, count: () => S.scenarioList(state.scenarios, state.drivers, state.scenarioDrivers).length },
    { id: 'indicators', label: tr('Indicators'), render: renderIndicators, count: () => state.indicators.length },
    { group: tr('Reframing Techniques') },
    { id: 'challenge', label: tr('Contrarian techniques'), render: renderChallenge },
    { group: tr('Decision Support') },
    { id: 'decision', label: tr('Decision support'), render: renderDecision },
    { group: tr('Output') },
    { id: 'uncertainties', label: tr('Key uncertainties'), render: renderUncertainties, count: () => S.keyUncertainties(state).length },
    { id: 'judgments', label: tr('Key judgments'), render: renderJudgments, count: () => state.judgments.length },
    { id: 'report', label: tr('Report'), render: renderReport },
  ];
  let SECTIONS = sectionsForLanguage();
  const byId = Object.fromEntries(SECTIONS.filter((s) => s.id).map((s) => [s.id, s]));

  function current() {
    const id = decodeURIComponent(location.hash.slice(1));
    return byId[id] ? id : 'overview';
  }

  function go(id) {
    if (location.hash.slice(1) === id) rerender();
    else location.hash = id;
  }

  /** What the Graph view needs: the project, the techniques grouped as in the sidebar, and two actions. */
  function renderGraph() {
    let group = '';
    const sections = [];
    for (const s of SECTIONS) {
      if (s.group) group = s.group;
      else if (s.id !== 'overview' && s.id !== 'graph') sections.push({ id: s.id, label: s.label, group, count: s.count ? s.count() : 0 });
    }
    const wrap = h('div', {});
    wrap.append(h('div', { class: 'section-head' },
      h('div', {}, h('h1', {}, tr('Graph')),
        h('p', { class: 'lede' }, tr('The whole analysis as one picture. Drag nodes to arrange them, click one to see where it leads, and double-click to open it in its technique.')))));
    wrap.append(graph.render({ h, state: () => state, sections, go, loadExample: () => replaceState(window.EXAMPLE) }));
    return wrap;
  }

  function renderNav() {
    const nav = $('#nav');
    const cur = current();
    nav.replaceChildren(...SECTIONS.map((s) => {
      if (s.group) return h('div', { class: 'group' }, s.group);
      const n = s.count ? s.count() : null;
      return h('button', {
        type: 'button', 'aria-current': s.id === cur ? 'page' : null,
        onclick: () => go(s.id),
      }, h('span', {}, s.label), n ? h('span', { class: 'count' }, n) : null);
    }));
  }

  // TLP 2.0 asks for the label at the top and bottom of every page. A constructed stylesheet
  // is allowed by the CSP and also works when the app is opened from disk.
  const TLP_COLORS = { 'TLP:CLEAR': '#ffffff', 'TLP:GREEN': '#33ff00', 'TLP:AMBER': '#ffc000', 'TLP:AMBER+STRICT': '#ffc000', 'TLP:RED': '#ff2b2b' };
  let pageSheet = null;
  try {
    pageSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
  } catch { pageSheet = null; /* older browser: the report still carries the label at start and end */ }
  function paintPageMarking(label) {
    if (!pageSheet) return;
    const box = `content: "${label}"; color: ${TLP_COLORS[label]}; background: #000; font: bold 12pt monospace; padding: 2pt 6pt; margin: 4pt 0; white-space: nowrap; width: 58mm; text-align: center; print-color-adjust: exact; -webkit-print-color-adjust: exact;`;
    pageSheet.replaceSync(`@page { margin: 18mm 14mm; @top-right { ${box} } @bottom-right { ${box} } }`);
  }

  function updateTopbar() {
    $('#project-title').textContent = state.meta.title || tr('Untitled analysis');
    const tlp = $('#tlp-badge');
    tlp.textContent = state.meta.tlp;
    tlp.dataset.tlp = state.meta.tlp;
    paintPageMarking(state.meta.tlp);
    document.title = `${state.meta.title ? `${state.meta.title} · ` : ''}Systematic Analyst Tool (SAT)`;
  }

  function rerender() {
    const main = $('#main');
    const y = window.scrollY;
    const section = byId[current()];
    main.replaceChildren(section.render());
    renderNav();
    updateTopbar();
    window.scrollTo(0, y);
  }

  window.addEventListener('hashchange', () => {
    rerender();
    window.scrollTo(0, 0);
    $('#main').focus({ preventScroll: true });
  });

  // -------------------------------------------------------------------------------------------
  // Overview
  // -------------------------------------------------------------------------------------------
  const isEmpty = () => S.isEmptyState(state);

  function renderOverview() {
    const m = state.meta;
    const wrap = h('div', {});
    wrap.append(h('div', { class: 'section-head' },
      h('div', {}, h('h1', {}, tr('Overview')),
        h('p', { class: 'lede' }, tr('Frame the intelligence question, then work through the techniques. Everything is stored only in this browser until you save the project as a file.')))));

    if (isEmpty()) {
      wrap.append(h('div', { class: 'card accent' },
        h('h2', {}, tr('Start here')),
        h('p', {}, tr('Load the worked example (a fictional attack on a water utility\'s control system) to see every technique filled in, or start with an empty project.')),
        h('div', { class: 'toolbar' },
          h('button', { type: 'button', class: 'primary', onclick: () => replaceState(window.EXAMPLE) }, tr('Load the worked example')),
          h('button', { type: 'button', onclick: () => { $('#main').querySelector('input')?.focus(); } }, tr('Start empty')))));
    }

    const frame = h('div', { class: 'card' },
      h('h2', {}, tr('The question')),
      labelled(tr('Title'), field(m, 'title', { placeholder: tr('e.g. Attribution of the March intrusion'), onInput: updateTopbar })),
      labelled(tr('Focal question'), field(m, 'question', { multi: true, placeholder: tr('One sentence. What does the customer need to know?') }),
        tr('A good focal question is specific, answerable and open: it does not assume the answer.')),
      labelled(tr('Current analytic line'), field(m, 'analyticLine', { multi: true, placeholder: tr('What do we (or the customer, or the media) currently believe?') }),
        tr('Write down the prevailing view so the Key Assumptions Check and Devil\'s Advocacy have something to challenge.')),
      h('div', { class: 'grid three' },
        labelled(tr('Time horizon'), field(m, 'horizon', { placeholder: tr('e.g. next 12 months') })),
        labelled(tr('Analyst / team'), field(m, 'analyst', { placeholder: 'optional' })),
        labelled('Traffic Light Protocol', choice(m, 'tlp', S.TLP.map((t) => [t, t])))));
    wrap.append(frame);

    const startFilled = S.GETTING_STARTED.filter(([k]) => state.start[k]).length;
    wrap.append(h('details', { class: 'card', open: startFilled < S.GETTING_STARTED.length ? true : null },
      h('summary', {}, h('strong', {}, tr('Getting Started Checklist')), h('span', { class: 'small muted' }, tr` ${startFilled}/${S.GETTING_STARTED.length} answered`)),
      h('p', { class: 'small muted' }, tr('Get the fundamentals right before choosing techniques, so you don\'t have to change course later.')),
      S.GETTING_STARTED.map(([k, q, hint]) => labelled(q, field(state.start, k, { multi: true }), hint))));

    // Dashboard
    const stats = h('div', { class: 'grid three' });
    if (state.hypotheses.length && state.evidence.length) {
      const sum = S.achSummary(state.hypotheses, state.evidence, state.ratings);
      const conf = S.analyticConfidence(state);
      const lead = sum.leaders.map((id) => {
        const i = state.hypotheses.findIndex((x) => x.id === id);
        return `${hLabel(i)}: ${state.hypotheses[i].text}`;
      });
      stats.append(h('div', { class: 'card accent' },
        h('div', { class: 'stat-label' }, tr('Least inconsistent hypothesis')),
        h('p', { class: 'stat lead' }, lead.length === 1 ? lead[0] : lead.length ? tr('Tie') : tr('Not rated')),
        lead.length > 1 ? h('p', { class: 'small' }, lead.join(' · ')) : null,
        h('p', {}, tr('Analytic confidence: '), badge(conf.level, conf.level === tr('High') ? 'good' : conf.level === tr('Low') ? 'bad' : 'warn'))));
    }
    const ku = S.keyUncertainties(state);
    stats.append(h('div', { class: 'card sand' },
      h('div', { class: 'stat-label' }, tr('Key uncertainties')),
      h('p', { class: 'stat' }, String(ku.length)),
      h('p', { class: 'small muted' }, tr`${ku.filter((k) => k.impact === 'H').length} high priority`)));
    const scen = S.scenarioList(state.scenarios, state.drivers, state.scenarioDrivers);
    stats.append(h('div', { class: 'card lav' },
      h('div', { class: 'stat-label' }, tr('Scenarios')),
      h('p', { class: 'stat' }, String(scen.length)),
      h('p', { class: 'small muted' }, tr`${scen.filter((x) => x.selected).length} selected, ${scen.filter((x) => x.wildcard).length} wild card(s)`)));
    const dec = S.deceptionAssessment(state.deception.answers);
    stats.append(h('div', { class: 'card' },
      h('div', { class: 'stat-label' }, tr('Deception concern')),
      h('p', { class: 'stat' }, dec.level),
      h('p', { class: 'small muted' }, tr`${dec.answered} of ${dec.total} questions answered`)));
    wrap.append(h('h2', {}, tr('Where the analysis stands')), stats);

    // Workflow, after the Primer's "timeline for using analytic techniques"
    const steps = [
      [tr('Starting out'), 'circleboard', tr('Circleboard the topic: the Five Ws, the H and So what?'), S.circleboardFilled(state.circleboard) >= 6],
      [tr('Starting out'), 'starburst', tr('Starburst the question: who, what, how, when, where, why'), S.starburstSummary(state.starburst).total >= 6],
      [tr('Starting out'), 'timeline', tr('Build the chronology'), state.timeline.length >= 3],
      [tr('Starting out'), 'assumptions', tr('List and challenge key assumptions'), state.assumptions.some((a) => a.rating)],
      [tr('Starting out'), 'drivers', tr('Outside-in: identify key drivers and uncertainties'), state.drivers.length >= 3],
      [tr('Testing hypotheses'), 'evidence', tr('Grade the information base'), state.evidence.length > 0 && state.evidence.every((e) => e.source)],
      [tr('Testing hypotheses'), 'ach', tr('Analysis of Competing Hypotheses'), state.hypotheses.length >= 3 && Object.keys(state.ratings).length > 0],
      [tr('Testing hypotheses'), 'deception', tr('Check for deception'), dec.answered >= dec.total * 0.3],
      [tr('Looking ahead'), 'scenarios', tr('Generate multiple scenarios'), scen.some((x) => x.selected)],
      [tr('Looking ahead'), 'indicators', tr('Indicators and Indicators Validator'), state.indicators.length > 0],
      [tr('Final check'), 'challenge', tr('Devil\'s Advocacy / Premortem / Self-Critique'), Boolean(state.challenge.devil.case || state.challenge.premortem.causes || Object.keys(state.selfCritique).length)],
      [tr('Final check'), 'judgments', tr('Write key judgments in estimative language'), state.judgments.some((j) => j.text && j.likelihood && j.confidence)],
      [tr('Final check'), 'report', tr('Write it up'), false],
    ];
    wrap.append(h('div', { class: 'card' },
      h('h2', {}, tr('Suggested workflow')),
      h('p', { class: 'small muted' }, tr('Based on the Tradecraft Primer\'s timeline for using analytic techniques during a project.')),
      h('ol', { class: 'steps' }, steps.map(([phase, id, text, done], i) => h('li', { class: done ? 'done' : '' },
        h('span', { class: 'dot' }, done ? '✓' : String(i + 1)),
        h('button', { type: 'button', class: 'ghost', onclick: () => go(id) }, text),
        h('span', { class: 'small muted' }, phase))))));
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Key Assumptions Check
  // -------------------------------------------------------------------------------------------
  function renderAssumptions() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Key Assumptions Check')),
      h('p', { class: 'lede' }, tr('List the premises the analytic line depends on, stated or not, and challenge each one. The goal is not to drop assumptions but to make them explicit and know what would make you rethink them.')),
      method(tr('How to do it'), [
        tr('Write down the current analytic line (Overview).'),
        tr('List every premise that must be true for that line to hold. Ask who, what, how, when, where and why.'),
        tr('Challenge each one: why must it be true, and does it hold under all conditions?'),
        tr('Rate each: basically supported, correct with caveats, or unsupported. Unsupported ones are your key uncertainties.'),
        tr('Turn key uncertainties into collection requirements or research tasks.'),
      ], h('div', {}, h('p', { class: 'small' }, h('strong', {}, tr('Questions to ask: '))), h('ul', {}, S.KAC_QUESTIONS.map((q) => h('li', { class: 'small' }, q))))));

    if (state.meta.analyticLine) {
      wrap.append(h('div', { class: 'card sand' }, h('div', { class: 'stat-label' }, tr('Analytic line under review')), h('p', {}, state.meta.analyticLine)));
    }

    const rows = state.assumptions.map((a, i) => {
      const tell = h('small', { class: 'muted' });
      const setTell = (v) => { tell.textContent = S.ASSUMPTION_TELLS.test(v || '') ? tr('Wording like "always", "must" or "based on" often hides an unchallenged assumption.') : ''; };
      setTell(a.text);
      return h('tr', {},
        h('td', { class: 'mono' }, `A${i + 1}`),
        h('td', {}, field(a, 'text', { multi: true, placeholder: tr('Assumption'), onInput: setTell }), tell),
        h('td', {}, field(a, 'commentary', { multi: true, placeholder: tr('Why do we believe it? When might it not hold?') })),
        h('td', {}, choice(a, 'rating', S.ASSUMPTION_RATINGS, { blank: tr('Rate…'), label: tr('Assessment') }),
          h('div', {}, a.rating ? badge(a.rating === 'solid' ? tr('Solid') : a.rating === 'caveat' ? tr('Caveat') : tr('Key uncertainty'), a.rating === 'solid' ? 'good' : a.rating === 'caveat' ? 'warn' : 'bad') : null)),
        h('td', {}, choice(a, 'impact', levels(), { blank: '…', label: tr('Impact if wrong') })),
        h('td', {}, field(a, 'whatWouldChange', { multi: true, placeholder: tr('What information would make us drop it?') })),
        h('td', {}, removeBtn(() => { state.assumptions.splice(i, 1); save(); rerender(); }, 'assumption')));
    });

    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['#', tr('Key assumption'), tr('Commentary'), tr('Assessment'), tr('Impact if wrong'), tr('What would change it'), ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 7, class: 'muted' }, tr('No assumptions yet.')))))));
    wrap.append(h('div', { class: 'toolbar' }, h('button', {
      type: 'button', class: 'primary',
      onclick: () => { state.assumptions.push({ id: S.uid('a'), text: '', commentary: '', rating: '', impact: 'M', whatWouldChange: '' }); save(); rerender(); },
    }, tr('+ Add assumption'))));

    const sum = S.assumptionSummary(state.assumptions);
    if (sum.total) {
      wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Result')),
        h('div', { class: 'bars' },
          bar(tr('Basically supported'), sum.counts.solid, sum.total),
          bar(tr('With caveats'), sum.counts.caveat, sum.total, 'sand'),
          bar(tr('Unsupported'), sum.counts.unsupported, sum.total, 'bad'),
          sum.counts.unrated ? bar(tr('Not rated yet'), sum.counts.unrated, sum.total) : null),
        sum.risky.length ? h('p', {}, h('strong', {}, tr`${sum.risky.length} assumption(s) put the analysis at risk`), tr(' (unsupported, or high impact with caveats). They are carried over to Key uncertainties.')) : null));
    }
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Quality of Information Check
  // -------------------------------------------------------------------------------------------
  function newEvidence(text = '') {
    return { id: S.uid('e'), text, source: '', type: 'OSINT', date: '', reliability: '', infoCredibility: '', credibility: 'M', relevance: 'M', corroborated: false };
  }

  function renderEvidence() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Quality of Information Check')),
      h('p', { class: 'lede' }, tr('Everything that bears on the question: reporting, telemetry, forensics, arguments and notable absences of evidence. Grade each item, because confidence in a judgment can only be as good as the information behind it.')),
      method(tr('How to do it'), [
        tr('Record each item with its source, type and date.'),
        tr('Grade source reliability (A-F) and information credibility (1-6) with the Admiralty code.'),
        tr('Set credibility and relevance (High/Medium/Low). These weigh the item in the ACH matrix.'),
        tr('Check whether critical items are corroborated by an independent source, and look again at information you dismissed earlier.'),
        tr('Flag recalled or withdrawn reporting and check whether a judgment depended on it.'),
      ]));

    const rows = state.evidence.map((e, i) => h('tr', {},
      h('td', { class: 'mono' }, eLabel(i)),
      h('td', {}, field(e, 'text', { multi: true, placeholder: tr('What was observed or reported') })),
      h('td', {}, field(e, 'source', { placeholder: tr('Source') })),
      h('td', {}, choice(e, 'type', S.EVIDENCE_TYPES.map((t) => [t, tr(t)]), { label: 'Type' })),
      h('td', {}, field(e, 'date', { type: 'date', label: tr('Date') })),
      h('td', {}, h('div', { class: 'toolbar' },
        choice(e, 'reliability', Object.entries(S.RELIABILITY).map(([k, v]) => [k, `${k}: ${v}`]), { blank: '-', label: tr('Source reliability'), title: tr('Source reliability') }),
        choice(e, 'infoCredibility', Object.entries(S.INFO_CREDIBILITY).map(([k, v]) => [k, `${k}: ${v}`]), { blank: '-', label: tr('Information credibility'), title: tr('Information credibility') }))),
      h('td', {}, choice(e, 'credibility', levels(), { label: tr('Credibility') })),
      h('td', {}, choice(e, 'relevance', levels(), { label: tr('Relevance') })),
      h('td', { class: 'num' }, h('input', {
        type: 'checkbox', checked: e.corroborated, 'aria-label': tr('Corroborated'),
        onchange: (ev) => { e.corroborated = ev.target.checked; save(); rerender(); },
      })),
      h('td', { class: 'num mono' }, String(S.evidenceWeight(e))),
      h('td', {}, removeBtn(() => removeEvidence(e.id), 'evidence'))));

    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['#', tr('Evidence'), tr('Source'), 'Type', tr('Date'), tr('Admiralty grade'), tr('Credibility'), tr('Relevance'), tr('Corrob.'), tr('ACH weight'), ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 11, class: 'muted' }, tr('No evidence yet.')))))));
    wrap.append(h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'primary', onclick: () => { state.evidence.push(newEvidence()); save(); rerender(); } }, tr('+ Add evidence')),
      h('span', { class: 'small muted' }, tr('ACH weight = credibility × relevance (High 1.5, Medium 1, Low 0.5).'))));

    const issues = S.qualityChecks(state.evidence, state.ratings, state.hypotheses);
    wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Checks')),
      issues.length ? notes(issues.map((x) => ({ text: x.text, cls: x.level === 'warn' ? 'warn' : '' })))
        : h('p', { class: 'muted' }, state.evidence.length ? tr('No problems found. The diagnostic checks use the ACH ratings, so rate the matrix first.') : tr('Add evidence to run the checks.'))));
    return wrap;
  }

  function removeEvidence(id) {
    state.evidence = state.evidence.filter((x) => x.id !== id);
    delete state.ratings[id];
    save();
    rerender();
  }

  // -------------------------------------------------------------------------------------------
  // Analysis of Competing Hypotheses
  // -------------------------------------------------------------------------------------------
  function renderACH() {
    const wrap = h('div', {});
    const hyps = state.hypotheses;
    const ev = state.evidence;
    wrap.append(h('h1', {}, tr('Analysis of Competing Hypotheses')),
      h('p', { class: 'lede' }, tr('Array all the evidence against all the hypotheses at once and try to disprove them instead of proving one. The hypothesis with the least inconsistent evidence is tentatively the most likely.')),
      method(tr('How to do it'), [
        tr('Brainstorm all reasonable hypotheses, ideally mutually exclusive. Include a deception or false-flag hypothesis where it fits.'),
        tr('List all significant evidence and arguments, including absences of evidence (Quality of Information).'),
        tr('Work across each row: is this item consistent, inconsistent or not applicable to each hypothesis?'),
        tr('Refine the matrix: add, merge or split hypotheses, and drop evidence that is consistent with all of them (it has no diagnostic value).'),
        tr('Draw tentative conclusions from the inconsistencies, not the consistencies.'),
        tr('Check sensitivity: what if a critical item were wrong or planted?'),
        tr('Ask what evidence you would expect to see for each hypothesis but don\'t.'),
        tr('Report all hypotheses, including the weaker ones to keep monitoring, and set indicators.'),
      ]));

    wrap.append(renderMHG());

    // Hypotheses editor
    const hypRows = hyps.map((x, i) => h('tr', {},
      h('td', { class: 'mono' }, hLabel(i)),
      h('td', {}, field(x, 'text', { multi: true, placeholder: tr('Hypothesis') })),
      h('td', { class: 'num' }, h('input', {
        type: 'checkbox', checked: x.deception, 'aria-label': tr('Deception or false-flag hypothesis'),
        onchange: (evt) => { x.deception = evt.target.checked; save(); rerender(); },
      })),
      h('td', {}, field(x, 'missing', { multi: true, placeholder: tr('Evidence we would expect if this were true, but have not seen') })),
      h('td', {}, removeBtn(() => {
        state.hypotheses.splice(i, 1);
        for (const r of Object.values(state.ratings)) delete r[x.id];
        save(); rerender();
      }, 'hypothesis'))));
    wrap.append(h('h2', {}, tr('Hypotheses')),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['#', tr('Hypothesis'), tr('Deception?'), tr('Expected but not seen'), ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, hypRows.length ? hypRows : h('tr', {}, h('td', { colspan: 5, class: 'muted' }, tr('No hypotheses yet.')))))),
      h('div', { class: 'toolbar' }, h('button', {
        type: 'button', class: 'primary',
        onclick: () => { state.hypotheses.push({ id: S.uid('h'), text: '', deception: false, missing: '' }); save(); rerender(); },
      }, tr('+ Add hypothesis'))));

    const warnings = S.achWarnings(hyps, ev, state.ratings);
    if (warnings.length) wrap.append(notes(warnings.map((t) => ({ text: t, cls: 'warn' }))));
    if (!hyps.length || !ev.length) {
      wrap.append(h('div', { class: 'empty' }, !hyps.length ? tr('Add hypotheses to build the matrix.') : tr('Add evidence (here or under Quality of Information) to build the matrix.')));
      if (hyps.length) wrap.append(quickAddEvidence());
      return wrap;
    }

    const sum = S.achSummary(hyps, ev, state.ratings);
    const score = Object.fromEntries(sum.ranking.map((r) => [r.id, r]));
    const critical = new Set(sum.critical.map((c) => c.evidenceId));
    const cols = hyps.map((x, i) => ({ x, i }));
    if (ui.achCols === 'rank') cols.sort((a, b) => (score[a.x.id].rank ?? Infinity) - (score[b.x.id].rank ?? Infinity));
    const rows = ev.map((e, i) => ({ e, i }));
    if (ui.achRows === 'diag') rows.sort((a, b) => sum.diagnosticity[b.e.id].value - sum.diagnosticity[a.e.id].value);

    const ratingOpts = [['', '·'], ...Object.entries(S.ACH_RATINGS).map(([k]) => [k, k])];
    const head = h('tr', {},
      h('th', {}, tr('Evidence')), h('th', { class: 'num' }, tr('Weight')), h('th', { class: 'num' }, tr('Diagnostic')),
      cols.map(({ x, i }) => h('th', {
        class: `hyp ${sum.leaders.includes(x.id) ? 'leader' : ''}`, title: x.text,
      }, h('span', { class: 'rank' }, `${hLabel(i)} · ${score[x.id].rank === null ? tr('Not rated') : `#${score[x.id].rank}`}`), S.truncate(x.text, 48) || tr('(unnamed)'), x.deception ? h('div', {}, badge('deception', 'lav')) : null)));
    const scoreRow = h('tr', { class: 'score' },
      h('td', { colspan: 3 }, tr('Weighted inconsistency (lower = more likely)')),
      cols.map(({ x }) => h('td', {}, score[x.id].rank === null ? '·' : String(score[x.id].inconsistency))));
    const body = rows.map(({ e, i }) => {
      const d = sum.diagnosticity[e.id];
      state.ratings[e.id] = state.ratings[e.id] || {};
      return h('tr', { class: critical.has(e.id) ? 'critical' : '' },
        h('td', { class: 'ev' }, h('span', { class: 'mono small' }, `${eLabel(i)} `), e.text || h('em', { class: 'muted' }, tr('(no text)')),
          critical.has(e.id) ? h('div', {}, badge(tr('conclusion depends on this'), 'bad')) : null,
          e.credibility === 'L' ? h('div', {}, badge(tr('low credibility'), 'warn')) : null),
        h('td', { class: 'num mono' }, String(S.evidenceWeight(e))),
        h('td', { class: 'num' }, badge(d.label, d.label === tr('High') ? 'teal' : d.label === tr('Medium') ? 'sand' : '')),
        cols.map(({ x }) => {
          const code = S.rating(state.ratings, e.id, x.id);
          return h('td', { class: `r r-${code || 'none'}` },
            choice(state.ratings[e.id], x.id, ratingOpts, { cls: 'rating', label: tr`${eLabel(i)} against ${x.text}`, title: code ? S.ACH_RATINGS[code].label : tr('Not rated') }));
        }));
    });

    wrap.append(h('h2', {}, 'Matrix'),
      h('div', { class: 'toolbar' },
        h('span', { class: 'small muted' }, tr('Rows:')),
        h('button', { type: 'button', class: ui.achRows === 'entry' ? 'primary small' : 'small', onclick: () => { ui.achRows = 'entry'; rerender(); } }, tr('as entered')),
        h('button', { type: 'button', class: ui.achRows === 'diag' ? 'primary small' : 'small', onclick: () => { ui.achRows = 'diag'; rerender(); } }, tr('most diagnostic first')),
        h('span', { class: 'small muted' }, tr(' Columns:')),
        h('button', { type: 'button', class: ui.achCols === 'entry' ? 'primary small' : 'small', onclick: () => { ui.achCols = 'entry'; rerender(); } }, tr('as entered')),
        h('button', { type: 'button', class: ui.achCols === 'rank' ? 'primary small' : 'small', onclick: () => { ui.achCols = 'rank'; rerender(); } }, tr('most likely first'))),
      h('div', { class: 'table-wrap' }, h('table', { class: 'ach' }, h('thead', {}, head), h('tbody', {}, scoreRow, body))),
      h('p', { class: 'small muted' }, tr('CC very consistent · C consistent · N neutral · NA not applicable · I inconsistent (1 × weight) · II very inconsistent (2 × weight). Diagnostic = spread between the most and least consistent rating in the row.')),
      quickAddEvidence());

    // Results
    const max = Math.max(...sum.ranking.map((r) => r.inconsistency), 1);
    const name = (id) => { const i = hyps.findIndex((x) => x.id === id); return `${hLabel(i)}: ${S.truncate(hyps[i].text, 60)}`; };
    const results = h('div', { class: 'grid two' },
      h('div', { class: 'card accent' }, h('h2', {}, tr('Relative likelihood')),
        h('p', { class: 'small muted' }, tr('Shorter bar = fewer weighted inconsistencies.')),
        h('div', { class: 'bars' }, sum.ranking.filter((r) => r.rank !== null).map((r) => bar(`#${r.rank} ${name(r.id)}`, r.inconsistency, max, r.rank === 1 ? '' : 'sand', `${r.inconsistency} (${r.inconsistent} I)`))),
        sum.leaders.length > 1 ? h('p', {}, h('strong', {}, tr('Tie: ')), tr('the evidence does not separate the leading hypotheses. Look for evidence that is inconsistent with one but not the other.')) : null),
      h('div', { class: 'card sand' }, h('h2', {}, tr('Sensitivity')),
        sum.critical.length
          ? [h('p', {}, tr('If one of these items proved wrong, misleading or planted, a different hypothesis would lead:')),
            notes(sum.critical.map((c) => {
              const i = ev.findIndex((x) => x.id === c.evidenceId);
              return { cls: 'bad', text: `${eLabel(i)} ${S.truncate(ev[i].text, 90)} → ${c.newLeaders.map(name).join(' / ') || tr('no conclusion')}` };
            })),
            h('p', { class: 'small muted' }, tr('Corroborate these first. They also show up under Key uncertainties.'))]
          : h('p', {}, tr('No single item of evidence decides the outcome on its own.')),
        sum.nonDiagnostic.length ? h('p', { class: 'small muted' }, tr`${sum.nonDiagnostic.length} item(s) are consistent with every hypothesis and do not help decide between them.`) : null));
    wrap.append(h('h2', {}, tr('Tentative conclusions')), results);
    return wrap;
  }

  function hasHypothesis(text) {
    const t = text.trim().toLowerCase();
    return state.hypotheses.some((x) => x.text.trim().toLowerCase() === t);
  }

  function addHypothesis(text) {
    if (!text.trim() || hasHypothesis(text)) return;
    state.hypotheses.push({ id: S.uid('h'), text: text.trim(), deception: false, missing: '' });
    save();
    rerender();
  }

  /** Multiple Hypotheses Generator: permutations of the lead hypothesis's who/what/how/... */
  function renderMHG() {
    const mhg = state.mhg;
    const gen = S.mhgPermutations(mhg);
    const used = S.MHG_COMPONENTS.some((c) => mhg.components[c].lead || mhg.components[c].alts);
    const card = h('details', { class: 'card lav', open: used ? true : null },
      h('summary', {}, h('strong', {}, tr('Generate hypotheses: Multiple Hypotheses Generator')),
        h('span', { class: 'small muted' }, gen.total ? tr` ${gen.total} permutations` : tr(' optional'))),
      h('p', { class: 'small muted' }, tr('Break the lead hypothesis into who, what, how, when, where and why. List plausible alternatives for each, one per line. Every combination becomes a candidate hypothesis. Score each for credibility (1-5) and send the most deserving to the ACH matrix. Components with a single value are treated as given.')));
    card.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['', tr('Lead hypothesis'), tr('Alternatives (one per line)')].map((t) => h('th', {}, t)))),
      h('tbody', {}, S.MHG_COMPONENTS.map((c) => h('tr', {},
        h('td', {}, h('strong', {}, `${tr(c[0].toUpperCase() + c.slice(1) + '?')}`)),
        h('td', {}, field(mhg.components[c], 'lead', { placeholder: tr`Lead: ${tr(c)}`, label: tr`Lead ${tr(c)}` })),
        h('td', {}, field(mhg.components[c], 'alts', { multi: true, rows: 2, placeholder: tr('Alternatives'), label: tr`Alternative ${tr(c)}` }))))))),
    h('div', { class: 'toolbar' }, h('button', { type: 'button', onclick: rerender }, tr('Generate permutations')),
      gen.givens.length ? h('span', { class: 'small muted' }, tr`Given: ${gen.givens.map(([c, o]) => `${tr(c)} = ${o[0]}`).join(' · ')}`) : null));

    if (gen.permutations.length) {
      const list = [...gen.permutations].sort((a, b) => b.score - a.score || Number(b.isLead) - Number(a.isLead));
      // native append() would print the text "null" for absent parts, so drop them first
      card.append(...[h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, [tr('Permutation'), tr('Credibility'), ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, list.slice(0, ui.mhgAll ? list.length : 12).map((p) => {
          const sentence = S.mhgSentence(p, gen.givens);
          return h('tr', {},
            h('td', {}, p.text, p.isLead ? h('span', {}, ' ', badge(tr('lead'), 'teal')) : null),
            h('td', {}, h('select', {
              'aria-label': tr('Credibility'), value: String(p.score || ''),
              onchange: (ev) => { const v = Number(ev.target.value); if (v) mhg.scores[p.key] = v; else delete mhg.scores[p.key]; save(); rerender(); },
            }, h('option', { value: '' }, '-'), [1, 2, 3, 4, 5].map((n) => h('option', { value: String(n) }, String(n))))),
            h('td', {}, hasHypothesis(sentence) ? badge('in ACH', 'good')
              : h('button', { type: 'button', class: 'small', title: sentence, onclick: () => addHypothesis(sentence) }, '→ ACH')));
        })))),
      list.length > 12 ? h('div', { class: 'toolbar' }, h('button', { type: 'button', class: 'small', onclick: () => { ui.mhgAll = !ui.mhgAll; rerender(); } },
        ui.mhgAll ? tr('Show the top 12') : tr`Show all ${list.length}`)) : null,
      gen.truncated ? h('p', { class: 'small muted' }, tr`Showing the first ${S.MHG_LIMIT} of ${gen.total}. Fewer alternatives make a more useful list.`) : null,
      h('p', { class: 'small muted' }, tr('Keep low-scoring permutations around: new information can change their credibility.'))].filter(Boolean));
    }
    return card;
  }

  function quickAddEvidence() {
    const input = h('input', { type: 'text', placeholder: tr('Add an item of evidence and press Enter'), 'aria-label': tr('New evidence') });
    const add = () => {
      if (!input.value.trim()) return;
      state.evidence.push(newEvidence(input.value.trim()));
      save();
      rerender();
    };
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') add(); });
    return h('div', { class: 'toolbar' }, input, h('button', { type: 'button', onclick: add }, tr('Add')));
  }

  // -------------------------------------------------------------------------------------------
  // Deception Detection
  // -------------------------------------------------------------------------------------------
  function renderDeception() {
    const wrap = h('div', {});
    const answers = state.deception.answers;
    wrap.append(h('h1', {}, tr('Deception Detection')),
      h('p', { class: 'lede' }, tr('Attribution in CTI is a natural target for deception: personas, false flags, planted artefacts and actor-run "leaks". These checklists (MOM, POP, MOSES, EVE) help decide whether deception is likely. Every question is phrased so that "yes" points towards deception.')));
    const dec = S.deceptionAssessment(answers);
    wrap.append(h('div', { class: 'card accent' }, h('h2', {}, tr`Concern: ${dec.level}`),
      h('p', {}, dec.yes + dec.no ? tr`${dec.yes} of ${dec.yes + dec.no} answered questions point to deception. ${dec.unknown} unknown.` : tr('Answer the questions below.')),
      h('div', { class: 'bars' }, dec.groups.map((g) => bar(g.title.split(/:| · /)[0], g.yes, g.total, 'bad', tr`${g.yes} yes · ${g.no} no · ${g.unknown} ?`))),
      dec.level === tr('High') ? h('p', {}, tr('Make sure the ACH matrix has a deception or false-flag hypothesis and that the evidence the deceiver controls is not what decides the outcome.')) : null));

    for (const g of S.DECEPTION_CHECKLIST) {
      wrap.append(h('div', { class: 'card' }, h('h2', {}, g.title), h('p', { class: 'small muted' }, g.hint),
        g.questions.map(([qid, text]) => h('div', { class: 'q' }, h('span', {}, text),
          h('span', { class: 'seg', role: 'group', 'aria-label': text },
            ['yes', 'no', 'unknown'].map((v) => h('button', {
              type: 'button', class: v, 'aria-pressed': answers[qid] === v ? 'true' : 'false',
              onclick: () => { if (answers[qid] === v) delete answers[qid]; else answers[qid] = v; save(); rerender(); },
            }, v === 'unknown' ? '?' : tr(v[0].toUpperCase() + v.slice(1)))))))));
    }
    wrap.append(h('div', { class: 'card' }, labelled(tr('Notes'), field(state.deception, 'notes', { multi: true, rows: 3, placeholder: tr('What does this mean for the analysis?') }))));
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Key drivers
  // -------------------------------------------------------------------------------------------
  function renderDrivers() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Key drivers and key uncertainties')),
      h('p', { class: 'lede' }, tr('Think from the outside in: which forces shape how this issue develops? Rate each driver for impact and uncertainty. High-impact, high-uncertainty drivers are the critical uncertainties that become scenario axes. High-impact, predictable ones are key drivers that belong in every scenario.')),
      method(tr('Outside-In Thinking'), [
        tr('Describe the problem in general terms (the focal question).'),
        tr('List the forces you have little influence over: social, technological, economic, environmental, political (STEEP).'),
        tr('Add the factors that actors can influence: adversary intent and capability, and your own defensive posture.'),
        tr('Assess how each force could affect the issue, and check against the evidence whether it actually does.'),
        tr('Give every driver two endpoints, e.g. "opportunistic" ↔ "strategic". These become the axes of the scenario matrices.'),
      ]));

    const rows = state.drivers.map((d, i) => {
      const cls = S.classifyDriver(d);
      return h('tr', {},
        h('td', { class: 'mono' }, `D${i + 1}`),
        h('td', {}, field(d, 'name', { multi: true, placeholder: tr('Driver or force') })),
        h('td', {}, choice(d, 'category', S.DRIVER_CATEGORIES, { blank: tr('Category…'), label: tr('Category') })),
        h('td', {}, field(d, 'low', { placeholder: tr('One end') })),
        h('td', {}, field(d, 'high', { placeholder: tr('Other end') })),
        h('td', { class: 'num' }, choice(d, 'impact', scale5, { number: true, label: 'Impact' })),
        h('td', { class: 'num' }, choice(d, 'uncertainty', scale5, { number: true, label: tr('Uncertainty') })),
        h('td', {}, badge(S.DRIVER_CLASSES[cls].label, cls === 'critical' ? 'bad' : cls === 'predetermined' ? 'good' : cls === 'watch' ? 'warn' : '')),
        h('td', {}, removeBtn(() => {
          state.drivers.splice(i, 1);
          state.scenarioDrivers = state.scenarioDrivers.filter((x) => x !== d.id);
          save(); rerender();
        }, 'driver')));
    });
    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['#', tr('Driver'), tr('Category'), tr('Endpoint A'), tr('Endpoint B'), 'Impact', tr('Uncertainty'), tr('Class'), ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 9, class: 'muted' }, tr('No drivers yet.')))))));
    wrap.append(h('div', { class: 'toolbar' }, h('button', {
      type: 'button', class: 'primary',
      onclick: () => { state.drivers.push({ id: S.uid('d'), name: '', category: '', low: '', high: '', impact: 3, uncertainty: 3, notes: '' }); save(); rerender(); },
    }, tr('+ Add driver'))));

    if (state.drivers.length) {
      const groups = Object.keys(S.DRIVER_CLASSES).map((c) => [c, state.drivers.filter((d) => S.classifyDriver(d) === c)]);
      wrap.append(h('div', { class: 'grid two' },
        h('div', { class: 'card' }, h('h2', {}, tr('Impact / uncertainty')), driverPlot()),
        h('div', { class: 'card' }, h('h2', {}, tr('What this means')),
          groups.map(([c, list]) => h('div', {},
            h('h3', {}, `${S.DRIVER_CLASSES[c].label} (${list.length})`),
            h('p', { class: 'small muted' }, S.DRIVER_CLASSES[c].hint),
            list.length ? h('ul', {}, list.map((d) => h('li', {}, d.name || tr('(unnamed)')))) : null)),
          h('button', { type: 'button', class: 'primary', onclick: () => go('scenarios') }, tr('Build scenarios from these →')))));
    }
    if (state.drivers.length >= 2) wrap.append(renderCrossImpact());
    return wrap;
  }

  function renderCrossImpact() {
    const ds = state.drivers;
    const ci = S.crossImpactSummary(ds, state.crossImpact);
    const opts = [[0, '0'], ...S.IMPACT_VALUES.filter(([v]) => v !== 0)]; // unset cells show 0
    const roleCls = { lever: 'bad', relay: 'warn', reactive: 'teal', buffer: '', unrated: '' };
    return h('div', { class: 'card' },
      h('h2', {}, tr('Cross-Impact Matrix')),
      h('p', { class: 'small muted' }, tr('Drivers do not act alone. Read each row as "if this driver strengthens, what happens to the driver in the column?": ++ strongly reinforces, + reinforces, − weakens, −− strongly weakens. The sums show which drivers push the system and which ones react to it.')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'ci' },
        h('thead', {}, h('tr', {}, h('th', {}, tr('Effect of ↓ on →')), ds.map((d, i) => h('th', { class: 'num', title: d.name }, `D${i + 1}`)), h('th', { class: 'num' }, tr('Influences')), h('th', { class: 'num' }, tr('Influenced')), h('th', {}, tr('Role')))),
        h('tbody', {}, ds.map((r, i) => {
          state.crossImpact[r.id] = state.crossImpact[r.id] || {};
          return h('tr', {},
            h('td', {}, h('span', { class: 'mono small' }, `D${i + 1} `), S.truncate(r.name, 40) || tr('(unnamed)')),
            ds.map((c) => (c.id === r.id ? h('td', { class: 'self' }, '—')
              : h('td', { class: 'num' }, choice(state.crossImpact[r.id], c.id, opts, { number: true, label: tr`Effect of ${r.name} on ${c.name}` })))),
            h('td', { class: 'num mono' }, String(ci.active[r.id])),
            h('td', { class: 'num mono' }, String(ci.passive[r.id])),
            h('td', {}, badge(S.CROSS_IMPACT_ROLES[ci.roles[r.id]].label, roleCls[ci.roles[r.id]])));
        })))),
      ci.filled ? h('ul', { class: 'small' }, ['lever', 'relay', 'reactive', 'buffer'].map((k) => h('li', {}, h('strong', {}, `${S.CROSS_IMPACT_ROLES[k].label}: `), S.CROSS_IMPACT_ROLES[k].hint))) : null);
  }

  function driverPlot() {
    const size = 300;
    const pad = 40;
    const cellSize = (size - pad) / 5;
    const svg = h('svg', { viewBox: `0 0 ${size + 10} ${size + 10}`, class: 'plot', role: 'img', 'aria-label': tr('Drivers plotted by impact and uncertainty') });
    for (let u = 1; u <= 5; u += 1) {
      for (let im = 1; im <= 5; im += 1) {
        const cls = S.classifyDriver({ impact: im, uncertainty: u });
        svg.append(h('rect', {
          x: pad + (u - 1) * cellSize, y: (5 - im) * cellSize, width: cellSize - 2, height: cellSize - 2, rx: 3,
          class: { critical: 'cell-critical', predetermined: 'cell-pre', watch: 'cell-watch', background: 'cell-bg' }[cls],
        }));
      }
      svg.append(h('text', { x: pad + (u - 0.5) * cellSize, y: 5 * cellSize + 14, 'text-anchor': 'middle', class: 'axis' }, String(u)));
      svg.append(h('text', { x: pad - 10, y: (5 - u + 0.5) * cellSize + 4, 'text-anchor': 'middle', class: 'axis' }, String(u)));
    }
    svg.append(h('text', { x: pad + (5 * cellSize) / 2, y: 5 * cellSize + 32, 'text-anchor': 'middle', class: 'axis' }, tr('Uncertainty →')));
    svg.append(h('text', { x: 10, y: (5 * cellSize) / 2, 'text-anchor': 'middle', class: 'axis', transform: `rotate(-90 10 ${(5 * cellSize) / 2})` }, 'Impact →'));
    const seen = {};
    state.drivers.forEach((d, i) => {
      const u = Number(d.uncertainty) || 1;
      const im = Number(d.impact) || 1;
      const k = `${u}-${im}`;
      const n = (seen[k] = (seen[k] || 0) + 1) - 1;
      const cx = pad + (u - 1) * cellSize + 14 + (n % 3) * 15;
      const cy = (5 - im) * cellSize + 14 + Math.floor(n / 3) * 15;
      svg.append(h('g', {}, h('title', {}, d.name || `D${i + 1}`),
        h('circle', { cx, cy, r: 9 }),
        h('text', { x: cx, y: cy + 3.5, 'text-anchor': 'middle', class: 'dot-label' }, String(i + 1))));
    });
    return svg;
  }

  // -------------------------------------------------------------------------------------------
  // Multiple Scenarios Generation
  // -------------------------------------------------------------------------------------------
  function scenarioAt(key) {
    if (!state.scenarios[key]) state.scenarios[key] = { title: '', story: '', plausibility: 0, impact: 0, selected: false };
    return state.scenarios[key];
  }

  /** Quadrant Hypothesis Generation: a quadrant's end state becomes a hypothesis to test. */
  function quadrantToACH(s, where) {
    if (!s.title && !s.story) return null;
    const text = s.title ? `${s.title} (${where})` : where;
    return h('div', { class: 'row' }, hasHypothesis(text)
      ? badge('in ACH', 'good')
      : h('button', { type: 'button', class: 'small', title: tr('Quadrant Hypothesis Generation: test this end state in the ACH matrix'), onclick: () => addHypothesis(text) }, tr('→ ACH hypothesis')));
  }

  function matrixDownloads(plot, index) {
    const status = h('span', { class: 'small muted', role: 'status' });
    const changeBackground = (ev) => {
      ui.matrixBackground = ev.target.value;
      for (const select of document.querySelectorAll('.matrix-downloads select')) select.value = ui.matrixBackground;
    };
    const background = h('select', { value: ui.matrixBackground, 'aria-label': tr('Export background'), onchange: changeBackground },
      h('option', { value: 'white' }, tr('White background')),
      h('option', { value: 'transparent-dark' }, tr('Transparent · dark slides')),
      h('option', { value: 'transparent-light' }, tr('Transparent · light slides')));
    const name = `${slug(state.meta.title)}-matrix-${index + 1}`;
    const buttons = ['png', 'svg'].map((format) => {
      const label = format.toUpperCase();
      const title = tr`Download matrix ${index + 1} as ${label}`;
      return h('button', { type: 'button', class: 'small', title, 'aria-label': title, onclick: async () => {
        buttons.forEach((b) => { b.disabled = true; });
        status.textContent = tr('Preparing image…');
        try {
          const mode = background.value;
          const blob = await window.MatrixExport.exportImage(plot, S, h, format, mode, state.meta.tlp);
          download(name + (mode === 'white' ? '' : '-' + mode) + '.' + format, blob);
          status.textContent = '';
        } catch {
          status.textContent = tr('Could not export this matrix. Try the other format.');
        } finally {
          buttons.forEach((b) => { b.disabled = false; });
        }
      } }, label);
    });
    return h('span', { class: 'matrix-downloads toolbar' }, status,
      h('span', { class: 'download-label small muted' }, tr('Download')), background, buttons);
  }

  function scenarioChart(selected, jump) {
    const plots = S.scenarioPlots(state, selected);
    const card = (s) => {
      const title = h('strong', {}, s.title || s.axes || tr('Untitled scenario'));
      const point = h('div', { class: 'scenario-point' },
        h('div', { class: 'point-heading' }, h('b', { class: 'case-tag' }, s.code),
          s.caseLabel ? h('span', { class: 'case-type ' + s.caseType }, s.caseLabel) : null),
        h('div', { class: 'point-body' },
          jump ? h('button', { type: 'button', class: 'scenario-jump', onclick: () => jump(s.key) }, title) : title,
          s.description ? h('div', { class: 'point-description' }, s.description) : null));
      point.style.setProperty('--accent', S.scenarioColor(s));
      return point;
    };
    const endpoint = (driver, end, side) => h('div', { class: 'axis-end ' + side },
      h('strong', {}, driver.name || tr('Driver')), h('span', {}, driver[end] || tr(end === 'high' ? 'High' : 'Low')));
    const matrix = ({ x, y, cells }) => h('div', { class: 'scenario-plot' + (x ? '' : ' standalone') },
      x ? [endpoint(y, 'high', 'north'), endpoint(y, 'low', 'south'),
        endpoint(x, 'low', 'west'), endpoint(x, 'high', 'east')] : null,
      h('div', { class: 'cross-axis horizontal', 'aria-hidden': 'true' }),
      h('div', { class: 'cross-axis vertical', 'aria-hidden': 'true' }),
      cells.map((items, i) => h('div', { class: 'plot-quadrant q' + i + (items.length ? '' : ' vacant') },
        items.length ? items.map(card) : h('span', { class: 'small muted' }, tr('No selection')))));
    return h('figure', { class: 'scenario-chart' },
      h('figcaption', {}, h('strong', {}, tr('Selected scenarios')), h('span', { class: 'badge teal' }, selected.length),
        matrixDownloads(plots[0], 0)),
      plots.map((plot, i) => [i ? matrixDownloads(plot, i) : null, matrix(plot)]));
  }

  function renderScenarios() {
    const wrap = h('div', {});
    const matrices = S.scenarioMatrices(state.drivers, state.scenarioDrivers);
    const placements = matrices.flatMap((m) => m.quadrants.map(({ key }) =>
      [key, `${m.x.name} × ${m.y.name} · ${S.describeQuadrant(key, state.drivers)}`]));
    const editors = new Map();
    const jump = (key) => {
      const el = editors.get(key);
      if (el) { el.scrollIntoView({ block: 'center' }); el.querySelector('input[type="text"]').focus({ preventScroll: true }); }
    };
    const overview = h('div', {});
    const ranking = h('div', {});
    let count;
    const refresh = () => {
      const list = S.scenarioList(state.scenarios, state.drivers, state.scenarioDrivers);
      const selected = list.filter((s) => s.selected);
      overview.replaceChildren(selected.length ? scenarioChart(selected, jump)
        : h('p', { class: 'muted' }, tr('Choose a scenario below or add a case to compare outcomes here.')));
      ranking.replaceChildren(...(list.length ? [scenarioRanking(list)] : []));
      if (count != null && count !== list.length) renderNav();
      count = list.length;
    };
    const add = (caseType) => {
      const key = 'custom:' + S.uid('s');
      Object.assign(scenarioAt(key), { caseType, selected: true, position: S.defaultPosition(caseType) });
      save(); rerender();
      const last = Array.from(document.querySelectorAll('.custom-cases .quad')).pop();
      last.scrollIntoView({ block: 'center' });
      last.querySelector('input[type="text"]').focus({ preventScroll: true });
    };
    const editor = (key, where) => {
      const s = scenarioAt(key);
      const custom = key.startsWith('custom:');
      const options = Object.entries(S.CASE_TYPES);
      if (!custom || !s.caseType) options.unshift(['', tr('Automatic')]);
      const positions = [tr('Top left'), tr('Top right'), tr('Bottom left'), tr('Bottom right')];
      const reset = h('button', { type: 'button', class: 'small', hidden: !s.color, onclick: () => {
        s.color = '';
        picker.value = S.scenarioColor(s);
        reset.hidden = true;
        save(); refresh();
      } }, tr('Reset color'));
      const picker = h('input', { type: 'color', value: S.scenarioColor(s), oninput: (ev) => {
        s.color = ev.target.value;
        reset.hidden = false;
        save(); refresh();
      } });
      const box = h('div', { class: 'quad' + (s.selected ? ' selected' : '') },
        h('div', { class: 'row' },
          h('select', { value: s.caseType || '', 'aria-label': tr('Case type'), onchange: (ev) => {
            s.caseType = ev.target.value;
            if (s.caseType) s.selected = true;
            save(); rerender();
          } }, options.map(([value, name]) => h('option', { value }, name))),
          h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: s.selected, onchange: (ev) => {
            s.selected = ev.target.checked; save(); rerender();
          } }), tr('Selected')),
          h('label', { class: 'row' }, picker, tr('Card color')), reset,
          custom ? removeBtn(() => {
            if (!window.confirm(tr('Remove this scenario? Its indicators will remain in the project.'))) return;
            delete state.scenarios[key]; save(); rerender();
          }, 'scenario') : null),
        where ? h('div', { class: 'where' }, where) : null,
        field(s, 'title', { placeholder: tr('Scenario name'), label: tr('Scenario name'), onInput: refresh }),
        field(s, 'description', { placeholder: tr('Short description (optional)'), label: tr('Short description'),
          maxlength: S.DESCRIPTION_LIMIT, onInput: refresh }),
        custom ? h('label', { class: 'placement' }, tr('Matrix quadrant'),
          h('select', { value: placements.some(([id]) => id === s.quadrant) ? s.quadrant : String(s.position), onchange: (ev) => {
            const v = ev.target.value;
            s.quadrant = v.includes('|') ? v : '';
            if (!s.quadrant) s.position = Number(v);
            save(); rerender();
          } }, h('optgroup', { label: tr('Standalone') }, positions.map((name, i) => h('option', { value: String(i) }, name))),
          placements.map(([value, name]) => h('option', { value }, name)))) : null,
        field(s, 'story', { multi: true, rows: 3, placeholder: tr('How could this world plausibly come about?'), label: tr('Story'),
          onInput: () => { if (!custom && !s.selected && !s.title) refresh(); } }),
        h('div', { class: 'row' },
          h('span', {}, tr('Plausibility')), choice(s, 'plausibility', [[0, '-'], ...scale5], { number: true, label: tr('Plausibility') }),
          h('span', {}, 'Impact'), choice(s, 'impact', [[0, '-'], ...scale5], { number: true, label: 'Impact' }),
          !s.caseType && S.isWildcard(s) ? badge('Wildcard', 'lav') : null),
        where ? quadrantToACH(s, where) : null);
      editors.set(key, box);
      return box;
    };

    wrap.append(h('h1', {}, tr('Multiple Scenarios Generation')),
      h('p', { class: 'lede' }, tr('The future is plural. Every pair of key drivers forms a 2 × 2 futures matrix, and each quadrant is a possible world. Generating many scenarios this way makes it less likely you will be surprised by the one that happens.')),
      method(tr('How to do it'), [
        tr('Define the focal issue and the goal of the exercise (Overview).'),
        tr('Pick the key drivers, usually the critical uncertainties. Each needs two endpoints.'),
        tr('Pair the drivers: n drivers give n(n-1)/2 matrices (4 drivers give 6).'),
        tr('Write a short story for each quadrant: how could this world plausibly come about?'),
        tr('Look for themes that repeat across matrices. They are more likely to matter.'),
        tr('Select the three or four scenarios most deserving of attention, usually by voting (one vote for every three scenarios).'),
        tr('Consider including a wild card or nightmare scenario: unlikely, but with severe consequences.'),
        tr('Develop indicators for the selected scenarios.'),
      ]));

    const cases = Object.keys(state.scenarios).filter((key) => key.startsWith('custom:'));
    wrap.append(h('div', { class: 'card accent' }, overview,
      h('div', { class: 'toolbar' }, Object.entries(S.CASE_TYPES).map(([type, name]) =>
        h('button', { type: 'button', onclick: () => add(type) }, '+ ', name)),
      h('button', { type: 'button', onclick: () => go('indicators') }, tr('Develop indicators →')))));
    if (cases.length) wrap.append(h('div', { class: 'custom-cases' }, cases.map((key) => editor(key))));
    refresh();

    if (state.drivers.length < 2) {
      wrap.append(ranking);
      wrap.append(h('div', { class: 'empty' }, tr('Add two key drivers to generate additional scenarios from a matrix. '), h('button', { type: 'button', onclick: () => go('drivers') }, tr('Go to Key drivers'))));
      return wrap;
    }

    const sel = new Set(state.scenarioDrivers);
    const toggle = (id) => {
      if (sel.has(id)) state.scenarioDrivers = state.scenarioDrivers.filter((x) => x !== id);
      else state.scenarioDrivers.push(id);
      save(); rerender();
    };
    const n = state.scenarioDrivers.length;
    wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Drivers to combine')),
      h('div', { class: 'grid three' }, state.drivers.map((d, i) => {
        const cls = S.classifyDriver(d);
        return h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: sel.has(d.id), onchange: () => toggle(d.id) }),
          h('span', {}, `D${i + 1} ${d.name || tr('(unnamed)')} `, cls === 'critical' ? badge(tr('critical'), 'bad') : null));
      })),
      h('div', { class: 'toolbar' },
        h('button', { type: 'button', onclick: () => { state.scenarioDrivers = S.suggestScenarioDrivers(state.drivers); save(); rerender(); } }, tr('Use suggested drivers')),
        h('span', { class: 'small muted' }, tr`${n} driver(s) → ${S.matrixCount(n)} matrices → ${S.matrixCount(n) * 4} possible scenarios.`),
        n > 5 ? badge(tr('That is a lot of matrices; 3 to 5 drivers is usually enough.'), 'warn') : null)));

    if (!matrices.length) {
      wrap.append(ranking);
      wrap.append(h('div', { class: 'empty' }, tr('Select two or more drivers to generate the matrices.')));
      return wrap;
    }
    const dName = (d) => `D${state.drivers.indexOf(d) + 1} ${d.name}`;
    for (const mtx of matrices) {
      const grid = h('div', { class: 'matrix' },
        h('div', { class: 'y-axis' }, h('span', {}, mtx.y.low || tr('low')), h('strong', {}, mtx.y.name), h('span', {}, mtx.y.high || tr('high'))),
        mtx.quadrants.map((q) => {
          return editor(q.key, (mtx.x[q.xEnd] || tr(q.xEnd)) + ' + ' + (mtx.y[q.yEnd] || tr(q.yEnd)));
        }),
        h('div', { class: 'x-axis' }, h('span', {}, `← ${mtx.x.low || tr('low')}`), h('strong', {}, mtx.x.name), h('span', {}, `${mtx.x.high || tr('high')} →`)));
      wrap.append(h('div', { class: 'card' }, h('h2', {}, `${dName(mtx.x)} × ${dName(mtx.y)}`), grid));
    }

    wrap.append(ranking);
    return wrap;
  }

  function scenarioRanking(list) {
    return h('div', { class: 'card accent' }, h('h2', {}, tr('Most deserving of attention')),
        h('p', { class: 'small muted' }, tr`Sorted by plausibility × impact. If you vote as a group, each participant gets ${S.votesPerParticipant(list.length)} vote(s) for ${list.length} scenarios.`),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Scenario', tr('World'), 'P', 'I', tr('Attention'), ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, list.map((x) => h('tr', {},
            h('td', {}, x.name, ' ', x.selected ? badge(tr('selected'), 'teal') : null, ' ', x.caseLabel && x.name !== x.caseLabel ? badge(x.caseLabel, 'lav') : null),
            h('td', { class: 'small' }, x.axes),
            h('td', { class: 'num' }, String(x.plausibility || '-')),
            h('td', { class: 'num' }, String(x.impact || '-')),
            h('td', { class: 'num mono' }, String(x.attention)),
            h('td', {}, h('input', { type: 'checkbox', checked: x.selected, 'aria-label': tr('Selected'), onchange: (ev) => { state.scenarios[x.key].selected = ev.target.checked; save(); rerender(); } }))))))),
        h('div', { class: 'toolbar' }, h('button', { type: 'button', class: 'primary', onclick: () => go('indicators') }, tr('Develop indicators for the selected scenarios →'))));
  }

  // -------------------------------------------------------------------------------------------
  // Indicators and Indicators Validator
  // -------------------------------------------------------------------------------------------
  const CRITERIA_SHORT = { observable: 'O', valid: 'V', reliable: 'R', stable: 'S', unique: 'U' };

  function renderIndicators() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Indicators and Indicators Validator')),
      h('p', { class: 'lede' }, tr('Indicators are observable events you would expect if a scenario is unfolding or a hypothesis is true. The best ones are highly likely in their home scenario and highly unlikely in all the others. The validator scores exactly that.')),
      method(tr('How to do it'), [
        tr('Brainstorm indicators for each scenario or hypothesis.'),
        tr('Merge duplicates, then test each against the five criteria: observable and collectible, valid, reliable, stable, unique.'),
        tr('For each indicator, rate how likely it is to appear in every other scenario (HL, L, C, U, HU).'),
        tr('Rank by diagnostic score. Rewrite or drop the low scorers; keep the most diagnostic ones for monitoring.'),
        tr('Review regularly: set the status to emerging or observed as reporting comes in.'),
      ], h('p', { class: 'small' }, tr('Scoring (Beebe & Pherson): if the indicator is highly likely at home, the other scenarios score HL 0, L 1, C 2, U 4, HU 6. If it is likely at home: HL 0, L 0, C 1, U 3, HU 5.'))));

    wrap.append(h('div', { class: 'toolbar' }, h('span', {}, tr('Indicators point to:')),
      choice(state, 'indicatorFrame', [['scenarios', tr('Selected scenarios')], ['hypotheses', tr('ACH hypotheses')]], { label: tr('Indicator frame') })));

    const frame = S.indicatorFrame(state);
    if (frame.length < 2) {
      wrap.append(h('div', { class: 'empty' }, state.indicatorFrame === 'scenarios'
        ? tr('Select at least two scenarios under Multiple scenarios first, or switch to the ACH hypotheses.')
        : tr('Add at least two hypotheses under Competing Hypotheses first.')));
      return wrap;
    }
    const ids = frame.map((f) => f.id);
    const label = (id) => frame.find((f) => f.id === id)?.label;
    const inFrame = state.indicators.filter((i) => ids.includes(i.home));
    const orphans = state.indicators.length - inFrame.length;

    const mom = S.indicatorMomentum(state.indicators, ids);
    const maxMom = Math.max(...ids.map((id) => mom[id].score), 1);
    wrap.append(h('div', { class: 'card accent' }, h('h2', {}, tr('Which way are things moving?')),
      h('p', { class: 'small muted' }, tr('Observed (1) and emerging (0.5) indicators, weighted by how diagnostic they are.')),
      h('div', { class: 'bars' }, frame.map((f) => bar(S.truncate(f.label, 50), mom[f.id].score, maxMom, '', tr`${mom[f.id].observed} obs · ${mom[f.id].emerging} emerging / ${mom[f.id].total}`)))));

    let list = inFrame.map((ind) => ({ ind, v: S.validateIndicator(ind, ids) }));
    if (ui.indSort) list = list.sort((a, b) => b.v.ratio - a.v.ratio);
    const likOpts = [['', '·'], ...Object.keys(S.LIKELIHOOD).map((k) => [k, k])];
    const rows = list.map(({ ind, v }) => {
      ind.ratings = ind.ratings || {};
      ind.criteria = ind.criteria || {};
      return h('tr', {},
        h('td', {}, field(ind, 'text', { multi: true, placeholder: tr('Observable event or condition') })),
        h('td', {}, choice(ind, 'home', frame.map((f) => [f.id, S.truncate(f.label, 40)]), { label: tr('Home scenario') })),
        frame.map((f) => h('td', { class: 'num' }, f.id === ind.home
          ? h('div', {}, choice(ind, 'homeRating', [['HL', 'HL'], ['L', 'L']], { label: tr('Likelihood at home') }), h('div', {}, badge('home', 'teal')))
          : choice(ind.ratings, f.id, likOpts, { label: tr`Likelihood in ${f.label}`, title: S.LIKELIHOOD[ind.ratings[f.id]] || tr('Not rated') }))),
        h('td', { class: 'num mono' }, `${v.score}/${v.max}`),
        h('td', {}, badge(v.label, v.label === tr('High') ? 'teal' : v.label === tr('Medium') ? 'sand' : v.label === tr('Non-diagnostic') ? 'bad' : '')),
        h('td', {}, h('div', { class: 'seg' }, Object.entries(S.INDICATOR_CRITERIA).map(([k, text]) => {
          const val = ind.criteria[k];
          return h('button', {
            type: 'button', class: val === true ? 'no' : val === false ? 'yes' : '',
            'aria-pressed': val === undefined ? 'false' : 'true',
            title: tr`${text}: ${val === true ? tr('meets it') : val === false ? tr('fails it') : tr('not reviewed')} (click to change)`,
            onclick: () => { ind.criteria[k] = val === undefined ? true : val === true ? false : undefined; if (ind.criteria[k] === undefined) delete ind.criteria[k]; save(); rerender(); },
          }, CRITERIA_SHORT[k]);
        }))),
        h('td', {}, choice(ind, 'status', S.INDICATOR_STATUS, { label: 'Status' })),
        h('td', {}, removeBtn(() => { state.indicators = state.indicators.filter((x) => x !== ind); save(); rerender(); }, 'indicator')));
    });
    wrap.append(h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: ui.indSort ? 'primary small' : 'small', onclick: () => { ui.indSort = !ui.indSort; rerender(); } }, ui.indSort ? tr('Sorted by diagnostic score') : tr('Sort by diagnostic score'))),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Indicator'), h('th', {}, tr('Points to')), frame.map((f) => h('th', { class: 'num', title: f.label }, S.truncate(f.label, 22))), h('th', {}, 'Score'), h('th', {}, tr('Diagnostic')), h('th', { title: tr('Observable, Valid, Reliable, Stable, Unique') }, 'Criteria'), h('th', {}, 'Status'), h('th', {}, ''))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: frame.length + 7, class: 'muted' }, tr('No indicators yet.')))))),
    h('p', { class: 'small muted' }, tr('HL highly likely · L likely · C could appear · U unlikely · HU highly unlikely. Criteria: click O V R S U to mark met (green) or failed (red).')),
    h('div', { class: 'toolbar' }, frame.map((f) => h('button', {
      type: 'button',
      onclick: () => { state.indicators.push({ id: S.uid('i'), text: '', home: f.id, homeRating: 'HL', ratings: {}, status: 'none', criteria: {} }); save(); rerender(); },
    }, tr`+ Indicator for ${S.truncate(f.label, 30)}`))),
    orphans ? h('p', { class: 'small muted' }, tr`${orphans} indicator(s) belong to scenarios or hypotheses that are not in this view.`) : '');

    const weak = list.filter(({ v }) => v.label === tr('Non-diagnostic') || v.label === tr('Low') || v.failed.length);
    if (weak.length) {
      wrap.append(h('div', { class: 'card sand' }, h('h2', {}, tr('Rewrite or drop')),
        notes(weak.map(({ ind, v }) => ({
          cls: 'warn',
          text: `${S.truncate(ind.text, 80) || tr('(empty)')} (${label(ind.home)}): ${[
            v.label === tr('Non-diagnostic') ? tr('would appear in every scenario') : v.label === tr('Low') ? tr('weakly diagnostic') : null,
            v.failed.length ? tr`fails: ${v.failed.map((c) => S.INDICATOR_CRITERIA[c].toLowerCase()).join(', ')}` : null,
          ].filter(Boolean).join('; ')}`,
        })))));
    }
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Contrarian techniques
  // -------------------------------------------------------------------------------------------
  function renderChallenge() {
    const c = state.challenge;
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Contrarian techniques')),
      h('p', { class: 'lede' }, tr('Challenge the analytic line before a customer, an adversary or events do it for you.')));

    const risky = S.assumptionSummary(state.assumptions).risky;
    const sum = state.hypotheses.length && state.evidence.length ? S.achSummary(state.hypotheses, state.evidence, state.ratings) : null;
    const leadText = sum && sum.leaders.length === 1 ? state.hypotheses.find((x) => x.id === sum.leaders[0]).text : '';
    wrap.append(h('div', { class: 'card accent' }, h('h2', {}, tr('Devil\'s Advocacy')),
      h('p', { class: 'small muted' }, tr('Build the best possible case against a single, strongly held view. Label the result clearly as a Devil\'s Advocate product.')),
      h('div', { class: 'toolbar' },
        state.meta.analyticLine ? h('button', { type: 'button', class: 'small', onclick: () => { c.devil.judgment = state.meta.analyticLine; save(); rerender(); } }, tr('Use the analytic line')) : null,
        leadText ? h('button', { type: 'button', class: 'small', onclick: () => { c.devil.judgment = leadText; save(); rerender(); } }, tr('Use the leading ACH hypothesis')) : null),
      labelled(tr('Mainline judgment'), field(c.devil, 'judgment', { multi: true })),
      labelled(tr('Assumption most open to challenge'), field(c.devil, 'target', { multi: true }),
        risky.length ? tr`From the Key Assumptions Check: ${risky.map((a) => S.truncate(a.text, 70)).join(' · ')}` : null),
      labelled(tr('The case against'), field(c.devil, 'case', { multi: true, rows: 5, placeholder: tr('Questionable evidence, possible deception, gaps, and the alternative explanation they support.') })),
      labelled(tr('Outcome'), field(c.devil, 'verdict', { multi: true, placeholder: tr('Line holds / holds but needs work / needs to change or be caveated.') }))));

    wrap.append(h('div', { class: 'grid two' },
      h('div', { class: 'card sand' }, h('h2', {}, tr('What If? analysis')),
        h('p', { class: 'small muted' }, tr('Assume an event has happened and explain how it came about. This moves the argument from "whether" to "how".')),
        labelled(tr('Assume this has happened'), field(c.whatif, 'event', { multi: true })),
        labelled(tr('Triggering events'), field(c.whatif, 'triggers', { multi: true })),
        labelled(tr('Pathway (think backwards)'), field(c.whatif, 'pathway', { multi: true, rows: 3, placeholder: tr('What must have happened at each stage?') })),
        labelled(tr('Indicators'), field(c.whatif, 'indicators', { multi: true })),
        labelled(tr('Consequences'), field(c.whatif, 'consequences', { multi: true }))),
      h('div', { class: 'card lav' }, h('h2', {}, tr('High-Impact / Low-Probability')),
        h('p', { class: 'small muted' }, tr('Take an event everyone considers unlikely and map how it could happen and what it would mean.')),
        labelled(tr('High-impact outcome'), field(c.hilp, 'outcome', { multi: true })),
        labelled(tr('Plausible pathways'), field(c.hilp, 'pathways', { multi: true, rows: 3 })),
        labelled(tr('Triggers or shocks'), field(c.hilp, 'triggers', { multi: true })),
        labelled(tr('Observables for each pathway'), field(c.hilp, 'indicators', { multi: true })),
        labelled(tr('What would deflect it'), field(c.hilp, 'deflectors', { multi: true })))));

    wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Premortem Analysis')),
      h('p', { class: 'small muted' }, tr('Imagine it is months later and an unimpeachable source shows the judgment was wrong. Work backwards: what went wrong? This is the creative half; the Structured Self-Critique below is the systematic half.')),
      labelled(tr('How we turned out to be wrong'), field(c.premortem, 'failure', { multi: true })),
      labelled(tr('Possible causes'), field(c.premortem, 'causes', { multi: true, rows: 3, placeholder: tr('Anchoring, a planted artefact, a single source, an assumption that no longer holds…') })),
      labelled(tr('Checks before publishing'), field(c.premortem, 'checks', { multi: true }))));

    const sc = state.selfCritique;
    const concerns = S.SELF_CRITIQUE.filter(([id]) => sc[id]?.status === 'concern').length;
    wrap.append(h('div', { class: 'card sand' }, h('h2', {}, tr('Structured Self-Critique')),
      h('p', { class: 'small muted' }, tr('Go through the analysis element by element, as its harshest critic. Every concern becomes a key uncertainty to resolve before publishing.')),
      concerns ? h('p', {}, badge(tr`${concerns} concern(s)`, 'bad')) : null,
      S.SELF_CRITIQUE.map(([id, title, question]) => {
        const a = sc[id] || {};
        const set = (status) => { sc[id] = { ...a, status: a.status === status ? '' : status }; save(); rerender(); };
        return h('div', { class: 'q' },
          h('div', {}, h('strong', {}, title), h('div', { class: 'small' }, question),
            field(a, 'note', { placeholder: tr('Notes'), label: tr`${title} notes`, onInput: (v) => { sc[id] = { ...(sc[id] || {}), note: v }; } })),
          h('span', { class: 'seg', role: 'group', 'aria-label': title },
            h('button', { type: 'button', class: 'no', 'aria-pressed': a.status === 'ok' ? 'true' : 'false', onclick: () => set('ok') }, tr('Holds up')),
            h('button', { type: 'button', class: 'yes', 'aria-pressed': a.status === 'concern' ? 'true' : 'false', onclick: () => set('concern') }, tr('Concern'))));
      })));

    wrap.append(h('div', { class: 'card lav' }, h('h2', {}, tr('Red Hat Analysis')),
      h('p', { class: 'small muted' }, tr('Avoid mirror-imaging: put yourself in the adversary\'s shoes, with their culture, organisation, pressures and information, and ask what they would actually do. Write it in the first person.')),
      labelled('Actor', field(c.redhat, 'actor', { placeholder: tr('e.g. the persona\'s operators, or the state service behind it') })),
      labelled(tr('Our situation, as we see it'), field(c.redhat, 'situation', { multi: true, rows: 3, placeholder: tr('Goals, pressures, what our superiors or community expect of us…') })),
      labelled(tr('Questions we would ask ourselves'), field(c.redhat, 'questions', { multi: true, rows: 3, placeholder: tr('How would I see this information? Who do I answer to? What would I risk?') })),
      labelled(tr('What we decide to do'), field(c.redhat, 'decision', { multi: true, rows: 3 }))));
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Key uncertainties
  // -------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------
  // Starbursting
  // -------------------------------------------------------------------------------------------
  function starSvg() {
    const pts = [];
    for (let i = 0; i < 12; i += 1) {
      const r = i % 2 ? 46 : 100;
      const a = (Math.PI / 6) * i - Math.PI / 2;
      pts.push(`${(130 + r * Math.cos(a)).toFixed(1)},${(130 + r * Math.sin(a)).toFixed(1)}`);
    }
    const labels = [tr('Who?'), tr('What?'), tr('How?'), tr('When?'), tr('Where?'), tr('Why?')];
    return h('svg', { viewBox: '-30 -20 320 300', class: 'star-svg', role: 'img', 'aria-label': tr('Starburst: who, what, how, when, where, why') },
      h('polygon', { points: pts.join(' ') }),
      labels.map((l, i) => {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        return h('text', { x: (130 + 122 * Math.cos(a)).toFixed(1), y: (135 + 118 * Math.sin(a)).toFixed(1), 'text-anchor': 'middle' }, l);
      }),
      h('text', { x: 130, y: 128, 'text-anchor': 'middle', class: 'center' }, tr('Ask, don\'t')),
      h('text', { x: 130, y: 142, 'text-anchor': 'middle', class: 'center' }, tr('answer yet')));
  }

  // -------------------------------------------------------------------------------------------
  // Circleboarding
  // -------------------------------------------------------------------------------------------
  function renderCircleboard() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Circleboarding')),
      h('p', { class: 'lede' }, tr('Answer the journalistic Five Ws and an H (who, what, how, when, where, why) and add one more question: So what? Together they build a complete picture of the topic and show what it means for the client.')),
      method(tr('How to do it'), [
        tr('Write down what you know for each of the six questions. Leave a box empty when you do not know: that is a gap.'),
        tr('Finish with So what?: why does this matter to the client, and what should they do or watch?'),
        tr('Questions you cannot answer yet become starting points for Starbursting and for collection.'),
      ]));
    wrap.append(h('div', { class: 'grid two' }, S.CIRCLE_POINTS.map(([k, label, hint]) =>
      h('div', { class: `card${k === 'sowhat' ? ' accent' : ''}` }, h('h2', {}, label),
        labelled(hint, field(state.circleboard, k, { multi: true, rows: 3, placeholder: label, label }))))));
    const empty = S.CIRCLE_POINTS.filter(([k]) => !String(state.circleboard[k]).trim()).map(([, l]) => l);
    if (empty.length && empty.length < S.CIRCLE_POINTS.length) {
      wrap.append(h('div', { class: 'card' }, h('p', {}, tr`Still open: ${empty.join(' ')}`)));
    }
    return wrap;
  }

  function renderStarburst() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Starbursting')),
      h('p', { class: 'lede' }, tr('Before analysing, generate as many questions as possible from six angles. It works best when a mindset is already forming: an empty point on the star is a blind spot. Do not answer the questions yet. Afterwards, sort them by whether evidence answers them.')),
      method(tr('How to do it'), [
        tr('For each point of the star (who, what, how, when, where, why), write down questions about the topic.'),
        tr('Generate at least two to four questions per point. Do not try to answer them yet.'),
        tr('Then sort them: answered by evidence, only by indirect evidence or assumptions, or not answered at all.'),
        tr('Questions with no evidence are gaps. They show up under Key uncertainties.'),
      ]));
    const card = (p) => {
      const list = state.starburst[p];
      return h('div', { class: 'card' },
        h('h2', {}, `${tr(p[0].toUpperCase() + p.slice(1) + '?')}`),
        list.map((q, i) => h('div', { class: 'qrow' },
          field(q, 'text', { multi: true, placeholder: tr('Question'), label: tr`${tr(p)} question` }),
          choice(q, 'support', S.STARBURST_SUPPORT, { blank: tr('Answered by…'), label: tr('Answered by'), cls: q.support === 'none' ? 'r-II' : '' }),
          removeBtn(() => { list.splice(i, 1); save(); rerender(); }, 'question'))),
        h('button', { type: 'button', class: 'small', onclick: () => { list.push({ id: S.uid('q'), text: '', support: '' }); save(); rerender(); } }, tr('+ Question')));
    };
    wrap.append(h('div', { class: 'star-wrap' }, starSvg(), S.STARBURST_POINTS.map(card)));
    const sum = S.starburstSummary(state.starburst);
    if (sum.total) {
      wrap.append(h('div', { class: 'card accent' }, h('h2', {}, tr('What the questions show')),
        h('div', { class: 'bars' },
          bar(tr('Answered by evidence'), sum.counts.evidence, sum.total),
          bar(tr('Only indirect evidence or assumptions'), sum.counts.indirect, sum.total, 'sand'),
          bar(tr('No evidence'), sum.counts.none, sum.total, 'bad'),
          sum.counts.open ? bar(tr('Not sorted yet'), sum.counts.open, sum.total) : null),
        sum.counts.none + sum.counts.indirect > sum.counts.evidence
          ? h('p', {}, tr('Most questions are not answered by evidence. Be careful about how confident the prevailing view is.')) : null));
    }
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Chronologies and Timelines
  // -------------------------------------------------------------------------------------------
  function renderTimeline() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Chronology and timeline')),
      h('p', { class: 'lede' }, tr('Put every relevant event in order. A timeline pulls you out of the detail and shows sequences, gaps, anomalies and correlations: what came first, what was a reaction, and when nothing was recorded at all.')),
      method(tr('How to do it'), [
        tr('List every key event with its date (and time when it matters), source and your confidence in it.'),
        tr('Look at the order: does the sequence fit the leading hypothesis? Is anything out of place?'),
        tr('Look at the gaps. Long quiet periods are flagged automatically; ask what happened there.'),
        tr('Turn key events into evidence for the ACH matrix.'),
      ]));
    const sorted = S.timelineSorted(state.timeline);
    const rows = sorted.map((e) => h('tr', {},
      h('td', {}, field(e, 'date', { type: 'date', label: tr('Date') })),
      h('td', {}, h('input', { type: 'time', value: e.time || '', 'aria-label': tr('Time'), oninput: (ev) => { e.time = ev.target.value; save(); } })),
      h('td', {}, field(e, 'text', { multi: true, placeholder: tr('What happened') })),
      h('td', {}, field(e, 'source', { placeholder: tr('Source') })),
      h('td', {}, choice(e, 'confidence', levels(), { blank: '…', label: tr('Confidence') })),
      h('td', {}, state.evidence.some((x) => x.timelineId === e.id) ? badge('evidence', 'good')
        : h('button', {
          type: 'button', class: 'small', title: tr('Add this event to the evidence list for ACH'),
          onclick: () => {
            const ev = newEvidence(e.text);
            Object.assign(ev, { source: e.source, date: e.date, credibility: e.confidence || 'M', timelineId: e.id, type: 'Telemetry / logs' });
            state.evidence.push(ev); save(); rerender();
          },
        }, tr('→ Evidence'))),
      h('td', {}, removeBtn(() => { state.timeline = state.timeline.filter((x) => x !== e); save(); rerender(); }, 'event'))));
    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, [tr('Date'), tr('Time'), tr('Event'), tr('Source'), tr('Confidence'), '', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 7, class: 'muted' }, tr('No events yet.')))))),
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'primary', onclick: () => { state.timeline.push({ id: S.uid('t'), date: '', time: '', text: '', source: '', confidence: '' }); save(); rerender(); } }, tr('+ Add event')),
      h('button', { type: 'button', onclick: rerender }, tr('Re-sort'))));

    if (sorted.length) {
      const gaps = S.timelineGaps(state.timeline);
      const gapAfter = new Map(gaps.map((g) => [g.after.id, g]));
      const items = [];
      for (const e of sorted) {
        items.push(h('li', {},
          h('div', { class: 'when' }, `${e.date || tr('undated')}${e.time ? ` ${e.time}` : ''}`),
          h('div', {}, e.text || h('em', { class: 'muted' }, tr('(no description)'))),
          h('div', { class: 'small muted' }, [e.source, e.confidence ? tr`${S.LEVELS[e.confidence]} confidence` : ''].filter(Boolean).join(' · '))));
        const g = gapAfter.get(e.id);
        if (g) items.push(h('li', { class: 'gap' }, tr`⚠ ${g.label} with no recorded events. What happened here?`));
      }
      wrap.append(h('div', { class: 'card accent' }, h('h2', {}, tr('Timeline')), h('ul', { class: 'timeline' }, items),
        sorted.some((e) => !S.eventTime(e)) ? h('p', { class: 'small muted' }, tr('Undated events are listed last. Give them a date, even an approximate one.')) : null));
    }
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Decision support
  // -------------------------------------------------------------------------------------------
  function numField(obj, key, label) {
    return h('input', {
      type: 'number', class: 'num-in', value: obj[key] ?? '', 'aria-label': label, min: 0, step: 1,
      oninput: (ev) => { obj[key] = ev.target.value === '' ? '' : Number(ev.target.value); save(); },
      onchange: rerender,
    });
  }

  function linesField(obj, key, label, placeholder) {
    return labelled(label, field(obj, key, { multi: true, rows: 4, placeholder: placeholder || tr('One item per line') }));
  }

  function renderDecision() {
    const d = state.decision;
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Decision support')),
      h('p', { class: 'lede' }, tr('For the customer\'s side of the question: whether to attribute publicly, what to remediate first, whether to warn partners now. These techniques make the trade-offs explicit. The numbers inform the decision; they do not make it.')));

    // Force Field Analysis
    const ff = d.forceField;
    const ffs = S.forceFieldSummary(ff);
    const side = (s, title) => h('div', {},
      h('h3', {}, `${title} (${s === 'for' ? ffs.forTotal : ffs.againstTotal})`),
      ff.factors.map((f) => (f.side === s ? h('div', { class: 'ff-row' },
        field(f, 'text', { placeholder: tr('Factor or argument'), label: tr`${title} factor` }),
        choice(f, 'strength', scale5, { number: true, label: tr('Strength 1-5'), title: tr('Strength: 1 weakest, 5 strongest') }),
        removeBtn(() => { ff.factors = ff.factors.filter((x) => x !== f); save(); rerender(); }, 'factor')) : null)),
      h('button', { type: 'button', class: 'small', onclick: () => { ff.factors.push({ id: S.uid('f'), side: s, text: '', strength: 3 }); save(); rerender(); } }, '+ Factor'));
    const maxFF = Math.max(ffs.forTotal, ffs.againstTotal, 1);
    wrap.append(h('div', { class: 'card accent' }, h('h2', {}, tr('Force Field Analysis')),
      h('p', { class: 'small muted' }, tr('List the forces for and against an outcome and rate each from 1 (weak) to 5 (strong). This keeps you from looking at only one side.')),
      labelled(tr('Question or proposed change'), field(ff, 'question', { placeholder: tr('e.g. Should we publicly attribute the incident now?') })),
      h('div', { class: 'ff' }, side('for', tr('For')), side('against', tr('Against'))),
      ffs.forCount + ffs.againstCount ? h('div', { class: 'bars' }, bar(tr('For'), ffs.forTotal, maxFF), bar(tr('Against'), ffs.againstTotal, maxFF, 'bad')) : null,
      notes(ffs.notes.map((t) => ({ text: t, cls: 'warn' })))));

    // SWOT
    const sw = d.swot;
    wrap.append(h('div', { class: 'card sand' }, h('h2', {}, 'SWOT'),
      h('p', { class: 'small muted' }, tr('Strengths, weaknesses, opportunities and threats for an objective, then a strategy for each.')),
      labelled(tr('Objective'), field(sw, 'objective', { placeholder: tr('What are we trying to achieve?') })),
      h('div', { class: 'swot' },
        linesField(sw, 'strengths', tr('Strengths')), linesField(sw, 'weaknesses', tr('Weaknesses')),
        linesField(sw, 'opportunities', tr('Opportunities')), linesField(sw, 'threats', tr('Threats'))),
      h('h3', {}, tr('Strategies')),
      h('div', { class: 'swot' },
        linesField(sw, 'useS', tr('How can we use each strength?')), linesField(sw, 'improveW', tr('How can we improve each weakness?')),
        linesField(sw, 'exploitO', tr('How can we exploit each opportunity?')), linesField(sw, 'mitigateT', tr('How can we mitigate each threat?')))));

    // Pros-Cons-Faults-and-Fixes
    const pc = d.pcff;
    const pcs = S.pcffSummary(pc);
    const pcList = (list, key, title, extra, extraLabel) => h('div', {},
      h('h3', {}, title),
      list.map((x) => h('div', { class: 'ff-row' },
        field(x, 'text', { multi: true, placeholder: title.slice(0, -1), label: title }),
        field(x, extra, { multi: true, placeholder: extraLabel, label: extraLabel }),
        removeBtn(() => { pc[key] = pc[key].filter((y) => y !== x); save(); rerender(); }, title.toLowerCase()))),
      h('button', { type: 'button', class: 'small', onclick: () => { pc[key].push({ id: S.uid(key[0]), text: '', [extra]: '' }); save(); rerender(); } }, `+ ${title.slice(0, -1)}`));
    wrap.append(h('div', { class: 'card lav' }, h('h2', {}, tr('Pros-Cons-Faults-and-Fixes')),
      h('p', { class: 'small muted' }, tr('A quick way to troubleshoot a decision under time pressure: list the pros and cons, then fault every pro (why might it not work?) and fix every con (what would neutralise it?).')),
      labelled(tr('Proposed action'), field(pc, 'action', { placeholder: tr('e.g. Warn sector partners now') })),
      h('div', { class: 'ff' }, pcList(pc.pros, 'pros', tr('Pros'), 'fault', tr('Fault: why might it not hold?')), pcList(pc.cons, 'cons', tr('Cons'), 'fix', tr('Fix: how to neutralise it?'))),
      pcs.pros + pcs.cons ? notes([
        pcs.unfaultedPros.length ? { cls: 'warn', text: tr`${pcs.unfaultedPros.length} pro(s) have not been faulted yet.` } : null,
        pcs.unfixedCons.length ? { cls: 'warn', text: tr`${pcs.unfixedCons.length} con(s) have no fix. Those are the real risks of the decision.` } : null,
      ].filter(Boolean)) : null));

    // Decision Matrix
    const m = d.matrix;
    const res = S.decisionMatrixScores(m);
    const best = res.ranked[0]?.total;
    wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Decision Matrix')),
      h('p', { class: 'small muted' }, tr('Weigh the options against criteria. Divide 100 points of weight across the criteria, then for each criterion divide 10 points across the options by how well they meet it. Score = weight × points.')),
      labelled(tr('Decision'), field(m, 'question', { placeholder: tr('e.g. Which remediation should we do first?') })),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, tr('Criterion')), h('th', { class: 'num' }, tr('Weight')),
          m.options.map((o) => h('th', {}, h('div', { class: 'toolbar' }, field(o, 'text', { placeholder: tr('Option'), label: tr('Option') }),
            removeBtn(() => { m.options = m.options.filter((x) => x !== o); for (const r of Object.values(m.values)) delete r[o.id]; save(); rerender(); }, 'option')))),
          h('th', { class: 'num' }, tr('Points')), h('th', {}, ''))),
        h('tbody', {},
          m.criteria.map((c) => {
            m.values[c.id] = m.values[c.id] || {};
            const rowSum = m.options.reduce((n, o) => n + (Number(m.values[c.id][o.id]) || 0), 0);
            return h('tr', {},
              h('td', {}, field(c, 'text', { placeholder: tr('Criterion'), label: tr('Criterion') })),
              h('td', { class: 'num' }, numField(c, 'weight', tr('Weight'))),
              m.options.map((o) => h('td', { class: 'num' }, numField(m.values[c.id], o.id, tr`Points for ${o.text}`))),
              h('td', { class: 'num mono' }, rowSum === 10 ? `${rowSum}` : h('span', { class: 'badge warn' }, `${rowSum}/10`)),
              h('td', {}, removeBtn(() => { m.criteria = m.criteria.filter((x) => x !== c); delete m.values[c.id]; save(); rerender(); }, 'criterion')));
          }),
          m.criteria.length && m.options.length ? h('tr', { class: 'score' },
            h('td', {}, h('strong', {}, tr('Total'))), h('td', { class: 'num mono' }, res.weightSum === 100 ? '100' : h('span', { class: 'badge warn' }, `${res.weightSum}/100`)),
            m.options.map((o) => h('td', { class: 'num mono' }, res.totals[o.id] === best && best > 0 ? h('strong', {}, String(res.totals[o.id])) : String(res.totals[o.id]))),
            h('td', {}), h('td', {})) : null))),
      h('div', { class: 'toolbar' },
        h('button', { type: 'button', class: 'small', onclick: () => { m.criteria.push({ id: S.uid('k'), text: '', weight: 0 }); save(); rerender(); } }, tr('+ Criterion')),
        h('button', { type: 'button', class: 'small', onclick: () => { m.options.push({ id: S.uid('o'), text: '' }); save(); rerender(); } }, tr('+ Option'))),
      notes(res.warnings.map((t) => ({ text: t, cls: 'warn' }))),
      res.ranked.length && best > 0 ? h('div', { class: 'bars' }, res.ranked.map((r, i) => bar(r.text || tr('(unnamed option)'), r.total, best, i ? 'sand' : '', String(r.total)))) : null));
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Key judgments (ICD 203 estimative language)
  // -------------------------------------------------------------------------------------------
  function renderJudgments() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Key judgments')),
      h('p', { class: 'lede' }, tr('State each judgment in estimative language so readers know both how likely you think it is and how much you trust the basis for that. Likelihood and confidence are different things: "likely, with low confidence" is a valid and useful statement.')));
    wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Expressions of likelihood (ICD 203)')),
      h('div', { class: 'scale' }, S.ICD203.map((b) => h('div', {}, h('strong', {}, b.term), b.range, h('div', { class: 'small muted' }, b.alt)))),
      h('p', { class: 'small muted' }, tr('Use one column of terms consistently. Confidence (low, moderate, high) reflects the quality of the sources, the evidence and the reasoning. A high-confidence judgment can still be wrong.'))));

    state.judgments.forEach((j, i) => {
      const issues = S.judgmentChecks(j);
      const band = S.ICD203.findIndex((b) => b.key === j.likelihood);
      wrap.append(h('div', { class: 'card accent' },
        h('div', { class: 'section-head' }, h('h2', {}, tr`Judgment ${i + 1}`), removeBtn(() => { state.judgments.splice(i, 1); save(); rerender(); }, 'judgment')),
        labelled(tr('Judgment'), field(j, 'text', { multi: true, placeholder: tr('e.g. The intrusion was carried out by the group that claimed it.') })),
        h('div', { class: 'grid two' },
          labelled(tr('Likelihood'), choice(j, 'likelihood', S.ICD203.map((b) => [b.key, `${b.term} (${b.range})`]), { blank: tr('Choose…') })),
          labelled(tr('Confidence'), choice(j, 'confidence', S.CONFIDENCE, { blank: tr('Choose…') }))),
        band >= 0 ? h('div', { class: 'scale', 'aria-hidden': 'true' }, S.ICD203.map((b, k) => h('div', { class: k === band ? 'on' : '' }, b.range))) : null,
        labelled(tr('Basis'), field(j, 'basis', { multi: true, placeholder: tr('The key evidence and reasoning; link to the ACH result or key assumptions.') })),
        j.text ? h('div', { class: 'judgment-preview' }, S.judgmentSentence(j)) : null,
        notes(issues.map((t) => ({ text: t, cls: 'warn' })))));
    });
    const sum = state.hypotheses.length && state.evidence.length ? S.achSummary(state.hypotheses, state.evidence, state.ratings) : null;
    const lead = sum && sum.leaders.length === 1 ? state.hypotheses.find((x) => x.id === sum.leaders[0]) : null;
    wrap.append(h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'primary', onclick: () => { state.judgments.push({ id: S.uid('j'), text: '', likelihood: '', confidence: '', basis: '' }); save(); rerender(); } }, tr('+ Add judgment')),
      lead ? h('button', {
        type: 'button',
        onclick: () => {
          const conf = Object.keys(S.CONFIDENCE).find((key) => S.CONFIDENCE[key] === S.analyticConfidence(state).level);
          state.judgments.push({ id: S.uid('j'), text: lead.text, likelihood: '', confidence: S.CONFIDENCE[conf] ? conf : '', basis: tr('Least inconsistent hypothesis in the ACH matrix.') });
          save(); rerender();
        },
      }, tr('Start from the leading ACH hypothesis')) : null));
    return wrap;
  }

  function renderUncertainties() {
    const wrap = h('div', {});
    wrap.append(h('h1', {}, tr('Key uncertainties')),
      h('p', { class: 'lede' }, tr('Everything the other techniques found that we do not know, with a collection requirement for each: unsupported assumptions, critical uncertainties among the drivers, evidence the ACH conclusion depends on, and expected-but-missing evidence.')));
    const ku = S.keyUncertainties(state).filter((k) => k.origin !== tr('Intelligence gap'));
    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, [tr('Priority'), tr('Uncertainty'), tr('Found by'), tr('Collection requirement')].map((t) => h('th', {}, t)))),
      h('tbody', {}, ku.length ? ku.map((k) => h('tr', {},
        h('td', {}, badge(S.LEVELS[k.impact], k.impact === 'H' ? 'bad' : k.impact === 'M' ? 'warn' : '')),
        h('td', {}, k.text), h('td', { class: 'small muted' }, k.origin), h('td', {}, k.requirement)))
        : h('tr', {}, h('td', { colspan: 4, class: 'muted' }, tr('Nothing yet. Rate assumptions, drivers and the ACH matrix first.')))))));

    wrap.append(h('h2', {}, tr('Other intelligence gaps')));
    const rows = state.gaps.map((g, i) => h('tr', {},
      h('td', {}, choice(g, 'impact', levels(), { label: tr('Priority') })),
      h('td', {}, field(g, 'text', { multi: true, placeholder: tr('What we do not know') })),
      h('td', {}, field(g, 'requirement', { multi: true, placeholder: tr('How to find out') })),
      h('td', {}, removeBtn(() => { state.gaps.splice(i, 1); save(); rerender(); }, 'gap'))));
    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, [tr('Priority'), tr('Gap'), tr('Collection requirement'), ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 4, class: 'muted' }, tr('No manual gaps.')))))),
    h('div', { class: 'toolbar' }, h('button', { type: 'button', class: 'primary', onclick: () => { state.gaps.push({ id: S.uid('g'), text: '', impact: 'M', requirement: '' }); save(); rerender(); } }, tr('+ Add gap'))));
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Report
  // -------------------------------------------------------------------------------------------
  let reportTab = 'report';
  function renderReport() {
    const md = S.buildReport(state, { richPreview: reportTab === 'report' });
    const status = h('span', { class: 'small muted', 'aria-live': 'polite' });
    const wrap = h('div', {});
    const tabs = [['report', tr('Report')], ['markdown', 'Markdown']];
    const tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': tr('Report view') },
      ...tabs.map(([id, label]) => h('button', {
        type: 'button', role: 'tab', id: `rtab-${id}`, 'aria-selected': String(reportTab === id), 'aria-controls': 'report-panel',
        onclick: () => { reportTab = id; rerender(); },
      }, label)));
    let toolbar;
    let body;
    if (reportTab === 'markdown') {
      toolbar = h('div', { class: 'toolbar' },
        h('button', { type: 'button', class: 'primary', onclick: () => download(`${slug(state.meta.title)}.md`, md, 'text/markdown') }, tr('Download Markdown')),
        h('button', {
          type: 'button',
          onclick: async () => {
            try { await navigator.clipboard.writeText(md); status.textContent = tr('Copied.'); } catch { status.textContent = tr('Copy failed; select the text and copy it manually.'); }
          },
        }, tr('Copy Markdown')),
        status);
      body = h('pre', { class: 'report' }, md);
    } else {
      toolbar = h('div', { class: 'toolbar' },
        h('button', { type: 'button', class: 'primary', onclick: () => window.print() }, tr('Print or save as PDF')),
        h('button', { type: 'button', onclick: exportProject }, tr('Save project (JSON)')));
      const selected = S.scenarioOverview(state);
      body = h('article', { class: 'doc' }, ...window.MDView.toDom(md, h, (block) => {
        if (selected.length && block.type === 'table' && block.head.length === S.OVERVIEW_COLUMNS.length &&
            block.head.every((v, i) => v === S.OVERVIEW_COLUMNS[i])) return scenarioChart(selected);
        return null;
      }));
    }
    wrap.append(h('h1', {}, tr('Report')),
      h('p', { class: 'lede' }, tr('A write-up of every technique, for a ticket, wiki, TIP note or finished intelligence product. Check the wording before you send it: the scores support your judgment, they do not replace it.')),
      tabBar, toolbar,
      h('div', { id: 'report-panel', role: 'tabpanel', 'aria-labelledby': `rtab-${reportTab}` }, body));
    return wrap;
  }

  // -------------------------------------------------------------------------------------------
  // Top bar actions
  // -------------------------------------------------------------------------------------------
  function exportProject() {
    download(`${slug(state.meta.title)}.sat.json`, `${JSON.stringify(state, null, 2)}\n`, 'application/json');
  }

  $('#btn-export').addEventListener('click', exportProject);
  $('#btn-new').addEventListener('click', () => {
    if (isEmpty() || window.confirm(tr('Start a new, empty project? Save the current one first if you want to keep it.'))) replaceState(S.emptyState());
  });
  $('#btn-example').addEventListener('click', () => {
    if (isEmpty() || window.confirm(tr('Replace the current project with the worked example?'))) replaceState(window.EXAMPLE);
  });
  $('#btn-import').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT) { window.alert(tr('That file is too large for a project file.')); return; }
    try {
      const data = JSON.parse(await file.text());
      if (!S.isProjectFile(data)) throw new Error('not a project');
      if (isEmpty() || window.confirm(tr('Replace the current project with this file? Save the current one first if you want to keep it.'))) replaceState(data);
    } catch (err) {
      window.alert(tr`Could not open ${file.name}: it is not a Systematic Analyst Tool project file.`);
    }
  });

  $('#btn-restore').addEventListener('click', () => {
    try { replaceState(JSON.parse(previous)); } catch { window.alert(tr('Could not read the saved project')); }
  });

  window.addEventListener('storage', (ev) => {
    if (ev.key === STORE_KEY) { state = loadStored(); renderNav(); rerender(); }
  });

  // Theme toggle: an explicit choice is remembered; without one the system setting applies.
  const THEME_KEY = 'sat:theme';
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const effectiveTheme = () => document.documentElement.dataset.theme || (darkQuery.matches ? 'dark' : 'light');
  const ICONS = {
    sun: 'M12 4V2M12 22v-2M4.9 4.9 3.5 3.5M20.5 20.5l-1.4-1.4M4 12H2M22 12h-2M4.9 19.1l-1.4 1.4M20.5 3.5l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
    moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
  };
  function paintThemeButton() {
    const dark = effectiveTheme() === 'dark';
    const btn = $('#btn-theme');
    const label = dark ? tr('Switch to light mode') : tr('Switch to dark mode');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.replaceChildren(h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: dark ? ICONS.sun : ICONS.moon })));
  }
  $('#btn-theme').addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch (err) { /* storage blocked: the choice lasts for this page */ }
    paintThemeButton();
  });
  darkQuery.addEventListener('change', paintThemeButton);
  function paintLanguage() {
    document.documentElement.lang = lang.value;
    lang.setAttribute('aria-label', tr('Language'));
    $('#nav').setAttribute('aria-label', tr('Techniques'));
    for (const [id, label] of Object.entries({ new: 'New', example: 'Load example', import: 'Open…', restore: 'Restore previous', export: 'Save project' })) {
      $('#btn-' + id).textContent = tr(label);
    }
    // Every project page of one github.io account shares an origin, and so its storage.
    const warning = $('#shared-warning');
    warning.hidden = !location.hostname.endsWith('.github.io');
    warning.textContent = tr('Demo on a shared address: other pages on this github.io account can read what you enter here. Use a local copy for anything that is not TLP:CLEAR.');
    paintRestoreButton();
    paintThemeButton();
  }
  lang.addEventListener('change', () => {
    S = window.SAT.forLanguage(lang.value);
    graph = window.SATGraph.create(S);
    SECTIONS = sectionsForLanguage();
    try { localStorage.setItem('sat:language', lang.value); } catch { /* session only */ }
    paintLanguage();
    if ($('#save-state').textContent) $('#save-state').textContent = tr(saveMessage);
    rerender();
  });
  paintLanguage();

  try { if (localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_STORE_KEY)) showSave(saveMessage); } catch { /* storage disabled */ }
  rerender();
}());
