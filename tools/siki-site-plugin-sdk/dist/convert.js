"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.checkRef = checkRef;
exports.escapeField = escapeField;
exports.formatDateText = formatDateText;
exports.hostMatchesDomains = hostMatchesDomains;
exports.isSafeKey = isSafeKey;
exports.toDatText = toDatText;
exports.toSubjectText = toSubjectText;
// Pure conversion from plugin results to the dat / subject.txt lines Siki parses.
// Siki and the SDK test helpers share this module. See docs/Site_Plugin_V1_Plan.md §6.

/** Board and thread keys become file and folder names, so keep them to a safe set. */
function isSafeKey(key) {
  return typeof key === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(key) && key !== '.' && key !== '..';
}

/** True when the host, without port, is one of the domains or a subdomain of one. */
function hostMatchesDomains(host, domains) {
  const name = String(host || '').toLowerCase().replace(/:\d+$/, '');
  return domains.some(d => name === d || name.endsWith('.' + d));
}

/** Returns a reason when a plugin's SiteRef cannot be used, else undefined. */
function checkRef(ref, domains) {
  if (!ref) return 'no reference';
  if (ref.type !== 'board' && ref.type !== 'thread') return `unknown type ${JSON.stringify(ref.type)}`;
  if (typeof ref.host !== 'string' || !hostMatchesDomains(ref.host, domains)) return `host ${JSON.stringify(ref.host)} is outside the plugin domains`;
  if (!isSafeKey(ref.board)) return `invalid board ${JSON.stringify(ref.board)}`;
  if (ref.type === 'thread') {
    if (!isSafeKey(ref.threadkey)) return `invalid threadkey ${JSON.stringify(ref.threadkey)}`;
    if (ref.res !== undefined && !(Number.isInteger(ref.res) && ref.res >= 1)) return `invalid res ${JSON.stringify(ref.res)}`;
  }
}

/** Drops line breaks and the dat field delimiter from an HTML field. */
function escapeField(value) {
  return String(value ?? '').replace(/\r?\n|\r/g, '').replace(/<>/g, '&lt;&gt;');
}

/** Turns plain text into a field; Siki turns &lt; and &gt; back when it reads titles. */
function escapeText(value) {
  return String(value ?? '').replace(/\r?\n|\r/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
const finiteOrEmpty = n => typeof n === 'number' && Number.isFinite(n) ? n : '';
function toSubjectText(rows) {
  const warnings = [];
  const lines = [];
  if (!Array.isArray(rows)) return {
    text: '',
    warnings: ['getThreadList did not return an array']
  };
  rows.forEach((row, i) => {
    if (!isSafeKey(row?.threadkey)) return warnings.push(`row ${i}: invalid threadkey ${JSON.stringify(row?.threadkey)}`);
    if (typeof row.title !== 'string' || !row.title.trim()) return warnings.push(`row ${i}: empty title`);
    const resCount = Number.isInteger(row.resCount) && row.resCount >= 0 ? row.resCount : 0;
    const updated = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? Math.floor(row.updatedAt / 1000) : '';
    lines.push([row.threadkey, `${escapeText(row.title.trim())} (${resCount})`, finiteOrEmpty(row.createdAt), finiteOrEmpty(row.speed), updated].join('<>'));
  });
  return {
    text: lines.join('\n'),
    warnings
  };
}
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const pad = n => String(n).padStart(2, '0');

/** Local time as yyyy/MM/dd(曜) HH:mm:ss, the form Siki's date parser reads. */
function formatDateText(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}(${WEEKDAYS[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function datLine(post, title) {
  const postedAt = typeof post.postedAt === 'number' && Number.isFinite(post.postedAt) ? post.postedAt : undefined;
  const date = post.dateText ?? (postedAt !== undefined ? formatDateText(postedAt) : '');
  const dateid = post.id && !post.deleted ? `${date} ID:${post.id}`.trim() : date;
  const fields = [post.num, escapeField(post.name), escapeField(post.mail), escapeField(dateid), escapeField(post.body), post.num === 1 ? escapeText(title ?? '') : ''];
  // An empty timestamp column would parse as 0 and replace the time read from dateid.
  if (postedAt !== undefined) fields.push(postedAt);
  return fields.join('<>');
}

/**
 * Places posts at (num - 1). When the first post sent is not number 1, the text starts
 * with %%IDX_OFFSET=n%% because Siki discards dat text whose first line has no fields;
 * empty lines in between keep the stored posts.
 */
function toDatText(page) {
  const warnings = [];
  if (!page || !Array.isArray(page.posts)) return {
    text: '',
    warnings: ['getThread did not return posts']
  };
  const byNum = new Map();
  for (const post of page.posts) {
    if (!(Number.isInteger(post?.num) && post.num >= 1)) {
      warnings.push(`invalid post number ${JSON.stringify(post?.num)}`);
      continue;
    }
    if (byNum.has(post.num)) warnings.push(`duplicate post number ${post.num}`);
    byNum.set(post.num, post);
  }
  if (!byNum.size) return {
    text: '',
    warnings
  };
  const nums = [...byNum.keys()];
  const first = Math.min(...nums);
  const last = Math.max(...nums);
  const lines = [];
  for (let n = first; n <= last; n++) {
    const post = byNum.get(n);
    lines.push(post ? datLine(post, page.title) : '');
  }
  const prefix = first > 1 ? `%%IDX_OFFSET=${first - 1}%%` : '';
  return {
    text: prefix + lines.join('\n'),
    warnings
  };
}