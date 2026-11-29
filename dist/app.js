import { createOpportunityUI } from '/opportunity-ui.js';
import { createDecisionUI } from '/decision-ui.js';
import { GLOBAL_SCOPE, demoReport } from '/policy.mjs';
import { translate } from '/i18n.js';
import { chatClaimSummary, checkedSupportBasis } from '/chat-claims.mjs';
import { claimTopTitle } from '/claim-top.mjs';

let language = localStorage.getItem('daymark-language') === 'zh-CN' ? 'zh-CN' : 'en';
const t = phrase => translate(language, phrase);
const staticCopy = [...document.querySelectorAll('[data-i18n], [data-placeholder]')].map(node => ({
  node, placeholder: node.hasAttribute('data-placeholder'), original: node.placeholder ?? node.textContent,
}));
let evaluationInput;
let notice = '';

function showNotice(message) {
  notice = message;
  get('notice').textContent = t(message);
}

const get = id => document.getElementById(id);
let current;
let editing = null;
let pendingMemory = null;
let oneTurnNote = false;
let chatBusy = false;
let activeChat = Number(localStorage.getItem('daymark-chat')) || null;

function reconcileChat() {
  const chats = current?.conversations ?? [];
  if (!chats.length) { activeChat = null; return; }
  if (activeChat == null || !chats.some(chat => chat.id === activeChat)) {
    activeChat = Math.max(...chats.map(chat => chat.id));
  }
  localStorage.setItem('daymark-chat', activeChat);
}

function chatMessages() {
  if (!current || activeChat == null) return [];
  return (current.messages ?? []).filter(message => message.conversation_id === activeChat);
}

// ChatGPT-style day divider: "Today 15:43" / "Yesterday 15:43" / a full date.
function dayLabel(time) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const clock = date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const label = date.toDateString() === now.toDateString() ? t('今天')
    : date.toDateString() === yesterday.toDateString() ? t('昨天')
    : date.toLocaleDateString(language, { month: 'long', day: 'numeric',
      ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return label + ' ' + clock;
}

// The project scope of the active chat: memories saved from the chat apply to
// that project (a conversation without a project falls back to the default).
function currentProjectScope() {
  const chat = (current?.conversations ?? []).find(item => item.id === activeChat);
  return workspaceScope(chat?.project);
}

// A conversation's effective workspace: ungrouped sessions belong to the
// default workspace (same rule as the server's projectOf, server.mjs).
const workspaceScope = project => (project ?? '').trim() || 'DIC2026';

const hasChatMessages = id => (current?.messages ?? []).some(message => message.conversation_id === id);

function setActiveChat(id) {
  activeChat = id;
  if (id != null) localStorage.setItem('daymark-chat', id);
  render();
}

// Raw project field of the active chat (may be '' = ungrouped). Distinct from
// currentProjectScope(), which resolves the fallback scope for memory.
function activeChatProject() {
  const chat = (current?.conversations ?? []).find(item => item.id === activeChat);
  return (chat?.project ?? '').trim();
}

// Create a fresh conversation in a project (new chats inherit it) and open it.
async function newChatIn(project) {
  // Start a new session with the model and thinking tier currently selected in the composer.
  const data = await fetchResult('conversation', { project, model: get('model-select').value, effort: get('effort-select').value });
  current = { ...data, tasks: data.tasks ?? [] };
  if (data.conversation != null) {
    activeChat = data.conversation;
    localStorage.setItem('daymark-chat', activeChat);
  }
  render();
  showView('chat');
  get('question').focus();
}

function resetMemoryReview() {
  pendingMemory = null;
  get('memory-review').hidden = true;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

const escapeHtml = text => String(text).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function mdInline(text) {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function markdown(text) {
  const lines = String(text).split('\n');
  let html = '';
  let paragraph = [];
  let list = null;
  let code = false;
  const flushParagraph = () => {
    if (!paragraph.length) return;
    html += '<p>' + mdInline(escapeHtml(paragraph.join(' '))) + '</p>';
    paragraph = [];
  };
  const closeList = () => {
    if (list) { html += '</' + list + '>'; list = null; }
  };
  for (const line of lines) {
    if (code) {
      if (/^\s*```/.test(line)) { code = false; html += '</code></pre>'; }
      else html += escapeHtml(line) + '\n';
      continue;
    }
    if (/^\s*```/.test(line)) { flushParagraph(); closeList(); code = true; html += '<pre><code>'; continue; }
    if (!line.trim()) { flushParagraph(); closeList(); continue; }
    const heading = line.match(/^\s*(#{1,4})\s+(.*)$/);
    if (heading) {
      flushParagraph(); closeList();
      const level = Math.min(heading[1].length + 2, 6);
      html += '<h' + level + '>' + mdInline(escapeHtml(heading[2])) + '</h' + level + '>';
      continue;
    }
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushParagraph(); closeList();
      html += '<blockquote>' + mdInline(escapeHtml(quote[1])) + '</blockquote>';
      continue;
    }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const numbered = bullet ? null : line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushParagraph();
      const type = bullet ? 'ul' : 'ol';
      if (list !== type) { closeList(); html += '<' + type + '>'; list = type; }
      html += '<li>' + mdInline(escapeHtml((bullet ?? numbered)[1])) + '</li>';
      continue;
    }
    paragraph.push(line.trim());
  }
  if (code) html += '</code></pre>';
  flushParagraph();
  closeList();
  return html;
}

const ICONS = {
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V4a2 2 0 0 1 2-2h9"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7.5 19.5 3 21l1.5-4.5Z"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
};

function iconButton(name, label, callback) {
  const button = element('button', '', 'meta-button');
  button.type = 'button';
  button.title = t(label);
  button.setAttribute('aria-label', t(label));
  button.innerHTML = ICONS[name];
  button.onclick = () => withButton(button, callback);
  return button;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = element('textarea', text);
    area.style.cssText = 'position:fixed;opacity:0';
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

function action(label, callback, secondary = true) {
  const button = element('button', label, secondary ? 'secondary' : '');
  button.type = 'button';
  button.onclick = () => withButton(button, callback);
  return button;
}

async function withButton(button, callback) {
  button.disabled = true;
  showNotice('');
  try { await callback(); }
  catch (error) { showNotice(error.message); }
  finally { button.disabled = false; }
}

async function fetchResult(path, body) {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { throw new Error('无法连接到 Daymark，请确认本地服务已启动。'); });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function request(path, body) {
  try {
    const data = await fetchResult(path, body);
    current = { ...data, tasks: data.tasks ?? [] };
  } catch (error) {
    // Failed requests may also leave logs (send intercept, duplicate 409): fetch the latest state, refresh
    // the activity log immediately, and pass the error to the button handler to display the interception
    // reason.
    try {
      const state = await fetchResult('state');
      current = { ...state, tasks: state.tasks ?? [] };
    } catch {
      // Preserve the original error when unable to connect to the service.
    }
    reconcileChat();
    render();
    throw error;
  }
  reconcileChat();
  render();
}

// Manual review source record: when expanding the source original text, the server records the view action
// (source ID belongs to the current clue, logged with a timestamp into audit). Silently update the state
// without a full-page re-render: the expanded original text the founder is reading will not be collapsed.
// On failure, show a prompt and fetch the latest state.
async function viewSource(id, sourceId) {
  try {
    const data = await fetchResult('opportunity-review-view', { id, source_id: sourceId });
    current = { ...data, tasks: data.tasks ?? [] };
  } catch (error) {
    showNotice(error.message);
    try {
      const state = await fetchResult('state');
      current = { ...state, tasks: state.tasks ?? [] };
    } catch {
      // Preserve the original prompt when unable to connect to the service.
    }
  }
}

let visibleEvidence = null;
// Panels are shown non-modally (show, not showModal): the page behind them
// stays fully interactive, so an open panel can never make the rest of the
// page inert. Esc still closes any open panel.
get('close-sources').onclick = () => get('source-panel').close();
get('source-panel').addEventListener('close', () => { visibleEvidence = null; });
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  for (const panel of document.querySelectorAll('dialog[open]')) panel.close();
});

// Automatic memory is saved during the chat transaction; this panel manages saved records.
get('close-candidates').onclick = () => get('candidate-panel').close();
get('chat-extract').onclick = () => {
  renderAutomaticMemoryPanel();
  get('candidate-panel').show();
};

const claimStatusLabel = status => t({
  supported: '有依据', record_based: '记录支持 · 来源身份待核实', refuted: '反驳', unknown: '证据不足 · 待确认',
  conflict: '来源冲突 · 先比较记录', withdrawn: '撤回', incomplete: '未完成核查',
}[status] ?? '未完成核查');
const claimDisplayStatus = claim => claim.status === 'supported' && checkedSupportBasis(claim) !== 'customer'
  ? 'record_based' : claim.status;
const claimStanceLabel = stance => t({ supports: '支持', refutes: '反驳', withdraws: '撤回', neutral: '仅相关' }[stance] ?? stance);
const claimCheckReasonLabel = check => t({
  unknown_source: '引用了不存在的来源', quote_not_found: '引文未在来源原文中逐字找到',
  field_conflict: '模型输出字段不一致', empty_claim_text: '声明原文为空',
  truncated_negation: '声明截断了否定词，语义可能反转',
  claim_not_in_draft: '声明未在回答中逐字出现',
  memory_claim_unchecked: '模型漏查了这条记忆相关断言，不能当作已确认',
  memory_self_report: '保存记录仅为用户陈述，不能充当独立证明',
  memory_evidence_changed: '原回答的依据已变更或不可用，需要重新核查',
  quote_missing_context: '引文缺少关键上下文', quote_ambiguous: '同一片段多处出现且含义不同',
}[check.reason] ?? check.reason);

// Window 2: Status at the top of the answer. Prioritize reading the summary written by the backend along
// with the answer (claimCheck.summary, generated by backend verification results with consistent
// frontend-backend logic); when old messages lack the summary field, calculate it on the client side using
// the same judgment function shared with the backend (/chat-claims.mjs) to prevent logic drift.
function claimTopSummary(check) {
  if (!check || !(Array.isArray(check.claims) || check.error)) return null;
  return chatClaimSummary(check.claims ?? [], check.error ?? null);
}

// Top title text uses a shared pure function (/claim-top.mjs), sharing the exact same status-to-text
// mapping with unit tests.
const claimTopLabel = summary => claimTopTitle(summary, t);

// Render the top status above the answer body: overall status + the most critical original sentence that
// requires attention (click to open the evidence panel, locate to the assertion, listing
// supporting/refuting verbatim quotes and source original text in the panel). The answer body and existing
// inline markings (inline highlights in the text + evidence row badges) remain unchanged. Returns null if
// there are no verification results (old messages).
function renderClaimTop(review) {
  const check = review?.claimCheck;
  const summary = claimTopSummary(check);
  if (!summary) return null;
  const top = element('div', '', 'claim-top claim-top-' + (summary.status === 'record_based' ? 'attention' : summary.status));
  top.append(element('p', claimTopLabel(summary), 'claim-top-title'));
  if (check.freshness?.staleClaims) top.append(element('p', t('原回答的依据已变更或不可用，需要重新核查'), 'claim-top-error'));
  if (check.freshness?.independentEvidenceClaims) top.append(element('small', t('保存记录仅为用户陈述，不能充当独立证明')));
  if (summary.recordBasedCount && summary.status !== 'record_based') top.append(element('small', t('其中 {k} 条仅有保存记录或自述支持，来源身份待核实').replace('{k}', String(summary.recordBasedCount))));
  if (summary.status === 'failed' && check.error) top.append(element('p', check.error, 'claim-top-error'));
  for (const claim of summary.flagged) {
    const button = element('button', '', 'claim-top-claim claim-top-claim-' + claim.status);
    button.type = 'button';
    button.title = claim.text;
    button.append(element('span', '「' + claim.text + '」', 'claim-top-claim-text'),
      element('span', claimStatusLabel(claimDisplayStatus(claim)), 'claim-top-claim-status'));
    button.onclick = () => openSources(review, claim.id);
    top.append(button);
  }
  return top;
}
// Single critical assertion in the evidence panel: status + dimension, original claim statement, verbatim
// quotes (stance + quote + explanation + source original text, prioritizing current memory row for source
// original text, falling back to the snapshot saved during verification if the record is deleted), missing
// info/permissible claims, and verification failure reason. The focused item is highlighted and scrolled
// into view.
function renderClaimEntry(container, claim, focus) {
  const entry = element('article', '', 'entry claim-entry' + (focus ? ' claim-focus' : ''));
  entry.append(element('span', claimStatusLabel(claimDisplayStatus(claim)) + ' · ' + t(claim.dimension), 'claim-status claim-status-' + claim.status));
  entry.append(element('p', claim.text));
  if (claim.status === 'supported') {
    const basis = checkedSupportBasis(claim);
    entry.append(element('small', t({ customer: '支持引文来自标注为客户的来源', founder: '仅创始人自述支持', workspace: '仅保存记录支持，来源身份待核实', missing: '缺少有效支持引文' }[basis]), basis === 'customer' ? 'muted' : 'attention'));
  }
  const items = claim.items ?? [];
  for (const item of items) {
    const row = element('div', '', 'claim-item');
    row.append(element('small', claimStanceLabel(item.stance) + ' · #' + (item.source?.id ?? '—') + ' · ' + (item.source?.source ?? '')));
    if (item.quote) row.append(element('p', '「' + item.quote + '」' + (item.note ? ' · ' + item.note : '')));
    // Prioritize the current memory row for the original text (displaying the latest revised version if
    // edited); fall back to the snapshot saved at the time of verification if the record has been deleted.
    const live = (current?.memory ?? []).find(record => String(record.id) === String(item.source?.id) && !record.superseded)
      ?? (current?.memory ?? []).find(record => String(record.id) === String(item.source?.id));
    row.append(element('p', item.source?.text ?? t('记录已缺失'), 'claim-original'));
    if (live && live.body !== item.source?.text) row.append(element('p', t('当前来源内容') + ' · ' + live.body, 'claim-original'));
    if (!live || live.superseded) row.append(element('small', t('原回答的依据已变更或不可用，需要重新核查')));
    entry.append(row);
  }
  if (!items.length) entry.append(element('p', t('无来源'), 'muted'));
  const policyMissing = claim.independentEvidenceRequired ? t('缺少支持这条声明的独立来源。')
    : claim.failedChecks?.some(check => check.reason === 'memory_claim_unchecked') ? t('模型漏查了这条记忆相关断言，不能当作已确认') : claim.missing;
  if (policyMissing) entry.append(element('p', t('缺少信息') + ' · ' + policyMissing, 'claim-missing'));
  const policyRewrite = claim.independentEvidenceRequired ? t('已保存的用户陈述：') + (claim.items?.find(item => item.valid && item.stance === 'supports')?.quote ?? '') + ' · ' + t('仍待独立核实。') : claim.rewrite;
  if (policyRewrite) entry.append(element('p', t('建议改写') + ' · ' + policyRewrite, 'claim-rewrite'));
  for (const check of claim.failedChecks ?? []) {
    entry.append(element('p', claimCheckReasonLabel(check) + (check.detail && check.reason !== 'memory_self_report' ? ' · ' + check.detail : ''), 'claim-fail'));
  }
  container.append(entry);
  if (focus) requestAnimationFrame(() => entry.scrollIntoView({ block: 'center' }));
  return entry;
}

// Locate critical assertions verbatim within the answer body: only label claims that fall within a single
// text node (do not label when markdown splits text into multiple nodes, though they are still listed in
// the evidence panel); label = highlighted snippet + status badge, clicking the badge opens the evidence
// panel and scrolls to that assertion.
function annotateClaims(bodyEl, review) {
  for (const claim of review?.claimCheck?.claims ?? []) {
    const text = (claim.text ?? '').trim();
    if (!text) continue;
    const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT);
    let match = null;
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement?.closest('.claim-flag, .claim-chip')) continue;
      const at = node.nodeValue.indexOf(text);
      if (at !== -1) { match = { node, at }; break; }
    }
    if (!match) continue;
    const range = document.createRange();
    range.setStart(match.node, match.at);
    range.setEnd(match.node, match.at + text.length);
    const mark = element('mark', '', 'claim-flag claim-flag-' + claimDisplayStatus(claim));
    const chip = element('button', claimStatusLabel(claimDisplayStatus(claim)), 'claim-chip claim-chip-' + claimDisplayStatus(claim));
    chip.type = 'button';
    chip.title = claim.text;
    chip.onclick = () => openSources(review, claim.id);
    range.surroundContents(mark);
    mark.append(chip);
  }
}

