export const clean = (s: string | null | undefined) => (s ?? '').replace(/[\s\u00a0]+/g, ' ').trim();

const BLOCK = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'TR', 'TD', 'TH', 'TABLE', 'TBODY', 'SECTION', 'ARTICLE', 'BUTTON', 'A', 'DL', 'DT', 'DD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const HINT_ATTRS = ['title', 'alt', 'aria-label', 'data-original-title', 'data-tooltip', 'data-content'];

/** Parent element, stepping out of a shadow root to its host. */
export const parentOf = (el: Element): Element | null =>
  el.parentElement ?? ((el.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;

export function isHidden(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true;
  const s = el.ownerDocument.defaultView?.getComputedStyle(el);
  return s?.display === 'none' || s?.visibility === 'hidden';
}
export function isShown(el: Element): boolean {
  for (let e: Element | null = el; e; e = parentOf(e)) if (isHidden(e)) return false;
  return true;
}

/** Child nodes as displayed: a shadow root replaces its host's children, and slots show what was passed in. */
export function childrenOf(el: Element): Node[] {
  if (el.shadowRoot) return [...el.shadowRoot.childNodes];
  if (el.tagName === 'SLOT') {
    const given = (el as HTMLSlotElement).assignedNodes();
    if (given.length) return given;
  }
  return [...el.childNodes];
}

/** Text shown by a form control or a picture that spells out a time. */
export function controlText(el: Element): string {
  if (el.tagName === 'SELECT') return (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? '';
  if (el.tagName === 'TEXTAREA') return (el as HTMLTextAreaElement).value;
  if (el.tagName === 'INPUT') {
    const i = el as HTMLInputElement;
    return /^(hidden|password|checkbox|radio|file|image)$/.test(i.type) ? '' : i.value; // the live value, not the attribute
  }
  if (el.tagName === 'IMG') { const alt = el.getAttribute('alt') ?? ''; return /\d{1,2}:\d{2}/.test(alt) ? alt : ''; }
  return '';
}

export interface Line {
  text: string;
  /** Which element each piece of text came from, by offset into `text`. */
  parts: { at: number; el: Element }[];
}
export const ownerAt = (l: Line, at: number): Element => l.parts.findLast((p) => p.at <= at)?.el ?? l.parts[0]!.el;

/** Visible text of an element as lines, split at block elements and <br>. */
export function linesOf(root: Element): Line[] {
  const lines: Line[] = [];
  let cur: Line = { text: '', parts: [] };
  const flush = () => { if (cur.text) lines.push(cur); cur = { text: '', parts: [] }; };
  const add = (raw: string | null, el: Element) => {
    const t = clean(raw);
    if (!t) return;
    if (cur.text) cur.text += ' ';
    cur.parts.push({ at: cur.text.length, el });
    cur.text += t;
  };
  const walk = (el: Element) => {
    for (const n of childrenOf(el)) {
      if (n.nodeType === 3) add(n.nodeValue, el);
      else if (n.nodeType === 1) {
        const c = n as Element;
        if (SKIP.has(c.tagName) || isHidden(c)) continue;
        if (c.tagName === 'BR') flush();
        else if (/^(INPUT|SELECT|TEXTAREA|IMG)$/.test(c.tagName)) add(controlText(c), c);
        else if (BLOCK.has(c.tagName)) { flush(); walk(c); flush(); }
        else walk(c);
      }
    }
  };
  walk(root);
  flush();
  return lines;
}
export const textOf = (el: Element | null | undefined) => (el ? linesOf(el).map((l) => l.text).join(' ') : '');

/** Joins "07:00 -" with a following "19:30 D2". */
export function joinBroken(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    const prev = out.at(-1);
    if (prev && (/\d\s*(?:[ap]\.?m?\.?)?\s*(?:-|–|—|\bto)$/i.test(prev.text) || /\S\s-$/.test(prev.text) || /^(?:-|–|—|to\b)\s*\d/i.test(l.text))) {
      const shift = prev.text.length + 1;
      prev.text += ` ${l.text}`;
      prev.parts.push(...l.parts.map((p) => ({ at: p.at + shift, el: p.el })));
    } else out.push({ text: l.text, parts: [...l.parts] });
  }
  return out;
}

const elementsIn = (el: Element): Element[] => childrenOf(el).filter((n) => n.nodeType === 1).flatMap((n) => [n as Element, ...elementsIn(n as Element)]);

/** Tooltip, label and icon text on an element and everything inside it. */
export const hintsOf = (el: Element): string => hintList(el).join('\n');
export function hintList(el: Element): string[] {
  return [el, ...elementsIn(el)].filter((e) => !isHidden(e))
    .flatMap((e) => HINT_ATTRS.map((a) => e.getAttribute(a)))
    .filter(Boolean).map((s) => s!.replace(/<br\s*\/?>/gi, '\n'));
}

/** Hints for one entry: climbs from its element while the ancestor holds only that entry. */
export function hintsNear(el: Element, stop: Element, isOwn: (e: Element) => boolean): string[] {
  let cur = el;
  for (let up = parentOf(cur); cur !== stop && up && up !== stop && isOwn(up); up = parentOf(cur)) cur = up;
  return cur === stop ? [] : hintList(cur);
}

export interface Grid { el: Element; rows: (Element | null)[][] }

function deepAll(root: Document | ShadowRoot, selector: string): Element[] {
  const out: Element[] = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.matches(selector)) out.push(el);
    if (el.shadowRoot) out.push(...deepAll(el.shadowRoot, selector));
  }
  return out;
}

