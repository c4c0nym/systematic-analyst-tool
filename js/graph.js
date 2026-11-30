/*
 * SAT graph view: the whole analysis as one map you can drag around and click through.
 *
 * Boxes are the techniques, coloured by group; circles are what you entered in them
 * (hypotheses, evidence, assumptions, drivers, scenarios, indicators, judgments). Evidence is joined
 * to the hypotheses it is consistent or inconsistent with, scenarios to their two drivers, indicators
 * to the scenario or hypothesis they point to. Positions come from a small force layout; dragging a
 * node pins it where you drop it. Everything is built from the project in memory with DOM calls and
 * text nodes (never HTML strings), so it fits the page's strict Content-Security-Policy.
 *
 * Loaded before app.js, which calls SATGraph.render(ctx) when the Graph section is opened.
 */
(function () {
  'use strict';

  const S = window.SAT;
  const NS = 'http://www.w3.org/2000/svg';

  // Which techniques hand their results to which (the arrows between the boxes).
  const FLOW = [
    ['starburst', 'evidence', 'questions say what to collect'],
    ['timeline', 'evidence', 'dated events become evidence'],
    ['evidence', 'ach', 'evidence is rated against hypotheses'],
    ['assumptions', 'ach', 'assumptions shape the hypotheses'],
    ['deception', 'ach', 'deception checks add a false-flag hypothesis'],
    ['ach', 'judgments', 'the leading hypothesis becomes a judgment'],
    ['drivers', 'scenarios', 'critical drivers become scenario axes'],
    ['scenarios', 'indicators', 'scenarios need indicators'],
    ['scenarios', 'judgments', 'futures become forward-looking judgments'],
    ['challenge', 'judgments', 'contrarian views test the judgments'],
    ['assumptions', 'uncertainties', 'unsupported assumptions'],
    ['drivers', 'uncertainties', 'critical drivers'],
    ['ach', 'uncertainties', 'critical evidence and missing evidence'],
    ['starburst', 'uncertainties', 'questions with no evidence'],
    ['timeline', 'uncertainties', 'gaps in the chronology'],
    ['challenge', 'uncertainties', 'self-critique concerns'],
    ['judgments', 'report', 'judgments lead the report'],
    ['uncertainties', 'report', 'uncertainties and requirements'],
    ['judgments', 'decision', 'judgments feed the decision'],
  ];

  const KINDS = {
    h: { name: 'Hypothesis', sec: 'ach', layer: 'diag' },
    e: { name: 'Evidence', sec: 'evidence', layer: 'diag' },
    a: { name: 'Assumption', sec: 'assumptions', layer: 'diag' },
    d: { name: 'Driver', sec: 'drivers', layer: 'future' },
    s: { name: 'Scenario', sec: 'scenarios', layer: 'future' },
    i: { name: 'Indicator', sec: 'indicators', layer: 'future' },
    j: { name: 'Judgment', sec: 'judgments', layer: 'out' },
  };

  const LAYERS = [
    ['flow', 'Technique flow'],
    ['links', 'Evidence links'],
    ['diag', 'Hypotheses, evidence, assumptions'],
    ['future', 'Drivers, scenarios, indicators'],
    ['out', 'Judgments'],
  ];

  // Spring length and strength per edge kind.
  const SPRING = { in: [100, 0.08], flow: [260, 0.006], for: [340, 0.0012], against: [340, 0.0012], uses: [110, 0.03], signal: [100, 0.03] };

  // Kept between renders, so the app re-rendering never reshuffles what the user arranged.
  const POS = new Map();
  const ui = {
    mode: 'all', depth: 2, sel: null, q: '', hist: [], histPos: -1,
    layers: { flow: true, links: true, diag: true, future: true, out: true },
  };
  let raf = 0;

  const trunc = (t, n) => S.truncate(String(t || ''), n);
  const groupKey = (g) => String(g || '').toLowerCase().replace(/[^a-z]+/g, '');

  /** Seeded random numbers, so the same project always settles into the same picture. */
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function hash(str) {
    let x = 2166136261;
    for (let i = 0; i < str.length; i += 1) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); }
    return x >>> 0;
  }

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
      add({ id: `h:${hp.id}`, kind: 'h', code: `H${i + 1}`, title: hp.text || `Hypothesis ${i + 1}`, src: hp,
        score: rankOf.get(hp.id) || null, lead: Boolean(ach && ach.leaders.includes(hp.id)) });
    });
    st.evidence.forEach((e, i) => {
      add({ id: `e:${e.id}`, kind: 'e', code: `E${i + 1}`, title: e.text || `Evidence ${i + 1}`, src: e,
        critical: critical.has(e.id), diag: ach ? ach.diagnosticity[e.id] : null });
    });
    st.assumptions.forEach((a, i) => {
      add({ id: `a:${a.id}`, kind: 'a', code: `A${i + 1}`, title: a.text || `Assumption ${i + 1}`, src: a, weak: a.rating === 'unsupported' });
    });
    st.drivers.forEach((d, i) => {
      add({ id: `d:${d.id}`, kind: 'd', code: `D${i + 1}`, title: d.name || `Driver ${i + 1}`, src: d, cls: S.classifyDriver(d) });
    });
    const scenarios = S.scenarioList(st.scenarios, st.drivers, st.scenarioDrivers);
    scenarios.forEach((sc, i) => {
      add({ id: `s:${sc.key}`, kind: 's', code: `S${i + 1}`, title: sc.title || sc.axes, src: sc, wild: sc.wildcard });
    });
    st.indicators.forEach((ind, i) => {
      add({ id: `i:${ind.id}`, kind: 'i', code: `I${i + 1}`, title: ind.text || `Indicator ${i + 1}`, src: ind, seen: ind.status === 'observed' });
    });
    st.judgments.forEach((j, i) => {
      add({ id: `j:${j.id}`, kind: 'j', code: `J${i + 1}`, title: j.text || `Judgment ${i + 1}`, src: j });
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
      const [x, y] = sc.key.split('|');
      link(`s:${sc.key}`, `d:${x}`, 'uses', 'axis of this scenario');
      link(`s:${sc.key}`, `d:${y}`, 'uses', 'axis of this scenario');
    }
    for (const ind of st.indicators) {
      if (!ind.home) continue;
      link(`i:${ind.id}`, st.indicatorFrame === 'hypotheses' ? `h:${ind.home}` : `s:${ind.home}`, 'signal', 'points to');
    }

    const adj = new Map(nodes.map((n) => [n.id, new Map()]));
    for (const e of edges) { adj.get(e.a).set(e.b, e); adj.get(e.b).set(e.a, e); }
    return { nodes, edges, byId, adj, empty: nodes.every((n) => n.kind === 't') };
  }

  function sizeNode(n) {
    if (n.kind === 't') {
      n.h = 38;
      n.w = Math.round(n.label.length * 9.2 + 34 + (n.count ? 28 : 0));
      n.rad = Math.max(52, n.w * 0.46);
    } else {
      n.rad = n.kind === 'h' ? 17 : 14;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Layout: a small force simulation. Techniques sit on an ellipse in section order, items cluster
  // round their technique, links pull related nodes together.
  // ---------------------------------------------------------------------------------------------
  function seedPositions(model) {
    const techs = model.nodes.filter((n) => n.kind === 't');
    // Techniques with many items get a wider slice of the ring, so their circles have room.
    const items = new Map();
    for (const n of model.nodes) if (n.kind !== 't') items.set(KINDS[n.kind].sec, (items.get(KINDS[n.kind].sec) || 0) + 1);
    const weights = techs.map((n) => 1 + (items.get(n.sec) || 0) / 5);
    const total = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    techs.forEach((n, i) => {
      const a = -Math.PI / 2 + (acc + weights[i] / 2) * 2 * Math.PI / total;
      acc += weights[i];
      n.reach = 92 + 7 * Math.sqrt(items.get(n.sec) || 0);
      n.anchor = { x: Math.cos(a) * 560, y: Math.sin(a) * 340 };
    });
    for (const n of model.nodes) {
      sizeNode(n);
      const saved = POS.get(n.id);
      if (saved) { n.x = saved.x; n.y = saved.y; n.fixed = saved.fixed; n.vx = 0; n.vy = 0; continue; }
      const r = rng(hash(n.id));
      if (n.kind === 't') { n.x = n.anchor.x; n.y = n.anchor.y; }
      else {
        const home = model.byId.get(`t:${KINDS[n.kind].sec}`);
        const a = r() * Math.PI * 2;
        const d = 95 + r() * 40;
        n.x = home.anchor.x + Math.cos(a) * d;
        n.y = home.anchor.y + Math.sin(a) * d;
      }
      n.vx = 0; n.vy = 0; n.fixed = false;
    }
  }

  function stepForces(model, vis, alpha, spread) {
    const V = vis;
    const rep = 3600 * spread;
    for (let i = 0; i < V.length; i += 1) {
      const p = V[i];
      for (let j = i + 1; j < V.length; j += 1) {
        const q = V[j];
        let dx = q.x - p.x;
        let dy = q.y - p.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > 280000 * spread) continue;
        if (d2 < 25) { dx = (i % 2 ? 1 : -1) * 3; dy = (j % 2 ? 1 : -1) * 3; d2 = 25; }
        const d = Math.sqrt(d2);
        const c = (p.kind === 't' ? 3 : 1) * (q.kind === 't' ? 3 : 1);
        const f = (rep * c) / d2 * alpha;
        const ux = dx / d;
        const uy = dy / d;
        if (!p.fixed) { p.vx -= ux * f; p.vy -= uy * f; }
        if (!q.fixed) { q.vx += ux * f; q.vy += uy * f; }
        const min = p.rad + q.rad + (p.kind === 't' || q.kind === 't' ? 10 : 7);
        if (d < min) {
          const push = (min - d) * 0.5;
          if (!p.fixed) { p.x -= ux * push; p.y -= uy * push; }
          if (!q.fixed) { q.x += ux * push; q.y += uy * push; }
        }
      }
    }
    for (const e of model.edges) {
      const p = model.byId.get(e.a);
      const q = model.byId.get(e.b);
      if (!p.vis || !q.vis) continue;
      const [len0, k] = SPRING[e.kind];
      const hub = e.kind === 'in' ? q : null;
      const len = (hub && hub.reach ? hub.reach : len0) * (spread > 1 ? 1.5 : 1);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (d - len) * k * alpha;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      if (!p.fixed) { p.vx += fx; p.vy += fy; }
      if (!q.fixed) { q.vx -= fx; q.vy -= fy; }
    }
    for (const n of V) {
      if (n.fixed) { n.vx = 0; n.vy = 0; continue; }
      if (n.kind === 't' && spread === 1) { n.vx += (n.anchor.x - n.x) * 0.09 * alpha; n.vy += (n.anchor.y - n.y) * 0.09 * alpha; }
      n.vx -= n.x * 0.003 * alpha;
      n.vy -= n.y * 0.005 * alpha;
      n.vx *= 0.6; n.vy *= 0.6;
      n.x += n.vx; n.y += n.vy;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // View
  // ---------------------------------------------------------------------------------------------
  function render(ctx) {
    cancelAnimationFrame(raf);
    const { h } = ctx;
    const model = buildModel(ctx);
    seedPositions(model);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let vis = [];
    let alpha = 0;
    let hoverId = null;
    let drag = null;
    let pan = null;
    let lastTap = { id: null, t: 0 };
    const view = { x: 0, y: 0, k: 1 };
    const els = new Map();     // node id -> <g>
    const edgeEls = new Map(); // edge -> <line>

    const svg = h('svg', { class: 'sg-svg', role: 'group', tabindex: '-1',
      'aria-label': 'Graph of the analysis. Tab moves between nodes, Enter selects one, drag moves it.' });
    const defs = document.createElementNS(NS, 'defs');
    const marker = document.createElementNS(NS, 'marker');
    marker.setAttribute('id', 'sg-arrow'); marker.setAttribute('viewBox', '0 0 10 10'); marker.setAttribute('refX', '9'); marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7'); marker.setAttribute('markerHeight', '7'); marker.setAttribute('orient', 'auto-start-reverse');
    const tri = document.createElementNS(NS, 'path'); tri.setAttribute('d', 'M0 0 10 5 0 10z'); tri.setAttribute('class', 'sg-arrowhead');
    marker.append(tri); defs.append(marker); svg.append(defs);
    const vp = h('g', { class: 'sg-vp' });
    const gEdges = h('g', {});
    const gNodes = h('g', {});
    vp.append(gEdges, gNodes);
    svg.append(vp);

    // ---- toolbar and panels -------------------------------------------------------------------
    const stats = h('div', { class: 'sg-stats' });
    const side = h('aside', { class: 'sg-side card', 'aria-live': 'polite', 'aria-label': 'Details of the selected node' });
    const hits = h('span', { class: 'sg-hits muted small', 'aria-live': 'polite' });
    const search = h('input', { type: 'search', placeholder: 'Find a technique or item   ( / )', 'aria-label': 'Find in the graph', autocomplete: 'off', spellcheck: 'false', value: ui.q });
    const btnAll = h('button', { type: 'button', onclick: () => setMode('all') }, 'Whole graph');
    const btnFocus = h('button', { type: 'button', onclick: () => setMode('focus') }, 'Focus');
    const depthSel = h('select', { 'aria-label': 'Focus depth', onchange: (ev) => { ui.depth = Number(ev.target.value); relayout(0.7, true); } },
      [1, 2, 3].map((d) => h('option', { value: d, selected: d === ui.depth ? 'selected' : null }, d)));
    const btnBack = h('button', { type: 'button', title: 'Back to the previous node', onclick: back }, '← Back');
    const stage = h('div', { class: 'sg-stage' }, svg, stats);
    const layerBtns = LAYERS.map(([key, label]) => h('button', {
      type: 'button', class: 'sg-chip', 'aria-pressed': String(ui.layers[key]),
      onclick: (ev) => { ui.layers[key] = !ui.layers[key]; ev.currentTarget.setAttribute('aria-pressed', String(ui.layers[key])); relayout(0.7, true); },
    }, label));

    const root = h('div', { class: 'sg' },
      h('div', { class: 'sg-bar' },
        search, hits,
        h('div', { class: 'sg-seg', role: 'group', 'aria-label': 'What to show' }, btnAll, btnFocus),
        h('label', { class: 'sg-depth muted small' }, 'Depth ', depthSel),
        h('div', { class: 'sg-zoom' }, btnBack,
          h('button', { type: 'button', onclick: () => { fit(); paint(); } }, 'Fit'),
          h('button', { type: 'button', 'aria-label': 'Zoom in', onclick: () => zoomBy(1.3) }, '+'),
          h('button', { type: 'button', 'aria-label': 'Zoom out', onclick: () => zoomBy(1 / 1.3) }, '−'),
          h('button', { type: 'button', title: 'Unpin every node and lay the graph out again', onclick: resetLayout }, 'Reset layout'))),
      h('div', { class: 'sg-bar sg-layers', role: 'group', 'aria-label': 'Layers' }, layerBtns),
      h('div', { class: 'sg-body' }, stage, side),
      legend());

    // ---- nodes --------------------------------------------------------------------------------
    for (const e of model.edges) {
      const ln = h('line', { class: `sg-e e-${e.kind}` });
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
          h('text', { class: 'sg-t', x: n.count ? -10 : 2, y: 5.5, 'text-anchor': 'middle' }, n.label));
        if (n.count) g.append(h('text', { class: 'sg-cnt', x: n.w / 2 - 17, y: 5, 'text-anchor': 'middle' }, n.count));
      } else {
        g.append(h('circle', { class: 'sg-dot', r: n.rad }));
        if (n.lead || n.critical || n.weak || n.wild || n.cls === 'critical') g.append(h('circle', { class: 'sg-ring', r: n.rad + 3.5 }));
        g.append(h('text', { class: 'sg-c', y: 4, 'text-anchor': 'middle' }, n.code),
          h('text', { class: 'sg-lbl', y: n.rad + 13, 'text-anchor': 'middle' }, trunc(n.title, 26)),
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
      const edgeOk = (e) => set.has(e.a) && set.has(e.b) && (e.kind !== 'flow' || ui.layers.flow) && (e.kind !== 'for' && e.kind !== 'against' || ui.layers.links);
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
        set = seen;
      }
      for (const n of model.nodes) n.vis = set.has(n.id);
      vis = model.nodes.filter((n) => n.vis);
      for (const [e, ln] of edgeEls) {
        e.vis = set.has(e.a) && set.has(e.b) && edgeOk(e);
        ln.classList.toggle('off', !e.vis);
      }
      for (const n of model.nodes) n.g.classList.toggle('off', !n.vis);
    }

    function edgeEnd(n, ux, uy) {
      if (n.kind !== 't') return n.rad + 2;
      const tx = ux ? (n.w / 2) / Math.abs(ux) : Infinity;
      const ty = uy ? (n.h / 2) / Math.abs(uy) : Infinity;
      return Math.min(tx, ty) + 3;
    }

    function paint() {
      vp.setAttribute('transform', `translate(${view.x.toFixed(1)} ${view.y.toFixed(1)}) scale(${view.k.toFixed(3)})`);
      svg.classList.toggle('zin', view.k >= 1.15 || ui.mode === 'focus');
      for (const n of vis) n.g.setAttribute('transform', `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
      for (const [e, ln] of edgeEls) {
        if (!e.vis) continue;
        const p = model.byId.get(e.a);
        const q = model.byId.get(e.b);
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        const ux = dx / d;
        const uy = dy / d;
        const s = edgeEnd(p, ux, uy);
        const t = edgeEnd(q, ux, uy);
        ln.setAttribute('x1', (p.x + ux * s).toFixed(1)); ln.setAttribute('y1', (p.y + uy * s).toFixed(1));
        ln.setAttribute('x2', (q.x - ux * t).toFixed(1)); ln.setAttribute('y2', (q.y - uy * t).toFixed(1));
      }
      applyClasses();
      stats.textContent = `${vis.filter((n) => n.kind === 't').length} techniques · ${vis.filter((n) => n.kind !== 't').length} items · ${[...edgeEls.keys()].filter((e) => e.vis && e.kind !== 'in' && e.kind !== 'flow').length} links`;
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
        ln.classList.toggle('dim', Boolean(focusId && !hot));
      }
    }

    function fit() {
      const r = svg.getBoundingClientRect();
      const W = r.width || 900;
      const H = r.height || 600;
      if (!vis.length) return;
      let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
      for (const n of vis) {
        const hw = n.kind === 't' ? n.w / 2 : n.rad + 4;
        const hh = n.kind === 't' ? n.h / 2 : n.rad + 14;
        x0 = Math.min(x0, n.x - hw); x1 = Math.max(x1, n.x + hw); y0 = Math.min(y0, n.y - hh); y1 = Math.max(y1, n.y + hh);
      }
      const k = Math.max(0.25, Math.min(ui.mode === 'focus' ? 1.1 : 1.6, Math.min(W / (x1 - x0 + 60), H / (y1 - y0 + 70))));
      view.k = k; view.x = W / 2 - ((x0 + x1) / 2) * k; view.y = H / 2 - ((y0 + y1) / 2) * k;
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

    // ---- simulation ---------------------------------------------------------------------------
    function persist() { for (const n of model.nodes) POS.set(n.id, { x: n.x, y: n.y, fixed: n.fixed }); }
    function tick() {
      stepForces(model, vis, alpha, ui.mode === 'focus' ? 1.7 : 1);
      alpha *= 0.985;
      paint();
      if (alpha > 0.02 && svg.isConnected) raf = requestAnimationFrame(tick);
      else persist();
    }
    function heat(a) {
      alpha = Math.max(alpha, a);
      cancelAnimationFrame(raf);
      if (reduce) { for (let i = 0; i < 260; i += 1) { stepForces(model, vis, alpha, ui.mode === 'focus' ? 1.7 : 1); alpha *= 0.985; } persist(); paint(); }
      else raf = requestAnimationFrame(tick);
    }
    function relayout(a, refit) {
      computeVisible();
      for (let i = 0; i < 90; i += 1) { stepForces(model, vis, 0.6, ui.mode === 'focus' ? 1.7 : 1); }
      if (refit) fit();
      syncUi();
      paint();
      heat(a);
      renderSide();
    }
    function resetLayout() {
      POS.clear();
      for (const n of model.nodes) { n.fixed = false; }
      seedPositions(model);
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
      if (m === 'focus' && !ui.sel) { renderSide('Select a node first, then choose Focus to see only its neighbourhood.'); return; }
      ui.mode = m;
      relayout(0.8, true);
    }
    function syncUi() {
      btnAll.classList.toggle('on', ui.mode === 'all');
      btnFocus.classList.toggle('on', ui.mode === 'focus');
      btnBack.disabled = ui.histPos <= 0;
      depthSel.disabled = ui.mode !== 'focus';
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
          row('Rank', n.score ? `${n.score.rank} of ${st.hypotheses.length} (weighted inconsistency ${n.score.inconsistency})` : 'Not rated yet'),
          row('Rated evidence', n.score ? `${n.score.rated} (${n.score.consistent} consistent, ${n.score.inconsistent} inconsistent)` : ''),
          row('Leading', n.lead ? 'Yes, the least inconsistent hypothesis' : ''),
          row('Deception', s.deception ? 'This is the deception or false-flag hypothesis' : ''),
          row('Expected but not seen', s.missing),
        ];
      }
      if (n.kind === 'e') {
        return [
          row('Source', s.source), row('Type', s.type), row('Date', s.date),
          row('Source reliability', s.reliability ? `${s.reliability}${s.infoCredibility || ''} (${(S.RELIABILITY[s.reliability] || '')})` : ''),
          row('Diagnostic value', n.diag ? n.diag.label : ''),
          row('Sensitivity', n.critical ? 'Critical: the ranking changes if this item is removed' : ''),
        ];
      }
      if (n.kind === 'a') {
        return [row('Rating', S.ASSUMPTION_RATINGS[s.rating] || 'Not rated'), row('Impact if wrong', S.LEVELS[s.impact]), row('Commentary', s.commentary), row('What would change it', s.whatWouldChange)];
      }
      if (n.kind === 'd') {
        const cls = S.DRIVER_CLASSES[n.cls];
        return [row('Class', cls ? cls.label : ''), row('Category', S.DRIVER_CATEGORIES[s.category]), row('Range', `${s.low || 'low'} ↔ ${s.high || 'high'}`),
          row('Impact / uncertainty', `${s.impact || '?'} / ${s.uncertainty || '?'}`), row('Notes', s.notes)];
      }
      if (n.kind === 's') {
        return [row('Axes', s.axes), row('Plausibility / impact', `${s.plausibility || '?'} / ${s.impact || '?'}`), row('Wildcard', n.wild ? 'Low plausibility, high impact: do not ignore' : ''), row('Story', trunc(s.story, 260))];
      }
      if (n.kind === 'i') {
        const home = st.indicatorFrame === 'hypotheses' ? model.byId.get(`h:${s.home}`) : model.byId.get(`s:${s.home}`);
        return [row('Status', S.INDICATOR_STATUS[s.status] || ''), row('Points to', home ? `${home.code} ${trunc(home.title, 60)}` : '')];
      }
      if (n.kind === 'j') {
        const band = S.ICD203.find((b) => b.key === s.likelihood);
        return [row('Likelihood', band ? `${band.term} (${band.range})` : 'Not set'), row('Confidence', S.CONFIDENCE[s.confidence] || 'Not set'), row('Basis', s.basis)];
      }
      return [];
    }

    const put = (...parts) => side.append(...parts.flat().filter(Boolean));

    function renderSide(note) {
      const n = ui.sel ? model.byId.get(ui.sel) : null;
      side.replaceChildren();
      if (note) side.append(h('p', { class: 'muted small' }, note));
      if (!n) {
        put(h('h3', {}, 'How to read this'),
          h('p', { class: 'small' }, 'Boxes are the techniques, coloured by group; arrows show which one feeds the next. Circles are what you entered in them. Evidence is joined to the hypotheses it supports (solid) or contradicts (dashed).'),
          h('p', { class: 'small' }, 'Drag any node to move it, and it stays where you drop it. Click one to see where it leads. Double-click a node, or use the button, to open it in its technique. Scroll to zoom, drag the background to pan.'));
        if (model.empty) {
          put(h('div', { class: 'sg-sec' }, h('p', { class: 'small' }, 'Your project is still empty, so only the techniques show. Load the worked example to see them filled in.'),
            h('button', { type: 'button', class: 'primary', onclick: ctx.loadExample }, 'Load the worked example')));
        } else {
          put(section('Start from', model.nodes.filter((x) => x.kind === 't' && x.count).slice(0, 8).map((x) => chip(x))));
        }
        return;
      }
      const kindName = n.kind === 't' ? `Technique · ${n.group}` : KINDS[n.kind].name;
      put(h('div', { class: 'sg-kick' }, kindName), h('h3', { class: 'sg-h' }, n.kind === 't' ? n.label : `${n.code}  ${n.title}`));
      if (n.kind === 't') {
        put(row('Items', n.count ? String(n.count) : 'None yet'));
        put(section('Feeds', nbrs(n, (x) => x.edge.kind === 'flow' && x.edge.a === n.id).map((x) => chip(x.n, x.edge.why))));
        put(section('Fed by', nbrs(n, (x) => x.edge.kind === 'flow' && x.edge.b === n.id).map((x) => chip(x.n, x.edge.why))));
        put(section('Items in it', nbrs(n, (x) => x.edge.kind === 'in').map((x) => chip(x.n))));
      } else {
        put(details(n));
        put(section('Supported by', nbrs(n, (x) => x.edge.kind === 'for').map((x) => chip(x.n, x.edge.why.toLowerCase()))));
        put(section('Contradicted by', nbrs(n, (x) => x.edge.kind === 'against').map((x) => chip(x.n, x.edge.why.toLowerCase()))));
        put(section('Connected', nbrs(n, (x) => ['uses', 'signal'].includes(x.edge.kind)).map((x) => chip(x.n, x.edge.why))));
        put(section('Lives in', nbrs(n, (x) => x.edge.kind === 'in').map((x) => chip(x.n))));
      }
      const target = n.kind === 't' ? n.label : byTitle(KINDS[n.kind].sec);
      put(h('div', { class: 'sg-actions' },
        h('button', { type: 'button', class: 'primary', onclick: () => open(n) }, `Open ${target}`),
        h('button', { type: 'button', onclick: () => setMode(ui.mode === 'focus' ? 'all' : 'focus') }, ui.mode === 'focus' ? 'Show everything' : 'Focus here'),
        n.fixed ? h('button', { type: 'button', onclick: () => { n.fixed = false; persist(); heat(0.5); renderSide(); } }, 'Unpin') : null));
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
        drag.n.x = w.x + drag.dx; drag.n.y = w.y + drag.dy; drag.n.fixed = true; drag.n.vx = 0; drag.n.vy = 0;
        svg.classList.add('dragging');
        heat(0.35); paint();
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
        if (moved) { persist(); renderSide(); } else {
          const now = Date.now();
          if (lastTap.id === n.id && now - lastTap.t < 380) { lastTap = { id: null, t: 0 }; open(n); return; }
          lastTap = { id: n.id, t: now };
          select(n.id);
        }
      } else if (pan && ev.pointerId === pan.id) {
        const { moved } = pan;
        pan = null;
        if (!moved && ui.sel) select(null);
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
      if (ev.key === 'Escape') select(null);
    });
    svg.addEventListener('focusin', (ev) => { const g = ev.target.closest('.sg-n'); if (g) { hoverId = g.dataset.id; applyClasses(); } });
    svg.addEventListener('focusout', () => { hoverId = null; applyClasses(); });

    search.addEventListener('input', () => {
      ui.q = search.value;
      applyClasses();
      const n = vis.filter((x) => x.hit).length;
      hits.textContent = ui.q.trim() ? `${n} match${n === 1 ? '' : 'es'}` : '';
    });
    search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { const first = vis.find((x) => x.hit); if (first) select(first.id, { center: true }); }
      if (ev.key === 'Escape') { search.value = ''; ui.q = ''; hits.textContent = ''; applyClasses(); }
    });

    function legend() {
      const item = (cls, label) => h('span', { class: 'sg-lg' }, h('i', { class: cls }), label);
      return h('div', { class: 'sg-legend small muted' },
        h('span', { class: 'sg-lg' }, h('i', { class: 'lg-box' }), 'Technique'),
        Object.entries(KINDS).map(([k, v]) => item(`lg-dot k-${k}`, `${k.toUpperCase()} ${v.name}`)),
        item('lg-ring', 'Leading hypothesis, critical evidence, unsupported assumption, critical driver or wildcard'),
        item('lg-for', 'Supports'), item('lg-against', 'Contradicts'));
    }

    // ---- start --------------------------------------------------------------------------------
    computeVisible();
    for (let i = 0; i < (POS.size ? 40 : 260); i += 1) stepForces(model, vis, Math.max(0.05, 1 - i / 200), 1);
    syncUi();
    renderSide();
    // The stage has no size until it is in the page, so fit on the next frame.
    requestAnimationFrame(() => { fit(); paint(); persist(); if (!reduce) heat(0.25); });
    return root;
  }

  window.SATGraph = { render };
}());