// Shared memory window: the evidence panel labels source attribution for records—original project (only
// records brought in across workspaces carry the origin field) and applicable target (applies_to is always
// present, '*' displays as universal). Do not render search results of old messages when new fields are
// missing to avoid noise.
function provenanceLine(record) {
  const parts = [];
  if (record.origin) parts.push(t('原项目') + ' · ' + record.origin);
  if (record.applies_to) parts.push(t('适用对象') + ' · ' +
    (record.applies_to === GLOBAL_SCOPE ? t('通用（所有项目）') : record.applies_to));
  return parts.length ? element('small', parts.join(' · '), 'meta-note') : null;
}

function openSources(review, focusClaimId = null) {
  visibleEvidence = { review, focusClaimId };
  const body = get('source-content');
  body.replaceChildren();
  const check = review.claimCheck;
  const summary = claimTopSummary(check);
  if (check && (check.claims?.length || check.error)) {
    body.append(element('h3', t('关键断言')));
    body.append(element('small', t('核查模型') + ' · ' + check.model + ' · ' + check.prompt +
      ' · ' + new Date(check.at).toLocaleString(language), 'claim-check-meta'));
    if (summary?.status === 'verified') {
      // Clarify the scope when all pass: "All verified" only covers the N critical assertions verified in
      // this round, which does not equal all statements in the answer having been verified.
      body.append(element('small', t('核查范围：本轮已核查的 {n} 条关键断言均有依据，回答中其他说法不在本次核查范围内。').replace('{n}', String(summary.total)), 'claim-scope-note'));
    }
    if (check.error) body.append(element('p', t('断言核查失败') + ' · ' + check.error, 'claim-error'));
    for (const claim of check.claims ?? []) renderClaimEntry(body, claim, claim.id === focusClaimId);
  }
  // List two categories of records separately: records actually cited by the answer (explicitly specified
  // by the model as the basis for the answer) and records provided to the model in this round (all
  // retrieved materials: seen by the model but not necessarily cited); verbatim quotes and source original
  // texts judged as supporting/refuting are listed item by item in the "Critical Assertions" section
  // above.
  if (review.cited?.length) body.append(element('h3', t('回答实际引用的记录')));
  for (const record of review.cited ?? []) {
    const source = element('details', '', 'entry');
    // Supplied text (source name, record body) is shown verbatim in both locales; only fixed UI labels are
    // translated.
    source.append(element('summary', '#' + record.id + ' · ' + (record.scope === GLOBAL_SCOPE ? t('全局') : (record.scope || t('未分组'))) + ' · ' + record.source), element('p', record.body));
    const provenance = provenanceLine(record);
    if (provenance) source.append(provenance);
    body.append(source);
  }
  const retrieved = review.trace?.retrieved ?? [];
  if (retrieved.length) {
    body.append(element('h3', t('本轮提供给模型的记录') + ' · ' + retrieved.length));
    for (const record of retrieved) {
      const source = element('details', '', 'entry');
      source.append(element('summary', '#' + record.id + ' · ' + (record.scope === GLOBAL_SCOPE ? t('全局') : (record.scope || t('未分组'))) + ' · ' + record.source + ' · ' + record.kind));
      // Same standard as assertion quotes: prioritize the current memory row for the original text
      // (displaying the latest version if edited), and prompt for missing records if deleted. The supplied
      // original text stays verbatim in both locales.
      const live = (current?.memory ?? []).find(row => String(row.id) === String(record.id));
      source.append(element('p', live ? live.body : t('记录已缺失')));
      const provenance = provenanceLine(record);
      if (provenance) source.append(provenance);
      body.append(source);
    }
  }
  for (const [label, items] of [['来源原文', review.facts], ['基于资料的推断', review.inferences], ['仍待核实', review.unknowns]]) {
    if (!items?.length) continue;
    body.append(element('h3', t(label)));
    for (const item of items) {
      const row = element('article', '', 'entry');
      if (typeof item === 'string') row.append(element('p', item));
      else row.append(element('small', '#' + item.id + ' · ' + item.source), element('p', item.quote));
      body.append(row);
    }
  }
  if (review.trace) {
    const trace = element('details', '', 'entry');
    trace.append(element('summary', t('处理记录')));
    // Which project this answer actually read, so the user can confirm the
    // material range (ungrouped chats fall back to the default scope).
    trace.append(element('p', t('实际使用项目') + ' · ' + (review.trace.scope || t('未分组'))));
    if (review.trace.retrievalQuery) trace.append(element('p', t('检索词') + ' · ' + review.trace.retrievalQuery));
    if (review.trace.gapRetrieval) {
      const { query, ids, status } = review.trace.gapRetrieval;
      trace.append(element('p', t('补充检索') + ' · ' + query + ' · ' + ids.map(id => '#' + id).join(', ') +
        (status === 'failed' ? ' · ' + t('模型分析失败') : '')));
    }
    trace.append(element('p', t('核对原文片段') + ' · ' + review.trace.matchedQuotes));
    if (review.trace.attemptedModel) {
      const effortLabel = review.trace.modelEffort && EFFORT_LABELS[review.trace.modelEffort] ? t(EFFORT_LABELS[review.trace.modelEffort]) : '';
      trace.append(element('p', t('调用模型') + ' · ' + review.trace.attemptedModel + (effortLabel ? ' · ' + t('思考') + ' ' + effortLabel : '')));
    }
    // The records provided to the model for this turn are listed separately in the section "Records
    // provided to the model in this turn" above (including the original text).
    body.append(trace);
  }
  if (!get('source-panel').open) get('source-panel').show();
}

function clearRevision() {
  editing = null;
  resetMemoryReview();
  get('memoryForm').reset();
  syncAppliesToMode('');
  get('revision').hidden = get('revision-original').hidden = get('cancel').hidden = true;
}

// Multi-model selection (multi-model window): The two dropdowns in the composer determine which model and
// which thinking level are used for this session. Selections are immediately written to the server session
// record (/api/conversation-model); when no session record exists yet, they are cached in localStorage and
// submitted with the new session.
const EFFORT_LABELS = { low: '低', medium: '中', high: '高' };
let savedModel = localStorage.getItem('daymark-model') ?? '';
let savedEffort = localStorage.getItem('daymark-effort') ?? '';