/** Places cells by column, so colspan and rowspan do not shift later cells. Covered positions are null. */
function place(rows: Element[][]): (Element | null)[][] {
  const out: (Element | null)[][] = rows.map(() => []);
  rows.forEach((cells, r) => {
    let c = 0;
    for (const cell of cells) {
      while (out[r]![c] !== undefined) c++;
      const cs = Math.min(Number(cell.getAttribute('colspan')) || 1, 100);
      const rs = Math.min(Number(cell.getAttribute('rowspan')) || 1, rows.length - r);
      for (let y = 0; y < rs; y++) for (let x = 0; x < cs; x++) out[r + y]![c + x] = y || x ? null : cell;
      c += cs;
    }
  });
  return out.map((r) => Array.from(r, (c) => c ?? null));
}

/** Visible tables and ARIA grids in page order. Nested tables are listed separately. */
export function grids(doc: Document): Grid[] {
  return deepAll(doc, 'table,[role=grid],[role=table],[role=treegrid]').filter(isShown).flatMap((el) => {
    if (el.tagName === 'TABLE') {
      const rows = [...(el as HTMLTableElement).rows].filter((r) => !isHidden(r));
      return [{ el, rows: place(rows.map((r) => [...r.cells].filter((c) => !isHidden(c)))) }];
    }
    if (el.querySelector('table')) return [];
    const rows = [...el.querySelectorAll('[role=row]')].filter((r) => !isHidden(r));
    return [{ el, rows: place(rows.map((r) => [...r.querySelectorAll('[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]')].filter((c) => !isHidden(c)))) }];
  });
}

/** Rows under a header row. Some pages keep the header in its own table, with the body in the next one. */
export function bodyRows(all: Grid[], index: number, header: number): { rows: Grid['rows']; el: Element } {
  const own = all[index]!.rows.slice(header + 1);
  const next = all[index + 1];
  const width = all[index]!.rows[header]!.length;
  if (!own.length && next?.rows.some((r) => r.length === width)) return { rows: next.rows, el: next.el };
  return { rows: own, el: all[index]!.el };
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** 0 for Sunday to 6 for Saturday, or -1. */
export function weekday(s: string): number {
  return /^(sun|mon|tue|wed|thu|fri|sat)([a-z]*day)?\.?$|^(tues|thur|thurs)\.?$/i.test(s) ? DAYS.indexOf(s.slice(0, 3).toLowerCase()) : -1;
}
