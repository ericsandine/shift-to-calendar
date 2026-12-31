import { childrenOf, isHidden } from '../adapters/dom.ts';

/**
 * Builds a copy of the page that keeps its structure and removes its content, so
 * a developer can write a page reader without seeing anyone's data. Works from an
 * allowlist: any word not known to be harmless is masked letter by letter.
 */
const KEEP_WORDS = new Set((
  'sun mon tue wed thu fri sat sunday monday tuesday wednesday thursday friday saturday tues thur thurs ' +
  'jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december ' +
  'my schedule monthly view date start end stop time code activity hours hrs length lunch department profile job class status published pending ' +
  'request requested offer trade unavailable unavailability non productive non-productive pto vacation sick holiday call on-call on oncall oc ' +
  'in out am pm to from through week month day today total legend calendar report print shift shifts current self open cancelled canceled'
).split(' '));
/** Words common in class names and IDs. Anything else becomes a stable placeholder such as w3. */
const NAME_WORDS = new Set([...KEEP_WORDS, ...(
  'ctl ctl00 main content body header footer head foot grid table row rows col cols cell cells item items list card panel container wrapper wrap inner outer ' +
  'left right top bottom center title text label icon img image btn button link nav menu tab tabs modal dialog tooltip tip popup popover hover event events chip badge ' +
  'entry entries active selected disabled hidden visible show hide open closed first last odd even alt other prev previous next year number num day days weekday weekend ' +
  'home employee section page form input select option field data view gv lbl txt div span td tr th ul li x y w h sm md lg xl xs'
).split(' ')]);
const ROLES = /^(grid|table|treegrid|row|rowgroup|cell|gridcell|columnheader|rowheader|button|link|tab|tablist|tabpanel|dialog|tooltip|menu|menuitem|navigation|main|banner|region|presentation|none|img|heading|list|listitem|listbox|option|checkbox|text|hidden|submit|reset|col|colgroup)$/;

const TIME = /^\d{1,2}:\d{2}(:\d{2})?([ap]m?)?$/i;
const HHMM = String.raw`([01]\d|2[0-3])[0-5]\d`;
const KEEP_SHAPES = [
  TIME,
  new RegExp(`^${HHMM}-\\d{1,2}(\\.\\d+)?$`), // 0700-12
  new RegExp(`^${HHMM}-${HHMM}$`), // 0700-1530
  /^\d{1,2}(\.\d{1,2})?$/, // 8.00, day numbers
  /^[A-Z]{1,3}\d{1,2}$/, // D2, LP4: too short to identify anyone
];
const LETTER_CODE = /^[A-Z]{1,3}$/; // N, or KIM: kept only right after a time or "Activity:"
const TIME_CODE = /^(\d{1,2}:\d{2})([A-Z]{1,3}\d{0,2}|[^\p{L}\p{N}]+)$/u; // 07:00D2
/** What follows these is about a person, whatever it looks like. */
const IDENTITY = /^(.*id|emp.*|badge|mrn|dob|born|birth.*|ext|phone|tel|fax|cell|acct|account|ssn|user.*|patient.*|pt|name)$/i;
const TIME_LABEL = /^(time|start|end|stop|from|to|in|out|-|–)$/i;

const mask = (s: string) => s.replace(/\p{L}/gu, (c) => (/\p{Lu}/u.test(c) ? 'X' : 'x')).replace(/\p{N}/gu, '9');

function isNearDate(core: string, now: Date): boolean {
  const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(core) ?? /^()()(20\d{2})$/.exec(core);
  if (!m) return false;
  const year = m[3] === undefined ? now.getFullYear() : Number(m[3]!.length === 2 ? `20${m[3]}` : m[3]);
  return Math.abs(year - now.getFullYear()) <= 2;
}