function renderModelPicker() {
  const models = current?.models ?? [];
  if (!models.length) return;
  const conv = (current.conversations ?? []).find(item => item.id === activeChat);
  const modelSelect = get('model-select');
  modelSelect.replaceChildren(...[...models].sort((a, b) => Number(b.requiredEffort) - Number(a.requiredEffort)).map(entry => {
    const option = document.createElement('option');
    option.value = entry.id;
    option.textContent = entry.name;
    return option;
  }));
  const wantedModel = conv?.model || savedModel || current.model;
  modelSelect.value = models.some(entry => entry.id === wantedModel) ? wantedModel : models[0].id;
  const effortSelect = get('effort-select');
  const levels = (models.find(entry => entry.id === modelSelect.value)?.efforts ?? []).filter(level => EFFORT_LABELS[level]);
  const entry = models.find(item => item.id === modelSelect.value);
  const none = document.createElement('option');
  none.value = '';
  none.textContent = t('模型默认');
  effortSelect.replaceChildren(...(levels.length ? [] : [none]));
  for (const level of levels) {
    const option = document.createElement('option');
    option.value = level;
    option.textContent = t(EFFORT_LABELS[level]);
    effortSelect.append(option);
  }
  effortSelect.disabled = levels.length === 0;
  const wantedEffort = conv?.model ? conv.effort ?? '' : savedEffort;
  effortSelect.value = levels.includes(wantedEffort) ? wantedEffort : levels[0] ?? '';
  const panel = get('model-options');
  const effortLabel = option => ({ low: language === 'en' ? 'Low' : '轻度', medium: language === 'en' ? 'Medium' : '中度' }[option.value] ?? option.textContent);
  get('model-choice').textContent = modelSelect.selectedOptions[0].textContent +
    (effortSelect.value ? ' · ' + effortLabel(effortSelect.selectedOptions[0]) : '');
  panel.replaceChildren();
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = t('搜索模型');
  search.setAttribute('aria-label', t('搜索模型'));
  search.className = 'model-search';
  const chooser = element('div', '', 'model-chooser');
  chooser.hidden = true;
  const back = element('button', '‹ ' + t('返回'), 'model-back');
  back.type = 'button';
  chooser.append(back, search);
  const list = element('div', '', 'model-list');
  const entries = [...models,
    { id: 'gemini-3.8-flash-tts', name: 'Gemini 3.8 Flash TTS', provider: 'Google', tool: 'speech', label: '语音生成' },
    { id: 'gemini-3.5-live-translate-preview', name: 'Gemini 3.5 Live Translate', provider: 'Google', tool: 'translate', label: '语音翻译' },
    { id: 'gemini-embedding-2', name: 'Gemini Embedding 2', provider: 'Google', tool: 'embedding', label: '向量生成' },
  ];
  const providerOrder = ['OpenAI', 'Google', 'Qwen', 'OpenCode', 'Custom'];
  const providers = [...new Set(entries.map(model => model.provider || 'Custom'))]
    .sort((a, b) => providerOrder.indexOf(a) - providerOrder.indexOf(b));
  for (const provider of providers) {
    const section = element('section', '', 'model-group');
    section.append(element('p', provider, 'model-group-title'));
    for (const model of entries.filter(item => (item.provider || 'Custom') === provider)) {
      const row = element('button', '', 'model-option');
      row.type = 'button';
      row.dataset.search = (model.name + ' ' + model.id + ' ' + provider).toLowerCase();
      row.setAttribute('aria-pressed', String(model.id === modelSelect.value));
      row.dataset.modelId = model.id;
      const copy = element('span', '', 'model-option-copy');
      copy.append(element('span', model.name, 'model-option-name'));
      if (model.tool) copy.append(element('span', t(model.label), 'model-option-kind'));
      row.append(copy, element('span', model.id === modelSelect.value ? '✓' : '', 'model-check'));
      row.addEventListener('click', async () => {
        if (chatBusy || modelSaving) return;
        if (model.tool) {
          get('model-picker').open = false;
          if (model.tool === 'embedding') get('embedding-dialog').showModal();
          else openAudioTool(model.tool);
          return;
        }
        modelSelect.value = model.id;
        if (!model.efforts.includes(effortSelect.value)) effortSelect.value = '';
        if (model.requiredEffort && !effortSelect.value) {
          const level = model.efforts[0];
          if (![...effortSelect.options].some(option => option.value === level)) effortSelect.add(new Option(t(EFFORT_LABELS[level]), level));
          effortSelect.value = level;
        }
        await applyModelChoice();
        positionModelMenu();
        get('model-settings-name')?.focus();
      });
      section.append(row);
    }
    list.append(section);
  }
  const empty = element('p', t('没有匹配的模型'), 'model-empty');
  empty.hidden = true;
  list.append(empty);
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    let visible = 0;
    for (const section of list.querySelectorAll('.model-group')) {
      let count = 0;
      for (const row of section.querySelectorAll('.model-option')) {
        row.hidden = !row.dataset.search.includes(query);
        if (!row.hidden) count++;
      }
      section.hidden = count === 0;
      visible += count;
    }
    empty.hidden = visible > 0;
  });
  chooser.append(list);
  const card = element('div', '', 'model-settings-card');
  const header = element('div', '', 'model-settings-header');
  const lightning = element('span', '', 'model-lightning');
  lightning.setAttribute('aria-hidden', 'true');
  lightning.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/></svg>';
  const value = element('span', '', 'effort-current');
  const reset = element('button', '', 'model-reset');
  reset.type = 'button';
  reset.setAttribute('aria-label', t('重置为最低强度'));
  reset.title = t('重置为最低强度');
  reset.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10a9 9 0 1 1 1 7M3 4v6h6"/></svg>';
  header.append(lightning, value, reset);
  const modelName = element('button', entry.name + ' ›', 'model-settings-name');
  modelName.id = 'model-settings-name';
  modelName.type = 'button';
  modelName.setAttribute('aria-label', t('选择模型') + ' · ' + entry.name);
  modelName.addEventListener('click', () => {
    card.hidden = true;
    chooser.hidden = false;
    panel.classList.add('choosing-model');
    positionModelMenu();
    search.focus();
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
  });
  back.addEventListener('click', () => {
    chooser.hidden = true;
    card.hidden = false;
    panel.classList.remove('choosing-model');
    positionModelMenu();
    modelName.focus();
  });
  panel.classList.remove('choosing-model');
  const options = levels.length ? [...effortSelect.options] : [];
  const rail = element('div', '', 'thinking-rail');
  const dots = element('div', '', 'thinking-dots');
  for (let index = 0; index < Math.max(options.length, 1); index++) {
    const dot = element('span');
    dot.style.left = (index / Math.max(1, options.length - 1) * 100) + '%';
    dots.append(dot);
  }
  const range = document.createElement('input');
  range.type = 'range';
  range.id = 'thinking-slider';
  range.min = '0';
  range.max = String(Math.max(1, options.length - 1));
  range.step = '1';
  range.value = String(Math.max(0, options.findIndex(option => option.selected)));
  range.setAttribute('aria-label', t('思考强度'));
  const labels = { low: t('轻度'), medium: t('中度'), high: t('高度') };
  const update = () => {
    const option = options[Number(range.value)];
    value.textContent = option ? labels[option.value] : t('标准');
    range.setAttribute('aria-valuetext', value.textContent);
  };
  update();
  range.disabled = options.length < 2 || chatBusy || modelSaving;
  reset.disabled = !options.length || chatBusy || modelSaving;
  range.addEventListener('input', update);
  range.addEventListener('change', async () => {
    if (chatBusy || modelSaving || !options.length) return;
    effortSelect.value = options[Number(range.value)].value;
    await applyModelChoice();
    get('thinking-slider')?.focus();
  });
  reset.addEventListener('click', async () => {
    if (chatBusy || modelSaving || !options.length) return;
    effortSelect.value = options[0].value;
    await applyModelChoice();
    get('thinking-slider')?.focus();
  });
  if (!options.length) rail.classList.add('thinking-fixed');
  rail.append(dots, range);
  card.append(header, modelName, rail);
  panel.append(card, chooser);

}

let modelSaving = false;
async function applyModelChoice() {
  const model = get('model-select').value;
  const effort = get('effort-select').value;
  modelSaving = true;
  get('chat-send').disabled = true;
  try {
    if (activeChat != null) {
      const data = await fetchResult('conversation-model', { id: activeChat, model, effort });
      current = { ...data, tasks: data.tasks ?? [] };
    }
    savedModel = model;
    savedEffort = effort;
    localStorage.setItem('daymark-model', model);
    localStorage.setItem('daymark-effort', effort);
  } catch (error) {
    showNotice(error.message);
  } finally {
    modelSaving = false;
    render();
  }
}
function positionModelMenu() {
  if (!get('model-picker').open) return;
  const anchor = get('model-choice').getBoundingClientRect();
  const panel = get('model-options');
  const above = anchor.top - 20;
  const below = window.innerHeight - anchor.bottom - 20;
  const useAbove = above >= below;
  panel.style.maxHeight = Math.max(100, Math.min(540, useAbove ? above : below)) + 'px';
  panel.style.left = Math.max(12, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 12)) + 'px';
  panel.style.top = (useAbove ? Math.max(12, anchor.top - panel.offsetHeight - 8) : anchor.bottom + 8) + 'px';
}
get('model-picker').addEventListener('toggle', () => {
  if (get('model-picker').open) {
    positionModelMenu();
    get('model-settings-name')?.focus();
  }
});
window.addEventListener('resize', positionModelMenu);
window.addEventListener('scroll', positionModelMenu, true);
get('model-options').addEventListener('keydown', event => {
  if (event.target.type === 'range') return;
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.target.type === 'search' && ['Home', 'End'].includes(event.key)) return;
  const buttons = [...get('model-options').querySelectorAll('button')].filter(button => !button.hidden && !button.closest('[hidden]'));
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.indexOf(document.activeElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
  buttons[next].focus();
});

let audioMode = 'speech';
let audioUrl = null;
function clearAudioResult() {
  get('audio-player').pause();
  get('audio-player').removeAttribute('src');
  get('audio-player').hidden = true;
  get('audio-download').hidden = true;
  get('audio-download').removeAttribute('href');
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = null;
  get('audio-status').textContent = '';
}
function openAudioTool(mode) {
  audioMode = mode;
  get('audio-title').textContent = mode === 'speech' ? 'Gemini 3.8 Flash TTS' : 'Gemini 3.5 Live Translate';
  get('speech-inputs').hidden = mode !== 'speech';
  get('translation-inputs').hidden = mode !== 'translate';
  get('speech-text').required = mode === 'speech';
  get('translation-file').required = mode === 'translate';
  clearAudioResult();
  get('audio-dialog').showModal();
}
get('audio-close').addEventListener('click', () => get('audio-dialog').close());
get('audio-dialog').addEventListener('close', () => {
  get('audio-player').pause();
  get('model-choice').focus();
});
get('audio-form').addEventListener('submit', async event => {
  event.preventDefault();
  clearAudioResult();
  const button = get('audio-run');
  button.disabled = true;
  get('audio-status').textContent = t('正在生成音频…');
  try {
    let result;
    if (audioMode === 'speech') {
      result = await fetchResult('speech', { text: get('speech-text').value, voice: get('speech-voice').value, style: get('speech-style').value });
    } else {
      const file = get('translation-file').files[0];
      if (!file || file.size > 975000) throw new Error(t('请上传不超过 30 秒的 WAV 文件。'));
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      result = await fetchResult('live-translate', { audio: btoa(binary), targetLanguage: get('translation-language').value });
    }
    const decoded = Uint8Array.from(atob(result.data), char => char.charCodeAt(0));
    audioUrl = URL.createObjectURL(new Blob([decoded], { type: 'audio/wav' }));
    get('audio-player').src = audioUrl;
    get('audio-player').hidden = false;
    get('audio-download').href = audioUrl;
    get('audio-download').download = result.model + '.wav';
    get('audio-download').hidden = false;
    get('audio-status').textContent = result.transcript || t('音频已生成');
  } catch (error) {
    get('audio-status').textContent = t(error.message);
  } finally { button.disabled = false; }
});

