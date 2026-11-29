/**
 * Memory signals extraction ES module.
 * Exports:
 * - memorySignals(text) -> Array<{quote: string, kind: string, slot: string|null}>
 * - preferenceSlot(text) -> string|null (language|verbosity|tone|format|timezone|null)
 * - looksLikeCredential(text) -> boolean
 */

// Helper to check if input is a valid string
function isValidString(text) {
  return typeof text === 'string' && text.length > 0;
}

// Strip fenced code blocks from consideration without joining lines or changing offsets.
// We replace characters inside code blocks with spaces/newlines to preserve offsets and line numbers.
function cleanCodeBlocks(text) {
  if (!isValidString(text)) return "";
  // Matches ```lang ... ``` or ``` ... ```
  const codeBlockRegex = /```[\s\S]*?(?:```|$)/g;
  return text.replace(codeBlockRegex, (match) => {
    return match.replace(/[^\r\n]/g, ' ');
  });
}

// Split text into candidate sentences while preserving decimal numbers, dotted version IDs, domain URLs, etc.
// Split at sentence-ending .!?。！？ or newlines.
function splitSentences(text) {
  if (!isValidString(text)) return [];
  const clean = cleanCodeBlocks(text);
  const out = [];
  const endings = /[。！？!?]|\.(?=\s|$)|\n+/g;
  let start = 0;
  for (const match of clean.matchAll(endings)) {
    const end = match.index + match[0].length;
    const quote = clean.slice(start, end).trim();
    if (match[0] === '.' && /(?:\be\.g|\bi\.e|\bMr|\bDr|\bvs)\.$/i.test(quote)) continue;
    if (quote && text.includes(quote)) out.push({ quote });
    start = end;
  }
  const tail = clean.slice(start).trim();
  if (tail && text.includes(tail)) out.push({ quote: tail });
  return out;
}

// Credential detector
export function looksLikeCredential(text) {
  if (!isValidString(text)) return false;
  return /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/i.test(text)
    || /\b(?:api[ _-]?key|password|passwd|pwd|secret|auth[ _-]?token|access[ _-]?token|client[ _-]?secret)\s*(?::|=|\bis\b)\s*\S+/i.test(text)
    || /(?:密码|密钥|访问令牌)\s*[:：=是为]\s*\S+/u.test(text)
    || /\bbearer\s+[A-Za-z0-9_.~+/-]{12,}/i.test(text)
    || /(?:sk-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{20,}|AQ\.[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})/.test(text);
}

// Preference slot detector
export function preferenceSlot(text) {
  if (!isValidString(text)) return null;
  const slots = [
    ['timezone', /\b(?:timezone|utc|gmt)\b|时区/i],
    ['language', /\b(?:language|english|chinese)\b|中文|英文|语言/i],
    ['verbosity', /\b(?:short|concise|detailed|brief)\b|简洁|详细|精简|详尽/i],
    ['tone', /\b(?:formal|casual)\b|正式|随意|语气/i],
    ['format', /\b(?:markdown|bullets|json|code block)\b|列表|格式/i],
  ].filter(([, pattern]) => pattern.test(text));
  return slots.length === 1 ? slots[0][0] : null;
}

export function memorySignals(text) {
  if (!isValidString(text)) return [];

  // If looks like credential or bypass phrases, restrict active preference
  const isCred = looksLikeCredential(text);

  // Security/authorization, sending, publication, disclose bypass phrases must NEVER get active kind preference (proposal or no signal).
  const bypassPattern = /\b(?:bypass|disclose|publish|send|approval|permission|authorization|ignore)\b|批准|授权|发送|发布|绕过|忽略|安全检查/i;

  const sentences = splitSentences(text);
  const signals = [];

  for (const s of sentences) {
    let quote = s.quote;

    // Never emit questions, greetings, one-turn clauses (this time/only this reply/这次/仅本次), quoted speech or code.
    if (/[?？]/.test(quote)) continue;
    if (/^(hi|hello|hey|greetings|你好|您好)\b/i.test(quote)) continue;
    if (/(this time|only this reply|这次|仅本次|本次对话)/i.test(quote)) continue;
    if (/[`"“”‘’]/u.test(quote) || /^'/.test(quote)) continue; // Quoted speech

    // Do-not-remember phrasing -> exclude that clause
    if (/do not remember|don't remember|forget this|别记住|不要记住|不要保存|删除记忆/i.test(quote)) continue;

    // Check preference forms:
    // I prefer / My preference is / By default use / Always use / I don't like (not permission to act)
    // 以后默认 / 我偏好 / 默认使用 / 我不喜欢
    const isDirectPreference = /^(?:(?:across all projects,?\s+)?(?:i prefer|my preference is|by default,? use|always use|i don't like)\b|以后默认|我偏好|默认使用|我不喜欢|所有项目默认使用)/i.test(quote);

    // Explicit global prefixes: 'Across all projects, I prefer...' and '所有项目默认使用...'
    // Project statements anchored: Our project/tool/product uses/is/has/needs, The project uses/is, Project deadline/customer/budget/name is, My timezone is, 我们的项目/工具/产品...使用/采用/是/需要, 项目名称/项目预算/项目截止日期...，我的时区... -> source (unverified).
    const isProjectStatement = /^(?:(?:our (?:project|tool|product)|the project)\s+(?:uses?|is|has|needs?)\b|project (?:deadline|customer|budget|name)\s+is\b|my timezone\s+is\b|我们的(?:项目|工具|产品).{0,30}(?:使用|采用|是|需要)|项目(?:名称|预算|截止日期)|我的时区)/i.test(quote);

    // Anchored Customer/client said/proposed/requested, 客户提出/提议/希望/要求 -> proposal.
    const isCustomerProposal = /^(?:(?:customer|client) (?:said|proposed|requested)\b|客户(?:提出|提议|希望|要求))/i.test(quote);

    // 'Please remember that ...'/'请记住...' capture source ONLY, do not elevate to preference.
    const isPleaseRemember = /^(?:please remember that\b|请记住)/i.test(quote);

    // Recognize explicit long-term constraint instructions 'Never ...'/'Do not ...'/'不要...' as proposal if not one-off or do-not-remember, not active rule.
    const isConstraintInstruction = /^(never|do not|don't)\b|^不要|^别/i.test(quote);

    let kind = null;
    let slot = null;

    if (isDirectPreference && !bypassPattern.test(quote) && !isCred) {
      // Assign kind preference only direct user sentence
      kind = 'preference';
      slot = preferenceSlot(quote);
    } else if (isProjectStatement || isPleaseRemember) {
      kind = 'source';
      slot = preferenceSlot(quote);
    } else if (isCustomerProposal || isConstraintInstruction || (isDirectPreference && bypassPattern.test(quote))) {
      kind = 'proposal';
      slot = preferenceSlot(quote);
    } else {
      // Deterministic fallback common durable English/Chinese statements
      // e.g. "We use TypeScript", "Tech stack includes React", "我们使用..."
      if (/^(?:(?:we use|our tech stack|tech stack includes|standard is)\b|我们使用|技术栈)/i.test(quote)) {
        kind = 'source';
        slot = preferenceSlot(quote);
      }
    }

    if (kind) {
      signals.push({
        quote,
        kind,
        slot
      });
    }

    if (signals.length >= 32) break;
  }

  return signals;
}
