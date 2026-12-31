import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';
import { redactPage, redactText } from '../src/capture/redact.ts';

const NOW = new Date('2027-01-05');
const page = (html: string) => redactPage(new JSDOM(html).window.document.body, NOW);

it('keeps what a page reader needs', () => {
  const s = 'Wed 03/16/2027 07:00 0700-12 12.00 07:00D2 LP4 PTO 19:00 N Time: 0700 Activity: E January 2027';
  expect(redactText(s, NOW)).toBe(s);
});
it.each(['Jane Doe-Smith', 'KIM LEE', 'JO NG', 'S0123456', '(555) 123-4567', 'jane@x.org', 'José', 'ID 1234', 'badge 0412', 'Emp# 1530', 'ext 2215', 'DOB 3/16/84', 'DOB 03/16/2016', 'MRN: 12', 'seen 03/16/2016', '{"name": "KIM", "last": "LEE", "empId": 2130, "id": "0412"}'])('masks %s', (s) => {
  const out = redactText(s, NOW);
  for (const w of s.match(/[A-Z][A-Za-zé]+|\d{2,}/g) ?? []) if (!/^(ID|Emp|DOB|MRN)$/.test(w)) expect(out).not.toContain(w);
});
it('drops scripts, links, form values and inline handlers', () => {
  const out = page(`<div class="event" onclick="x('Jane')" title="Published Schedule Jane"><!-- Jane --><script>var n="Jane"</script>
    <a href="/u/Jane">Jane</a><input value="Jane"><input type="password" value="Jane"><textarea>Jane</textarea><svg><title>Jane</title></svg><img src="Jane.png" alt="Jane"><p style="x:Jane">07:00</p></div>`);
  expect(out).not.toMatch(/Jane/i);
  expect(out).toContain('class="event" title="Published Schedule Xxxx"');
  expect(out).toContain('<p>07:00</p>');
});
it('masks names hidden in IDs, classes, attribute names and tags, consistently', () => {
  const out = page('<div id="emp-Jane-Doe" class="JaneDoe grid-row" headers="Jane" role="Jane" data-emp-jane="1"></div><jane-doe></jane-doe><i id="e123-456-789"></i><b class="jane"></b>');
  expect(out).not.toMatch(/jane|doe|123|456|789/i);
  expect(out).toContain('grid-row');
  const w = /class="(w\d+)"/.exec(out)![1];
  expect(out.split(w!).length).toBeGreaterThan(4);
});
it('shows shadow content and marks hidden parts', () => {
  const d = new JSDOM('<x-chip></x-chip><p hidden>07:00</p>').window.document;
  d.querySelector('x-chip')!.attachShadow({ mode: 'open' }).innerHTML = '<b>19:00 Jane</b>';
  const out = redactPage(d.body, NOW);
  expect(out).toContain('<!-- shadow root --><b>19:00 Xxxx</b>');
  expect(out).toContain('data-was-hidden');
});