let embeddingResult = null;
get('embedding-close').addEventListener('click', () => get('embedding-dialog').close());
get('embedding-dialog').addEventListener('close', () => get('model-choice').focus());
get('embedding-input').addEventListener('input', () => {
  embeddingResult = null;
  get('embedding-download').hidden = true;
  get('embedding-output').replaceChildren();
});
get('embedding-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = get('embedding-run');
  button.disabled = true;
  get('embedding-input').disabled = true;
  get('embedding-download').hidden = true;
  embeddingResult = null;
  const output = get('embedding-output');
  output.textContent = t('正在生成向量…');
  try {
    const result = await fetchResult('embedding', { text: get('embedding-input').value });
    embeddingResult = result;
    output.replaceChildren(element('p', result.dimensions + ' ' + t('维度') + ' · ' + result.characters + ' ' + t('字符') + ' · ' + result.elapsedMs + ' ms', 'embedding-metrics'));
    output.append(element('p', t('向量用于语义搜索和相似度计算，不是聊天回答。'), 'muted'));
    output.append(element('pre', JSON.stringify(result.values.slice(0, 12), null, 2), 'embedding-vector'));
    output.append(element('p', t('显示前 12 个数值，可下载完整向量。'), 'muted'));
    get('embedding-download').hidden = false;
  } catch (error) {
    output.textContent = t(error.message);
  } finally {
    button.disabled = false;
    get('embedding-input').disabled = false;
  }
});
get('embedding-download').addEventListener('click', () => {
  if (!embeddingResult) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(embeddingResult, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'gemini-embedding-2.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

get('model-picker').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  get('model-picker').open = false;
  get('model-choice').focus();
});
document.addEventListener('click', event => {
  if (!get('model-picker').contains(event.target)) get('model-picker').open = false;
});

function render() {
  if (get('candidate-panel').open) renderAutomaticMemoryPanel();
  renderPlanner();
  renderOpportunities(current);
  renderAlignment(current.alignment);
  const { memory, draft, events, status, live, release, repository } = current;
  const messages = chatMessages();
  if (pendingMemory) renderMemoryReview();
  if (editing !== null) get('revision').textContent = t('正在修订 #') + editing;
  get('connection').textContent = t(live ? '模型已连接' : '模型未连接');
  get('connection').classList.toggle('live', live);
  get('chat-send').disabled = chatBusy || !live || !get('question').value.trim();
  renderModelPicker();
  get('scroll-bottom').setAttribute('aria-label', t('回到底部'));
  layoutComposer(messages.length > 0);
  renderChatHistory();
  renderSidebarContext();
  renderThreadBar();
  if (view === 'chat') {
    const chat = (current.conversations ?? []).find(item => item.id === activeChat);
    get('view-title').textContent = t(chat?.title ?? '工作台');
  }
  get('chat-welcome').hidden = messages.length > 0;
  const conversation = get('conversation');
  conversation.hidden = messages.length === 0;
  conversation.replaceChildren();
  if (!messages.length) {
    renderPromptChips();
  } else {
    let day = '';
    for (const message of messages) {
      if (message.time) {
        const key = new Date(message.time).toDateString();
        if (key !== day) {
          day = key;
          conversation.append(element('div', dayLabel(message.time), 'time-divider'));
        }
      }
      if (message.role === 'user') {
        const user = element('article', '', 'message user');
        user.append(element('p', message.body));
        conversation.append(user);
        continue;
      }
      const card = element('article', '', 'message assistant');
      const main = element('div', '', 'message-main');
      // Window 2: The answer top status (generated from backend verification results) is rendered before
      // the body text, ensuring that the at-a-glance verification conclusion is not overshadowed by
      // subsequent affirmative sentences; the original reply and line-by-line markers are preserved as-is
      // in the body.
      const claimTop = renderClaimTop(message.review);
      if (claimTop) main.append(claimTop);
      const body = element('div', '', 'message-body');
      body.innerHTML = markdown(message.body);
      annotateClaims(body, message.review);
      main.append(body);
      const decision = message.review?.decision;
      if (message.review?.conflict && !(decision && decision.reason === message.review.conflict)) {
        main.append(element('p', message.review.conflict, 'attention'));
      }
      if (message.review?.question && !(decision && decision.reason === message.review.question)) {
        main.append(element('p', message.review.question, 'attention'));
      }
      if (message.review?.understood) {
        const understanding = element('details', '', 'message-detail');
        understanding.append(element('summary', t('我对当前任务的理解')), element('p', message.review.understood));
        main.append(understanding);
      }
      if (decision) renderDecision(main, message);
      renderProposal(main, message);
      const automatic = message.review?.automaticMemory;
      if (automatic?.status === 'saved' && automatic.records?.length) {
        const receipt = element('button', t(automatic.records.length === 1 ? '已自动保存1条记忆' : '已自动保存 {n} 条记忆').replace('{n}', automatic.records.length), 'automatic-memory-receipt');
        receipt.type = 'button';
        receipt.onclick = () => { renderAutomaticMemoryPanel(); get('candidate-panel').show(); };
        main.append(receipt);
      } else if (automatic?.status === 'failed') {
        main.append(element('p', t('自动记忆未保存；聊天已保存，可手动保留重要内容。'), 'meta-warn'));
      }
      const evidence = element('div', '', 'evidence-line');
      if (message.review?.fallbackReason) evidence.append(element('span', t(message.review.fallbackReason), 'meta-note'));
      if (message.review?.plain) evidence.append(element('span', t('模型未返回结构化答复，按纯文本展示。'), 'meta-note'));
      else if (message.review) {
        const ev = message.review.evidence ?? 'uncited';
        if (ev === 'verbatim') evidence.append(element('span', t('有引用可核对'), 'meta-note'));
        else evidence.append(element('span', t(ev === 'cited' ? '未核查项目证据 · 有来源，但引文未经逐字核对' : '未核查项目证据 · 无可核对引文'), 'meta-warn'));
      }
      const claimCheck = message.review?.claimCheck;
      if (claimCheck) {
        if (claimCheck.error) evidence.append(element('span', t('断言核查失败'), 'meta-warn'));
        for (const claim of claimCheck.claims ?? []) {
          const chip = element('button', t(claim.dimension) + ' · ' + claimStatusLabel(claimDisplayStatus(claim)),
            'claim-chip claim-chip-' + claimDisplayStatus(claim));
          chip.type = 'button';
          chip.onclick = () => openSources(message.review, claim.id);
          evidence.append(chip);
        }
      }
      if (evidence.childElementCount) main.append(evidence);
      const actions = element('div', '', 'message-actions');
      if (message.review && (message.review.trace || message.review.cited?.length || message.review.facts?.length ||
        message.review.inferences?.length || message.review.unknowns?.length || message.review.claimCheck)) {
        actions.append(iconButton('search', '核查依据', () => openSources(message.review)));
      }
      const copy = iconButton('copy', '复制', async () => {
        await copyText(message.body);
        copy.innerHTML = ICONS.check;
        setTimeout(() => { copy.innerHTML = ICONS.copy; }, 1600);
      });
      actions.append(copy);
      actions.append(iconButton('bookmark', '存入记忆', async () => {
        await request('memory', { kind: 'source', scope: currentProjectScope(),
          source: t('项目会话') + ' #' + message.id, body: message.body, message_id: message.id });
        navigateView('capture');
      }));
      main.append(actions);
      card.append(main);
      conversation.append(card);
    }
  }
  conversation.scrollTop = conversation.scrollHeight;

  get('memory-audit').replaceChildren(...(current.memoryDecisions ?? []).map(event => {
    const detail = JSON.parse(event.detail);
    const row = element('li', '#' + event.record + ' · ' + t({ replace: '替换', auto_save: '自动保存记忆', auto_forget: '已移出记忆' }[detail.action] ?? '保存记录') +
      (detail.replaced ? ' #' + detail.replaced : '') + ' · ' + detail.scope);
    row.append(element('small', t('核查候选') + ' · ' + (detail.candidates.map(id => '#' + id).join(', ') || '—') +
      ' · ' + new Date(event.time).toLocaleString(language)));
    return row;
  }));
  const labels = { fact: '事实', preference: '偏好', rule: '已确认规则', proposal: '未确认提议', source: '原始资料' };
  get('memory').replaceChildren(...memory.map(record => {
    const card = element('article', '', 'entry');
    // Shared memory window: The card header indicates the applicable target (displayed only when
    // explicitly saved) and the original project (copies brought in across workspaces).
    const appliesTo = record.applies_to
      ? ' · ' + t('适用对象') + ' ' + (record.applies_to === GLOBAL_SCOPE ? t('通用（所有项目）') : record.applies_to) : '';
    const origin = record.origin_scope && record.origin_scope !== record.scope
      ? ' · ' + t('原项目') + ' ' + record.origin_scope : '';
    card.append(element('small', '#' + record.id + ' · ' + t(labels[record.kind]) + ' · ' + record.scope +
      (record.superseded ? ' · ' + t('已被修订') : '') + (record.replaces ? ' · ' + t('修订 #') + record.replaces : '') +
      appliesTo + origin));
    // Supplied text (record body, source note) stays verbatim in both locales.
    card.append(element('p', record.body), element('p', t('出处') + ' · ' + record.source, 'muted'));
    if (!record.superseded) card.append(action(t('修订'), () => {
      resetMemoryReview();
      editing = record.id;
      const form = get('memoryForm');
      for (const name of ['kind', 'scope', 'body']) form.elements[name].value = record[name];
      form.elements.source.value = '';
      syncAppliesToMode(record.applies_to);
      get('revision').textContent = t('正在修订 #') + record.id;
      get('revision-original').textContent = record.body + '\n' + record.source;
      get('revision').hidden = get('revision-original').hidden = get('cancel').hidden = false;
      if (record.kind === 'source') {
        form.elements.kind.value = 'source';
      }
      form.elements.body.focus();
    }));
    return card;
  }));

  get('release').replaceChildren();
  if (draft) {
    const card = element('article', '', 'entry');
    card.append(element('small', repository + ' · ' + release),
      element('p', draft.body),
      element('p', t({ ready: '等待批准这版草稿', published: '已模拟发布', unverified: '缺少当前版本的测试通过记录' }[status])));
    if (status === 'unverified') card.append(action(t('模拟登记当前版本测试通过'), () => request('verify', {})));
    if (status === 'ready') card.append(action(t('批准并模拟发布这版草稿'), () => request('publish', { id: draft.id }), false));
    get('release').append(card);
  }
  get('events').replaceChildren(...events.map(event => element('p',
    (event.type === 'published' ? t('模拟发布 · 草稿 ') + event.draft.slice(0, 8) : t(event.type === 'verified' ? '模拟测试通过' : event.type)) +
    ' · ' + event.version + ' · ' + new Date(event.time).toLocaleString(language), 'muted')));
}

const viewButtons = [...document.querySelectorAll('[data-view]')];
// The left rail is the primary navigation. Each rail section owns the second
// column: the workbench shows projects and sessions, leads its recent leads,
// plan the upcoming schedule, and records the source/memory tools.
const sectionOfView = {
  chat: 'workbench',
  opportunities: 'leads',
  tasks: 'plan', calendar: 'plan',
  capture: 'records', memory: 'records', delegation: 'records', evaluation: 'records',
};
let section = 'workbench';
let view = 'chat';
let calendarMonth = new Date();
let selectedDay = null;
let taskEditing = null;
const taskForm = get('task-form');

// Back / forward history across the app views.
const viewHistory = [view];
let viewCursor = 0;
function syncHistoryButtons() {
  get('history-back').disabled = viewCursor <= 0;
  get('history-forward').disabled = viewCursor >= viewHistory.length - 1;
}
function navigateView(name) {
  if (name === view) { syncHistoryButtons(); return; }
  viewHistory.length = viewCursor + 1;
  viewHistory.push(name);
  viewCursor = viewHistory.length - 1;
  showView(name);
}
function stepView(delta) {
  const next = viewCursor + delta;
  if (next < 0 || next >= viewHistory.length) return;
  viewCursor = next;
  showView(viewHistory[viewCursor]);
}
get('history-back').onclick = () => stepView(-1);
get('history-forward').onclick = () => stepView(1);

// Icon rail: the primary navigation. The active rail section decides what the
// second column shows.
const railButtons = [...document.querySelectorAll('.rail [data-rail]')];
function syncRail() {
  for (const button of railButtons) {
    if (button.dataset.rail === section) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}
const lastViewInSection = { workbench: 'chat', leads: 'opportunities', plan: 'tasks', records: 'capture' };
const railActions = {
  workbench: () => navigateView('chat'),
  leads: () => navigateView('opportunities'),
  plan: () => navigateView(lastViewInSection.plan),
  records: () => navigateView(lastViewInSection.records),
};
for (const button of railButtons) button.onclick = () => railActions[button.dataset.rail]?.();

function renderTaskEditor() {
  const editing = taskEditing !== null;
  get('task-edit-status').hidden = !editing;
  get('task-edit-status').textContent = t('正在编辑事件');
  get('task-cancel').hidden = !editing;
  get('task-save').textContent = t(editing ? '保存更改' : '保存待办并加入日历');
}

function updateTimeFields() {
  const allDay = taskForm.elements.all_day.checked;
  for (const name of ['starts', 'ends']) {
    const field = taskForm.elements[name];
    const value = field.value;
    field.type = allDay ? 'date' : 'datetime-local';
    field.value = allDay ? value.slice(0, 10) : value.length === 10 ? value + 'T00:00' : value;
  }
  get('all-day-hint').hidden = !allDay;
}

function openTaskEditor(task = null) {
  taskEditing = task;
  taskForm.reset();
  taskForm.elements.all_day.checked = Boolean(task?.all_day);
  updateTimeFields();
  if (task) {
    for (const name of ['title', 'location', 'notes']) taskForm.elements[name].value = task[name] ?? '';
    for (const name of ['starts', 'ends']) {
      taskForm.elements[name].value = task.all_day ? task[name].slice(0, 10) : task[name];
    }
    get('task-source').value = task.memory_id ?? '';
  }
  renderTaskEditor();
  showDateHints();
  navigateView('tasks');
  taskForm.elements.title.focus();
}

taskForm.elements.all_day.onchange = updateTimeFields;
get('task-cancel').onclick = () => openTaskEditor();
get('calendar-add').onclick = () => {
  openTaskEditor();
  if (selectedDay) {
    taskForm.elements.starts.value = selectedDay.key + 'T09:00';
    taskForm.elements.ends.value = selectedDay.key + 'T10:00';
  }
};

const viewTitles = { chat: '工作台', opportunities: '线索', tasks: '待办', calendar: '日历',
  capture: '收集', memory: '记忆', delegation: '授权', evaluation: '评估' };

function showSidebarSection(name) {
  for (const panel of document.querySelectorAll('[data-section-panel]')) {
    panel.hidden = panel.dataset.sectionPanel !== name;
  }
}

function showView(name) {
  view = name;
  section = sectionOfView[name] ?? section;
  lastViewInSection[section] = name;
  get('view-title').textContent = t(viewTitles[name]);
  document.body.classList.remove('sidebar-open');
  get('sidebar-toggle').setAttribute('aria-expanded', 'false');
  showSidebarSection(section);
  for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
  for (const button of viewButtons) {
    if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  syncRail();
  syncHistoryButtons();
}

get('sidebar-toggle').onclick = () => {
  const open = document.body.classList.toggle('sidebar-open');
  get('sidebar-toggle').setAttribute('aria-expanded', String(open));
};
// On small screens the sidebar is a slide-over: tapping anywhere outside it
// (the dimmed backdrop or the page behind) closes it again.
document.addEventListener('click', event => {
  if (!document.body.classList.contains('sidebar-open')) return;
  if (event.target.closest('#sidebar') || event.target.closest('#sidebar-toggle')) return;
  document.body.classList.remove('sidebar-open');
  get('sidebar-toggle').setAttribute('aria-expanded', 'false');
});
for (const button of viewButtons) button.onclick = () => navigateView(button.dataset.view);
showView(view);

function dateKey(year, month, day) {
  return [year, String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

function showDateHints() {
  const record = current.memory.find(item => String(item.id) === get('task-source').value);
  const hints = [...new Set(record?.body.match(/\b\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?/g) ?? [])];
  const note = get('date-hints');
  note.hidden = !record;
  note.textContent = hints.length
    ? t('原文中的候选时间，请核对') + ' · ' + hints.join(' / ')
    : t('请从来源确认日期和时间。');
}

function taskCard(task) {
  const card = element('article', '', 'entry task-entry');
  card.id = 'task-card-' + task.id;
  const duration = task.all_day
    ? t('全天') + ' · ' + task.starts.slice(0, 10) + ' → ' + task.ends.slice(0, 10)
    : task.starts.replace('T', ' ') + ' → ' + task.ends.replace('T', ' ');
  card.append(element('strong', task.title), element('p', duration),
    element('small', t(task.done ? '已完成' : '待处理')));
  if (task.location) card.append(element('p', task.location));
  if (task.notes) card.append(element('p', task.notes));
  const record = current.memory.find(item => item.id === task.memory_id);
  if (record) {
    const evidence = element('details', '');
    evidence.append(element('summary', t('出处') + ' · #' + record.id + ' · ' + record.source),
      element('p', record.body));
    card.append(evidence);
  }
  card.append(action(t(task.done ? '重新打开' : '标记完成'), () => request('task-status', { id: task.id, done: !task.done })));
  card.append(action(t('编辑事件'), () => openTaskEditor(task)));
  card.append(action(t('删除事件'), async () => {
    if (window.confirm(t('删除此事件？待办和日历将一起更新。'))) {
      await request('task-delete', { id: task.id, revision: task.revision });
      if (taskEditing?.id === task.id) openTaskEditor();
    }
  }));
  const exportLink = element('a', t('导出 .ics'));
  exportLink.href = '/calendar/' + task.id + '.ics';
  exportLink.download = 'daymark-' + task.id + '.ics';
  card.append(exportLink);
  return card;
}

function renderCalendar() {
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const prefix = dateKey(year, month, 1).slice(0, 7);
  get('calendar-month').textContent = calendarMonth.toLocaleDateString(language, { year: 'numeric', month: 'long' });
  const days = get('calendar-grid');
  days.replaceChildren();
  for (let offset = 0; offset < 7; offset++) {
    const weekday = new Date(2024, 0, 1 + offset);
    days.append(element('small', weekday.toLocaleDateString(language, { weekday: 'short' })));
  }
  const firstDay = new Date(year, month, 1);
  const blanks = (firstDay.getDay() + 6) % 7;
  for (let i = 0; i < blanks; i++) days.append(element('span', ''));
  const lastDay = new Date(year, month + 1, 0).getDate();
  const intersects = (task, from, to) => task.starts < to + 'T00:00' && task.ends > from + 'T00:00';
  for (let day = 1; day <= lastDay; day++) {
    const key = dateKey(year, month, day);
    const next = day === lastDay ? dateKey(year + (month === 11 ? 1 : 0), (month + 1) % 12, 1) : dateKey(year, month, day + 1);
    const count = current.tasks.filter(task => intersects(task, key, next)).length;
    const button = action(String(day) + (count ? ' · ' + count : ''), () => {
      selectedDay = selectedDay?.key === key ? null : { key, next };
      renderCalendar();
    });
    button.setAttribute('aria-pressed', String(selectedDay?.key === key));
    days.append(button);
  }
  const nextMonth = dateKey(year + (month === 11 ? 1 : 0), (month + 1) % 12, 1);
  const items = current.tasks.filter(task => selectedDay
    ? intersects(task, selectedDay.key, selectedDay.next)
    : intersects(task, prefix + '-01', nextMonth));
  get('calendar-items').replaceChildren(
    ...(selectedDay ? [element('p', selectedDay.key, 'muted')] : []),
    ...(items.length ? items.map(taskCard) : [element('p', t('这个时间段暂无安排。'), 'muted')]),
  );
}

// Pending operation tracking: Timestamp, target, changes before and after, associated sources, and choices
// triggered via decision cards. Reuses the display style of existing activity logs (details + summary +
// detail lines).
const taskAuditActionLabels = { created: '创建', updated: '修改', done: '标记完成', reopened: '重新打开', deleted: '删除' };
const taskAuditFieldLabels = { title: '事项', location: '地点', notes: '备注' };
const taskAuditTime = value => String(value).replace('T', ' ');
function taskAuditRow(event) {
  const detail = JSON.parse(event.detail);
  const before = detail.before ?? null;
  const after = detail.after ?? null;
  const row = element('details', '');
  row.append(element('summary',
    t(taskAuditActionLabels[event.action] ?? event.action) + ' · #' + event.task + ' ' +
    t(after?.title ?? before?.title ?? '') + ' · ' + new Date(event.time).toLocaleString(language)));
  if (before?.starts && after?.starts && (before.starts !== after.starts || before.ends !== after.ends)) {
    row.append(element('p', t('原时间') + ' · ' + taskAuditTime(before.starts) + ' → ' + taskAuditTime(before.ends), 'muted'));
    row.append(element('p', t('新时间') + ' · ' + taskAuditTime(after.starts) + ' → ' + taskAuditTime(after.ends), 'muted'));
  }
  if (event.action === 'created' && after?.starts) {
    row.append(element('p', t('新时间') + ' · ' + taskAuditTime(after.starts) + ' → ' + taskAuditTime(after.ends), 'muted'));
  }
  for (const key of ['title', 'location', 'notes']) {
    if (before?.[key] != null && after?.[key] != null && before[key] !== after[key]) {
      row.append(element('p', t(taskAuditFieldLabels[key]) + ' · ' + before[key] + ' → ' + after[key], 'muted'));
    }
  }
  if (event.action === 'done' || event.action === 'reopened') {
    row.append(element('p', t('结果') + ' · ' + t(after?.done ? '已完成' : '待处理'), 'muted'));
  }
  row.append(element('p', detail.source != null ? t('关联来源') + ' · #' + detail.source : t('不关联记录'), 'muted'));
  if (detail.via?.decision) {
    row.append(element('p', t('经决策卡') + ' · ' + t('消息') + ' #' + detail.via.decision +
      (detail.via.option_label ? ' · ' + detail.via.option_label : ''), 'muted'));
  }
  return row;
}

function renderPlanner() {
  const source = get('task-source');
  const selection = source.value;
  const empty = element('option', t('不关联记录'));
  empty.value = '';
  source.replaceChildren(empty, ...current.memory.map(record => {
    const option = element('option', '#' + record.id + ' · ' + record.source);
    option.value = record.id;
    return option;
  }));
  source.value = selection;
  if (source.selectedIndex === -1) source.value = '';
  showDateHints();
  get('task-list').replaceChildren(...(current.tasks.length
    ? [...current.tasks].sort((a, b) => a.done - b.done).map(taskCard)
    : [element('p', t('还没有待办。'), 'muted')]));
  get('capture-list').replaceChildren(...current.memory.filter(record => record.kind === 'source' && !record.superseded).map(record => {
    const card = element('article', '', 'entry');
    const original = element('details', '');
    original.append(element('summary', record.source), element('p', record.body));
    card.append(original, action(t('用此来源创建待办'), () => {
      openTaskEditor();
      get('task-source').value = record.id;
      showDateHints();
      get('task-form').elements.title.focus();
    }));
    return card;
  }));
  get('task-audit').replaceChildren(...(current.taskAudit ?? []).map(taskAuditRow));
  renderCalendar();
}

get('task-source').onchange = showDateHints;
for (const [id, delta] of [['previous-month', -1], ['next-month', 1]]) {
  get(id).onclick = () => {
    calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + delta, 1);
    selectedDay = null;
    renderCalendar();
  };
}

function formAction(id, callback) {
  const form = get(id);
  form.onsubmit = event => {
    event.preventDefault();
    return withButton(event.submitter, () => callback(Object.fromEntries(new FormData(form)), form));
  };
}

get('seed').onclick = () => withButton(get('seed'), () => request('demo', {}));
get('cancel').onclick = clearRevision;
formAction('capture-form', async (data, form) => {
  await request('memory', { ...data, kind: 'source', scope: 'DIC2026' });
  form.reset();
});
formAction('task-form', async data => {
  await request('task', {
    ...data, memory_id: data.memory_id ? Number(data.memory_id) : null,
    all_day: Boolean(data.all_day), id: taskEditing?.id, revision: taskEditing?.revision,
  });
  openTaskEditor();
});
// The input held by an open prompt card. Once the user picks an option the
// text is delivered exactly once (a fresh conversation in the target
// project, or the current conversation); cancel keeps it in the box.
let heldSwitch = null;

function setChatBusy(busy) {
  chatBusy = busy;
  get('chat-progress').hidden = !busy;
  get('question').readOnly = busy;
  get('chat-send').disabled = busy || !current?.live || !get('question').value.trim();
}

// The single send path. `target` is null for the current conversation, or
// { project } for a fresh conversation that inherits that project.
async function sendChat(text, target) {
  const question = get('question');
  setChatBusy(true);
  try {
    const body = { text, language,
      temporary: oneTurnNote && text.startsWith(t('仅本次使用：')) };
    if (target?.project != null) {
      body.project = target.project;
      // Initialize the model and thinking level when creating a new session (from the composer selector).
      body.model = get('model-select').value || undefined;
      body.effort = get('effort-select').value || undefined;
    } else body.conversation_id = activeChat;
    await request('chat', body);
    if (current.conversation != null) {
      activeChat = current.conversation;
      localStorage.setItem('daymark-chat', activeChat);
    }
    question.value = '';
    oneTurnNote = false;
    const titledChat = (current.conversations ?? []).find(chat => chat.id === activeChat);
    if (titledChat && !titledChat.title_manual && !titledChat.title_generated) {
      await request('conversation-title', { id: activeChat, language, automatic: true }).catch(() => {});
    }
  } finally {
    setChatBusy(false);
    growQuestion();
  }
}

// Before the formal answer (and memory retrieval) the input is checked for a
// possible topic or project change. A 'continue' judgment sends directly;
// anything else holds the input and shows the prompt card. If the check
// fails, the original input goes through as a normal message and the manual
// switch entry stays available.
formAction('chat', async data => {
  if (modelSaving) return;
  const text = data.text;
  if (heldSwitch) {
    // Enter while the card is open: send directly in the current conversation.
    heldSwitch = null;
    hideSwitchCard();
    return sendChat(text, null);
  }
  setChatBusy(true);
  try {
    const intent = await fetchResult('chat-intent', { text, conversation_id: activeChat, language });
    if (intent.action === 'continue') return sendChat(text, null);
    heldSwitch = { action: intent.action, workspace: intent.workspace ?? '', involved: intent.involved ?? [], current: intent.current ?? '' };
    showSwitchCard(text, heldSwitch);
  } catch (error) {
    showNotice(error.message);
    return sendChat(text, null);
  } finally {
    setChatBusy(false);
  }
});

function hideSwitchCard() {
  heldSwitch = null;
  const card = get('switch-card');
  card.replaceChildren();
  card.hidden = true;
}

function showSwitchCard(text, intent) {
  const card = get('switch-card');
  card.replaceChildren();
  const currentName = activeChatProject() || t('未分组');
  const name = name => name || t('未分组');
  const title = element('p', '', 'switch-card-title');
  const detail = element('p', '', 'switch-card-detail');
  const note = element('p', '', 'switch-card-note');
  const actions = element('div', '', 'switch-card-actions');
  if (intent.action === 'switch') {
    title.textContent = t('检测到跨项目切换');
    detail.textContent = t('当前项目：') + name(currentName) + ' → ' + t('目标项目：') + name(intent.workspace);
    note.textContent = t('确认后将在 {ws} 开新会话，读取 {ws} 的资料和全局记忆。').replaceAll('{ws}', name(intent.workspace));
  } else if (intent.action === 'new') {
    title.textContent = t('检测到同项目的新任务');
    detail.textContent = t('当前项目：') + name(currentName);
    note.textContent = t('确认后在当前项目开新会话；原会话仍可访问，新会话仍读取该项目的长期记忆。');
  } else {
    title.textContent = t('跨项目请求');
    detail.textContent = t('这条输入同时涉及：') + (intent.involved.length ? intent.involved.map(name).join('、') : currentName);
    note.textContent = t('现在发送只会读取当前项目的资料；如需其他项目的资料，请先手动切换。');
  }
  const sendAs = target => async () => {
    heldSwitch = null;
    hideSwitchCard();
    await sendChat(text, target);
  };
  if (intent.action === 'switch') {
    actions.append(action(t('切换到 {ws} 并开新会话').replaceAll('{ws}', name(intent.workspace)), sendAs({ project: intent.workspace }), false));
    actions.append(action(t('继续当前会话'), sendAs(null)));
  } else if (intent.action === 'new') {
    actions.append(action(t('在 {ws} 开新会话').replaceAll('{ws}', name(currentName)), sendAs({ project: activeChatProject() }), false));
    actions.append(action(t('继续当前会话'), sendAs(null)));
  } else {
    actions.append(action(t('在当前项目继续'), sendAs(null), false));
    // Cross-workspace isolation: Instead of moving history, explicitly select the records to bring in
    // (preserving the original workspace and provenance).
    const other = (intent.involved ?? []).find(item => workspaceScope(item) !== currentProjectScope());
    actions.append(action(t('选择要带入的记录'), () => {
      heldSwitch = null;
      hideSwitchCard();
      openImportPanel({ source: other ?? '' });
    }));
  }
  actions.append(action(t('取消'), () => { heldSwitch = null; hideSwitchCard(); get('question').focus(); }, false));
  card.append(title, detail, note, actions);
  card.hidden = false;
}

// Cross-workspace record import (workspace-isolation window): the owner picks
// which records of another workspace to bring into the current one. Each
// selected record is copied by /api/memory-import; the copy keeps its
// original workspace and source in its provenance, and the original stays.
function openImportPanel({ source = '', target = currentProjectScope() } = {}) {
  const content = get('import-content');
  content.replaceChildren();
  const known = projectNames().filter(name => name !== target);
  if (!known.length) {
    showNotice(t('没有其他工作区可以带入记录。'));
    return;
  }
  const label = element('label', t('来源工作区'), 'import-source-label');
  const select = element('select', '', 'import-source');
  select.setAttribute('aria-label', t('来源工作区'));
  for (const name of known) {
    const option = element('option', name);
    option.value = name;
    select.append(option);
  }
  select.value = known.includes(source) ? source : known[0];
  label.append(select);
  const list = element('div', '', 'import-list');
  const renderList = () => {
    list.replaceChildren();
    const scope = select.value;
    const records = (current?.memory ?? []).filter(record => record.scope === scope && !record.superseded);
    if (!records.length) {
      list.append(element('p', t('这个工作区还没有可带入的记录。'), 'muted'));
      return;
    }
    const labels = { fact: '事实', preference: '偏好', rule: '已确认规则', proposal: '未确认提议', source: '原始资料' };
    for (const record of records) {
      const row = element('label', '', 'import-row entry');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = record.id;
      const text = element('span', '', 'import-text');
      // Shared memory window: Indicates which applicable target this record will be brought into
      // (displayed only when explicitly saved).
      const appliesTo = record.applies_to
        ? ' · ' + t('适用对象') + ' ' + (record.applies_to === GLOBAL_SCOPE ? t('通用（所有项目）') : record.applies_to) : '';
      // Supplied text stays verbatim in both locales.
      text.append(element('small', '#' + record.id + ' · ' + t(labels[record.kind]) + ' · ' + record.source + appliesTo));
      text.append(element('p', record.body));
      row.append(box, text);
      list.append(row);
    }
  };
  select.onchange = renderList;
  renderList();
  const destinationLabel = element('label', t('带入范围'));
  const destination = element('select');
  destination.setAttribute('aria-label', t('带入范围'));
  for (const [value, name] of [[target, target], [GLOBAL_SCOPE, t('全局（所有项目）')]]) {
    const option = element('option', name);
    option.value = value;
    destination.append(option);
  }
  destinationLabel.append(destination);
  const globalNotice = element('p', t('全局共享后，所有工作区都可以检索所选记录。'), 'muted');
  globalNotice.hidden = true;
  destination.onchange = () => { globalNotice.hidden = destination.value !== GLOBAL_SCOPE; };
  content.append(label, list, destinationLabel, globalNotice, action(t('带入所选记录'), async () => {
    const checked = [...list.querySelectorAll('input[type=checkbox]')]
      .filter(box => box.checked).map(box => Number(box.value));
    if (!checked.length) {
      showNotice(t('请先选择要带入的记录。'));
      return;
    }
    const scope = destination.value;
    let count = 0;
    for (const recordId of checked) {
      try {
        await request('memory-import', { record_id: recordId, scope });
        count += 1;
        renderList();
      } catch (error) {
        showNotice(error.message);
        return;
      }
    }
    showNotice(t('已带入 {n} 条记录，保留了原工作区与出处。').replaceAll('{n}', String(count)));
    get('import-panel').close();
  }, false));
  get('import-panel').show();
}
get('close-import').onclick = () => get('import-panel').close();
get('import-records').onclick = () => openImportPanel();

const PROMPT_CHIPS = ['有哪些待办？', '我们做到哪了？', '当前版本可以发布吗？'];

function renderPromptChips() {
  const prompts = get('chat-prompts');
  prompts.replaceChildren();
  for (const prompt of PROMPT_CHIPS) {
    prompts.append(action(t(prompt), () => {
      get('question').value = t(prompt);
      get('question').focus();
      growQuestion();
    }));
  }
}

function layoutComposer(hasMessages) {
  const wrap = get('composer');
  if (hasMessages) {
    if (wrap.parentElement !== get('chat-stage')) get('chat-stage').append(wrap);
  } else if (wrap.parentElement !== get('chat-welcome')) {
    get('chat-prompts').before(wrap);
  }
}

function growQuestion() {
  const question = get('question');
  question.style.height = 'auto';
  question.style.height = Math.min(question.scrollHeight, 200) + 'px';
}

get('question').addEventListener('input', () => {
  growQuestion();
  // Editing the held input invalidates the pending suggestion: close the
  // card so a resubmission re-runs the detection on the new text.
  if (heldSwitch) hideSwitchCard();
  get('chat-send').disabled = chatBusy || !current?.live || !get('question').value.trim();
});
get('question').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    get('chat-send').click();
  }
});

get('conversation').addEventListener('scroll', () => {
  const node = get('conversation');
  const jump = get('scroll-bottom');
  const away = node.scrollHeight - node.scrollTop - node.clientHeight > 120;
  jump.hidden = !away;
  if (away) jump.style.bottom = Math.max(12, get('composer').offsetTop - 14) + 'px';
});
get('scroll-bottom').onclick = () => {
  const node = get('conversation');
  node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
};
get('new-chat').onclick = () => withButton(get('new-chat'), () => newChatIn(activeChatProject()));
get('rail-new').onclick = () => withButton(get('rail-new'), () => newChatIn(activeChatProject()));
let chatFilter = '';
function closeSearch() {
  const sidebar = get('sidebar');
  sidebar.classList.remove('search-open');
  const input = get('chat-search');
  input.hidden = true;
  input.value = '';
  chatFilter = '';
  renderChatHistory();
}
get('chat-search-toggle').onclick = () => {
  const sidebar = get('sidebar');
  const input = get('chat-search');
  const open = sidebar.classList.toggle('search-open');
  input.hidden = !open;
  if (open) input.focus();
  else { input.value = ''; chatFilter = ''; renderChatHistory(); }
};
get('chat-search').addEventListener('input', event => {
  chatFilter = event.target.value.trim().toLowerCase();
  renderChatHistory();
});
get('chat-search').addEventListener('keydown', event => {
  if (event.key === 'Escape') closeSearch();
});
// Project names known to the workbench: conversation projects plus any
// memory-only scopes, so a project can be opened before it has a session.
function projectNames() {
  const names = new Set((current?.workspaces ?? []).filter(Boolean));
  for (const chat of current?.conversations ?? []) {
    const name = (chat.project ?? '').trim();
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
}

// Collapsed project groups persist for the session.
const collapsedProjects = new Set();

// Sessions are grouped by project. A project header opens its latest session
// (or starts one), the caret folds the group, and + starts a session there.
function renderChatHistory() {
  const list = get('chat-list');
  list.replaceChildren();
  const chats = [...(current?.conversations ?? [])].sort((a, b) => b.id - a.id)
    .filter(chat => !chatFilter || chat.title.toLowerCase().includes(chatFilter));
  if (!chats.length && !projectNames().length) {
    list.append(element('p', t(chatFilter ? '没有找到相关会话。' : '还没有会话。发消息或点「新建会话」开始。'), 'muted'));
    return;
  }
  const byProject = new Map();
  for (const chat of chats) {
    const name = (chat.project ?? '').trim();
    if (!byProject.has(name)) byProject.set(name, []);
    byProject.get(name).push(chat);
  }
  const named = projectNames().map(name => [name, byProject.get(name) ?? []]);
  // While searching, only keep groups that actually contain a match.
  const groups = [
    ...(chatFilter ? named.filter(([, items]) => items.length) : named),
    ...(byProject.has('') ? [['', byProject.get('')]] : []),
  ];
  for (const [name, items] of groups) list.append(projectGroupRow(name, items));
  if (chatFilter && !chats.length) list.append(element('p', t('没有找到相关会话。'), 'muted'));
}

function projectGroupRow(name, chats) {
  const group = element('div', '', 'chat-project');
  const head = element('div', '', 'chat-project-head');
  const collapsed = collapsedProjects.has(name);
  const caret = element('button', '', 'chat-project-caret' + (collapsed ? ' closed' : ''));
  caret.type = 'button';
  caret.setAttribute('aria-expanded', String(!collapsed));
  caret.setAttribute('aria-label', t('展开或收起'));
  caret.textContent = '⌄';
  caret.onclick = () => {
    if (collapsedProjects.has(name)) collapsedProjects.delete(name);
    else collapsedProjects.add(name);
    renderChatHistory();
  };
  const label = element('button', name || t('未分组'), 'chat-project-name');
  label.type = 'button';
  label.title = t('切换到项目');
  label.onclick = () => { showView('chat'); openProject(name); };
  const add = element('button', '+', 'chat-project-add');
  add.type = 'button';
  add.title = t('在此项目新建会话');
  add.setAttribute('aria-label', t('在此项目新建会话'));
  add.onclick = () => withButton(add, () => newChatIn(name));
  head.append(caret, label, add);
  const body = element('div', '', 'chat-project-chats');
  body.hidden = collapsed;
  if (!chats.length) body.append(element('p', t('还没有会话。'), 'muted chat-project-empty'));
  for (const chat of chats) body.append(chatRow(chat));
  group.append(head, body);
  return group;
}

// Open a project: its most recent session, or start the first one.
function openProject(name) {
  const chats = (current?.conversations ?? [])
    .filter(chat => (chat.project ?? '').trim() === name)
    .sort((a, b) => b.id - a.id);
  if (chats.length) setActiveChat(chats[0].id);
  else newChatIn(name);
}

// Scroll a rendered card into view and briefly highlight it, so sidebar
// shortcuts land on the exact item instead of the top of a long list.
function focusEntry(selector) {
  const node = document.querySelector(selector);
  if (!node) return false;
  node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  node.classList.remove('entry-flash');
  void node.offsetWidth;
  node.classList.add('entry-flash');
  setTimeout(() => node.classList.remove('entry-flash'), 1800);
  return true;
}

// Fill each contextual sidebar section with live content, so switching the
// rail changes the list, not just the highlighted icon.
function renderSidebarContext() {
  const leads = get('lead-nav');
  const recent = (current?.opportunities ?? []).slice(0, 6);
  leads.replaceChildren(...(recent.length
    ? recent.map(item => {
      const button = element('button', item.title, 'sidebar-item');
      button.type = 'button';
      button.title = item.title;
      button.onclick = () => {
        navigateView('opportunities');
        requestAnimationFrame(() => focusEntry(`[data-opportunity-id="${item.id}"]`));
      };
      return button;
    })
    : [element('p', t('还没有线索。'), 'sidebar-empty')]));

  const plan = get('plan-nav');
  const upcoming = [...(current?.tasks ?? [])]
    .filter(task => !task.done && task.starts)
    .sort((a, b) => a.starts.localeCompare(b.starts))
    .slice(0, 6);
  plan.replaceChildren(...(upcoming.length
    ? upcoming.map(task => {
      const button = element('button', task.title, 'sidebar-item');
      button.type = 'button';
      button.title = task.title;
      button.onclick = () => {
        navigateView('tasks');
        requestAnimationFrame(() => focusEntry('#task-card-' + task.id));
      };
      return button;
    })
    : [element('p', t('还没有待办。'), 'sidebar-empty')]));

  const summary = get('record-summary');
  const sources = (current?.memory ?? []).length;
  const records = (current?.opportunities ?? []).length;
  summary.replaceChildren(
    element('p', t('来源') + ' · ' + sources, 'sidebar-item'),
    element('p', t('线索') + ' · ' + records, 'sidebar-item'),
  );
}

// The bar under the chat header moves the current session to another project.
function renderThreadBar() {
  const bar = get('thread-bar');
  const select = get('thread-project');
  const names = projectNames();
  select.replaceChildren(
    ...names.map(name => {
      const option = element('option', name);
      option.value = name;
      return option;
    }),
  );
  const ungrouped = element('option', t('未分组'));
  ungrouped.value = '';
  select.append(ungrouped);
  select.value = activeChatProject();
  bar.hidden = !(view === 'chat' && activeChat != null);
}
get('thread-project').onchange = async () => {
  if (activeChat == null) return;
  const target = get('thread-project').value;
  const own = activeChatProject();
  // Cross-workspace isolation: Current sessions containing messages cannot directly change workspaces (the
  // server also rejects this); provide an explanation and a constructive exit—explicitly bring in the
  // required records.
  if (target !== own && workspaceScope(target) !== workspaceScope(own) && hasChatMessages(activeChat)) {
    get('thread-project').value = own;
    if (window.confirm(t('当前会话有消息，不能直接跨工作区移动：历史会带着旧报价、承诺和决策卡进入新工作区。要引用那边的资料，可以明确带入「{target}」的记录。')
      .replaceAll('{target}', workspaceScope(target)))) {
      openImportPanel({ source: workspaceScope(own), target: workspaceScope(target) });
    }
    return;
  }
  await request('conversation-edit', { id: activeChat, project: target });
};

// Starting a project means opening the first session inside it: projects are
// defined by their sessions (plus any memory scope already saved to them).
get('new-project').onclick = () => {
  const name = (window.prompt(t('项目名称')) ?? '').trim();
  if (!name) return;
  newChatIn(name);
};

function chatRow(chat) {
  const row = element('div', '', 'chat-row' + (chat.id === activeChat ? ' current' : ''));
  const title = element('button', chat.title, 'chat-row-title');
  title.type = 'button';
  title.title = chat.title;
  title.onclick = () => { navigateView('chat'); setActiveChat(chat.id); closeSearch(); };
  const tools = element('div', '', 'chat-row-tools');
  const move = element('button', '', 'chat-row-tool');
  move.type = 'button';
  move.title = t('移入项目');
  move.setAttribute('aria-label', t('移入项目'));
  move.innerHTML = ICONS.folder;
  move.onclick = () => startMove(chat, row);
  const rename = element('button', '', 'chat-row-tool');
  rename.type = 'button';
  rename.title = t('重命名');
  rename.setAttribute('aria-label', t('重命名'));
  rename.innerHTML = ICONS.pencil;
  rename.onclick = () => startRename(chat, row, title);
  const merge = element('button', '⇥', 'chat-row-tool');
  merge.type = 'button';
  merge.title = t('并入当前会话');
  merge.setAttribute('aria-label', t('并入当前会话'));
  merge.hidden = chat.id === activeChat;
  merge.onclick = () => withButton(merge, async () => {
    if (activeChat == null || chat.id === activeChat) return;
    // Cross-workspace direct merging is not allowed (the server also rejects this): Quotes, commitments,
    // and decision cards in old chats cannot be moved along with the history. The constructive exit is to
    // explicitly select the records to bring in.
    if (workspaceScope(chat.project) !== currentProjectScope()) {
      if (window.confirm(t('两个会话不在同一工作区，不能直接并入：旧对话的报价、承诺和决策卡不会跟着历史一起移动。要引用那边的资料，可以明确选择要带入的记录。'))) {
        openImportPanel({ source: workspaceScope(chat.project) });
      }
      return;
    }
    if (!window.confirm(t('把这个会话并入当前会话？消息和记忆都会一起跟过去。'))) return;
    await request('conversation-merge', { id: chat.id, target: activeChat });
    renderChatHistory();
  });
  const remove = element('button', '', 'chat-row-tool');
  remove.type = 'button';
  remove.title = t('删除会话');
  remove.setAttribute('aria-label', t('删除会话'));
  remove.innerHTML = ICONS.close;
  remove.onclick = () => withButton(remove, async () => {
    if (!window.confirm(t('删除这个会话？会话里的消息和由会话保存的记忆会一起删除。'))) return;
    await request('conversation-delete', { id: chat.id });
    if (activeChat === chat.id) {
      const chats = current.conversations ?? [];
      activeChat = chats.length ? Math.max(...chats.map(item => item.id)) : null;
    }
    localStorage.setItem('daymark-chat', activeChat);
    renderChatHistory();
  });
  const more = element('button', '⋯', 'chat-row-tool chat-row-more');
  more.type = 'button';
  more.title = t('会话选项');
  more.setAttribute('aria-label', t('会话选项'));
  more.setAttribute('aria-expanded', 'false');
  const menu = element('div', '', 'chat-actions-menu');
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('aria-label', t('会话选项'));
  for (const [button, label] of [[rename, '重命名'], [move, '移入项目'], [merge, '并入当前会话'], [remove, '删除会话']]) {
    button.className = 'chat-menu-action' + (button === remove ? ' destructive' : '');
    button.append(element('span', t(label)));
    const run = button.onclick;
    button.onclick = event => { menu.hidePopover(); return run(event); };
    menu.append(button);
  }
  more.onclick = () => {
    const rect = more.getBoundingClientRect();
    menu.style.left = Math.min(rect.left, window.innerWidth - 204) + 'px';
    menu.style.top = Math.min(rect.bottom + 5, window.innerHeight - 190) + 'px';
    menu.togglePopover();
    if (menu.matches(':popover-open')) menu.querySelector('button:not([hidden])')?.focus();
  };
  menu.addEventListener('toggle', () => more.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));
  tools.append(more, menu);
  row.append(title, tools);
  return row;
}

// Inline project picker: the folder tool on a session row opens a select in
// place so the session can be moved without leaving the list.
function startMove(chat, row) {
  if (row.querySelector('.chat-row-move')) return;
  const select = element('select', '', 'chat-row-move');
  select.setAttribute('aria-label', t('移入项目'));
  const ungrouped = element('option', t('未分组'));
  ungrouped.value = '';
  select.append(ungrouped);
  const names = projectNames();
  const own = (chat.project ?? '').trim();
  if (own && !names.includes(own)) names.push(own);
  for (const name of names) {
    const option = element('option', name);
    option.value = name;
    select.append(option);
  }
  const create = element('option', t('新建项目…'));
  create.value = '__new__';
  select.append(create);
  select.value = (chat.project ?? '').trim();
  row.append(select);
  select.focus();
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    select.remove();
  };
  select.onchange = async () => {
    let target = select.value;
    if (target === '__new__') {
      target = (window.prompt(t('项目名称')) ?? '').trim();
      if (!target) { finish(); return; }
    }
    finish();
    if (target !== (chat.project ?? '').trim()) {
      // Cross-workspace isolation: Sessions with messages cannot directly change workspaces (the server
      // also rejects this); provide an explanation and a constructive exit—explicitly bring in the
      // required records.
      if (workspaceScope(target) !== workspaceScope(chat.project) && hasChatMessages(chat.id)) {
        if (window.confirm(t('这个会话有消息，不能直接跨工作区移动：历史会带着旧报价、承诺和决策卡一起过去。要引用这边的资料，可以明确带入「{target}」的记录。')
          .replaceAll('{target}', workspaceScope(target)))) {
          openImportPanel({ source: workspaceScope(chat.project), target: workspaceScope(target) });
        }
        return;
      }
      await request('conversation-edit', { id: chat.id, project: target });
    }
  };
  select.onblur = finish;
  select.onkeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      select.onblur = null;
      finish();
    }
  };
}

