// BioSignal feed fetcher.
// Pulls new papers (PubMed), trial updates (ClinicalTrials.gov) and industry news (RSS)
// for each topic, merges them with what was already saved, and writes site/data/signals.json.
// Runs daily in GitHub Actions. Node 20+, no dependencies.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOPICS = [
  { id: 'glp1', label: 'GLP-1 & obesity',
    pubmed: '(GLP-1 receptor agonist[tiab] OR semaglutide[tiab] OR tirzepatide[tiab] OR retatrutide[tiab] OR orforglipron[tiab])',
    trials: 'semaglutide OR tirzepatide OR retatrutide OR orforglipron',
    kw: ['glp-1', 'semaglutide', 'tirzepatide', 'retatrutide', 'orforglipron', 'wegovy', 'ozempic', 'zepbound', 'mounjaro', 'obesity', 'weight loss'] },
  { id: 'longevity', label: 'Longevity',
    pubmed: '(senolytic*[tiab] OR "epigenetic clock"[tiab] OR (rapamycin[tiab] AND aging[tiab]) OR geroscience[tiab])',
    trials: 'senolytic OR (rapamycin AND aging) OR metformin aging',
    kw: ['longevity', 'senolytic', 'epigenetic clock', 'lifespan', 'healthspan', 'anti-aging', 'geroscience'] },
  { id: 'reprogramming', label: 'Reprogramming',
    pubmed: '("partial reprogramming"[tiab] OR "Yamanaka factors"[tiab] OR "epigenetic reprogramming"[tiab])',
    trials: 'cellular reprogramming OR induced pluripotent stem cell',
    kw: ['reprogramming', 'yamanaka', 'pluripotent', 'ipsc', 'altos labs', 'retro bio'] },
  { id: 'oncology', label: 'Oncology trials',
    pubmed: '("CAR-T"[tiab] OR "checkpoint inhibitor"[tiab] OR "KRAS inhibitor"[tiab]) AND (clinical trial[pt] OR phase[tiab])',
    trials: 'CAR-T OR KRAS inhibitor OR checkpoint inhibitor',
    kw: ['car-t', 'kras', 'checkpoint', 'oncology', 'tumor', 'leukemia', 'lymphoma', 'myeloma', 'cancer'] },
  { id: 'pharma', label: 'Pharma pipeline',
    pubmed: '("FDA approval"[tiab] OR "breakthrough therapy"[tiab] OR "accelerated approval"[tiab])',
    trials: 'phase 3 AND (approval OR registrational)',
    kw: ['fda', 'pdufa', 'approval', 'approves', 'approved', 'complete response', 'breakthrough', 'nda', 'bla', 'acquire', 'acquisition', 'deal'] },
  { id: 'crispr', label: 'CRISPR & gene editing',
    pubmed: '(CRISPR[tiab] OR "base editing"[tiab] OR "prime editing"[tiab]) AND (therap*[tiab] OR in vivo[tiab])',
    trials: 'CRISPR OR base editing OR prime editing',
    kw: ['crispr', 'gene editing', 'gene-editing', 'base editing', 'prime editing', 'casgevy', 'intellia', 'beam therapeutics', 'verve'] },
  { id: 'biologics', label: 'Cancer biologics',
    pubmed: '("bispecific antibod*"[tiab] OR "antibody-drug conjugate*"[tiab] OR "trastuzumab deruxtecan"[tiab])',
    trials: 'bispecific antibody OR antibody-drug conjugate',
    kw: ['bispecific', 'antibody-drug conjugate', 'adc', 'deruxtecan', 'enhertu', 'her2', 'tigit'] },
  { id: 'mrna', label: 'mRNA cancer vaccines',
    pubmed: '(mRNA[tiab] AND (vaccine[tiab] OR neoantigen[tiab]) AND (cancer[tiab] OR tumor[tiab] OR melanoma[tiab]))',
    trials: 'mRNA cancer vaccine OR neoantigen vaccine',
    kw: ['mrna', 'neoantigen', 'cancer vaccine', 'intismeran', 'mrna-4157', 'biontech'] },
  { id: 'biohacking', label: 'Biohacking & wearables',
    pubmed: '("continuous glucose monitor*"[tiab] OR "heart rate variability"[tiab] OR VO2max[tiab]) AND (healthy[tiab] OR non-diabetic[tiab] OR wearable[tiab])',
    trials: 'continuous glucose monitoring healthy OR heart rate variability wearable',
    kw: ['cgm', 'glucose monitor', 'heart rate variability', 'hrv', 'vo2', 'wearable', 'biohack'] },
];

