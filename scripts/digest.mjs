// BioSignal weekly digest.
//   node scripts/digest.mjs build     -> writes digest/email.html, digest/telegram.json, digest/subject.txt
//   node scripts/digest.mjs telegram  -> sends digest/telegram.json to Telegram
// Telegram needs TELEGRAM_BOT_TOKEN. TELEGRAM_CHAT_ID is optional: without it the bot
// replies to whoever last messaged it (send your bot any message once).

import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url).pathname;
const SITE = (process.env.SITE_URL || 'https://chilies4114.github.io/biosignal/').replace(/\/?$/, '/');
const PER_TOPIC_TG = 3, PER_TOPIC_MAIL = 5, TG_LIMIT = 3800;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const TYPE = { paper: 'Paper', trial: 'Trial', news: 'News' };
const fmt = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function pick(data, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const from = new Date(now - 6 * 864e5).toISOString().slice(0, 10);
  const week = data.items.filter((i) => (i.firstSeen || '') >= from);
  const shown = new Set();
  const sections = data.topics.map((t) => {
    const all = week.filter((i) => i.topics.includes(t.id));
    // mix types: news, then papers, then trials, newest first within each
    const byType = ['news', 'paper', 'trial'].map((ty) => all.filter((i) => i.type === ty && !shown.has(i.id))
      .sort((a, b) => (b.date || b.firstSeen).localeCompare(a.date || a.firstSeen)));
    const top = [];
    while (top.length < PER_TOPIC_MAIL && byType.some((l) => l.length)) for (const l of byType) if (l.length && top.length < PER_TOPIC_MAIL) top.push(l.shift());
    top.forEach((i) => shown.add(i.id));
    return { ...t, total: all.length, top };
  }).filter((s) => s.total);
  const n = (ty) => week.filter((i) => i.type === ty).length;
  return { from, today, total: week.length, papers: n('paper'), trials: n('trial'), news: n('news'), sections };
}

export function telegramMessages(d) {
  const head = `<b>BioSignal weekly</b> · ${fmt(d.from)}–${fmt(d.today)}\n${d.total} new signals: ${d.papers} papers, ${d.trials} trial updates, ${d.news} news stories`;
  if (!d.total) return [`${head}\n\nNo new signals this week.`];
  const blocks = d.sections.map((s) => {
    const lines = s.top.slice(0, PER_TOPIC_TG).map((i) => `• <a href="${esc(i.url)}">${esc(cut(i.title, 120))}</a> <i>(${TYPE[i.type]}, ${esc(cut(i.source || '', 40))})</i>`);
    const more = s.total > PER_TOPIC_TG ? `\n<a href="${esc(SITE + '#' + s.id)}">See all ${s.total} →</a>` : '';
    return `<b>${esc(s.label)}</b> (${s.total} new)\n${lines.join('\n')}${more}`;
  });
  const msgs = [];
  let cur = head;
  for (const b of blocks) {
    if ((cur + '\n\n' + b).length > TG_LIMIT) { msgs.push(cur); cur = b; } else cur += '\n\n' + b;
  }
  msgs.push(cur + `\n\n<a href="${esc(SITE)}">Open BioSignal</a>`);
  return msgs;
}

export function emailHtml(d) {
  const color = { paper: '#4b3fb8', trial: '#d1356f', news: '#5b6b7d' };
  const sec = d.sections.map((s) => `
  <h2 style="font:600 17px Arial,sans-serif;margin:28px 0 8px;color:#14161c">${esc(s.label)} <span style="color:#5d6270;font-weight:400">· ${s.total} new</span></h2>
  ${s.top.map((i) => `<p style="margin:0 0 12px;font:15px/1.45 Arial,sans-serif;color:#14161c">
    <span style="display:inline-block;font-size:11px;font-weight:700;color:#fff;background:${color[i.type]};border-radius:9px;padding:1px 7px">${TYPE[i.type]}</span>
    <a href="${esc(i.url)}" style="color:#14161c">${esc(i.title)}</a><br>
    <span style="font-size:13px;color:#5d6270">${esc([i.source, ...(i.meta || []), i.date && fmt(i.date)].filter(Boolean).join(' · '))}</span></p>`).join('')}
  ${s.total > s.top.length ? `<p style="margin:0;font:13px Arial,sans-serif"><a href="${esc(SITE + '#' + s.id)}" style="color:#4b3fb8">See all ${s.total} in ${esc(s.label)} →</a></p>` : ''}`).join('');
  return `<!DOCTYPE html><html><body style="margin:0;background:#f6f5fa">
<div style="max-width:640px;margin:0 auto;background:#fff;padding:28px 24px">
  <p style="margin:0;font:700 14px Arial,sans-serif;color:#d1356f">● BioSignal weekly</p>
  <h1 style="font:700 26px/1.2 Arial,sans-serif;margin:8px 0;color:#14161c">${d.total} new signals, ${fmt(d.from)}–${fmt(d.today)}</h1>
  <p style="margin:0;font:15px Arial,sans-serif;color:#5d6270">${d.papers} papers · ${d.trials} trial updates · ${d.news} news stories</p>
  ${d.total ? sec : '<p style="font:15px Arial,sans-serif">No new signals this week.</p>'}
  <p style="margin:32px 0 0;font:13px Arial,sans-serif;color:#5d6270"><a href="${esc(SITE)}" style="color:#4b3fb8">Open BioSignal</a> to search and filter everything. Links go to the original sources. Not medical advice.</p>
</div></body></html>`;
}

async function build() {
  const data = JSON.parse(await readFile(ROOT + 'site/data/signals.json', 'utf8'));
  const d = pick(data);
  const subject = `BioSignal weekly: ${d.total} new signals (${fmt(d.from)}–${fmt(d.today)})`;
  await mkdir(ROOT + 'digest', { recursive: true });
  await writeFile(ROOT + 'digest/email.html', emailHtml(d));
  await writeFile(ROOT + 'digest/telegram.json', JSON.stringify(telegramMessages(d)));
  await writeFile(ROOT + 'digest/subject.txt', subject);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `subject=${subject}\n`);
  console.log(subject);
}

async function telegram() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) { console.log('::notice::No TELEGRAM_BOT_TOKEN secret, so no Telegram message was sent.'); return; }
  const api = (m, body) => fetch(`https://api.telegram.org/bot${token}/${m}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  }).then((r) => r.json());
  let chat = process.env.TELEGRAM_CHAT_ID;
  if (!chat) {
    const u = await api('getUpdates');
    const last = (u.result || []).map((x) => x.message || x.channel_post).filter(Boolean).pop();
    if (!last) throw new Error('No TELEGRAM_CHAT_ID secret, and nobody has messaged the bot yet. Send your bot any message, then run this again.');
    chat = last.chat.id;
    console.log(`::notice::Sending to chat ${chat}. Save this number as the TELEGRAM_CHAT_ID secret so it keeps working.`);
  }
  for (const text of JSON.parse(await readFile(ROOT + 'digest/telegram.json', 'utf8'))) {
    const r = await api('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true });
    if (!r.ok) throw new Error(`Telegram refused the message: ${r.description}`);
  }
  console.log('Telegram digest sent.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  (cmd === 'telegram' ? telegram() : build()).catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
}
