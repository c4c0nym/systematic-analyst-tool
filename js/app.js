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

  const ui = { achRows: 'entry', achCols: 'entry', indSort: false, mhgAll: false, matrixBackground: 'white', tab: {}, circle: 'who' };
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
    const replacement = S.normalize(JSON.parse(JSON.stringify(next))); // a copy, so edits never reach the worked example
    ui.tab = {};
    hideUndo();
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

  /** The address holds the technique and, where it has tabs, the open one: #ach/matrix */
  function route() {
    return location.hash.slice(1).split('/').map((part) => { try { return decodeURIComponent(part); } catch { return ''; } });
  }

  function current() {
    const [id] = route();
    return Object.hasOwn(byId, id) ? id : 'overview';
  }

  const pathOf = (...parts) => parts.map(encodeURIComponent).join('/');

  function go(path) {
    if (location.hash.slice(1) === path) { rerender(); settle(); } else location.hash = path;
  }

  /** The tab in the address, else the one last open here, else the one that fits the state of the work. */
  function openTab(key, ids, fallback, depth = 1) {
    const asked = route()[depth];
    if (ids.includes(asked)) ui.tab[key] = asked;
    else if (!ids.includes(ui.tab[key])) ui.tab[key] = fallback; // stays open while you work, even when the next step comes within reach
    return ui.tab[key];
  }

  /** tabs: [{ id, label, count, step }]. A step shows its number, so the order of work is clear. */
  function tabBar(label, base, tabs, active, cls) {
    const move = (ev) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
      if (!step) return;
      ev.preventDefault();
      const i = tabs.findIndex((t) => t.id === active);
      go(pathOf(...base, tabs[(i + step + tabs.length) % tabs.length].id));
    };
    return h('div', { class: `tabs ${cls || ''}`, role: 'tablist', 'aria-label': label, onkeydown: move }, tabs.map((t) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(t.id === active), 'aria-controls': 'tab-panel', tabindex: t.id === active ? 0 : -1,
      title: t.title, onclick: () => go(pathOf(...base, t.id)),
    }, t.step ? h('span', { class: 'step', 'aria-hidden': 'true' }, t.step) : null, h('span', {}, t.label), t.count ? h('span', { class: 'count' }, t.count) : null)));
  }

  function tabPanel(...kids) {
    return h('div', { id: 'tab-panel', role: 'tabpanel' }, kids);
  }

  /** The way to the next step, at the end of a tab. */
  function nextStep(label, ...path) {
    return h('div', { class: 'toolbar next-step' }, h('button', { type: 'button', class: 'primary', onclick: () => go(pathOf(...path)) }, label));
  }

  // Removing something is done at once, and can be undone for a while.
  let undoTimer = null;
  function hideUndo() {
    clearTimeout(undoTimer);
    $('#undo').hidden = true;
    $('#undo').replaceChildren();
  }
  function offerUndo(message, restore) {
    hideUndo();
    const box = $('#undo');
    box.append(h('span', {}, message),
      h('button', { type: 'button', class: 'primary small', onclick: () => { hideUndo(); restore(); save(); rerender(); } }, tr('Undo')),
      h('button', { type: 'button', class: 'ghost small', title: tr('Close'), 'aria-label': tr('Close'), onclick: hideUndo }, '✕'));
    box.hidden = false;
    undoTimer = setTimeout(hideUndo, 20000);
  }

  /** Remove an item from a list of the project; before() may take related data with it and return how to put it back. */
  function removeItem(key, item, message, related) {
    const at = state[key].indexOf(item);
    if (at < 0) return;
    state[key].splice(at, 1);
    const putBack = related ? related() : null;
    save();
    rerender();
    offerUndo(message, () => {
      state[key].splice(Math.min(at, state[key].length), 0, item);
      if (putBack) putBack();
    });
  }

  function removeEvidence(e) {
    removeItem('evidence', e, tr`Removed ${eLabel(state.evidence.indexOf(e))}: ${S.truncate(e.text, 60) || tr('(no text)')}`, () => {
      const row = state.ratings[e.id];
      delete state.ratings[e.id];
      return () => { if (row) state.ratings[e.id] = row; };
    });
  }

  function removeHypothesis(x) {
    removeItem('hypotheses', x, tr`Removed ${hLabel(state.hypotheses.indexOf(x))}: ${S.truncate(x.text, 60) || tr('(no text)')}`, () => {
      const column = Object.entries(state.ratings).filter(([, row]) => row[x.id]).map(([id, row]) => [id, row[x.id]]);
      for (const row of Object.values(state.ratings)) delete row[x.id];
      return () => { for (const [id, value] of column) (state.ratings[id] = state.ratings[id] || {})[x.id] = value; };
    });
  }

  /** Enter adds; a pasted list becomes one item per line. */
  function quickAdd(id, placeholder, add) {
    const input = h('textarea', { id, rows: 1, placeholder, 'aria-label': placeholder });
    const submit = () => {
      const lines = input.value.split(/\r?\n/).map((t) => t.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean);
      if (!lines.length) return;
      lines.forEach(add);
      save();
      rerender();
      $(`#${id}`)?.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); submit(); }
    });
    return h('div', { class: 'quick-add' }, input, h('button', { type: 'button', class: 'primary', onclick: submit }, tr('Add')),
      h('small', { class: 'muted' }, tr('Enter adds it. Paste a list to add one item per line.')));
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

  let afterRender = null; // a field to go to on the page that is about to open
  function rerender() {
    const main = $('#main');
    const y = window.scrollY;
    // Building the page again would drop the focus: give it back to the same control, so the keyboard keeps working.
    const had = main.contains(document.activeElement) ? document.activeElement : null;
    const label = had && had.getAttribute('aria-label');
    const index = label ? Array.from(main.querySelectorAll(had.tagName)).indexOf(had) : -1;
    const section = byId[current()];
    main.replaceChildren(section.render());
    renderNav();
    updateTopbar();
    window.scrollTo(0, y);
    const same = index >= 0 ? main.querySelectorAll(had.tagName)[index] : null;
    if (same && same.getAttribute('aria-label') === label) same.focus({ preventScroll: true });
  }

  /** Go to the field a click asked for. True when there was one. */
  function settle() {
    const run = afterRender;
    afterRender = null;
    if (run) run();
    return Boolean(run);
  }

  let shown = current();
  window.addEventListener('hashchange', () => {
    const sameSection = shown === current();
    shown = current();
    rerender();
    if (settle()) return;
    const bars = document.querySelectorAll('#main [role="tablist"]');
    if (!sameSection || !bars.length) {
      window.scrollTo(0, 0);
      $('#main').focus({ preventScroll: true });
      return;
    }
    // Another tab of the same technique: keep the tabs in view and the focus on the open one.
    const bar = route().length > 2 && bars.length > 1 ? bars[1] : bars[0];
    const top = bars[0].getBoundingClientRect().top - 70;
    if (top < 0) window.scrollBy(0, top);
    bar.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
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
      h('td', { class: 'mono with-x' }, eLabel(i), removeBtn(() => removeEvidence(e), 'evidence')),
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
      h('td', { class: 'num mono' }, String(S.evidenceWeight(e)))));

    wrap.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['#', tr('Evidence'), tr('Source'), 'Type', tr('Date'), tr('Admiralty grade'), tr('Credibility'), tr('Relevance'), tr('Corrob.'), tr('ACH weight')].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 10, class: 'muted' }, tr('No evidence yet.')))))));
    wrap.append(h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'primary', onclick: () => { state.evidence.push(newEvidence()); save(); rerender(); } }, tr('+ Add evidence')),
      h('span', { class: 'small muted' }, tr('ACH weight = credibility × relevance (High 1.5, Medium 1, Low 0.5).'))));

    const issues = S.qualityChecks(state.evidence, state.ratings, state.hypotheses);
    wrap.append(h('div', { class: 'card' }, h('h2', {}, tr('Checks')),
      issues.length ? notes(issues.map((x) => ({ text: x.text, cls: x.level === 'warn' ? 'warn' : '' })))
        : h('p', { class: 'muted' }, state.evidence.length ? tr('No problems found. The diagnostic checks use the ACH ratings, so rate the matrix first.') : tr('Add evidence to run the checks.'))));
    return wrap;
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

    const ready = hyps.length > 0 && ev.length > 0;
    const tabs = [
      { id: 'hypotheses', step: 1, label: tr('Generate hypotheses'), count: hyps.length },
      { id: 'evidence', step: 2, label: tr('List evidence'), count: ev.length },
      { id: 'matrix', step: 3, label: 'Matrix' },
    ];
    const tab = openTab('ach', tabs.map((t) => t.id), hyps.length < 2 ? 'hypotheses' : ev.length ? 'matrix' : 'evidence');
    const panel = { hypotheses: achHypotheses, evidence: achEvidence, matrix: ready ? achMatrix : achNotReady }[tab];
    wrap.append(tabBar(tr('Steps of the ACH'), ['ach'], tabs, tab), tabPanel(panel()));
    return wrap;
  }

  /** Step 1: the list of hypotheses, and the generator to find more. */
  function achHypotheses() {
    const hyps = state.hypotheses;
    const hypRows = hyps.map((x, i) => h('tr', {},
      h('td', { class: 'mono' }, hLabel(i)),
      h('td', {}, field(x, 'text', { multi: true, placeholder: tr('Hypothesis') })),
      h('td', { class: 'num' }, h('input', {
        type: 'checkbox', checked: x.deception, 'aria-label': tr('Deception or false-flag hypothesis'),
        onchange: (evt) => { x.deception = evt.target.checked; save(); rerender(); },
      })),
      h('td', {}, field(x, 'missing', { multi: true, placeholder: tr('Evidence we would expect if this were true, but have not seen') })),
      h('td', {}, removeBtn(() => removeHypothesis(x), 'hypothesis'))));
    return [
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['#', tr('Hypothesis'), tr('Deception?'), tr('Expected but not seen'), ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, hypRows.length ? hypRows : h('tr', {}, h('td', { colspan: 5, class: 'muted' }, tr('No hypotheses yet.')))))),
      quickAdd('add-hypothesis', tr('Add a hypothesis'), newHypothesis),
      hyps.length ? notes(S.achWarnings(hyps, [], {}).map((t) => ({ text: t, cls: 'warn' }))) : null,
      renderMHG(),
      nextStep(tr('Next: list the evidence →'), 'ach', 'evidence')];
  }

  /** Step 2: a short version of the evidence list. Sources are graded under Quality of Information. */
  function achEvidence() {
    const rows = state.evidence.map((e, i) => h('tr', {},
      h('td', { class: 'mono' }, eLabel(i)),
      h('td', {}, field(e, 'text', { multi: true, placeholder: tr('What was observed or reported') }),
        e.source ? h('small', { class: 'muted' }, tr`Source: ${e.source}`) : null),
      h('td', {}, choice(e, 'credibility', levels(), { label: tr('Credibility') })),
      h('td', {}, choice(e, 'relevance', levels(), { label: tr('Relevance') })),
      h('td', { class: 'num mono' }, String(S.evidenceWeight(e))),
      h('td', {}, removeBtn(() => removeEvidence(e), 'evidence'))));
    return [
      h('p', { class: 'muted' }, tr('Everything that bears on the question, also what is missing. The same list is used under Quality of Information, where you grade the sources. ✕ removes an item together with its ratings.')),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['#', tr('Evidence'), tr('Credibility'), tr('Relevance'), tr('ACH weight'), ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 6, class: 'muted' }, tr('No evidence yet.')))))),
      quickAdd('add-evidence', tr('Add an item of evidence'), (text) => state.evidence.push(newEvidence(text))),
      h('div', { class: 'toolbar next-step' },
        h('button', { type: 'button', class: 'primary', onclick: () => go('ach/matrix') }, tr('Next: rate the matrix →')),
        h('button', { type: 'button', onclick: () => go('evidence') }, tr('Grade the sources (Quality of Information)')))];
  }

  function achNotReady() {
    const noHyps = !state.hypotheses.length;
    return h('div', { class: 'empty' },
      h('p', {}, noHyps ? tr('Add hypotheses to build the matrix.') : tr('Add evidence (here or under Quality of Information) to build the matrix.')),
      h('button', { type: 'button', class: 'primary', onclick: () => go(noHyps ? 'ach/hypotheses' : 'ach/evidence') },
        noHyps ? tr('Generate hypotheses') : tr('List evidence')));
  }

  /** Step 3: rate, then read the conclusions below the matrix. */
  function achMatrix() {
    const hyps = state.hypotheses;
    const ev = state.evidence;
    const warnings = S.achWarnings(hyps, ev, state.ratings);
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
        h('td', { class: 'ev' }, removeBtn(() => removeEvidence(e), 'evidence'), h('span', { class: 'mono small' }, `${eLabel(i)} `), e.text || h('em', { class: 'muted' }, tr('(no text)')),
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

    const matrix = [notes(warnings.map((t) => ({ text: t, cls: 'warn' }))),
      h('div', { class: 'toolbar' },
        h('span', { class: 'small muted' }, tr('Rows:')),
        h('button', { type: 'button', class: ui.achRows === 'entry' ? 'primary small' : 'small', onclick: () => { ui.achRows = 'entry'; rerender(); } }, tr('as entered')),
        h('button', { type: 'button', class: ui.achRows === 'diag' ? 'primary small' : 'small', onclick: () => { ui.achRows = 'diag'; rerender(); } }, tr('most diagnostic first')),
        h('span', { class: 'small muted' }, tr(' Columns:')),
        h('button', { type: 'button', class: ui.achCols === 'entry' ? 'primary small' : 'small', onclick: () => { ui.achCols = 'entry'; rerender(); } }, tr('as entered')),
        h('button', { type: 'button', class: ui.achCols === 'rank' ? 'primary small' : 'small', onclick: () => { ui.achCols = 'rank'; rerender(); } }, tr('most likely first'))),
      h('div', { class: 'table-wrap' }, h('table', { class: 'ach' }, h('thead', {}, head), h('tbody', {}, scoreRow, body))),
      h('p', { class: 'small muted' }, tr('CC very consistent · C consistent · N neutral · NA not applicable · I inconsistent (1 × weight) · II very inconsistent (2 × weight). Diagnostic = spread between the most and least consistent rating in the row.'))];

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
    return [matrix, h('h2', {}, tr('Tentative conclusions')), results];
  }

  function newHypothesis(text) {
    if (!hasHypothesis(text)) state.hypotheses.push({ id: S.uid('h'), text: text.trim(), deception: false, missing: '' });
  }

  function hasHypothesis(text) {
    const t = text.trim().toLowerCase();
    return state.hypotheses.some((x) => x.text.trim().toLowerCase() === t);
  }

  function addHypothesis(text) {
    if (!text.trim() || hasHypothesis(text)) return;
    newHypothesis(text);
    save();
    rerender();
  }

  /** Multiple Hypotheses Generator: permutations of the lead hypothesis's who/what/how/... */
  function renderMHG() {
    const mhg = state.mhg;
    const gen = S.mhgPermutations(mhg);
    const used = S.MHG_COMPONENTS.some((c) => mhg.components[c].lead || mhg.components[c].alts);
    const card = h('details', { class: 'card lav', open: used || !state.hypotheses.length ? true : null },
      h('summary', {}, h('strong', {}, tr('Find more: Multiple Hypotheses Generator')),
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

  const isCase = (key) => key.startsWith('custom:');
  /** The tab a scenario is edited in: its driver pair, or the added cases. */
  const scenarioTab = (key) => (isCase(key) ? 'cases' : key.split('|').slice(0, 2).join('|'));

  function editScenario(key) {
    afterRender = () => {
      const box = Array.from(document.querySelectorAll('.quad')).find((el) => el.dataset.key === key);
      if (!box) return;
      box.scrollIntoView({ block: 'center' });
      box.querySelector('input[type="text"]').focus({ preventScroll: true });
    };
    go(pathOf('scenarios', 'write', scenarioTab(key)));
  }

  function addCase(caseType) {
    const key = 'custom:' + S.uid('s');
    Object.assign(scenarioAt(key), { caseType, selected: true, position: S.defaultPosition(caseType) });
    save();
    editScenario(key);
  }

  const caseButtons = () => h('div', { class: 'toolbar' }, Object.entries(S.CASE_TYPES).map(([type, name]) =>
    h('button', { type: 'button', onclick: () => addCase(type) }, '+ ', name)));

  function renderScenarios() {
    const wrap = h('div', {});
    const matrices = S.scenarioMatrices(state.drivers, state.scenarioDrivers);
    const cases = Object.keys(state.scenarios).filter(isCase);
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

    const listNow = () => S.scenarioList(state.scenarios, state.drivers, state.scenarioDrivers);
    const start = listNow();
    const ids = ['drivers', 'write', 'compare'];
    const tab = openTab('scenarios', ids, start.some((s) => s.selected) ? 'compare' : matrices.length || cases.length ? 'write' : 'drivers');
    const pairs = [...matrices.map((m) => m.id), 'cases'];
    const pair = openTab('scenarios/write', pairs, matrices.length ? pairs[0] : 'cases', 2);

    // The counts follow while you type, without building the page again.
    const steps = h('div', {});
    const pairBar = h('div', {});
    let count = null;
    const refresh = () => {
      const list = listNow();
      steps.replaceChildren(tabBar(tr('Steps of the scenarios'), ['scenarios'], [
        { id: 'drivers', step: 1, label: tr('Choose drivers'), count: state.scenarioDrivers.length },
        { id: 'write', step: 2, label: tr('Write scenarios'), count: list.length },
        { id: 'compare', step: 3, label: tr('Compare and select'), count: list.filter((s) => s.selected).length },
      ], tab));
      if (tab === 'write') {
        const filled = (id) => list.filter((s) => scenarioTab(s.key) === id).length;
        const no = (d) => `D${state.drivers.indexOf(d) + 1}`;
        pairBar.replaceChildren(tabBar(tr('Driver pairs'), ['scenarios', 'write'], [
          ...matrices.map((m) => ({ id: m.id, label: `${no(m.x)} × ${no(m.y)}`, title: `${m.x.name} × ${m.y.name}`, count: `${filled(m.id)}/4` })),
          { id: 'cases', label: tr('Added cases'), count: filled('cases') },
        ], pair, 'pills'));
      }
      if (count !== null && count !== list.length) renderNav();
      count = list.length;
    };
    refresh();
    const panel = { drivers: () => scenarioDriversTab(matrices), write: () => [pairBar, scenarioWriteTab(matrices, cases, pair, pairs, refresh)], compare: () => scenarioCompareTab(start) }[tab];
    wrap.append(steps, tabPanel(panel()));
    return wrap;
  }

  /** Step 1: which drivers span the futures. */
  function scenarioDriversTab(matrices) {
    if (state.drivers.length < 2) {
      return [h('div', { class: 'empty' }, h('p', {}, tr('Add two key drivers to generate scenarios from a matrix, or add a best, worst or wildcard case without drivers.')),
        h('button', { type: 'button', class: 'primary', onclick: () => go('drivers') }, tr('Go to Key drivers'))), caseButtons()];
    }
    const sel = new Set(state.scenarioDrivers);
    const toggle = (id) => {
      if (sel.has(id)) state.scenarioDrivers = state.scenarioDrivers.filter((x) => x !== id);
      else state.scenarioDrivers.push(id);
      save(); rerender();
    };
    const n = state.scenarioDrivers.length;
    return [h('div', { class: 'card' }, h('h2', {}, tr('Drivers to combine')),
      h('div', { class: 'grid three' }, state.drivers.map((d, i) => {
        const cls = S.classifyDriver(d);
        return h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: sel.has(d.id), 'aria-label': `D${i + 1} ${d.name}`, onchange: () => toggle(d.id) }),
          h('span', {}, h('strong', {}, `D${i + 1} ${d.name || tr('(unnamed)')} `), cls === 'critical' ? badge(tr('critical'), 'bad') : null,
            h('span', { class: 'small muted ends' }, `${d.low || tr('low')} ↔ ${d.high || tr('high')}`)));
      })),
      h('div', { class: 'toolbar' },
        h('button', { type: 'button', onclick: () => { state.scenarioDrivers = S.suggestScenarioDrivers(state.drivers); save(); rerender(); } }, tr('Use suggested drivers')),
        h('span', { class: 'small muted' }, tr`${n} driver(s) → ${S.matrixCount(n)} matrices → ${S.matrixCount(n) * 4} possible scenarios.`),
        n > 5 ? badge(tr('That is a lot of matrices; 3 to 5 drivers is usually enough.'), 'warn') : null)),
    h('div', { class: 'toolbar next-step' },
      h('button', { type: 'button', class: 'primary', disabled: !matrices.length, onclick: () => go('scenarios/write') }, tr('Next: write the scenarios →')),
      matrices.length ? null : h('span', { class: 'small muted' }, tr('Select two or more drivers to generate the matrices.')))];
  }

  /** Step 2: one driver pair at a time, or the added cases. */
  function scenarioWriteTab(matrices, cases, pair, pairs, refresh) {
    const at = pairs.indexOf(pair);
    const last = at === pairs.length - 1 || (at === pairs.length - 2 && !cases.length);
    const next = last ? nextStep(tr('Next: compare the scenarios →'), 'scenarios', 'compare')
      : nextStep(pairs[at + 1] === 'cases' ? tr('Next: added cases →') : tr('Next driver pair →'), 'scenarios', 'write', pairs[at + 1]);
    if (pair === 'cases') {
      return [h('p', { class: 'muted' }, tr('Scenarios that do not come from a driver pair: a best case, a worst case or a wildcard.')), caseButtons(),
        cases.length ? h('div', { class: 'custom-cases' }, cases.map((key) => scenarioEditor(key, '', matrices, refresh))) : h('div', { class: 'empty' }, tr('No added cases yet.')), next];
    }
    const mtx = matrices[at];
    const end = (d, side) => d[side] || tr(side);
    return [h('div', { class: 'card' }, h('h2', {}, `D${state.drivers.indexOf(mtx.x) + 1} ${mtx.x.name} × D${state.drivers.indexOf(mtx.y) + 1} ${mtx.y.name}`),
      h('div', { class: 'matrix' },
        h('div', { class: 'y-axis' }, h('span', {}, end(mtx.y, 'low')), h('strong', {}, mtx.y.name), h('span', {}, end(mtx.y, 'high'))),
        mtx.quadrants.map((q) => scenarioEditor(q.key, `${end(mtx.x, q.xEnd)} + ${end(mtx.y, q.yEnd)}`, matrices, refresh)),
        h('div', { class: 'x-axis' }, h('span', {}, `← ${end(mtx.x, 'low')}`), h('strong', {}, mtx.x.name), h('span', {}, `${end(mtx.x, 'high')} →`)))), next];
  }

  /** Step 3: the selected scenarios side by side, and the ranking to select from. */
  function scenarioCompareTab(list) {
    const selected = list.filter((s) => s.selected);
    return [h('div', { class: 'card accent' },
      selected.length ? scenarioChart(selected, editScenario)
        : h('p', { class: 'muted' }, tr('Nothing to compare yet. Write a scenario first, then tick it in the ranking below.')),
      selected.length ? null : h('button', { type: 'button', class: 'primary', onclick: () => go('scenarios/write') }, tr('Write scenarios')), caseButtons()),
    list.length ? scenarioRanking(list) : null,
    h('div', { class: 'toolbar next-step' },
      h('button', { type: 'button', class: 'primary', disabled: selected.length < 2, onclick: () => go('indicators/list') }, tr('Next: develop indicators →')),
      h('button', { type: 'button', disabled: selected.length < 2, onclick: () => { state.indicatorFrame = 'scenarios'; save(); go('indicators/movement'); } }, tr('See how the indicators move them')))];
  }

  function scenarioEditor(key, where, matrices, refresh) {
    const s = scenarioAt(key);
    const custom = isCase(key);
    const placements = matrices.flatMap((m) => m.quadrants.map((q) =>
      [q.key, `${m.x.name} × ${m.y.name} · ${S.describeQuadrant(q.key, state.drivers)}`]));
    const options = Object.entries(S.CASE_TYPES);
    if (!custom || !s.caseType) options.unshift(['', tr('Automatic')]);
    const positions = [tr('Top left'), tr('Top right'), tr('Bottom left'), tr('Bottom right')];
    const reset = h('button', { type: 'button', class: 'small', hidden: !s.color, onclick: () => {
      s.color = '';
      picker.value = S.scenarioColor(s);
      reset.hidden = true;
      save();
    } }, tr('Reset color'));
    const picker = h('input', { type: 'color', value: S.scenarioColor(s), oninput: (ev) => {
      s.color = ev.target.value;
      reset.hidden = false;
      save();
    } });
    return h('div', { class: 'quad' + (s.selected ? ' selected' : ''), 'data-key': key },
      h('div', { class: 'row' },
        h('select', { value: s.caseType || '', 'aria-label': tr('Case type'), onchange: (ev) => {
          s.caseType = ev.target.value;
          if (s.caseType) s.selected = true;
          save(); rerender();
        } }, options.map(([value, name]) => h('option', { value }, name))),
        h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: s.selected, 'aria-label': tr('Selected'), onchange: (ev) => {
          s.selected = ev.target.checked; save(); rerender();
        } }), tr('Selected')),
        h('label', { class: 'row' }, picker, tr('Card color')), reset,
        custom ? removeBtn(() => {
          delete state.scenarios[key];
          save(); rerender();
          offerUndo(tr`Removed the scenario ${S.truncate(s.title, 60) || tr('Untitled scenario')}`, () => { state.scenarios[key] = s; });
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
      field(s, 'story', { multi: true, rows: 4, placeholder: tr('How could this world plausibly come about?'), label: tr('Story'), onInput: refresh }),
      h('div', { class: 'row' },
        h('span', {}, tr('Plausibility')), choice(s, 'plausibility', [[0, '-'], ...scale5], { number: true, label: tr('Plausibility') }),
        h('span', {}, 'Impact'), choice(s, 'impact', [[0, '-'], ...scale5], { number: true, label: 'Impact' }),
        !s.caseType && S.isWildcard(s) ? badge('Wildcard', 'lav') : null),
      where ? quadrantToACH(s, where) : null);
  }

  function scenarioRanking(list) {
    return h('div', { class: 'card accent' }, h('h2', {}, tr('Most deserving of attention')),
        h('p', { class: 'small muted' }, tr`Sorted by plausibility × impact. If you vote as a group, each participant gets ${S.votesPerParticipant(list.length)} vote(s) for ${list.length} scenarios.`),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Scenario', tr('World'), 'P', 'I', tr('Attention'), ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, list.map((x) => h('tr', {},
            h('td', {}, h('button', { type: 'button', class: 'scenario-jump', title: tr('Edit this scenario'), onclick: () => editScenario(x.key) }, x.name), ' ', x.selected ? badge(tr('selected'), 'teal') : null, ' ', x.caseLabel && x.name !== x.caseLabel ? badge(x.caseLabel, 'lav') : null),
            h('td', { class: 'small' }, x.axes),
            h('td', { class: 'num' }, String(x.plausibility || '-')),
            h('td', { class: 'num' }, String(x.impact || '-')),
            h('td', { class: 'num mono' }, String(x.attention)),
            h('td', {}, h('input', { type: 'checkbox', checked: x.selected, 'aria-label': tr('Selected'), onchange: (ev) => { state.scenarios[x.key].selected = ev.target.checked; save(); rerender(); } }))))))));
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
    const tabs = [
      { id: 'list', step: 1, label: tr('List and rate'), count: inFrame.length },
      { id: 'movement', step: 2, label: tr('Movement'), count: inFrame.filter((i) => i.status !== 'none').length },
    ];
    const tab = openTab('indicators', ['list', 'movement'], 'list');
    wrap.append(tabBar(tr('Steps of the indicators'), ['indicators'], tabs, tab));
    if (tab === 'movement') {
      wrap.append(tabPanel(movementTab(ids)));
      return wrap;
    }
    const panel = tabPanel();
    wrap.append(panel);

    const code = (ind) => `I${state.indicators.indexOf(ind) + 1}`;
    let list = inFrame.map((ind) => ({ ind, v: S.validateIndicator(ind, ids) }));
    if (ui.indSort) list = list.sort((a, b) => b.v.ratio - a.v.ratio);
    const likOpts = [['', '·'], ...Object.keys(S.LIKELIHOOD).map((k) => [k, k])];
    const rows = list.map(({ ind, v }) => {
      ind.ratings = ind.ratings || {};
      ind.criteria = ind.criteria || {};
      return h('tr', {},
        h('td', { class: 'mono with-x' }, code(ind), removeBtn(() => removeItem('indicators', ind, tr`Removed ${code(ind)}: ${S.truncate(ind.text, 60) || tr('(no text)')}`), 'indicator')),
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
        h('td', {}, statusSelect(ind), sinceField(ind, rerender)));
    });
    panel.append(h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: ui.indSort ? 'primary small' : 'small', onclick: () => { ui.indSort = !ui.indSort; rerender(); } }, ui.indSort ? tr('Sorted by diagnostic score') : tr('Sort by diagnostic score'))),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Indicator'), h('th', {}, tr('Points to')), frame.map((f) => h('th', { class: 'num', title: f.label }, S.truncate(f.label, 22))), h('th', {}, 'Score'), h('th', {}, tr('Diagnostic')), h('th', { title: tr('Observable, Valid, Reliable, Stable, Unique') }, 'Criteria'), h('th', {}, 'Status'))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: frame.length + 7, class: 'muted' }, tr('No indicators yet.')))))),
    h('p', { class: 'small muted' }, tr('HL highly likely · L likely · C could appear · U unlikely · HU highly unlikely. Criteria: click O V R S U to mark met (green) or failed (red).')),
    h('div', { class: 'toolbar' }, frame.map((f) => h('button', {
      type: 'button',
      onclick: () => { state.indicators.push({ id: S.uid('i'), text: '', home: f.id, homeRating: 'HL', ratings: {}, status: 'none', criteria: {} }); save(); rerender(); },
    }, tr`+ Indicator for ${S.truncate(f.label, 30)}`))),
    orphans ? h('p', { class: 'small muted' }, tr`${orphans} indicator(s) belong to scenarios or hypotheses that are not in this view.`) : '');

    const weak = list.filter(({ v }) => v.label === tr('Non-diagnostic') || v.label === tr('Low') || v.failed.length);
    if (weak.length) {
      panel.append(h('div', { class: 'card sand' }, h('h2', {}, tr('Rewrite or drop')),
        notes(weak.map(({ ind, v }) => ({
          cls: 'warn',
          text: `${S.truncate(ind.text, 80) || tr('(empty)')} (${label(ind.home)}): ${[
            v.label === tr('Non-diagnostic') ? tr('would appear in every scenario') : v.label === tr('Low') ? tr('weakly diagnostic') : null,
            v.failed.length ? tr`fails: ${v.failed.map((c) => S.INDICATOR_CRITERIA[c].toLowerCase()).join(', ')}` : null,
          ].filter(Boolean).join('; ')}`,
        })))));
    }
    panel.append(nextStep(tr('Next: see what moves →'), 'indicators', 'movement'));
    return wrap;
  }

  const today = () => {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };
  const showDay = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(lang.value === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  function statusSelect(ind) {
    return h('select', { value: ind.status || 'none', 'aria-label': 'Status', onchange: (ev) => {
      S.setIndicatorStatus(ind, ev.target.value, today());
      save(); rerender();
    } }, Object.entries(S.INDICATOR_STATUS).map(([v, name]) => h('option', { value: v }, name)));
  }

  /** The day the current status began. Reporting often comes in later than the event. */
  function sinceField(ind, done) {
    const log = S.indicatorLog(ind);
    if (!log.length && (ind.status || 'none') === 'none') return null;
    return h('input', { type: 'date', class: 'since', value: log.length ? log[log.length - 1].date : '', 'aria-label': tr('Since'), title: tr('Since when?'), onchange: (ev) => {
      if (!ev.target.value) return;
      ind.log = log.slice(0, -1);
      S.setIndicatorStatus(ind, ind.status, ev.target.value);
      save(); done();
    } });
  }

  // -------------------------------------------------------------------------------------------
  // Movement: what the indicators do to the scenarios
  // -------------------------------------------------------------------------------------------
  /** Codes and colors of the scenarios or hypotheses, the same as everywhere else in the app. */
  function movementFrame() {
    if (state.indicatorFrame === 'hypotheses') {
      return state.hypotheses.map((x, i) => ({ id: x.id, code: hLabel(i), label: x.text || tr`Hypothesis ${i + 1}`, color: i < 8 ? `var(--mv-${i + 1})` : 'var(--muted)' }));
    }
    return S.scenarioOverview(state).map((s) => ({ id: s.key, code: s.code, label: s.name, color: S.scenarioColor(s), plausibility: s.plausibility }));
  }

  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(2);

  /** The figure: one track per scenario. It is built once; paint() only moves things, so changes are visible as movement. */
  function movementFigure(frame, onPick) {
    const ids = frame.map((f) => f.id);
    const segments = [];
    const rows = frame.map((f) => {
      const track = h('div', { class: 'mv-track' }, h('div', { class: 'mv-zero' }));
      const mark = h('div', { class: 'mv-mark' }, f.code);
      const net = h('span', { class: 'mv-net mono' });
      for (const ind of state.indicators.filter((i) => ids.includes(i.home))) {
        const el = h('div', { class: 'mv-seg', onclick: onPick ? () => onPick(ind.id) : null }, h('span', {}));
        segments.push({ el, id: ind.id, scenario: f.id });
        track.append(el);
      }
      track.append(mark);
      const row = h('div', { class: 'mv-row' }, h('div', { class: 'mv-name' }, h('b', { class: 'case-tag' }, f.code), h('span', {}, S.truncate(f.label, 90))), track, net);
      row.style.setProperty('--accent', f.color);
      return { f, row, mark, net };
    });
    const el = h('div', { class: 'moves', role: 'img' },
      h('div', { class: 'mv-axis', 'aria-hidden': 'true' }, h('span', {}, tr('← points away')), h('span', {}, tr('start')), h('span', {}, tr('points towards →'))),
      rows.map((r) => r.row));
    const paint = (move) => {
      const pct = (n) => (move.scale ? (n / move.scale) * 50 : 0);
      const byId = new Map(move.items.map((i) => [i.id, i]));
      const stack = Object.fromEntries(ids.map((id) => [id, { toward: 0, away: 0 }]));
      for (const seg of segments) {
        const item = byId.get(seg.id);
        const push = item?.push[seg.scenario] || 0;
        const away = (item?.full[seg.scenario] || 0) < 0;
        const at = stack[seg.scenario];
        const width = pct(Math.abs(push));
        seg.el.style.left = `${away ? 50 - pct(at.away) - width : 50 + pct(at.toward)}%`;
        seg.el.style.width = `${width}%`;
        at[away ? 'away' : 'toward'] += Math.abs(push);
        seg.el.className = `mv-seg${away ? ' away' : ''}${item?.status === 'emerging' ? ' emerging' : ''}${push ? '' : ' nil'}`;
        seg.el.firstChild.textContent = width >= 4 ? item.code : '';
        seg.el.title = push ? `${item.code} ${item.text} (${S.INDICATOR_STATUS[item.status]}): ${signed(push)}` : '';
        seg.el.dataset.id = seg.id;
      }
      for (const { f, mark, net } of rows) {
        const t = move.totals[f.id];
        mark.style.left = `${50 + pct(t.net)}%`;
        net.textContent = t.net > 0 ? `▲ ${signed(t.net)}` : t.net < 0 ? `▼ ${signed(t.net)}` : '0';
      }
      el.setAttribute('aria-label', frame.map((f) => `${f.code} ${f.label}: ${signed(move.totals[f.id].net) || 0}`).join('; '));
    };
    const highlight = (id) => {
      el.classList.toggle('picking', Boolean(id));
      for (const seg of segments) seg.el.classList.toggle('picked', seg.id === id);
    };
    return { el, paint, highlight };
  }

  function movementNotes(frame, move) {
    const name = (id) => { const f = frame.find((y) => y.id === id); return `${f.code} ${S.truncate(f.label, 60)}`; };
    const out = [];
    if (move.leaders.length === 1) out.push({ cls: 'good', text: tr`The indicators point most towards ${name(move.leaders[0])}.` });
    else if (move.leaders.length > 1) out.push({ text: tr`The indicators do not separate these yet: ${move.leaders.map(name).join(' · ')}.` });
    else out.push({ text: tr('Nothing moves yet. Set an indicator to emerging or observed.') });
    if (move.unrated.length) out.push({ cls: 'warn', text: tr`${move.unrated.map((i) => i.code).join(', ')}: seen, but not rated in the other scenarios, so nothing moves. Rate them under List and rate.` });
    const lead = move.leaders.length === 1 ? frame.find((f) => f.id === move.leaders[0]) : null;
    const top = Math.max(...frame.map((f) => f.plausibility || 0));
    if (lead && lead.plausibility && lead.plausibility < top) {
      out.push({ cls: 'warn', text: tr`You rated the plausibility of ${name(lead.id)} at ${lead.plausibility}, lower than another scenario. Does that still hold?` });
    }
    if (move.next) out.push({ text: tr`Watch for ${move.next.code} next, it separates the scenarios best: ${S.truncate(move.next.text, 110) || tr('(no text)')}` });
    return notes(out);
  }

  function movementTab(ids) {
    const frame = movementFrame();
    const mine = state.indicators.filter((i) => ids.includes(i.home));
    if (!mine.length) {
      return h('div', { class: 'empty' }, h('p', {}, tr('Add indicators first. Then set them to emerging or observed to see what they do.')),
        h('button', { type: 'button', class: 'primary', onclick: () => go('indicators/list') }, tr('List and rate')));
    }
    let picked = '';
    let at = null; // index in days; null is now
    let days = [];
    let playing = null;
    const code = (ind) => `I${state.indicators.indexOf(ind) + 1}`;
    const figure = movementFigure(frame, (id) => pick(picked === id ? '' : id));
    const reading = h('div', {});
    const info = h('p', { class: 'mv-info small muted' });
    const controls = h('div', { class: 'mv-controls' });
    const time = h('div', { class: 'mv-time' });
    const history = h('div', {});
    const numbers = h('details', { class: 'method' });

    const dayShown = () => (at === null ? undefined : at < 0 ? '0000-01-01' : days[at]);
    const compute = (day) => S.indicatorMovement(state.indicators, ids, day);
    const describe = () => {
      const move = compute(dayShown());
      const item = move.items.find((i) => i.id === picked);
      info.textContent = !item ? tr('Point at an indicator to see what it does to each scenario.')
        : `${item.code} (${S.INDICATOR_STATUS[item.status]}): ${frame.filter((f) => item.full[f.id] !== undefined).map((f) => `${f.code} ${signed(item.push[f.id]) || '0'}`).join(' · ')}`;
    };
    const mark = (id) => {
      figure.highlight(id);
      for (const row of controls.querySelectorAll('.mv-ind')) row.classList.toggle('on', row.dataset.id === id);
    };
    function pick(id) { picked = id; mark(id); describe(); }

    const paint = () => {
      const move = compute(dayShown());
      figure.paint(move);
      reading.replaceChildren(movementNotes(frame, move));
      describe();
      for (const row of controls.querySelectorAll('.mv-ind')) {
        const item = move.items.find((i) => i.id === row.dataset.id);
        for (const b of row.querySelectorAll('.seg button')) {
          b.setAttribute('aria-pressed', String(b.dataset.status === item.status));
          b.disabled = at !== null;
        }
        const since = row.querySelector('.since');
        if (since) since.disabled = at !== null;
      }
    };
    const changed = () => { save(); renderNav(); at = null; stop(); buildControls(); buildTime(); buildNumbers(); paint(); mark(picked); };

    function buildControls() {
      const had = document.activeElement?.dataset?.key;
      controls.replaceChildren(...mine.map((ind) => {
        const home = frame.find((f) => f.id === ind.home);
        const row = h('div', { class: 'mv-ind', 'data-id': ind.id,
          onmouseenter: () => mark(ind.id), onmouseleave: () => mark(picked), onfocusin: () => pick(ind.id) },
        h('b', { class: 'case-tag' }, code(ind)),
        h('div', {}, ind.text || h('em', { class: 'muted' }, tr('(no text)')), h('span', { class: 'small muted' }, ` → ${home.code}`)),
        h('span', { class: 'seg', role: 'group', 'aria-label': `Status ${code(ind)}` }, Object.entries(S.INDICATOR_STATUS).map(([v, label]) => h('button', {
          type: 'button', class: { none: 'unknown', emerging: 'warm', observed: 'seen' }[v], 'data-status': v, 'data-key': `${ind.id}/${v}`,
          onclick: () => { S.setIndicatorStatus(ind, v, today()); changed(); },
        }, label))),
        sinceField(ind, changed));
        row.style.setProperty('--accent', home.color);
        return row;
      }));
      if (had) Array.from(controls.querySelectorAll('button')).find((b) => b.dataset.key === had)?.focus({ preventScroll: true });
    }

    function stop() { clearInterval(playing); playing = null; }
    function buildTime() {
      days = S.indicatorDays(state.indicators, ids);
      history.replaceChildren(days.length > 1 ? movementHistory(frame, days, compute, (i) => { stop(); setDay(i); }) : '');
      if (days.length < 2) { time.replaceChildren(); return; }
      const max = days.length - 1;
      const out = h('output', { class: 'mono small' });
      const slider = h('input', { type: 'range', min: -1, max, step: 1, value: max, 'aria-label': tr('Day shown'), oninput: (ev) => { stop(); setDay(Number(ev.target.value)); } });
      const play = h('button', { type: 'button', class: 'small', onclick: () => {
        if (playing) { stop(); setDay(Number(slider.value)); return; }
        setDay(-1);
        playing = setInterval(() => {
          if (!figure.el.isConnected) { stop(); return; }
          const i = Number(slider.value) + 1;
          if (i >= max) stop();
          setDay(i);
        }, 1100);
        play.textContent = tr('Stop');
      } }, tr('Play'));
      time.replaceChildren(play, slider, out);
      time.update = () => {
        const i = at === null ? max : at;
        slider.value = i;
        out.textContent = i < 0 ? tr('Before the first change') : i === max ? tr`${showDay(days[i])} (now)` : showDay(days[i]);
        slider.setAttribute('aria-valuetext', out.textContent);
        play.textContent = playing ? tr('Stop') : tr('Play');
        history.querySelector('.mv-chart')?.update(i);
      };
      time.update();
    }
    function setDay(i) {
      at = i >= days.length - 1 ? null : i;
      paint();
      time.update();
    }

    function buildNumbers() {
      const move = compute();
      const open = numbers.open;
      numbers.replaceChildren(h('summary', {}, tr('Show the numbers')),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Indicator'), h('th', {}, 'Status'), frame.map((f) => h('th', { class: 'num', title: f.label }, f.code)))),
          h('tbody', {}, move.items.map((i) => h('tr', {}, h('td', {}, h('span', { class: 'mono small' }, `${i.code} `), S.truncate(i.text, 90)), h('td', {}, S.INDICATOR_STATUS[i.status]),
            frame.map((f) => h('td', { class: 'num mono' }, i.full[f.id] === undefined ? '·' : signed(i.push[f.id]))))),
          h('tr', { class: 'score' }, h('td', {}, h('strong', {}, tr('Total'))), h('td', {}), frame.map((f) => h('td', { class: 'num mono' }, h('strong', {}, signed(move.totals[f.id].net))))))),
        h('p', { class: 'small muted' }, tr('Push = how expected the indicator is here (HL 1, L 0.75, C 0.5, U 0.25, HU 0) minus its average over the rated scenarios. Observed counts in full, emerging for half. An indicator that is expected everywhere moves nothing.'))));
      numbers.open = open;
    }

    buildControls();
    buildTime();
    buildNumbers();
    paint();
    return [h('div', { class: 'card accent' },
      h('h2', {}, state.indicatorFrame === 'hypotheses' ? tr('How the indicators move the hypotheses') : tr('How the indicators move the scenarios')),
      h('p', { class: 'small muted' }, tr('Each block is an indicator you have seen. It pushes towards the worlds where you expect it and away from the others. The round marker is the sum. This is a direction, not a probability.')),
      figure.el, time, info, reading),
    h('div', { class: 'card' }, h('h2', {}, tr('Set the status and see what moves')), controls),
    history, numbers];
  }

  /** The same totals over time, as steps: they only change on a day when something was seen. */
  function movementHistory(frame, days, compute, onDay) {
    const W = 760; const H = 230; const L = 44; const R = 150; const T = 14; const B = 34;
    const ms = days.map((d) => Date.parse(`${d}T00:00:00Z`));
    const pad = Math.max((ms[ms.length - 1] - ms[0]) * 0.08, 864e5);
    const from = ms[0] - pad; const to = ms[ms.length - 1] + pad;
    const X = (t) => L + ((t - from) / (to - from)) * (W - L - R);
    const moves = days.map((d) => compute(d));
    const start = compute('0000-01-01');
    const top = Math.max(0.1, ...moves.concat(start).flatMap((m) => frame.map((f) => Math.abs(m.totals[f.id].net)))) * 1.1;
    const Y = (v) => T + ((top - v) / (2 * top)) * (H - T - B);
    const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mv-chart', role: 'img', 'aria-label': tr('Movement of each scenario over time') });
    for (const v of [top / 1.1, 0, -top / 1.1]) {
      svg.append(h('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: v ? 'grid-line' : 'zero-line' }), h('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, v ? signed(v) : '0'));
    }
    const cursor = h('line', { y1: T, y2: H - B, class: 'mv-cursor' });
    svg.append(cursor);
    const used = new Map();
    const ends = frame.map((f) => {
      const n = used.get(f.color) || 0; // scenarios can share a color, so the next one gets dashes
      used.set(f.color, n + 1);
      let y = Y(start.totals[f.id].net);
      let d = `M${L},${y}`;
      moves.forEach((m, i) => { d += `H${X(ms[i]).toFixed(1)}`; y = Y(m.totals[f.id].net); d += `V${y.toFixed(1)}`; });
      const line = h('path', { d: `${d}H${W - R}`, class: 'mv-line', 'stroke-dasharray': [null, '6 4', '2 4', '10 4 2 4'][n % 4] });
      line.style.stroke = f.color;
      svg.append(line);
      return { f, y, at: y };
    });
    // labels at the end of each line, moved apart where they would overlap
    ends.sort((a, b) => a.y - b.y);
    ends.forEach((e, i) => { if (i) e.at = Math.max(e.at, ends[i - 1].at + 15); });
    const over = ends[ends.length - 1].at - (H - B + 8);
    if (over > 0) ends.forEach((e) => { e.at -= over; });
    for (let i = ends.length - 2; i >= 0; i -= 1) ends[i].at = Math.min(ends[i].at, ends[i + 1].at - 15);
    for (const { f, y, at } of ends) {
      const dot = h('circle', { cx: W - R + 8, cy: at, r: 4 });
      dot.style.fill = f.color;
      const lead = h('line', { x1: W - R, x2: W - R + 5, y1: y, y2: at, class: 'grid-line' });
      svg.append(lead, dot, h('text', { x: W - R + 16, y: at + 4, class: 'mv-end' }, h('title', {}, f.label), S.truncate(`${f.code} ${f.label}`, 21)));
    }
    let lastX = -Infinity;
    days.forEach((d, i) => {
      const x = X(ms[i]);
      if (x - lastX > 74) { svg.append(h('text', { x, y: H - 12, 'text-anchor': 'middle' }, showDay(d))); lastX = x; }
      const before = i ? moves[i - 1] : start;
      const news = moves[i].items.filter((it, k) => it.status !== before.items[k].status).map((it) => `${it.code} ${it.text}: ${S.INDICATOR_STATUS[it.status]}`);
      const left = i ? (X(ms[i - 1]) + x) / 2 : L;
      const right = i < days.length - 1 ? (x + X(ms[i + 1])) / 2 : W - R;
      svg.append(h('line', { x1: x, x2: x, y1: H - B, y2: H - B + 5, class: 'zero-line' }),
        h('rect', { x: left, y: T, width: Math.max(0, right - left), height: H - T - B + 10, class: 'mv-day', onclick: () => onDay(i) },
          h('title', {}, [showDay(d), ...news, ...frame.map((f) => `${f.code} ${signed(moves[i].totals[f.id].net)}`)].join('\n'))));
    });
    svg.update = (i) => { const x = i < 0 ? L : X(ms[i]); cursor.setAttribute('x1', x); cursor.setAttribute('x2', x); };
    return h('div', { class: 'card' }, h('h2', {}, tr('Over time')),
      h('p', { class: 'small muted' }, tr('Click a day to see the figure above as it was then.')), h('div', { class: 'mv-scroll' }, svg));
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
    const tab = openTab('circleboard', ['board', 'all'], 'board');
    wrap.append(tabBar('Circleboarding', ['circleboard'], [
      { id: 'board', label: tr('One question at a time') },
      { id: 'all', label: tr('All answers') },
    ], tab), tabPanel(tab === 'board' ? circleBoardTab() : circleAllTab()));
    return wrap;
  }

  function circleAllTab() {
    const empty = S.CIRCLE_POINTS.filter(([k]) => !String(state.circleboard[k]).trim()).map(([, l]) => l);
    return [h('p', { class: 'muted' }, tr('One point per line. End a line with a question mark when you do not know the answer yet.')),
      h('div', { class: 'grid two' }, S.CIRCLE_POINTS.map(([k, label, hint]) =>
        h('div', { class: `card${k === 'sowhat' ? ' accent' : ''}` }, h('h2', {}, label),
          labelled(hint, field(state.circleboard, k, { multi: true, rows: 4, placeholder: label, label }))))),
      empty.length && empty.length < S.CIRCLE_POINTS.length ? h('div', { class: 'card' }, h('p', {}, tr`Still open: ${empty.join(' ')}`)) : null];
  }

  /** The circle to the left, the question you picked to the right. So what? sits in the middle, because the other six lead to it. */
  function circleBoardTab() {
    const keys = S.CIRCLE_POINTS.map(([k]) => k);
    const k = keys.includes(ui.circle) ? ui.circle : 'who';
    const [, label, hint] = S.CIRCLE_POINTS[keys.indexOf(k)];
    const open = (key) => {
      ui.circle = key;
      rerender();
      // Ready to type, except on a touch screen where that would open the keyboard over the circle.
      if (!window.matchMedia('(pointer: coarse)').matches) $('#add-answer')?.focus({ preventScroll: true });
    };
    const all = Object.fromEntries(keys.map((key) => [key, S.circlePoints(state.circleboard[key])]));
    const answered = keys.filter((key) => all[key].some((p) => !p.open)).length;
    const questions = keys.reduce((n, key) => n + all[key].filter((p) => p.open).length, 0);
    const at = keys.indexOf(k);
    const step = (to, text) => h('button', { type: 'button', class: to > at ? 'primary' : '', onclick: () => open(keys[to]) }, text);
    return h('div', { class: 'cb' },
      h('div', { class: 'cb-left' }, circleWheel(all, k, open),
        h('p', { class: 'small muted' }, tr`${answered} of ${keys.length} answered · open questions: ${questions}`)),
      h('div', { class: 'card accent cb-edit' },
        h('h2', {}, label), h('p', { class: 'muted' }, hint),
        circlePointsEditor(k),
        quickAdd('add-answer', tr('An answer, or a question ending in ?'), (text) => {
          state.circleboard[k] = [...S.circlePoints(state.circleboard[k]).map((p) => p.text), text].join('\n');
        }),
        h('div', { class: 'toolbar next-step' },
          at > 0 ? step(at - 1, `← ${S.CIRCLE_POINTS[at - 1][1]}`) : null,
          at < keys.length - 1 ? step(at + 1, `${S.CIRCLE_POINTS[at + 1][1]} →`)
            : h('button', { type: 'button', class: 'primary', onclick: () => go('circleboard/all') }, tr('See all answers →')))));
  }

  function circlePointsEditor(k) {
    const texts = S.circlePoints(state.circleboard[k]).map((p) => p.text);
    const write = () => { state.circleboard[k] = texts.map((t) => t.trim()).filter(Boolean).join('\n'); };
    if (!texts.length) return h('p', { class: 'muted cb-none' }, tr('Nothing here yet. Not knowing is an answer too: write it down as a question.'));
    const same = (list, text) => list.some((x) => String(x.text || '').trim().toLowerCase() === text.trim().toLowerCase());
    const send = (list, text, done, button, title, item) => (same(list, text) ? badge(done, 'good')
      : h('button', { type: 'button', class: 'small', title, onclick: () => { list.push(item()); save(); rerender(); } }, button));
    /** An answer can go to the evidence, an open question to the questions or gaps, and So what? to the judgments. */
    const nextPlace = (text, isOpen) => {
      if (isOpen && k !== 'sowhat') {
        return send(state.starburst[k], text, tr('in Starbursting'), tr('→ Starbursting'), tr('Adds it to Starbursting as a question without evidence, so it also shows up under Key uncertainties'),
          () => ({ id: S.uid('q'), text, support: 'none' }));
      }
      if (isOpen) return send(state.gaps, text, tr('in Key uncertainties'), tr('→ Key uncertainties'), tr('Adds it as an intelligence gap'), () => ({ id: S.uid('g'), text, impact: 'M', requirement: '' }));
      if (k === 'sowhat') return send(state.judgments, text, tr('in Key judgments'), tr('→ Key judgment'), tr('Adds it to the key judgments, where you state how likely it is'), () => ({ id: S.uid('j'), text, likelihood: '', confidence: '', basis: '' }));
      return send(state.evidence, text, tr('in evidence'), tr('→ Evidence'), tr('Adds it to the evidence list for ACH'), () => newEvidence(text));
    };
    const name = S.CIRCLE_POINTS.find(([key]) => key === k)[1];
    return h('ul', { class: 'cb-points' }, texts.map((original, i) => {
      const place = h('span', { class: 'cb-place' });
      const row = h('li', {});
      const paint = () => { // follows the text while you type
        const [p] = S.circlePoints(texts[i]);
        row.classList.toggle('open', Boolean(p?.open));
        place.replaceChildren(...(p ? [p.open ? badge(tr('open question'), 'warn') : '', nextPlace(p.text, p.open)] : []));
      };
      row.append(h('textarea', { rows: Math.min(6, Math.ceil(original.length / 58) || 1), value: original, 'aria-label': tr`${name} point ${i + 1}`,
        oninput: (ev) => { texts[i] = ev.target.value.replace(/\r?\n/g, ' '); write(); save(); paint(); },
        onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); $('#add-answer')?.focus(); } } }),
      h('div', { class: 'cb-actions' }, place, removeBtn(() => {
        const removed = texts[i];
        const before = state.circleboard[k];
        texts.splice(i, 1); write();
        const after = state.circleboard[k];
        save(); rerender();
        offerUndo(tr`Removed: ${S.truncate(removed, 60) || tr('(no text)')}`, () => {
          state.circleboard[k] = state.circleboard[k] === after ? before : [state.circleboard[k], removed].filter(Boolean).join('\n');
        });
      }, 'point')));
      paint();
      return row;
    }));
  }

  function circleWheel(all, active, open) {
    const C = 200; const R1 = 80; const R2 = 188;
    const point = (r, deg) => { const a = (deg * Math.PI) / 180; return `${(C + r * Math.cos(a)).toFixed(1)},${(C + r * Math.sin(a)).toFixed(1)}`; };
    const part = (key, label, shape, x, y) => {
      const points = all[key];
      const asks = points.filter((p) => p.open).length;
      const known = points.length - asks;
      const answers = known === 1 ? tr('1 answer') : tr`${known} answers`;
      const sub = known ? answers : asks ? '' : tr('empty');
      const act = () => open(key);
      return h('g', { class: `cb-part${known ? ' known' : ''}${key === active ? ' on' : ''}`, role: 'button', tabindex: 0, 'aria-pressed': String(key === active),
        'aria-label': `${label} ${answers}, ${tr`${asks} open`}`, onclick: act, onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); act(); } } },
      shape, h('text', { x, y: y - (sub || asks ? 3 : -5), class: 'cb-label' }, label),
      sub ? h('text', { x, y: y + 15, class: 'cb-sub' }, sub) : null,
      asks ? h('text', { x, y: y + (sub ? 30 : 15), class: 'cb-sub ask' }, tr`${asks} open`) : null);
    };
    const six = S.CIRCLE_POINTS.slice(0, 6);
    return h('svg', { viewBox: '0 0 400 400', class: 'cb-wheel', role: 'group', 'aria-label': tr('The seven questions') },
      six.map(([key, label], i) => {
        const a = -120 + i * 60;
        const [x, y] = point(136, a + 30).split(',').map(Number);
        return part(key, label, h('path', { d: `M${point(R1, a)}L${point(R2, a)}A${R2},${R2} 0 0 1 ${point(R2, a + 60)}L${point(R1, a + 60)}A${R1},${R1} 0 0 0 ${point(R1, a)}Z` }), x, y);
      }),
      part('sowhat', S.CIRCLE_POINTS[6][1], h('circle', { cx: C, cy: C, r: R1 - 6 }), C, C));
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
        if (block.type === 'p' && block.text === tr(S.MOVEMENT_NOTE)) {
          const frame = movementFrame();
          const figure = movementFigure(frame);
          figure.paint(S.indicatorMovement(state.indicators, frame.map((f) => f.id)));
          return h('div', { class: 'doc-moves' }, figure.el, h('p', { class: 'small muted' }, block.text.replace(/^_|_$/g, '')));
        }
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
    if (ev.key === STORE_KEY) { hideUndo(); state = loadStored(); renderNav(); rerender(); }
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