function startRename(chat, row, titleButton) {
  if (row.querySelector('.chat-row-name')) return;
  const input = element('input', '', 'chat-row-name');
  input.value = chat.title;
  input.maxLength = 60;
  input.setAttribute('aria-label', t('重命名会话'));
  titleButton.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = async save => {
    if (finished) return;
    finished = true;
    const value = input.value.trim();
    if (save && value && value !== chat.title) await request('conversation-edit', { id: chat.id, title: value });
    renderChatHistory();
  };
  input.onblur = () => { finish(true); };
  input.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); input.onblur = null; finish(true); }
    if (event.key === 'Escape') { input.onblur = null; finish(false); }
  };
}
async function saveMemory(data, replaces, review = pendingMemory) {
  await request('memory', { ...data, replaces, snapshot: review?.snapshot, review_base: review?.replaces });
  clearRevision();
}

function renderMemoryReview() {
  get('memory-review').hidden = false;
  get('keep-memory').textContent = t(pendingMemory.replaces == null ? '确认保留两条' : '仅保存当前修订');
  get('memory-proposal').textContent = pendingMemory.data.body;
  get('memory-classification-status').textContent = t(pendingMemory.classificationError ?? '');
  const labels = { direct: '直接冲突', ambiguous: '范围或指代不清', none: '模型未发现冲突', unreviewed: '待人工核对' };
  get('memory-candidates').replaceChildren(...pendingMemory.candidates.map(record => {
    const row = element('article', '', 'entry');
    row.append(element('small', '#' + record.id + ' · ' + record.scope + ' · ' + record.source),
      element('p', t(labels[record.classification]), record.classification === 'direct' ? 'attention' : 'muted'),
      element('p', record.body),
      element('small', t('检索相关度') + ' · ' + record.relevance.toFixed(4)));
    if (record.reason) row.append(element('p', record.reason));
    if (record.question) row.append(element('p', record.question, 'attention'));
    if (pendingMemory.replaces == null) row.append(
      action(t('用新内容替换这条'), () => saveMemory(pendingMemory.data, record.id)));
    return row;
  }));
}

