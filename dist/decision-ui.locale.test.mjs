import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDecision, recheckDecision } from '../src/decision/decision.mjs';
import { createDecisionUI } from './decision-ui.js';
import { decisionDisplayText } from './decision-copy.mjs';
import { translate } from './i18n.js';

function render(decision, locale) {
  const element = (tag, text = '', className = '') => ({ tag, text, className, children: [],
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute() {}, classList: { add() {}, remove() {} },
  });
  const parent = element('div');
  const display = createDecisionUI({
    t: phrase => translate(locale, phrase), element, action: label => element('button', label),
    language: () => locale, request() {}, fetchResult: async () => ({}),
    openSources() {}, copyText() {}, fillComposer() {}, jumpToCalendar() {}, jumpToTask() {},
  });
  display(parent, { id: 1, review: { decision } });
  const texts = node => [node.text, ...node.children.flatMap(texts)].filter(Boolean);
  return texts(parent).join('\n');
}

const task = { id: 7, revision: 1, title: 'Design review', starts: '2026-12-01T15:00', ends: '2026-12-01T16:00', done: false, deleted: false, all_day: false };
const decisionFor = target => detectDecision({ question: 'Move ' + target.title + ' to 2026-12-02 15:30.', review: {}, tasks: [target], memories: [] });

test('a real reschedule card renders English app copy without Chinese system text', () => {
  const decision = decisionFor(task);
  assert.equal(decision.kind, 'reschedule');
  const en = render(decision, 'en');
  assert.ok(!/\p{Script=Han}/u.test(en), en);
  assert.match(en, /Current schedule/);
  assert.match(en, /Keep original time/);
  assert.match(en, /A new time was proposed/);
  assert.ok(render(decision, 'zh-CN').includes('保持原时间'));
});

test('English rendering preserves Chinese user titles and the saved decision payload', () => {
  const titled = { ...task, title: '客户会议（甲方）' };
  const decision = decisionFor(titled);
  const before = structuredClone(decision);
  const en = render(decision, 'en');
  assert.ok(en.includes(titled.title));
  assert.deepEqual(decision, before);
  assert.equal(decisionDisplayText('客户原话（不要改写）', 'en', x => x), '客户原话（不要改写）');
});

test('English recheck and applied receipts retain the original and new times', () => {
  const decision = decisionFor(task);
  const option = decision.options.find(value => value.effect.kind === 'task');
  const live = { ...task, revision: 2, starts: '2026-12-01T13:00', ends: '2026-12-01T14:00' };
  const recheck = recheckDecision({ decision, option, tasks: [live], memories: [] });
  assert.ok(recheck.stale);
  const paused = render({ ...decision, current: recheck.current, options: recheck.options, recheck }, 'en');
  assert.ok(!/\p{Script=Han}/u.test(paused), paused);
  const receipt = '本地日历已更新 · 事件已更新 · Design review · 原 2026-12-01 15:00 → 2026-12-01 16:00 · 新 2026-12-02 15:30 → 2026-12-02 16:30';
  const applied = render({ ...decision, status: 'applied', choice: { option_id: option.id, receipt } }, 'en');
  assert.ok(!/\p{Script=Han}/u.test(applied), applied);
  assert.match(applied, /Previous 2026-12-01 15:00/);
  assert.match(applied, /New 2026-12-02 15:30/);
});