export const NEWS_FEEDS = [
  { name: 'BioPharma Dive', url: 'https://www.biopharmadive.com/feeds/news/' },
  { name: 'STAT', url: 'https://www.statnews.com/feed/' },
  { name: 'Fierce Biotech', url: 'https://www.fiercebiotech.com/rss/xml' },
];

const KEEP_DAYS = 45;          // drop items older than this
const PER_SOURCE = 8;          // newest items per topic per source
const UA = 'BioSignal/1.0 (+https://github.com/chilies4114/biosignal)';
let PAUSE = 1; // tests set this to 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * PAUSE));

// ---------- helpers ----------
export function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

// RSS 2.0 and Atom
export function parseFeed(xml) {
  const out = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    let link = decode(tag(b, 'link'));
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"/i); link = m ? m[1] : ''; }
    const title = decode(tag(b, 'title'));
    const date = decode(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));
    const summary = decode(tag(b, 'description') || tag(b, 'summary')).slice(0, 400);
    if (title && link) out.push({ title, link: link.replace(/[?&]utm_[^&]+/g, ''), date, summary });
  }
  return out;
}

export function isoDate(s) {
  const d = new Date(String(s || '').replace(/(\d)(am|pm)\b/i, '$1 $2'));
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}

// Prefer the day the paper entered PubMed; issue dates can be months in the future.
function pubmedDate(r) {
  const h = (r.history || []).find((x) => x.pubstatus === 'entrez') || (r.history || []).find((x) => x.pubstatus === 'pubmed');
  for (const s of [h?.date, r.epubdate, r.sortpubdate]) {
    const d = s && isoDate(String(s).slice(0, 10).replace(/\//g, '-'));
    if (d) return d;
  }
  return null;
}

export function matchTopics(text) {
  const t = ` ${text.toLowerCase()} `;
  return TOPICS.filter((tp) => tp.kw.some((k) => {
    // short keywords (adc, hrv, cgm, nda...) must match as whole words
    if (k.length <= 4) return new RegExp(`[^a-z0-9]${k.replace(/[-]/g, '\\-')}[^a-z0-9]`).test(t);
    return t.includes(k);
  })).map((tp) => tp.id);
}

async function getText(fetchImpl, url, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: '*/*' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) { last = e; await sleep(1500); }
  }
  throw last;
}

// ---------- sources ----------
async function pubmed(fetchImpl, topic, email) {
  const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
  const id = `tool=biosignal${email ? `&email=${encodeURIComponent(email)}` : ''}`;
  const term = encodeURIComponent(`${topic.pubmed} AND hasabstract`);
  const s = JSON.parse(await getText(fetchImpl, `${base}esearch.fcgi?db=pubmed&retmode=json&sort=pub_date&datetype=edat&reldate=30&retmax=${PER_SOURCE}&term=${term}&${id}`));
  const ids = s.esearchresult?.idlist || [];
  if (!ids.length) return [];
  await sleep(400); // NCBI allows 3 requests/second without a key
  const sum = JSON.parse(await getText(fetchImpl, `${base}esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}&${id}`));
  return ids.map((uid) => sum.result?.[uid]).filter(Boolean).map((r) => ({
    id: `pm-${r.uid}`, type: 'paper', topics: [topic.id],
    title: decode(r.title), url: `https://pubmed.ncbi.nlm.nih.gov/${r.uid}/`,
    source: r.fulljournalname || r.source || 'PubMed', date: pubmedDate(r),
    meta: [(r.authors || []).slice(0, 3).map((a) => a.name).join(', ') + ((r.authors || []).length > 3 ? ' et al.' : '')].filter(Boolean),
  }));
}