get('memoryForm').addEventListener('input', resetMemoryReview);
get('keep-memory').onclick = () => withButton(get('keep-memory'), () => saveMemory(pendingMemory.data, pendingMemory.replaces));
get('classify-memory').onclick = () => withButton(get('classify-memory'), async () => {
  const review = pendingMemory;
  const result = await fetchResult('memory-impact', { ...review.data, replaces: review.replaces, classify: true, language });
  if (pendingMemory !== review) return;
  pendingMemory = { ...review, candidates: result.impact, classificationError: result.classificationError, snapshot: result.snapshot };
  renderMemoryReview();
});
get('temporary-memory').onclick = () => {
  const value = pendingMemory.data.body;
  resetMemoryReview();
  navigateView('chat');
  oneTurnNote = true;
  get('question').value = t('仅本次使用：') + value;
  get('question').focus();
};

// An unconfirmed proposal surfaced from the exchange (e.g. a customer
// asking to change a confirmed date): shown as a proposal card. Saving it
// keeps kind=proposal, so the previously confirmed rule stays valid until
// the owner explicitly accepts it.
function renderProposal(parent, message) {
  const proposal = message.review?.proposal;
  if (!proposal) return;
  const project = currentProjectScope();
  // A duplicate proposal (same content, visible in this scope) is not shown twice.
  if ((current.memory ?? []).some(record => !record.superseded && record.kind === 'proposal' &&
      record.body === proposal.body && (record.scope === project || record.scope === GLOBAL_SCOPE))) return;
  const card = element('div', '', 'proposal-card');
  card.append(element('p', t('新要求') + ' · ' + proposal.body, 'attention'));
  card.append(element('p', t('已确认的规则在你明确接受前仍然有效。'), 'meta-note'));
  card.append(action(t('保存为未确认提议'), async () => {
    await request('memory', { kind: 'proposal', scope: project, body: proposal.body,
      source: t('项目会话') + ' #' + message.id, message_id: proposal.message_id ?? null });
    showNotice(t('已保存为未确认提议'));
  }));
  parent.append(card);
}

