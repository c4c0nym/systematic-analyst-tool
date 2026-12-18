/*
 * SAT graph view: the whole analysis as one map you can drag around and click through.
 *
 * The graph is laid out in columns, one per phase (Exploration, Diagnostic, Reframing, Foresight,
 * Decision Support, then Output). In each column every technique is a card: the technique box on top and
 * the circles you entered in it (hypotheses, evidence, assumptions, drivers, scenarios, indicators,
 * judgments) in a tidy grid below. Evidence is joined to the hypotheses it is consistent or inconsistent
 * with, scenarios to their two drivers, indicators to the scenario or hypothesis they point to. The
 * layout is fixed, not simulated, so it never shuffles; dragging a node pins it where you drop it. Everything is built from the project in memory with DOM calls and
 * text nodes (never HTML strings), so it fits the page's strict Content-Security-Policy.
 *
 * The app creates a localized renderer with SATGraph.create(S) when the language changes.
 */
(function (root, factory) {
  'use strict';

  // Kept between renders, so the app re-rendering never reshuffles what the user arranged.
  const POS = new Map();
  const ui = {
    mode: 'all', depth: 2, sel: null, q: '', hist: [], histPos: -1,
    layers: { flow: true, links: false, diag: true, future: true, out: true },
  };

  root.SATGraph = { create: (S) => factory(S, POS, ui) };
})(window, function (S, POS, ui) {
  'use strict';
  const tr = S.tr;
  const NS = 'http://www.w3.org/2000/svg';

  // Which techniques hand their results to which (the arrows between the boxes).
  const FLOW = [
    ['starburst', 'evidence', tr('questions say what to collect')],
    ['timeline', 'evidence', tr('dated events become evidence')],
    ['evidence', 'ach', tr('evidence is rated against hypotheses')],
    ['assumptions', 'ach', tr('assumptions shape the hypotheses')],
    ['deception', 'ach', tr('deception checks add a false-flag hypothesis')],
    ['ach', 'judgments', tr('the leading hypothesis becomes a judgment')],
    ['drivers', 'scenarios', tr('critical drivers become scenario axes')],
    ['scenarios', 'indicators', tr('scenarios need indicators')],
    ['scenarios', 'judgments', tr('futures become forward-looking judgments')],
    ['challenge', 'judgments', tr('contrarian views test the judgments')],
    ['assumptions', 'uncertainties', tr('unsupported assumptions')],
    ['drivers', 'uncertainties', tr('critical drivers')],
    ['ach', 'uncertainties', tr('critical evidence and missing evidence')],
    ['starburst', 'uncertainties', tr('questions with no evidence')],
    ['timeline', 'uncertainties', tr('gaps in the chronology')],
    ['challenge', 'uncertainties', tr('self-critique concerns')],
    ['judgments', 'report', tr('judgments lead the report')],
    ['uncertainties', 'report', tr('uncertainties and requirements')],
    ['judgments', 'decision', tr('judgments feed the decision')],
  ];

  // Links between circles stay out of sight until you hover or select a node, or switch them on.
  const ITEM_LINKS = new Set(['for', 'against', 'uses', 'signal']);

  const KINDS = {
    h: { name: tr('Hypothesis'), sec: 'ach', layer: 'diag' },
    e: { name: tr('Evidence'), sec: 'evidence', layer: 'diag' },
    a: { name: tr('Assumption'), sec: 'assumptions', layer: 'diag' },
    d: { name: tr('Driver'), sec: 'drivers', layer: 'future' },
    s: { name: 'Scenario', sec: 'scenarios', layer: 'future' },
    i: { name: 'Indicator', sec: 'indicators', layer: 'future' },
    j: { name: tr('Judgment'), sec: 'judgments', layer: 'out' },
  };

  const LAYERS = [
    ['flow', tr('Technique flow')],
    ['links', tr('Links between items')],
    ['diag', tr('Hypotheses, evidence, assumptions')],
    ['future', tr('Drivers, scenarios, indicators')],
    ['out', tr('Judgments')],
  ];

  const trunc = (t, n) => S.truncate(String(t || ''), n);
  const groupKey = (g) => String(tr.source(g) || '').toLowerCase().replace(/[^a-z]+/g, '');

  // ---------------------------------------------------------------------------------------------
  // Model: nodes and edges from the project
  // ---------------------------------------------------------------------------------------------
  function buildModel(ctx) {
    const st = ctx.state();
    const nodes = [];
    const edges = [];
    const byId = new Map();
    const add = (n) => { byId.set(n.id, n); nodes.push(n); return n; };
    const link = (a, b, kind, why) => { if (byId.has(a) && byId.has(b)) edges.push({ a, b, kind, why: why || '' }); };

    for (const sec of ctx.sections) {
      add({ id: `t:${sec.id}`, kind: 't', sec: sec.id, label: sec.label, group: sec.group, count: sec.count || 0 });
    }
    for (const [a, b, why] of FLOW) link(`t:${a}`, `t:${b}`, 'flow', why);

    const ach = st.hypotheses.length && st.evidence.length ? S.achSummary(st.hypotheses, st.evidence, st.ratings) : null;
    const rankOf = new Map((ach ? ach.ranking : []).map((r) => [r.id, r]));
    const critical = new Set((ach ? ach.critical : []).map((c) => c.evidenceId));

    st.hypotheses.forEach((hp, i) => {
      add({ id: `h:${hp.id}`, kind: 'h', code: `H${i + 1}`, title: hp.text || tr`Hypothesis ${i + 1}`, src: hp,
        score: rankOf.get(hp.id) || null, lead: Boolean(ach && ach.leaders.includes(hp.id)) });
    });
    st.evidence.forEach((e, i) => {
      add({ id: `e:${e.id}`, kind: 'e', code: `E${i + 1}`, title: e.text || tr`Evidence ${i + 1}`, src: e,
        critical: critical.has(e.id), diag: ach ? ach.diagnosticity[e.id] : null });
    });
    st.assumptions.forEach((a, i) => {
      add({ id: `a:${a.id}`, kind: 'a', code: `A${i + 1}`, title: a.text || tr`Assumption ${i + 1}`, src: a, weak: a.rating === 'unsupported' });
    });
    st.drivers.forEach((d, i) => {
      add({ id: `d:${d.id}`, kind: 'd', code: `D${i + 1}`, title: d.name || tr`Driver ${i + 1}`, src: d, cls: S.classifyDriver(d) });
    });
    const scenarios = S.scenarioList(st.scenarios, st.drivers, st.scenarioDrivers);
    scenarios.forEach((sc) => {
      add({ id: `s:${sc.key}`, kind: 's', code: sc.code, title: sc.name, src: sc, wild: sc.wildcard });
    });
    st.indicators.forEach((ind, i) => {
      add({ id: `i:${ind.id}`, kind: 'i', code: `I${i + 1}`, title: ind.text || `Indicator ${i + 1}`, src: ind, seen: ind.status === 'observed' });
    });
    st.judgments.forEach((j, i) => {
      add({ id: `j:${j.id}`, kind: 'j', code: `J${i + 1}`, title: j.text || tr`Judgment ${i + 1}`, src: j });
    });

    for (const n of nodes) if (n.kind !== 't') link(n.id, `t:${KINDS[n.kind].sec}`, 'in');
    for (const e of st.evidence) {
      for (const hp of st.hypotheses) {
        const code = S.rating(st.ratings, e.id, hp.id);
        if (!code) continue;
        const r = S.ACH_RATINGS[code];
        if (r.inconsistency) link(`e:${e.id}`, `h:${hp.id}`, 'against', r.label);
        else if (r.value > 0) link(`e:${e.id}`, `h:${hp.id}`, 'for', r.label);
      }
    }
    for (const sc of scenarios) {
      if (!sc.quadrant) continue;
      const [x, y] = sc.quadrant.split('|');
      link(`s:${sc.key}`, `d:${x}`, 'uses', tr('axis of this scenario'));
      link(`s:${sc.key}`, `d:${y}`, 'uses', tr('axis of this scenario'));
    }
    for (const ind of st.indicators) {
      if (!ind.home) continue;
      link(`i:${ind.id}`, st.indicatorFrame === 'hypotheses' ? `h:${ind.home}` : `s:${ind.home}`, 'signal', tr('points to'));
    }

    const adj = new Map(nodes.map((n) => [n.id, new Map()]));
    for (const e of edges) { adj.get(e.a).set(e.b, e); adj.get(e.b).set(e.a, e); }
    return { nodes, edges, byId, adj, empty: nodes.every((n) => n.kind === 't') };
  }

  let measureCtx = null;
  /** Width of a text in px for a font such as "600 16px system-ui". Falls back to a per-character estimate. */
  function textWidth(text, font) {
    try {
      if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
      const family = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
      measureCtx.font = font.replace('FAMILY', family);
      const w = measureCtx.measureText(text).width;
      if (w > 0) return w;
    } catch (err) { /* no canvas: estimate */ }
    return text.length * 0.56 * (parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)[1]) || 12);
  }
  /** The longest start of the text that fits in maxW, with an ellipsis when something was cut. */
  function clip(text, font, maxW) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (textWidth(t, font) <= maxW) return t;
    let lo = 0;
    let hi = t.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (textWidth(`${t.slice(0, mid).trimEnd()}…`, font) <= maxW) lo = mid; else hi = mid - 1;
    }
    return `${t.slice(0, lo).trimEnd()}…`;
  }
  const TECH_FONT = '600 16px FAMILY';
  const LBL_FONT = '400 11.5px FAMILY';
  const LBL_MAX = 84;

  function sizeNode(n) {
    if (n.kind === 't') {
      n.h = 38;
      const room = CARD_W - 40 - (n.count ? 30 : 0);          // inside the box: the colour bar on the left, the count on the right
      n.text = clip(n.label, TECH_FONT, room);
      n.w = Math.min(CARD_W - 24, Math.round(textWidth(n.text, TECH_FONT) + 40 + (n.count ? 30 : 0)));
    } else {
      n.rad = n.kind === 'h' ? 17 : 14;
      n.text = clip(n.title, LBL_FONT, LBL_MAX);
    }
    const saved = POS.get(n.id);
    n.fixed = Boolean(saved && saved.fixed);
    if (n.fixed) { n.x = saved.x; n.y = saved.y; }
  }

  // ---------------------------------------------------------------------------------------------
  // Layout: one column per phase, one card per technique, items in a grid under their technique.
  // ---------------------------------------------------------------------------------------------
  const COL_W = 330;      // distance between column centres
  const CARD_W = 290;
  const CELL_W = 92;
  const CELL_H = 74;
  const TOP = 84;         // room for the phase header
  const PER_ROW = 3;
  const LANES_PER_ROW = 3;
  const ROW_GAP = 26;

  function layoutLanes(model) {
    const order = [];
    for (const n of model.nodes) if (n.kind === 't' && !order.includes(n.group)) order.push(n.group);
    const lanes = [];
    const cards = [];
    let col = 0;
    let bottom = TOP;
    let rowTop = 0;      // where the current row of lanes starts
    let rowBottom = 0;
    const focus = ui.mode === 'focus';
    // A node you pinned by dragging stays there in the whole graph; the focus view always lays itself out.
    const put = (n, x, y) => { if (focus || !n.fixed) { n.x = x; n.y = y; } };
    order.forEach((g, gi) => {
      const techs = model.nodes.filter((n) => n.kind === 't' && n.group === g && n.vis);
      if (!techs.length) return;
      const slot = col % LANES_PER_ROW;
      if (col > 0 && slot === 0) { rowTop = rowBottom + ROW_GAP; rowBottom = rowTop; }
      const cx = slot * COL_W + COL_W / 2;
      let y = rowTop + TOP;
      for (const t of techs) {
        const items = model.nodes.filter((n) => n.kind !== 't' && n.vis && KINDS[n.kind].sec === t.sec);
        const rows = Math.ceil(items.length / PER_ROW);
        const top = y;
        put(t, cx, top + 10 + t.h / 2);
        items.forEach((n, i) => {
          const r = Math.floor(i / PER_ROW);
          const inRow = Math.min(PER_ROW, items.length - r * PER_ROW);
          put(n, cx + ((i % PER_ROW) - (inRow - 1) / 2) * CELL_W, top + 10 + t.h + 34 + r * CELL_H);
        });
        const h = items.length ? 10 + t.h + 34 + (rows - 1) * CELL_H + 46 : t.h + 24;
        cards.push({ id: t.id, x: cx - CARD_W / 2, y: top, w: CARD_W, h });
        y = top + h + 18;
      }
      lanes.push({ group: g, no: gi + 1, x: slot * COL_W + (COL_W - CARD_W) / 2 - 12, y: rowTop, w: CARD_W + 24, h: y - rowTop - 6, techs: techs.length });
      rowBottom = Math.max(rowBottom, y);
      bottom = Math.max(bottom, y);
      col += 1;
    });
    return { lanes, cards, box: { x0: 0, y0: 0, x1: Math.max(Math.min(col, LANES_PER_ROW), 1) * COL_W, y1: bottom } };
  }

  // ---------------------------------------------------------------------------------------------
  // View
  // ---------------------------------------------------------------------------------------------
  function render(ctx) {
    const { h } = ctx;
    const model = buildModel(ctx);
    model.nodes.forEach(sizeNode);

    let vis = [];
    let lay = { lanes: [], cards: [], box: { x0: 0, y0: 0, x1: 1, y1: 1 } };
    let hoverId = null;
    let drag = null;
    let pan = null;
    let lastTap = { id: null, t: 0 };
    const view = { x: 0, y: 0, k: 1 };
    const els = new Map();     // node id -> <g>
    const edgeEls = new Map(); // edge -> <line>

    const svg = h('svg', { class: 'sg-svg', role: 'group', tabindex: '-1',
      'aria-label': tr('Graph of the analysis. Tab moves between nodes, Enter selects one, drag moves it.') });
    const defs = document.createElementNS(NS, 'defs');
    const marker = document.createElementNS(NS, 'marker');
    marker.setAttribute('id', 'sg-arrow'); marker.setAttribute('viewBox', '0 0 10 10'); marker.setAttribute('refX', '9'); marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7'); marker.setAttribute('markerHeight', '7'); marker.setAttribute('orient', 'auto-start-reverse');
    const tri = document.createElementNS(NS, 'path'); tri.setAttribute('d', 'M0 0 10 5 0 10z'); tri.setAttribute('class', 'sg-arrowhead');
    marker.append(tri); defs.append(marker); svg.append(defs);
    const vp = h('g', { class: 'sg-vp' });
    const gBands = h('g', { class: 'sg-bands' });
    const gEdges = h('g', {});
    const gNodes = h('g', {});
    vp.append(gBands, gEdges, gNodes);
    svg.append(vp);

    // ---- toolbar and panels -------------------------------------------------------------------
    const stats = h('div', { class: 'sg-stats' });
    const side = h('aside', { class: 'sg-side card', 'aria-live': 'polite', 'aria-label': tr('Details of the selected node') });
    const hits = h('span', { class: 'sg-hits muted small', 'aria-live': 'polite' });
    const search = h('input', { type: 'search', placeholder: tr('Find a technique or item   ( / )'), 'aria-label': tr('Find in the graph'), autocomplete: 'off', spellcheck: 'false', value: ui.q });
    const btnAll = h('button', { type: 'button', onclick: () => setMode('all') }, tr('Whole graph'));
    const btnFocus = h('button', { type: 'button', onclick: () => setMode('focus') }, 'Focus');
    const depthSel = h('select', { 'aria-label': tr('Focus depth'), onchange: (ev) => {
        ui.depth = Number(ev.target.value);
        if (ui.mode !== 'focus') { if (ui.sel) { setMode('focus'); } else { renderSide(tr('Select a node first, then choose a depth to see its neighbourhood.')); } return; }
        relayout(0.7, true);
      } },
      [1, 2, 3].map((d) => h('option', { value: d, selected: d === ui.depth ? 'selected' : null }, d)));
    const btnBack = h('button', { type: 'button', title: tr('Back to the previous node'), onclick: back }, tr('← Back'));
    const stage = h('div', { class: 'sg-stage' }, svg, stats);
    const layerBtns = LAYERS.map(([key, label]) => h('button', {
      type: 'button', class: 'sg-chip', 'aria-pressed': String(ui.layers[key]),
      onclick: (ev) => { ui.layers[key] = !ui.layers[key]; ev.currentTarget.setAttribute('aria-pressed', String(ui.layers[key])); relayout(0.7, true); },
    }, label));

    const root = h('div', { class: 'sg' },
      h('div', { class: 'sg-bar' },
        search, hits,
        h('div', { class: 'sg-seg', role: 'group', 'aria-label': tr('What to show') }, btnAll, btnFocus),
        h('label', { class: 'sg-depth muted small' }, tr('Depth '), depthSel),
        h('div', { class: 'sg-zoom' }, btnBack,
          h('button', { type: 'button', onclick: () => { fit(); paint(); } }, tr('Fit')),
          h('button', { type: 'button', 'aria-label': tr('Zoom in'), onclick: () => zoomBy(1.3) }, '+'),
          h('button', { type: 'button', 'aria-label': tr('Zoom out'), onclick: () => zoomBy(1 / 1.3) }, '−'),
          h('button', { type: 'button', title: tr('Unpin every node and lay the graph out again'), onclick: resetLayout }, tr('Reset layout')))),
      h('div', { class: 'sg-bar sg-layers', role: 'group', 'aria-label': tr('Layers') }, layerBtns),
      h('div', { class: 'sg-body' }, stage, side),
      legend());

    // ---- nodes --------------------------------------------------------------------------------
    for (const e of model.edges) {
      const ln = h('path', { class: `sg-e e-${e.kind}` });
      if (e.kind === 'flow') ln.setAttribute('marker-end', 'url(#sg-arrow)');
      edgeEls.set(e, ln);
      gEdges.append(ln);
    }
    for (const n of model.nodes) {
      const g = h('g', { class: `sg-n k-${n.kind}${n.kind === 't' ? ` g-${groupKey(n.group)}` : ''}${n.seen ? ' seen' : ''}`, tabindex: '0', role: 'button', 'data-id': n.id,
        'aria-label': nodeAria(n) });
      g.append(h('title', {}, nodeTip(n)));
      if (n.kind === 't') {
        g.append(h('rect', { class: 'sg-box', x: -n.w / 2, y: -n.h / 2, width: n.w, height: n.h, rx: 7 }),
          h('rect', { class: 'sg-bar-g', x: -n.w / 2, y: -n.h / 2, width: 6, height: n.h, rx: 2 }),
          h('text', { class: 'sg-t', x: n.count ? -8 : 2, y: 5.5, 'text-anchor': 'middle' }, n.text));
        if (n.count) g.append(h('text', { class: 'sg-cnt', x: n.w / 2 - 17, y: 5, 'text-anchor': 'middle' }, n.count));
      } else {
        g.append(h('circle', { class: 'sg-dot', r: n.rad }));
        if (n.lead || n.critical || n.weak || n.wild || n.cls === 'critical') g.append(h('circle', { class: 'sg-ring', r: n.rad + 3.5 }));
        g.append(h('text', { class: 'sg-c', y: 4, 'text-anchor': 'middle' }, n.code),
          h('text', { class: 'sg-lbl', y: n.rad + 13, 'text-anchor': 'middle' }, n.text),
          h('circle', { class: 'sg-pin', cx: n.rad - 1, cy: -n.rad + 1, r: 3 }));
      }
      els.set(n.id, g);
      gNodes.append(g);
    }
    model.nodes.forEach((n) => { n.g = els.get(n.id); });

    // ---- helpers ------------------------------------------------------------------------------
    function nodeAria(n) {
      return n.kind === 't' ? `${n.label}, ${n.group}${n.count ? `, ${n.count} items` : ''}` : `${KINDS[n.kind].name} ${n.code}: ${trunc(n.title, 80)}`;
    }
    function nodeTip(n) {
      return n.kind === 't' ? `${n.label} (${n.group})` : `${n.code} ${KINDS[n.kind].name}: ${trunc(n.title, 140)}`;
    }
    function nbrs(n, pred) {
      return [...model.adj.get(n.id).entries()].map(([id, edge]) => ({ n: model.byId.get(id), edge })).filter((x) => !pred || pred(x));
    }

    function computeVisible() {
      let ok = (n) => n.kind === 't' || ui.layers[KINDS[n.kind].layer];
      let set = new Set(model.nodes.filter(ok).map((n) => n.id));
      const edgeOk = (e) => set.has(e.a) && set.has(e.b) && (e.kind !== 'flow' || ui.layers.flow);
      if (ui.mode === 'focus' && !(ui.sel && set.has(ui.sel))) ui.mode = 'all';   // nothing to focus on any more
      if (ui.mode === 'focus' && ui.sel && set.has(ui.sel)) {
        const seen = new Set([ui.sel]);
        let front = [ui.sel];
        for (let d = 0; d < ui.depth; d += 1) {
          const next = [];
          for (const id of front) {
            for (const [other, e] of model.adj.get(id)) if (!seen.has(other) && set.has(other) && edgeOk(e)) { seen.add(other); next.push(other); }
          }
          front = next;
        }
        for (const id of [...seen]) {
          const n = model.byId.get(id);
          if (n.kind !== 't') { const t = `t:${KINDS[n.kind].sec}`; if (model.byId.has(t)) seen.add(t); }
        }
        set = seen;
      }
      for (const n of model.nodes) n.vis = set.has(n.id);
      vis = model.nodes.filter((n) => n.vis);
      for (const [e, ln] of edgeEls) {
        e.vis = set.has(e.a) && set.has(e.b) && edgeOk(e);
        ln.classList.toggle('off', !e.vis);
      }
      for (const n of model.nodes) n.g.classList.toggle('off', !n.vis);
      lay = layoutLanes(model);
      drawBands();
    }

    /** The phase columns and technique cards behind the nodes. Rebuilt whenever the visible set changes. */
    function drawBands() {
      gBands.replaceChildren();
      for (const l of lay.lanes) {
        const key = groupKey(l.group);
        gBands.append(h('g', { class: `sg-lane g-${key}` },
          h('rect', { class: 'sg-lane-bg', x: l.x, y: l.y, width: l.w, height: l.h + 12, rx: 12 }),
          h('rect', { class: 'sg-lane-top', x: l.x, y: l.y, width: l.w, height: 6, rx: 3 }),
          h('text', { class: 'sg-lane-no', x: l.x + 16, y: l.y + 44 }, String(l.no)),
          h('text', { class: 'sg-lane-name', x: l.x + 44, y: l.y + 40 }, l.group),
          h('text', { class: 'sg-lane-sub', x: l.x + 44, y: l.y + 58 }, tr`${l.techs} technique${l.techs === 1 ? '' : 's'}`)));
      }
      for (const c of lay.cards) {
        const t = model.byId.get(c.id);
        gBands.append(h('rect', { class: `sg-card g-${groupKey(t.group)}`, x: c.x, y: c.y, width: c.w, height: c.h, rx: 10 }));
      }
    }

    const reach = (n) => (n.kind === 't' ? n.w / 2 + 3 : n.rad + 3);
    /** Curves leave and enter sideways, so they run in the gaps between the columns instead of across the cards. */
    function edgePath(p, q) {
      const same = Math.abs(p.x - q.x) < COL_W * 0.45;
      const f = (v) => v.toFixed(1);
      if (same) {
        const x1 = p.x + reach(p);
        const x2 = q.x + reach(q);
        const bow = Math.max(x1, x2) + 34 + Math.min(30, Math.abs(p.y - q.y) * 0.08);
        return `M${f(x1)} ${f(p.y)}C${f(bow)} ${f(p.y)} ${f(bow)} ${f(q.y)} ${f(x2)} ${f(q.y)}`;
      }
      const dir = q.x > p.x ? 1 : -1;
      const x1 = p.x + dir * reach(p);
      const x2 = q.x - dir * reach(q);
      const k = Math.max(50, Math.abs(x2 - x1) * 0.5);
      return `M${f(x1)} ${f(p.y)}C${f(x1 + dir * k)} ${f(p.y)} ${f(x2 - dir * k)} ${f(q.y)} ${f(x2)} ${f(q.y)}`;
    }

    function paint() {
      vp.setAttribute('transform', `translate(${view.x.toFixed(1)} ${view.y.toFixed(1)}) scale(${view.k.toFixed(3)})`);
      svg.classList.toggle('zin', view.k >= 0.42 || ui.mode === 'focus');
      for (const n of vis) n.g.setAttribute('transform', `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
      for (const [e, ln] of edgeEls) {
        if (!e.vis) continue;
        ln.setAttribute('d', edgePath(model.byId.get(e.a), model.byId.get(e.b)));
      }
      applyClasses();
      stats.textContent = tr`${vis.filter((n) => n.kind === 't').length} techniques · ${vis.filter((n) => n.kind !== 't').length} items · ${[...edgeEls.keys()].filter((e) => e.vis && e.kind !== 'in' && e.kind !== 'flow').length} links`;
    }

    function applyClasses() {
      const focusId = ui.sel || hoverId;
      const near = new Set();
      if (focusId && model.byId.has(focusId)) {
        near.add(focusId);
        for (const id of model.adj.get(focusId).keys()) near.add(id);
      }
      const q = ui.q.trim().toLowerCase();
      for (const n of vis) {
        const hit = q && `${n.label || ''} ${n.code || ''} ${n.title || ''}`.toLowerCase().includes(q);
        n.hit = Boolean(hit);
        n.g.classList.toggle('dim', Boolean((focusId && !near.has(n.id)) || (q && !hit && n.id !== ui.sel)));
        n.g.classList.toggle('sel', n.id === ui.sel);
        n.g.classList.toggle('hit', Boolean(hit));
        n.g.classList.toggle('pinned', Boolean(n.fixed));
        n.g.classList.toggle('near', near.has(n.id) && n.id !== focusId);
        n.g.setAttribute('aria-pressed', String(n.id === ui.sel));
      }
      for (const [e, ln] of edgeEls) {
        if (!e.vis) continue;
        const hot = focusId && (e.a === focusId || e.b === focusId);
        ln.classList.toggle('hot', Boolean(hot));
        ln.classList.toggle('quiet', !hot && !ui.layers.links && ITEM_LINKS.has(e.kind));
        ln.classList.toggle('dim', Boolean(focusId && !hot));
      }
    }

    function fit() {
      const r = svg.getBoundingClientRect();
      const W = r.width || 900;
      const H = r.height || 600;
      if (!vis.length) return;
      let { x0, y0, x1, y1 } = lay.box;
      for (const n of vis) {
        const hw = n.kind === 't' ? n.w / 2 : n.rad + 4;
        const hh = n.kind === 't' ? n.h / 2 : n.rad + 14;
        x0 = Math.min(x0, n.x - hw); x1 = Math.max(x1, n.x + hw); y0 = Math.min(y0, n.y - hh); y1 = Math.max(y1, n.y + hh);
      }
      let k;
      if (ui.mode === 'focus') {
        stage.style.height = '';
        const H2 = svg.getBoundingClientRect().height || H;
        k = Math.max(0.25, Math.min(1.1, Math.min(W / (x1 - x0 + 60), H2 / (y1 - y0 + 70))));
      } else {
        // Whole graph: fit the width, then size the stage to the content so there is no empty space.
        k = Math.max(0.25, Math.min(1.25, W / (x1 - x0 + 40)));
        stage.style.height = `${Math.round(Math.max(420, Math.min(1500, (y1 - y0) * k + 56)))}px`;
      }
      view.k = k; view.x = W / 2 - ((x0 + x1) / 2) * k;
      view.y = ui.mode === 'focus' ? (svg.getBoundingClientRect().height || H) / 2 - ((y0 + y1) / 2) * k : 14 - y0 * k; // whole graph: start at the top, under the phase headers
    }

    function zoomAt(f, px, py) {
      const k = Math.max(0.2, Math.min(3.5, view.k * f));
      const r = k / view.k;
      view.x = px - (px - view.x) * r; view.y = py - (py - view.y) * r; view.k = k;
    }
    function zoomBy(f) { const r = svg.getBoundingClientRect(); zoomAt(f, r.width / 2, r.height / 2); paint(); }
    function centerOn(n) {
      const r = svg.getBoundingClientRect();
      view.x = r.width / 2 - n.x * view.k; view.y = r.height / 2 - n.y * view.k;
    }

    // ---- layout -------------------------------------------------------------------------------
    function persist() { for (const n of model.nodes) if (n.fixed) POS.set(n.id, { x: n.x, y: n.y, fixed: true }); else POS.delete(n.id); }
    function relayout(a, refit) {
      computeVisible();
      if (refit) fit();
      syncUi();
      paint();
      renderSide();
    }
    function resetLayout() {
      POS.clear();
      for (const n of model.nodes) { n.fixed = false; }
      relayout(1, true);
    }

    // ---- selection ----------------------------------------------------------------------------
    function select(id, o = {}) {
      if (id && !model.byId.has(id)) id = null;
      ui.sel = id;
      if (id && !o.nohist) { ui.hist = ui.hist.slice(0, ui.histPos + 1); if (ui.hist[ui.hist.length - 1] !== id) ui.hist.push(id); ui.histPos = ui.hist.length - 1; }
      if (ui.mode === 'focus') { relayout(0.8, true); } else {
        if (id && o.center && model.byId.get(id).vis) centerOn(model.byId.get(id));
        syncUi(); paint(); renderSide();
      }
    }
    function back() { if (ui.histPos > 0) { ui.histPos -= 1; select(ui.hist[ui.histPos], { center: true, nohist: true }); } }
    function setMode(m) {
      if (m === 'focus' && !ui.sel) { renderSide(tr('Select a node first, then choose Focus to see only its neighbourhood.')); return; }
      ui.mode = m;
      if (m === 'all') stage.style.height = '';
      relayout(0.8, true);
    }
    function syncUi() {
      btnAll.classList.toggle('on', ui.mode === 'all');
      btnFocus.classList.toggle('on', ui.mode === 'focus');
      btnBack.disabled = ui.histPos <= 0;
      depthSel.value = String(ui.depth);
    }
    function open(n) { ctx.go(n.kind === 't' ? n.sec : KINDS[n.kind].sec); }

    // ---- side panel ---------------------------------------------------------------------------
    function chip(n, extra) {
      return h('button', { type: 'button', class: 'sg-link', onclick: () => select(n.id, { center: true }) },
        n.kind === 't' ? n.label : `${n.code} ${trunc(n.title, 34)}`, extra ? h('span', { class: 'muted' }, ` ${extra}`) : null);
    }
    function row(label, value) { return value ? h('div', { class: 'sg-row' }, h('span', { class: 'muted' }, label), h('span', {}, value)) : null; }
    function section(title, items) { return items.length ? h('div', { class: 'sg-sec' }, h('h4', {}, title), h('div', { class: 'sg-list' }, items)) : null; }

    function details(n) {
      const s = n.src;
      const st = ctx.state();
      if (n.kind === 'h') {
        return [
          row(tr('Rank'), n.score ? tr`${n.score.rank} of ${st.hypotheses.length} (weighted inconsistency ${n.score.inconsistency})` : tr('Not rated yet')),
          row(tr('Rated evidence'), n.score ? `${n.score.rated} (${n.score.consistent} consistent, ${n.score.inconsistent} inconsistent)` : ''),
          row(tr('Leading'), n.lead ? tr('Yes, the least inconsistent hypothesis') : ''),
          row(tr('Deception'), s.deception ? tr('This is the deception or false-flag hypothesis') : ''),
          row(tr('Expected but not seen'), s.missing),
        ];
      }
      if (n.kind === 'e') {
        return [
          row(tr('Source'), s.source), row('Type', s.type), row(tr('Date'), s.date),
          row(tr('Source reliability'), s.reliability ? `${s.reliability}${s.infoCredibility || ''} (${(S.RELIABILITY[s.reliability] || '')})` : ''),
          row(tr('Diagnostic value'), n.diag ? n.diag.label : ''),
          row(tr('Sensitivity'), n.critical ? tr('Critical: the ranking changes if this item is removed') : ''),
        ];
      }
      if (n.kind === 'a') {
        return [row(tr('Rating'), S.ASSUMPTION_RATINGS[s.rating] || tr('Not rated')), row(tr('Impact if wrong'), S.LEVELS[s.impact]), row(tr('Commentary'), s.commentary), row(tr('What would change it'), s.whatWouldChange)];
      }
      if (n.kind === 'd') {
        const cls = S.DRIVER_CLASSES[n.cls];
        return [row(tr('Class'), cls ? cls.label : ''), row(tr('Category'), S.DRIVER_CATEGORIES[s.category]), row(tr('Range'), `${s.low || tr('low')} ↔ ${s.high || tr('high')}`),
          row(tr('Impact / uncertainty'), `${s.impact || '?'} / ${s.uncertainty || '?'}`), row(tr('Notes'), s.notes)];
      }
      if (n.kind === 's') {
        return [row(tr('Case type'), s.caseLabel), row(tr('Axes'), s.axes), row(tr('Plausibility / impact'), `${s.plausibility || '?'} / ${s.impact || '?'}`), row(tr('Story'), trunc(s.story, 260))];
      }
      if (n.kind === 'i') {
        const home = st.indicatorFrame === 'hypotheses' ? model.byId.get(`h:${s.home}`) : model.byId.get(`s:${s.home}`);
        return [row('Status', S.INDICATOR_STATUS[s.status] || ''), row(tr('Points to'), home ? `${home.code} ${trunc(home.title, 60)}` : '')];
      }
      if (n.kind === 'j') {
        const band = S.ICD203.find((b) => b.key === s.likelihood);
        return [row(tr('Likelihood'), band ? `${band.term} (${band.range})` : tr('Not set')), row(tr('Confidence'), S.CONFIDENCE[s.confidence] || tr('Not set')), row(tr('Basis'), s.basis)];
      }
      return [];
    }

    const put = (...parts) => side.append(...parts.flat().filter(Boolean));

    function renderSide(note) {
      const n = ui.sel ? model.byId.get(ui.sel) : null;
      side.replaceChildren();
      if (note) side.append(h('p', { class: 'muted small' }, note));
      if (!n) {
        put(h('h3', {}, tr('How to read this')),
          h('p', { class: 'small' }, tr('The panels are the five phases of an analysis, plus the output, numbered in reading order. Each card is a technique, and the circles in it are what you entered there. Arrows show which technique feeds the next. Evidence is joined to the hypotheses it supports (solid) or contradicts (dashed).')),
          h('p', { class: 'small' }, tr('Drag any node to move it, and it stays where you drop it (Reset layout puts everything back). Click one to see where it leads. Double-click a node, or use the button, to open it in its technique. Scroll to zoom, drag the background to pan.')));
        if (model.empty) {
          put(h('div', { class: 'sg-sec' }, h('p', { class: 'small' }, tr('Your project is still empty, so only the techniques show. Load the worked example to see them filled in.')),
            h('button', { type: 'button', class: 'primary', onclick: ctx.loadExample }, tr('Load the worked example'))));
        } else {
          put(section(tr('Start from'), model.nodes.filter((x) => x.kind === 't' && x.count).slice(0, 8).map((x) => chip(x))));
        }
        return;
      }
      const kindName = n.kind === 't' ? tr`Technique · ${n.group}` : KINDS[n.kind].name;
      put(h('div', { class: 'sg-kick' }, kindName), h('h3', { class: 'sg-h' }, n.kind === 't' ? n.label : `${n.code}  ${n.title}`));
      if (n.kind === 't') {
        put(row('Items', n.count ? String(n.count) : tr('None yet')));
        put(section(tr('Feeds'), nbrs(n, (x) => x.edge.kind === 'flow' && x.edge.a === n.id).map((x) => chip(x.n, x.edge.why))));
        put(section(tr('Fed by'), nbrs(n, (x) => x.edge.kind === 'flow' && x.edge.b === n.id).map((x) => chip(x.n, x.edge.why))));
        put(section(tr('Items in it'), nbrs(n, (x) => x.edge.kind === 'in').map((x) => chip(x.n))));
      } else {
        put(details(n));
        put(section(tr('Supported by'), nbrs(n, (x) => x.edge.kind === 'for').map((x) => chip(x.n, x.edge.why.toLowerCase()))));
        put(section(tr('Contradicted by'), nbrs(n, (x) => x.edge.kind === 'against').map((x) => chip(x.n, x.edge.why.toLowerCase()))));
        put(section(tr('Connected'), nbrs(n, (x) => ['uses', 'signal'].includes(x.edge.kind)).map((x) => chip(x.n, x.edge.why))));
        put(section(tr('Lives in'), nbrs(n, (x) => x.edge.kind === 'in').map((x) => chip(x.n))));
      }
      const target = n.kind === 't' ? n.label : byTitle(KINDS[n.kind].sec);
      put(h('div', { class: 'sg-actions' },
        h('button', { type: 'button', class: 'primary', onclick: () => open(n) }, `Open ${target}`),
        h('button', { type: 'button', onclick: () => setMode(ui.mode === 'focus' ? 'all' : 'focus') }, ui.mode === 'focus' ? tr('Show everything') : tr('Focus here')),
        n.fixed ? h('button', { type: 'button', onclick: () => { n.fixed = false; persist(); relayout(0, false); } }, tr('Unpin')) : null));
    }
    function byTitle(secId) { const t = model.byId.get(`t:${secId}`); return t ? t.label : secId; }

    // ---- pointer: drag a node, pan the background, click to select, double-click to open ------
    const pos = (ev) => { const r = svg.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    const toWorld = (p) => ({ x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k });

    svg.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const g = ev.target.closest('.sg-n');
      const p = pos(ev);
      try { svg.setPointerCapture(ev.pointerId); } catch (err) { /* no active pointer: dragging still works while it stays over the graph */ }
      if (g) {
        const n = model.byId.get(g.dataset.id);
        const w = toWorld(p);
        drag = { n, id: ev.pointerId, dx: n.x - w.x, dy: n.y - w.y, sx: p.x, sy: p.y, moved: false };
      } else pan = { id: ev.pointerId, sx: p.x, sy: p.y, vx: view.x, vy: view.y, moved: false };
    });
    svg.addEventListener('pointermove', (ev) => {
      const p = pos(ev);
      if (drag && ev.pointerId === drag.id) {
        if (!drag.moved && Math.hypot(p.x - drag.sx, p.y - drag.sy) < 4) return;
        drag.moved = true;
        const w = toWorld(p);
        drag.n.x = w.x + drag.dx; drag.n.y = w.y + drag.dy; drag.n.fixed = ui.mode !== 'focus'; drag.n.vx = 0; drag.n.vy = 0;
        svg.classList.add('dragging');
        paint();
      } else if (pan && ev.pointerId === pan.id) {
        if (Math.hypot(p.x - pan.sx, p.y - pan.sy) > 3) pan.moved = true;
        view.x = pan.vx + (p.x - pan.sx); view.y = pan.vy + (p.y - pan.sy);
        paint();
      } else {
        const g = ev.target.closest && ev.target.closest('.sg-n');
        const id = g ? g.dataset.id : null;
        if (id !== hoverId) { hoverId = id; applyClasses(); }
      }
    });
    function release(ev) {
      if (drag && ev.pointerId === drag.id) {
        const { n, moved } = drag;
        drag = null;
        svg.classList.remove('dragging');
        if (moved) { if (ui.mode !== 'focus') persist(); renderSide(); } else {
          const now = Date.now();
          if (lastTap.id === n.id && now - lastTap.t < 380) { lastTap = { id: null, t: 0 }; open(n); return; }
          lastTap = { id: n.id, t: now };
          select(n.id);
        }
      } else if (pan && ev.pointerId === pan.id) {
        const { moved } = pan;
        pan = null;
        if (!moved && ui.sel && ui.mode !== 'focus') select(null);
      }
    }
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', () => { drag = null; pan = null; svg.classList.remove('dragging'); });
    svg.addEventListener('pointerleave', () => { if (hoverId) { hoverId = null; applyClasses(); } });
    svg.addEventListener('wheel', (ev) => { ev.preventDefault(); const p = pos(ev); zoomAt(Math.exp(-ev.deltaY * 0.0015), p.x, p.y); paint(); }, { passive: false });
    svg.addEventListener('keydown', (ev) => {
      const g = ev.target.closest && ev.target.closest('.sg-n');
      if (!g) return;
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(g.dataset.id, { center: true }); }
      if (ev.key === 'Escape') { if (ui.mode === 'focus') setMode('all'); else select(null); }
    });
    svg.addEventListener('focusin', (ev) => { const g = ev.target.closest('.sg-n'); if (g) { hoverId = g.dataset.id; applyClasses(); } });
    svg.addEventListener('focusout', () => { hoverId = null; applyClasses(); });

    search.addEventListener('input', () => {
      ui.q = search.value;
      applyClasses();
      const n = vis.filter((x) => x.hit).length;
      hits.textContent = ui.q.trim() ? tr`${n} match${n === 1 ? '' : 'es'}` : '';
    });
    search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { const first = vis.find((x) => x.hit); if (first) select(first.id, { center: true }); }
      if (ev.key === 'Escape') { search.value = ''; ui.q = ''; hits.textContent = ''; applyClasses(); }
    });

    function legend() {
      const item = (cls, label) => h('span', { class: 'sg-lg' }, h('i', { class: cls }), label);
      return h('div', { class: 'sg-legend small muted' },
        h('span', { class: 'sg-lg' }, h('i', { class: 'lg-box' }), tr('Technique')),
        Object.entries(KINDS).map(([k, v]) => item(`lg-dot k-${k}`, `${k.toUpperCase()} ${v.name}`)),
        item('lg-ring', tr('Leading hypothesis, critical evidence, unsupported assumption, critical driver or wildcard')),
        item('lg-for', tr('Supports')), item('lg-against', tr('Contradicts')));
    }

    // ---- start --------------------------------------------------------------------------------
    computeVisible();
    syncUi();
    renderSide();
    // The stage has no size until it is in the page, so fit on the next frame.
    requestAnimationFrame(() => { fit(); paint(); });
    return root;
  }

  return { render };
});