async function trials(fetchImpl, topic) {
  const f = 'NCTId,BriefTitle,OverallStatus,Phase,LastUpdatePostDate,LeadSponsorName';
  const u = `https://clinicaltrials.gov/api/v2/studies?format=json&pageSize=${PER_SOURCE}&sort=LastUpdatePostDate:desc&fields=${f}&query.term=${encodeURIComponent(topic.trials)}`;
  const j = JSON.parse(await getText(fetchImpl, u));
  return (j.studies || []).map((s) => {
    const p = s.protocolSection || {};
    const nct = p.identificationModule?.nctId;
    const phases = (p.designModule?.phases || []).filter((x) => x !== 'NA').map((x) => x.replace('PHASE', 'Phase ').replace('EARLY_', 'Early '));
    const status = (p.statusModule?.overallStatus || '').replace(/_/g, ' ').toLowerCase();
    return nct && {
      id: `ct-${nct}`, type: 'trial', topics: [topic.id],
      title: decode(p.identificationModule?.briefTitle || nct), url: `https://clinicaltrials.gov/study/${nct}`,
      source: p.sponsorCollaboratorsModule?.leadSponsor?.name || 'ClinicalTrials.gov',
      date: isoDate(p.statusModule?.lastUpdatePostDateStruct?.date),
      meta: [nct, phases.join('/'), status && status[0].toUpperCase() + status.slice(1)].filter(Boolean),
    };
  }).filter(Boolean);
}

async function news(fetchImpl, feed) {
  return parseFeed(await getText(fetchImpl, feed.url)).map((it) => ({
    id: `nw-${it.link}`, type: 'news', topics: matchTopics(`${it.title} ${it.summary}`),
    title: it.title, url: it.link, source: feed.name, date: isoDate(it.date), summary: it.summary,
    meta: [],
  })).filter((x) => x.topics.length);
}

// ---------- main ----------
export async function run({ fetchImpl = fetch, outPath, now = new Date(), email = process.env.NCBI_EMAIL, log = console.log, pause = 1 } = {}) {
  PAUSE = pause;
  let prev = { items: [] };
  try { prev = JSON.parse(await readFile(outPath, 'utf8')); } catch { /* first run */ }
  const today = now.toISOString().slice(0, 10);
  const status = {};
  const fresh = [];
  const tally = (name, ok, n, err) => {
    const s = (status[name] ||= { ok: 0, failed: 0, items: 0, errors: [] });
    ok ? s.ok++ : s.failed++; s.items += n;
    if (err && s.errors.length < 3) s.errors.push(String(err.message || err));
  };

  for (const tp of TOPICS) {
    try { const r = await pubmed(fetchImpl, tp, email); fresh.push(...r); tally('PubMed', true, r.length); }
    catch (e) { tally('PubMed', false, 0, e); }
    await sleep(400);
    try { const r = await trials(fetchImpl, tp); fresh.push(...r); tally('ClinicalTrials.gov', true, r.length); }
    catch (e) { tally('ClinicalTrials.gov', false, 0, e); }
  }
  for (const f of NEWS_FEEDS) {
    try { const r = await news(fetchImpl, f); fresh.push(...r); tally(f.name, true, r.length); }
    catch (e) { tally(f.name, false, 0, e); }
  }

  // merge: same item found under several topics -> one item with all topics
  const byId = new Map();
  for (const it of prev.items || []) byId.set(it.id, it);
  for (const it of fresh) {
    const old = byId.get(it.id);
    if (!it.date || it.date > today) it.date = null; // no date or a future issue date: show the day first seen
    if (old) Object.assign(old, { ...it, firstSeen: old.firstSeen || today, topics: [...new Set([...(old.topics || []), ...it.topics])] });
    else byId.set(it.id, { ...it, firstSeen: today });
  }
  const cutoff = new Date(now - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const items = [...byId.values()]
    .map((it) => (it.date && it.date > today ? { ...it, date: null } : it))
    .filter((it) => (it.date || it.firstSeen) >= cutoff)
    .sort((a, b) => (b.date || b.firstSeen).localeCompare(a.date || a.firstSeen));

  const data = {
    updated: now.toISOString(),
    topics: TOPICS.map(({ id, label }) => ({ id, label })),
    sources: status,
    items,
  };
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(data, null, 1));
  log(`Saved ${items.length} items (${fresh.length} fetched this run).`);
  for (const [k, v] of Object.entries(status)) log(`  ${k}: ${v.items} items, ${v.failed} failed${v.errors.length ? ' — ' + v.errors.join('; ') : ''}`);
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../site/data/signals.json', import.meta.url).pathname;
  run({ outPath: out }).then((d) => {
    const totalOk = Object.values(d.sources).reduce((a, s) => a + s.ok, 0);
    if (!totalOk) { console.error('Every source failed.'); process.exit(1); }
  }).catch((e) => { console.error(e); process.exit(1); });
}
