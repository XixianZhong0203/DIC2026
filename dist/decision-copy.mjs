
/**
 * Decision Card Display Text Localization Module
 * Exports decisionDisplayText(text, language, t)
 */

export function decisionDisplayText(text, language, t) {
  if (!text || typeof text !== 'string') return text;
  if (language === 'zh' || !language || !language.toLowerCase().startsWith('en')) {
    return text;
  }

  // 1. Exact string matches dictionary
  const exactMap = {
    '请确认': 'Please confirm',
    '保持原时间': 'Keep original time',
    '日历不变，事件仍按原时间进行。': 'Calendar unchanged; events proceed at original times.',
    '打开日历选择时间': 'Open calendar to select time',
    '到日历查看当天安排并确认新时间。': 'Check calendar for day schedule and confirm new time.',
    '该时段无冲突。': 'No conflict in this time slot.',
    '注意：该时段与其他事件重叠，请再核对。': 'Note: This slot overlaps with other events; please re-verify.',
    '事件更新为新时间，日历和待办同步。': 'Event updated to new time; calendar and todos synchronized.',
    '仅本次': 'Only this time',
    '该请求只在本对话中记为本次例外，长期偏好不变。': 'Recorded as an exception for this conversation only; long-term preferences remain unchanged.',
    '并存': 'Coexist',
    '更新长期偏好': 'Update long-term preference',
    '长期偏好冲突': 'Long-term preference conflict',
    '证据不足 · 待确认': 'Insufficient evidence · Pending confirmation',
    '没有可核对的原始摘录支持这个问题，当前答复未经验证。': 'No verifiable raw excerpts support this question; current reply is unverified.',
    '查看原文': 'View original text',
    '在证据面板中查看检索到的记录、推断和待核实项。': 'View retrieved records, inferences, and items to verify in the evidence panel.',
    '补充资料': 'Supply supplementary info',
    '把能证明该问题的原文或出处发进来，证据核对后再继续。': 'Provide source text or citations proving this question, and continue after evidence review.',
    '起草澄清问题': 'Draft clarification question',
    '根据缺失的证据起草澄清问题，填入输入框发送即可确认。': 'Draft clarification questions based on missing evidence, fill into input box and send to confirm.',
    '卡片选项缺少有效的事件和时间信息，请重新打开卡片确认。': 'Card options lack valid event and time info; please reopen card to confirm.',
    '事件已被修改，当前为 ': 'Event has been modified, currently ',
    '该时段在卡片生成后新增未完成任务：': 'New unfinished tasks added in this slot after card generation: ',
    '原先重叠的 ': 'Previously overlapping ',
    ' 已不在该时段，该时段现在空闲。': ' are no longer in this slot; the slot is now free.',
    '避开该时段新增的事件，事件更新为该时间，日历和待办同步。': 'Avoiding newly added events in this slot, event updated to this time; calendar and todos synchronized.',
    '卡片引用的长期偏好/规则已变化，可能受影响的记录需重新核对。': 'Long-term preferences/rules referenced by the card have changed; potentially affected records need re-verification.',
    '用户提到了新的时间，请确认是否调整安排。': 'A new time was proposed. Confirm whether to reschedule.',
    '对话决策 · 长期偏好冲突': 'Conversation Decision · Long-term Preference Conflict'
  };

  if (exactMap[text] !== undefined) {
    return exactMap[text];
  }

  // Fallback via t() if available
  if (typeof t === 'function') {
    const translated = t(text);
    if (translated && translated !== text) {
      return translated;
    }
  }

  // 2. Regex Template Replacements for dynamic strings
  let res = text;

  res = res.replace(/^确认改期 "(.*)"$/, 'Confirm reschedule "$1"');

  res = res.replace(/^当前安排：/, 'Current schedule: ');

  res = res.replace(/^新日期：/, 'New date: ');

  res = res.replace(/^新时间：/, 'New time: ');

  res = res.replace(/^本次例外（仅本对话）：/, 'Exception (this conversation only): ');

  res = res.replace(/^仍缺证据：/, 'Still missing evidence: ');

  res = res.replace(/^请补充资料 · ([\s\S]*?)\n\n在下方粘贴原文（并尽量注明来源）：/, 'Please supply supplementary info · $1\n\nPaste original text below (and cite source if possible):');

  res = res.replace(/^卡片引用的事件 #(\d+) 已不存在（可能已被删除或修改），请先在日历中核对当前安排。$/, 'Event #$1 referenced by the card no longer exists (may have been deleted or modified); please check current schedule in calendar first.');

  // Consequence & preview templates with record IDs and bodies
  res = res.replace(/^新记录独立保存，与记录 #(\d+) 并存且都长期生效；其他可能受影响的记录会在保存前列出核对。$/, 'New record saved independently, coexisting with record #$1 and both effective long-term; other potentially affected records will be listed for review before saving.');
  res = res.replace(/^将修订记录 #(\d+)，新偏好长期生效；其他可能受影响的记录会在保存前列出核对。$/, 'Will revise record #$1; new preference effective long-term. Other potentially affected records will be listed for review before saving.');

  res = res.replace(/^当前生效的长期偏好：/, 'Currently active long-term preferences: ');
  res = res.replace(/^当前生效的長期偏好：/, 'Currently active long-term preferences: ');
  res = res.replace(/^原偏好 #(\d+) 已失效，当前该范围内没有同一条的现行版本。$/, 'Original preference #$1 has expired; currently no active version of the same item in this range.');

  // Card referenced long preference revised
  res = res.replace(/^卡片引用的长期偏好 #(\d+) 已修订（现行有效版本 #(\d+)：(.*?)），为避免用旧卡覆盖后来确认的决定，请重新确认。$/, 'Long-term preference #$1 referenced by the card has been revised (current active version #$2: $3). To avoid overwriting later confirmed decisions with an old card, please reconfirm.');
  res = res.replace(/^卡片引用的长期偏好 #(\d+) 已修订，为避免用旧卡覆盖后来确认的决定，请重新确认。$/, 'Long-term preference #$1 referenced by the card has been revised. To avoid overwriting later confirmed decisions with an old card, please reconfirm.');
  res = res.replace(/^卡片引用的记录 #(\d+) 已不存在。$/, 'Record #$1 referenced by the card no longer exists.');

  res = res.replace(/^事件已被修改，当前为 (.+)（卡片基于旧版本 (.+)）$/, 'Event changed to $1 (the card used $2)');
  res = res.replace(/^该时段在卡片生成后新增未完成任务：(.+)$/, 'New unfinished tasks in this slot: $1');
  res = res.replace(/^原先重叠的 (.+) 已不在该时段，该时段现在空闲。$/, 'Previously overlapping events $1 are no longer in this slot; it is now free.');
  if (res.startsWith('本地日历已更新 · ')) {
    res = 'Local calendar updated · ' + decisionDisplayText(res.slice('本地日历已更新 · '.length), language, t);
  }
  res = res.replace(/^事件已更新 · (.+) · 原 ([0-9T :→-]+) · 新 ([0-9T :→-]+)$/, 'Event updated · $1 · Previous $2 · New $3');
  res = res.replace(/^事件已更新 · (.+) · ([0-9T :→-]+)$/, 'Event updated · $1 · $2');
  res = res.replace(/^本地长期偏好已更新(?: · 修订 #(\d+))? · 新记录 #(\d+)$/, (_, oldId, id) => 'Local long-term preference updated' + (oldId ? ' · Replaces #' + oldId : '') + ' · New record #' + id);
  res = res.replace(/^已记为本次例外，长期偏好不变$/, 'Recorded for this turn; long-term preferences are unchanged.');
  res = res.replace(/^已填入输入框，发送后继续$/, 'Filled in the composer; send to continue.');
  res = res.replace(/^已确认查看，本地数据未变更$/, 'View confirmed; local data is unchanged.');

  // Combined app consequences ending in conflicts or no-conflict
  if (res.includes('事件更新为新时间，日历和待办同步。')) {
    res = res.replace('事件更新为新时间，日历和待办同步。', 'Event updated to new time; calendar and todos synchronized.');
  }
  if (res.endsWith('注意：该时段与其他事件重叠，请再核对。')) {
    res = res.replace('注意：该时段与其他事件重叠，请再核对。', 'Note: This slot overlaps with other events; please re-verify.');
  } else if (res.endsWith('该时段无冲突。')) {
    res = res.replace('该时段无冲突。', ' No conflict in this time slot.');
  }

  res = res.replace(/^改到 /, 'Change to ');

  return res;
}