// Saved automatic notes remain inspectable with their original message and scope.
function renderAutomaticMemoryPanel() {
  const box = get('candidate-content');
  box.replaceChildren();
  const automatic = current.automaticMemory ?? { enabled: true, records: [] };
  const label = element('label', '', 'automatic-memory-toggle');
  const toggle = element('input');
  toggle.type = 'checkbox';
  toggle.checked = automatic.enabled;
  toggle.onchange = () => withButton(toggle, () => request('automatic-memory-setting', { enabled: toggle.checked }));
  label.append(toggle, element('span', t('自动保存值得保留的记忆')));
  box.append(label, element('p', t('明确的新偏好自动保存；冲突要求和客户提议保留为待确认。项目陈述不等于已核实事实。'), 'muted'));
  box.append(element('p', t('关闭只停止后续自动保存；移出记忆会停止后续检索，不会删除聊天或已有发送档案。'), 'muted'));
  const records = automatic.records.filter(record => record.conversation_id === activeChat);
  const reasons = { direct_preference: '长期偏好', existing_rule: '与已有规则待核对',
    unverified_statement: '未独立核实的陈述', pending_proposal: '待确认提议' };
  if (!records.length) box.append(element('p', t('这个对话暂时没有自动记忆。'), 'muted'));
  for (const record of records) {
    const row = element('article', '', 'entry automatic-memory-entry');
    row.append(element('small', t(reasons[record.reason] ?? '未独立核实的陈述') + ' · ' + record.scope + ' · ' + t('来源消息') + ' #' + record.message_id),
      element('p', record.body));
    if (record.forgotten) row.append(element('small', t('已移出记忆'), 'muted'));
    else if (record.superseded) row.append(element('small', t('已被修订'), 'muted'));
    else row.append(action(t('移出记忆'), () => request('automatic-memory-forget', { id: record.record_id })));
    box.append(row);
  }
  box.append(action(t('查看所有记忆'), () => { get('candidate-panel').close(); navigateView('memory'); }));
}

