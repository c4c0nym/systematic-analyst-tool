/**
 * Renders the report's Markdown as a readable document.
 * Only the subset buildReport() writes is understood: headings, paragraphs, bullet lists, tables,
 * rules, **bold**, _italic_ and `code`. Everything is built with DOM text nodes, never innerHTML,
 * so a value from the project can not inject markup.
 * Loaded as a classic script in the browser (window.MDView) and with require() in Node tests.
 */
(function (root) {
  'use strict';

  const ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"' };
  const decode = (t) => t.replace(/&(lt|gt|amp|quot);/g, (m) => ENTITIES[m]);

  /** Splits a table row on pipes that are not escaped with a backslash. */
  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i += 1; } else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; } else cur += s[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  /** Inline text to a list of {t, kind} runs. kind: text | b | i | code | br */
  function inline(text) {
    const runs = [];
    const re = /\*\*([^*]+)\*\*|`([^`]+)`|(?<![\w])_([^_]+)_(?![\w])|<br>/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) runs.push({ t: decode(text.slice(last, m.index)), kind: 'text' });
      if (m[1] != null) runs.push({ t: decode(m[1]), kind: 'b' });
      else if (m[2] != null) runs.push({ t: decode(m[2]), kind: 'code' });
      else if (m[3] != null) runs.push({ t: decode(m[3]), kind: 'i' });
      else runs.push({ t: '', kind: 'br' });
      last = re.lastIndex;
    }
    if (last < text.length) runs.push({ t: decode(text.slice(last)), kind: 'text' });
    return runs;
  }

  /** Markdown to blocks: h (level, text), p, ul (items), table (head, rows), hr. */
  function parse(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }
      const hm = /^(#{1,6})\s+(.*)$/.exec(line);
      if (hm) { blocks.push({ type: 'h', level: hm[1].length, text: hm[2].trim() }); i += 1; continue; }
      if (/^-{3,}\s*$/.test(line)) { blocks.push({ type: 'hr' }); i += 1; continue; }
      if (line.startsWith('|')) {
        const rows = [];
        while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i]); i += 1; }
        const head = splitRow(rows[0]);
        const body = rows.slice(1).filter((r) => !/^\|[\s:|-]+\|?\s*$/.test(r)).map(splitRow);
        blocks.push({ type: 'table', head, rows: body });
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^[-*]\s+/, '')); i += 1; }
        blocks.push({ type: 'ul', items });
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|[-*]\s|\||-{3,}\s*$)/.test(lines[i])) { para.push(lines[i].trim()); i += 1; }
      blocks.push({ type: 'p', text: para.join(' ') });
    }
    return blocks;
  }

  /** Builds DOM nodes. h(tag, attrs, ...children) is the app's element helper. */
  function toDom(md, h, renderBlock) {
    const runs = (text) => inline(text).map((r) => {
      if (r.kind === 'b') return h('strong', {}, r.t);
      if (r.kind === 'i') return h('em', {}, r.t);
      if (r.kind === 'code') return h('code', {}, r.t);
      if (r.kind === 'br') return h('br', {});
      return r.t;
    });
    const out = [];
    for (const b of parse(md)) {
      const custom = renderBlock && renderBlock(b);
      if (custom) { out.push(custom); continue; }
      if (b.type === 'h') out.push(h(`h${Math.min(6, b.level)}`, {}, ...runs(b.text)));
      else if (b.type === 'hr') out.push(h('hr', {}));
      else if (b.type === 'p') out.push(h('p', {}, ...runs(b.text)));
      else if (b.type === 'ul') out.push(h('ul', {}, ...b.items.map((it) => h('li', {}, ...runs(it)))));
      else if (b.type === 'table') {
        out.push(h('div', { class: 'doc-table' }, h('table', {},
          h('thead', {}, h('tr', {}, ...b.head.map((c) => h('th', {}, ...runs(c))))),
          h('tbody', {}, ...b.rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, ...runs(c)))))))));
      }
    }
    return out;
  }

  const api = { parse, inline, toDom, splitRow };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MDView = api;
}(typeof window !== 'undefined' ? window : globalThis));
