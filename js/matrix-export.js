/* Presentation export. Use standalone SVG shapes and text so slide editors do
 * not need HTML, the app stylesheet, external fonts or a screenshot of the UI. */
(function (root) {
  'use strict';

  const WIDTH = 1600;
  const FONT = 'Arial, sans-serif';
  const LIGHT_SLIDE = { ink: '#1d2a2e', muted: '#506267', axis: '#38829b', outline: '#cfdadc' };
  const DARK_SLIDE = { ink: '#f5f9ff', muted: '#ceddeb', axis: '#78d6eb', outline: '#8096ac' };

  // Keep the text as individual SVG lines. Break even an unspaced name if needed.
  function wrap(value, width, measure) {
    const lines = [];
    let line = '';
    const clean = String(value || '').replace(/[\x00-\x1f\ufffe\uffff]/g, ' ').trim();
    for (const word of clean.split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (measure(next) <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && measure(line + char) > width) { lines.push(line); line = ''; }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  // Solid fills are supported by slide editors that ignore CSS color-mix.
  function tint(hex, amount, base = '#ffffff') {
    const channel = (i) => {
      const from = parseInt(base.slice(i, i + 2), 16);
      const to = parseInt(hex.slice(i, i + 2), 16);
      return Math.round(from + (to - from) * amount).toString(16).padStart(2, '0');
    };
    return '#' + channel(1) + channel(3) + channel(5);
  }

  const TLP_COLORS = { 'TLP:CLEAR': '#ffffff', 'TLP:GREEN': '#33ff00', 'TLP:AMBER': '#ffc000', 'TLP:AMBER+STRICT': '#ffc000', 'TLP:RED': '#ff2b2b' };
  const TLP_BAND = 48;

  // The label sits in its own band above and below the drawing, right-aligned.
  function mark(h, shapes, height, tlp, transparent) {
    const total = height + 2 * TLP_BAND;
    const label = (top) => [
      h('rect', { x: WIDTH - 308, y: top + 8, width: 284, height: 32, rx: 0, fill: '#000000' }),
      h('text', { x: WIDTH - 32, y: top + 31, fill: TLP_COLORS[tlp], 'font-size': 22, 'font-weight': 700, 'text-anchor': 'end', 'font-family': FONT }, tlp),
    ];
    return { total, nodes: [
      ...(transparent ? [] : [h('rect', { x: 0, y: 0, width: WIDTH, height: total, rx: 0, fill: '#ffffff' })]),
      h('g', { transform: `translate(0 ${TLP_BAND})` }, shapes),
      ...label(0), ...label(height + TLP_BAND),
    ] };
  }

  function render(plot, S, h, ctx, background = 'white', tlp = '') {
    const { x, y, cells } = plot;
    const dark = background === 'transparent-dark';
    const transparent = dark || background === 'transparent-light';
    const { ink, muted, axis, outline } = dark ? DARK_SLIDE : LIGHT_SLIDE;
    const pad = x ? 284 : 48;
    const gap = 64;
    const cardW = (WIDTH - 2 * pad - gap) / 2;
    const shapes = [];
    function lines(text, size, weight, width, fill = ink, italic = false) {
      ctx.font = (italic ? 'italic ' : '') + weight + ' ' + size + 'px ' + FONT;
      const measure = (str) => ctx.measureText(str).width;
      const rows = wrap(text, width, measure);
      const step = Math.ceil(size * 1.24);
      return {
        height: rows.length * step,
        draw(cx, top) {
          rows.forEach((row, i) => shapes.push(h('text', {
            x: cx, y: top + step * i + size, fill, 'font-size': size, 'font-weight': weight,
            'font-style': italic ? 'italic' : null, 'text-anchor': 'middle', 'font-family': FONT,
          }, row)));
        },
      };
    }

    function endpoint(driver, end, width) {
      const name = lines(driver.name || S.tr('Driver'), 22, 700, width);
      const value = lines(driver[end] || S.tr(end === 'high' ? 'High' : 'Low'), 21, 400, width, muted, true);
      return {
        height: name.height + 5 + value.height,
        draw(cx, top) { name.draw(cx, top); value.draw(cx, top + name.height + 5); },
      };
    }

    const north = y && endpoint(y, 'high', 950);
    const south = y && endpoint(y, 'low', 950);
    const west = x && endpoint(x, 'low', pad - 46);
    const east = x && endpoint(x, 'high', pad - 46);
    const margin = y ? Math.max(north.height, south.height) + 52 : 48;
    const rows = cells.map((items) => items.map((s) => {
      const title = lines(s.title || s.axes || S.tr('Untitled scenario'), 29, 700, cardW - 58);
      const description = lines(s.description, 21, 400, cardW - 64, muted);
      const bodyH = title.height + (description.height ? 12 + description.height : 0);
      return { s, title, description, bodyH, minH: bodyH + 92 };
    }));
    const stackHeight = (cards) => cards.reduce((sum, card) => sum + card.minH + 16, -16);
    const minH = Math.max(190, (900 - margin * 2 - gap) / 2, x ? Math.max(west.height, east.height) / 2 : 0);
    const topH = Math.ceil(Math.max(minH, stackHeight(rows[0]), stackHeight(rows[1])));
    const bottomH = Math.ceil(Math.max(minH, stackHeight(rows[2]), stackHeight(rows[3])));
    const height = 2 * margin + topH + gap + bottomH;
    const mid = margin + topH + gap / 2;
    const rect = (x, y, width, height, rx, fill, attrs = {}) =>
      shapes.push(h('rect', { x, y, width, height, rx, fill, ...attrs }));
    // The PNG canvas starts clear, so omitting the backdrop preserves alpha in both formats.
    if (!transparent) rect(0, 0, WIDTH, height, 0, '#ffffff');
    if (x) {
      north.draw(WIDTH / 2, 22);
      south.draw(WIDTH / 2, height - 22 - south.height);
      west.draw(pad / 2, mid - west.height / 2);
      east.draw(WIDTH - pad / 2, mid - east.height / 2);
    }

    // Explicit arrowheads avoid reliance on SVG marker support in office software.
    const cx = WIDTH / 2;
    const right = WIDTH - pad;
    const bottom = height - margin;
    shapes.push(h('path', { stroke: axis, 'stroke-width': 3, fill: 'none',
      d: `M${pad + 8} ${mid} H${right - 8} M${cx} ${margin + 8} V${bottom - 8}` }),
    h('path', { fill: axis, d: `M${pad} ${mid} l16 -8 v16 Z M${right} ${mid} l-16 -8 v16 Z ` +
      `M${cx} ${margin} l-8 16 h16 Z M${cx} ${bottom} l-8 -16 h16 Z` }));

    function card({ s, title, description, bodyH }, left, top, size, onRight) {
      const color = S.scenarioColor(s);
      const edge = left + (onRight ? cardW : 0);
      const dir = onRight ? -1 : 1;
      rect(left, top, cardW, size, 22, transparent ? color : tint(color, .05), {
        'fill-opacity': transparent ? (dark ? .14 : .07) : null,
        stroke: dark ? tint(color, .6, outline) : tint(color, .34), 'stroke-width': 2,
      });
      shapes.push(h('path', { fill: 'none', stroke: color, 'stroke-width': 6,
        d: `M${edge} ${top + size - 54} v32 q0 22 ${dir * 22} 22 h${dir * 76}` }),
      h('circle', { cx: left + 31, cy: top + 34, r: 7, fill: color }));
      lines(s.code, 19, 700, 110).draw(left + 65, top + 21);
      if (s.caseLabel) {
        const label = lines(s.caseLabel, 18, 700, cardW - 162, tint(color, dark ? .12 : .26, ink));
        const w = Math.ceil(ctx.measureText(s.caseLabel).width) + 36;
        rect(left + cardW - 22 - w, top + 16, w, 36, 18, dark ? tint(color, .25, '#192534') : tint(color, .14));
        label.draw(left + cardW - 22 - w / 2, top + 21);
      }
      const bodyTop = top + (size - bodyH) / 2 + 19;
      title.draw(left + cardW / 2, bodyTop);
      description.draw(left + cardW / 2, bodyTop + title.height + 12);
    }
    rows.forEach((cards, i) => {
      const onRight = i % 2 === 1;
      const left = onRight ? cx + gap / 2 : pad;
      let top = i < 2 ? margin : mid + gap / 2;
      const rowH = i < 2 ? topH : bottomH;
      if (!cards.length) {
        rect(left, top, cardW, rowH, 22, transparent ? 'none' : '#ffffff',
          { stroke: outline, 'stroke-width': 2, 'stroke-dasharray': '7 6' });
        lines(S.tr('No selection'), 20, 400, cardW - 50, muted).draw(left + cardW / 2, top + rowH / 2 - 13);
        return;
      }
      const extra = (rowH - stackHeight(cards)) / cards.length;
      for (const item of cards) {
        card(item, left, top, item.minH + extra, onRight);
        top += item.minH + extra + 16;
      }
    });
    const marked = TLP_COLORS[tlp] ? mark(h, shapes, height, tlp, transparent) : { total: height, nodes: shapes };
    const svg = h('svg', { width: WIDTH, height: marked.total, viewBox: `0 0 ${WIDTH} ${marked.total}` },
      h('title', {}, S.tr('Selected scenarios')), marked.nodes);
    return { svg, width: WIDTH, height: marked.total };
  }

  async function exportImage(plot, S, h, format, background, tlp) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const { svg, width, height } = render(plot, S, h, ctx, background, tlp);
    const source = new XMLSerializer().serializeToString(svg);
    if (format === 'svg') return new Blob([source], { type: 'image/svg+xml;charset=utf-8' });

    // Local data URLs are permitted by img-src, even when opened from file://.
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
    await image.decode();
    const scale = Math.min(2, 8192 / height, Math.sqrt(16000000 / (width * height)));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'));
  }

  if (typeof module === 'object' && module.exports) module.exports = { render, wrap };
  else root.MatrixExport = { exportImage };
}(typeof window !== 'undefined' ? window : globalThis));