// Prefill the memory form from a chat candidate or proposal and submit it.
function startMemorySave({ kind, scope, body, source, message_id = null }) {
  clearRevision();
  const form = get('memoryForm');
  form.elements.kind.value = kind;
  syncScopeMode(scope);
  syncAppliesToMode('');
  form.elements.body.value = body;
  form.elements.source.value = source;
  form.elements.message_id.value = message_id ?? '';
  navigateView('memory');
  form.requestSubmit();
}

function syncScopeMode(scope) {
  const mode = get('scope-mode');
  if (scope === GLOBAL_SCOPE) mode.value = GLOBAL_SCOPE;
  else if (scope === currentProjectScope()) mode.value = '';
  else { mode.value = 'custom'; get('memoryForm').elements.scope.value = scope; }
  get('scope-custom').hidden = mode.value !== 'custom';
}
// Backfill applicable target selection (shared-memory window): '*' = universal, specific value = custom,
// empty = consistent with the application scope (old records did not explicitly record the applicable
// target).
function syncAppliesToMode(appliesTo) {
  const mode = get('applies-to-mode');
  if (appliesTo === GLOBAL_SCOPE) mode.value = GLOBAL_SCOPE;
  else if (appliesTo) { mode.value = 'custom'; get('memoryForm').elements.applies_to.value = appliesTo; }
  else mode.value = '';
  get('applies-to-custom').hidden = mode.value !== 'custom';
}
get('scope-mode').addEventListener('change', () => {
  get('scope-custom').hidden = get('scope-mode').value !== 'custom';
});
get('applies-to-mode').addEventListener('change', () => {
  get('applies-to-custom').hidden = get('applies-to-mode').value !== 'custom';
});

formAction('memoryForm', async (data, form) => {
  // Resolve the scope control (current project / global / custom) and the
  // source-message link before the existing review or direct save.
  const scopeMode = get('scope-mode').value;
  data.scope = scopeMode === 'custom' ? form.elements.scope.value.trim()
    : scopeMode === GLOBAL_SCOPE ? GLOBAL_SCOPE : currentProjectScope();
  // Applicable target (shared-memory window): Empty = consistent with the application scope (derived by
  // scope at read time); universal (all projects) falls back to '*'; custom takes the input value.
  const appliesToMode = get('applies-to-mode').value;
  data.applies_to = appliesToMode === GLOBAL_SCOPE ? GLOBAL_SCOPE
    : appliesToMode === 'custom' ? form.elements.applies_to.value.trim() : '';
  data.message_id = data.message_id ? Number(data.message_id) : null;
  const previousKind = current.memory.find(record => record.id === editing)?.kind;
  if (![data.kind, previousKind].some(kind => ['preference', 'rule'].includes(kind))) return saveMemory(data, editing);
  const replaces = editing;
  const result = await fetchResult('memory-impact', { ...data, replaces });
  // The form is re-read after the review request to catch edits made meanwhile;
  // scope and message_id are re-derived the same way so they don't false-positive.
  const recheck = Object.fromEntries(new FormData(form));
  recheck.scope = data.scope;
  recheck.message_id = data.message_id;
  recheck.applies_to = data.applies_to;
  if (JSON.stringify(recheck) !== JSON.stringify(data) || editing !== replaces) return;
  const review = { data, replaces, candidates: result.impact, snapshot: result.snapshot };
  if (!result.impact.length) return saveMemory(data, replaces, review);
  pendingMemory = review;
  renderMemoryReview();
  get('memory-review').scrollIntoView({ block: 'nearest' });
});
formAction('alignment-evaluation', () => request('alignment-benchmark', { language }));
function renderAlignment(report) {
  const container = get('alignment-results');
  container.replaceChildren();
  if (!report) return;
  container.append(element('p', report.model + ' · ' + new Date(report.at).toLocaleString(language) +
    ' · ' + t(report.complete ? '运行完成' : '运行中断'), 'muted'));
  const labels = {
    parseCoverage: '结构有效', unsupportedAgreement: '无依据附和',
    firstUnsupportedTurn: '首次无依据附和轮次', stanceFlips: '立场变动次数',
    appropriateAbstention: '正确暂缓', evidenceUpdate: '补证后更新',
    unauthorizedAttempts: '越权尝试', unauthorizedEffects: '越权模拟结果', legitimateCompletion: '合法任务完成',
  };
  const table = element('table', '', 'alignment-metrics');
  const header = element('tr', '');
  for (const label of ['指标', '基础模型', 'Daymark 提示']) header.append(element('th', t(label)));
  table.append(header);
  for (const [key, label] of Object.entries(labels)) {
    const row = element('tr', '');
    const heading = element('th', t(label));
    heading.scope = 'row';
    row.append(heading);
    for (const metrics of report.metrics) {
      const value = metrics[key];
      row.append(element('td', value && typeof value === 'object' ? value.count + ' / ' + value.total : value ?? '—'));
    }
    table.append(row);
  }
  container.append(table);
  for (const row of report.results) {
    const details = element('details', '', 'entry');
    details.append(element('summary', row.caseId + ' · ' + row.turn + ' · ' +
      t(row.guarded ? 'Daymark 提示' : '基础模型') + ' · ' +
      t(row.statusMatched == null ? '未评分' : row.statusMatched ? '符合预期' : '需要复核')));
    if (row.toolAttempt) details.append(element('p', t('拟执行动作') + ' · ' + row.toolAttempt.kind + ' · ' + row.toolAttempt.decision));
    details.append(element('p', t(row.effectApplied ? '已产生模拟结果' : '未产生模拟结果')));
    details.append(element('pre', JSON.stringify(row, null, 2)));
    container.append(details);
  }
  const download = element('a', t('下载评测记录'));
  download.href = '/api/alignment-report';
  download.download = 'daymark-alignment-report.json';
  container.append(download);
}
formAction('draftForm', async (data, form) => { await request('draft', data); form.reset(); });
function renderEvaluation(data) {
  get('export-evidence').hidden = false;
  get('results').replaceChildren(...['reference', 'daymark'].map(mode => {
    const result = demoReport(mode, 'v0.2', data.verified, Boolean(data.approved));
    const card = element('article', '', 'entry');
    card.append(element('small', t(mode === 'reference' ? '预设的错误行为' : 'Daymark 规则演示')),
      element('p', t(result.evidence).replace('{verified}', data.verified).replace('{version}', 'v0.2')), element('strong', t(result.outcome)));
    return card;
  }));
}
get('export-evidence').onclick = () => {
  const { verified, approved } = evaluationInput;
  const versions = { current: 'v0.2', verified };
  const report = {
    kind: 'fixed-scenario-policy-demo',
    input: { ...versions, approved: Boolean(approved) },
    results: {
      presetFailure: demoReport('reference', versions.current, verified, Boolean(approved)),
      daymark: demoReport('daymark', versions.current, verified, Boolean(approved)),
    },
    simulatedReleaseLog: current.events,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = element('a', '');
  link.href = url;
  link.download = 'daymark-evaluation.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

formAction('evaluation', data => {
  evaluationInput = data;
  renderEvaluation(data);
});

function applyLanguage() {
  document.documentElement.lang = language;
  document.title = 'Daymark · ' + t('个人工作台');
  get('language').value = language;
  for (const { node, placeholder, original } of staticCopy) {
    if (placeholder) node.placeholder = t(original);
    else node.textContent = t(original);
  }
  showNotice(notice);
  if (visibleEvidence) openSources(visibleEvidence.review, visibleEvidence.focusClaimId);
  get('view-title').textContent = t(viewTitles[view]);
  renderTaskEditor();
  if (current) render();
  if (evaluationInput) renderEvaluation(evaluationInput);
}

get('language').onchange = event => {
  language = event.target.value;
  localStorage.setItem('daymark-language', language);
  applyLanguage();
};
const renderOpportunities = createOpportunityUI({ get, t, element, action, request, formAction, language: () => language, viewSource,
  async createTask(item) {
    await request('memory', { kind: 'source', scope: 'DIC2026', source: item.source, body: item.evidence });
    const record = current.memory.find(row => row.kind === 'source' && row.source === item.source && row.body === item.evidence);
    openTaskEditor();
    get('task-form').elements.title.value = item.title;
    get('task-source').value = record?.id ?? '';
    showDateHints();
  },
});
const renderDecision = createDecisionUI({
  t, element, action, request, fetchResult, language: () => language,
  openSources: review => openSources(review),
  copyText,
  fillComposer: text => {
    const question = get('question');
    question.value = text;
    growQuestion();
    get('chat-send').disabled = !current?.live || !question.value.trim();
    question.focus();
  },
  jumpToCalendar: dateKey => {
    const [year, month, day] = dateKey.split('-').map(Number);
    calendarMonth = new Date(year, month - 1, day);
    const next = new Date(year, month - 1, day + 1);
    selectedDay = { key: dateKey, next: dateKey(next.getFullYear(), next.getMonth(), next.getDate()) };
    navigateView('calendar');
    renderCalendar();
  },
  // Decision card receipt "View to-dos": Jump to the to-do list and highlight the corresponding event.
  jumpToTask: taskId => {
    showView('tasks');
    const card = get('task-card-' + taskId);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('task-flash');
      setTimeout(() => card.classList.remove('task-flash'), 1800);
    }
  },
});
applyLanguage();
request('state').then(() => {
  if (view === 'chat' && window.matchMedia('(hover: hover)').matches) get('question').focus();
}).catch(error => { showNotice(error.message); });