export function redactText(text: string, now = new Date()): string {
  const split = (t: string) => /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(t)!;
  let identity = 0; // tokens still to mask after an identity label
  let prev = '';
  return text.replace(/\S+/g, (token) => {
    const [, pre = '', core = '', post = ''] = split(token);
    const before = prev;
    prev = core || token;
    if (!core) return token;
    if (IDENTITY.test(core)) { identity = 2; return pre + (KEEP_WORDS.has(core.toLowerCase()) ? core : mask(core)) + post; }
    if (identity > 0) { identity--; if (/\d/.test(core)) return pre + mask(core) + post; }
    const keep = KEEP_WORDS.has(core.toLowerCase()) || KEEP_SHAPES.some((r) => r.test(core)) || TIME_CODE.test(core + post) || isNearDate(core, now)
      || (LETTER_CODE.test(core) && (TIME.test(before) || /^activity$/i.test(before)))
      || (new RegExp(`^${HHMM}$`).test(core) && TIME_LABEL.test(before));
    return keep ? token : pre + mask(core) + post;
  });
}

const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO', 'CANVAS', 'SVG', 'BASE']);
const VOID = /^(BR|HR|IMG|INPUT|COL|WBR|AREA|PARAM|SOURCE|TRACK)$/;
const KNOWN_ATTR = /^(title|alt|aria-(label|describedby|labelledby|selected|hidden|expanded|colindex|rowindex)|data-(original-title|tooltip|content|date|day|time|start|end|toggle))$/;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function redactPage(root: Element, now = new Date()): string {
  const names = new Map<string, string>();
  /** Repeated words get the same placeholder, so selectors still show which elements belong together. */
  const name = (s: string) => s.replace(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[^\x00-\x7f]+/g, (w) => {
    const k = w.toLowerCase();
    if (NAME_WORDS.has(k)) return w;
    if (!names.has(k)) names.set(k, `w${names.size + 1}`);
    return names.get(k)!;
  });
  const walk = (el: Element): string => {
    const tag = el.tagName.toUpperCase();
    if (DROP.has(tag)) return '';
    const unknown = tag.includes('-') || Object.prototype.toString.call(el) === '[object HTMLUnknownElement]';
    const as = unknown ? `x-${name(tag.toLowerCase())}` : tag.toLowerCase();
    const attrs = [...el.attributes].flatMap((a) => {
      const n = a.name.toLowerCase(), v = a.value;
      if (/^(id|class|headers)$/.test(n)) return [`${n}="${esc(name(v))}"`];
      if (/^(role|type|scope)$/.test(n)) return ROLES.test(v) ? [`${n}="${v}"`] : [];
      if (/^(colspan|rowspan)$/.test(n)) return /^\d{1,3}$/.test(v) ? [`${n}="${v}"`] : [];
      if (/^aria-(describedby|labelledby)$/.test(n)) return [`${n}="${esc(name(v))}"`];
      if (KNOWN_ATTR.test(n)) return [`${n}="${esc(redactText(v, now))}"`];
      if (/^(data|aria)-/.test(n)) return [`data-${name(n.slice(5))}="${esc(redactText(v, now))}"`];
      return []; // href, src, value, style, on* and anything unrecognised
    });
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag)) {
      const live = (el as HTMLInputElement).value;
      if (live && !/^(password|hidden)$/.test((el as HTMLInputElement).type)) attrs.push(`data-live-value="${esc(redactText(live, now))}"`);
    }
    if (isHidden(el)) attrs.push('data-was-hidden=""');
    const open = `<${[as, ...attrs].join(' ')}>`;
    if (VOID.test(tag)) return open;
    const inner = tag === 'TEXTAREA' || tag === 'IFRAME' ? '' : childrenOf(el).map((n) =>
      n.nodeType === 3 ? esc(redactText(n.nodeValue ?? '', now)) : n.nodeType === 1 ? walk(n as Element) : '').join('');
    return `${open}${el.shadowRoot ? '<!-- shadow root -->' : ''}${inner}</${as}>`;
  };
  return walk(root);
}
