// Offline test: fake every source, run the fetcher twice, check the output.
import assert from 'node:assert/strict';
import { rm, readFile } from 'node:fs/promises';
import { run, parseFeed, matchTopics, decode } from './fetch.mjs';

const OUT = '/tmp/biosignal-test/signals.json';
const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>X</title>
<item><title><![CDATA[Novartis pill posts mixed results &amp; more]]></title><link>https://ex.com/a?utm_campaign=rss</link><pubDate>Mon, 30 Nov 2026 12:05:00 -0500</pubDate><description>&lt;p&gt;Tirzepatide data and an FDA decision&lt;/p&gt;</description></item>
<item><title>CRISPR therapy wins approval</title><link>https://ex.com/b</link><pubDate>Fri, 27 Nov 2026 16:00:54 +0000</pubDate><description>Base editing</description></item>
<item><title>Hospital staffing news</title><link>https://ex.com/c</link><pubDate>Fri, 27 Nov 2026 16:00:54 +0000</pubDate><description>Nothing relevant</description></item>
</channel></rss>`;
const atom = `<feed><entry><title>New ADC deal for HER2 cancer</title><link href="https://ex.com/d"/><updated>2026-11-29T10:00:00Z</updated><summary>bispecific</summary></entry></feed>`;

let calls = 0;
const fake = async (url) => {
  calls++;
  const ok = (body) => ({ ok: true, status: 200, text: async () => body });
  if (url.includes('esearch')) return ok(JSON.stringify({ esearchresult: { idlist: ['41000001', '41000002'] } }));
  if (url.includes('esummary')) return ok(JSON.stringify({ result: {
    41000001: { uid: '41000001', title: 'Semaglutide &amp; outcomes.', fulljournalname: 'NEJM', sortpubdate: '2027/04/01 00:00', history: [{ pubstatus: 'entrez', date: '2026/11/28 06:24' }], authors: [{ name: 'A B' }, { name: 'C D' }, { name: 'E F' }, { name: 'G H' }] },
    41000002: { uid: '41000002', title: 'Second paper', source: 'Cell', sortpubdate: '2027/02/01 00:00', authors: [] } } }));
  if (url.includes('clinicaltrials.gov')) return ok(JSON.stringify({ studies: [{ protocolSection: {
    identificationModule: { nctId: 'NCT07000001', briefTitle: 'A Phase 3 Study' },
    statusModule: { overallStatus: 'RECRUITING', lastUpdatePostDateStruct: { date: '2026-11-25' } },
    designModule: { phases: ['PHASE3'] }, sponsorCollaboratorsModule: { leadSponsor: { name: 'Lilly' } } } }] }));
  if (url.includes('fiercebiotech')) return { ok: false, status: 403, text: async () => '' };
  if (url.includes('statnews')) return ok(atom);
  return ok(rss);
};

// unit checks
assert.equal(decode('<![CDATA[a &amp; b]]>'), 'a & b');
assert.equal(parseFeed(rss).length, 3);
assert.equal(parseFeed(rss)[0].link, 'https://ex.com/a');
assert.equal(parseFeed(atom)[0].link, 'https://ex.com/d');
assert.deepEqual(matchTopics('Hospital staffing news'), []);
assert.ok(matchTopics('New ADC deal').includes('biologics'));
assert.ok(!matchTopics('a broadcast').includes('biologics'), 'short keyword must be whole word');

await rm('/tmp/biosignal-test', { recursive: true, force: true });
const quiet = () => {};
const d1 = await run({ fetchImpl: fake, outPath: OUT, now: new Date('2026-11-30T14:00:00Z'), log: quiet, pause: 0 });

const pm = d1.items.find((i) => i.id === 'pm-41000001');
assert.equal(pm.title, 'Semaglutide & outcomes.');
assert.equal(pm.date, '2026-11-28');
assert.equal(d1.items.find((i) => i.id === 'pm-41000002').date, null, 'future issue date dropped');
assert.equal(pm.meta[0], 'A B, C D, E F et al.');
assert.equal(pm.topics.length, 9, 'same paper under every topic is merged into one item');
const ct = d1.items.find((i) => i.id === 'ct-NCT07000001');
assert.deepEqual(ct.meta, ['NCT07000001', 'Phase 3', 'Recruiting']);
assert.equal(ct.source, 'Lilly');
assert.ok(!d1.items.some((i) => i.url === 'https://ex.com/c'), 'irrelevant news dropped');
const n = d1.items.find((i) => i.url === 'https://ex.com/a');
assert.ok(n.topics.includes('glp1') && n.topics.includes('pharma'));
assert.equal(d1.sources['Fierce Biotech'].failed, 1);
assert.equal(d1.sources['PubMed'].ok, 9);
assert.equal(d1.items.filter((i) => i.id.startsWith('nw-https://ex.com/a')).length, 1, 'same story from 3 feeds kept once');
// sorted newest first
const dates = d1.items.map((i) => i.date);
assert.deepEqual(dates, [...dates].sort().reverse());

// second run a week later keeps firstSeen and drops nothing still in window
const d2 = await run({ fetchImpl: fake, outPath: OUT, now: new Date('2026-12-07T14:00:00Z'), log: quiet, pause: 0 });
assert.equal(d2.items.find((i) => i.id === 'pm-41000001').firstSeen, '2026-11-30');
assert.equal(d2.items.length, d1.items.length);
// far future run drops old items
const d3 = await run({ fetchImpl: async () => { throw new Error('offline'); }, outPath: OUT, now: new Date('2027-03-01T00:00:00Z'), log: quiet, pause: 0 });
assert.equal(d3.items.length, 0);

const saved = JSON.parse(await readFile(OUT, 'utf8'));
assert.equal(saved.topics.length, 9);
console.log(`All tests passed (${calls} fake requests, ${d1.items.length} items).`);
