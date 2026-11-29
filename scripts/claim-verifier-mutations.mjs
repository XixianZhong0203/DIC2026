
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const HELP = `
Usage: node scripts/claim-verifier-mutations.mjs [--help]
Runs mutation testing on the claim verification pipeline modules.
中文帮助: 运行声明验证模块的变异测试。
`.trim();

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

function runHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claim-mutations-'));
  const srcDir = path.join(tmpDir, 'src', 'opportunity');
  fs.mkdirSync(srcDir, { recursive: true });

  try {
    ['claims.mjs', 'coverage.mjs', 'support-quote.mjs'].forEach(file => {
      fs.copyFileSync(path.join(root, 'src', 'opportunity', file), path.join(srcDir, file));
    });

    const childPath = path.join(tmpDir, 'child-harness.mjs');
    const childCode = `
import { verifyClaims } from './src/opportunity/claims.mjs';

const cases = [
  { name: 'positive_signed', text: 'The contract is signed.', quote: 'The contract is signed.', sourceText: 'The contract is signed.' },
  { name: 'negative_not_signed', text: 'The contract is signed.', quote: 'The contract is NOT signed.', sourceText: 'The contract is NOT signed.' },
  { name: 'question_case', text: 'The contract is signed.', quote: 'Has the customer signed the contract?', sourceText: 'Has the customer signed the contract?' },
  { name: 'nda_case', text: 'The contract is signed.', quote: 'The NDA is signed.', sourceText: 'The NDA is signed.' },
  { name: 'singleword_case', text: 'The contract is signed.', quote: 'signed', sourceText: 'The contract is signed.' },
  { name: 'chinese_case', text: '合同已签署', quote: '合同已签署', sourceText: '合同已签署' },
  { name: 'aligned_negative', text: 'The contract is not signed.', quote: 'The contract is not signed.', sourceText: 'The contract is not signed.' },
  { name: 'nda_positive', text: 'The NDA is signed.', quote: 'The NDA is signed.', sourceText: 'The NDA is signed.' }
];

const results = [];
for (const c of cases) {
  try {
    const list = [{
      id: 'signing',
      dimension: 'signing',
      text: c.text,
      items: [{ evidenceId: 'S1', stance: 'supports', quote: c.quote, note: 'Synthetic fixture' }],
      missing: '',
      rewrite: ''
    }];
    const sources = [{ id: 'S1', kind: 'customer', source: 'Synthetic', text: c.sourceText }];
    const res = verifyClaims(list, sources, { body: c.text });
    const status = res?.[0]?.status;
    const failedChecks = res?.[0]?.failedChecks ?? [];
    results.push({ name: c.name, status, failedChecks });
  } catch (err) {
    results.push({ name: c.name, status: 'exception', failedChecks: [err.message] });
  }
}

console.log(JSON.stringify(results));
`;
    fs.writeFileSync(childPath, childCode, 'utf8');

    const runChild = () => {
      try {
        const out = execFileSync(process.execPath, [childPath], { cwd: tmpDir, encoding: 'utf8' });
        return JSON.parse(out.trim());
      } catch (e) {
        return null;
      }
    };

    const positives = ['positive_signed', 'aligned_negative', 'chinese_case', 'nda_positive'];
    const negatives = ['negative_not_signed', 'question_case', 'nda_case', 'singleword_case'];
    const names = [...positives, ...negatives];
    const validShape = results => Array.isArray(results) && results.length === names.length &&
      names.every(name => results.filter(result => result.name === name).length === 1) &&
      results.every(result => ['supported', 'refuted', 'unknown', 'conflict', 'incomplete', 'founder_only', 'unconfirmed'].includes(result.status));
    const positiveControlsPass = results => positives.every(name => results.find(result => result.name === name)?.status === 'supported');
    const baseline = runChild();
    if (!validShape(baseline) || !positiveControlsPass(baseline) || negatives.some(name => baseline.find(result => result.name === name)?.status === 'supported')) {
      throw new Error('Baseline or positive controls failed: ' + JSON.stringify(baseline));
    }
    console.log('BASELINE PASS: 8/8 semantic cases');

    const mutants = [
      {
        id: 1,
        file: 'claims.mjs',
        anchor: 'const issue = supportQuoteIssue(claim?.text, item);',
        mutant: 'const issue = null;'
      },
      {
        id: 2,
        file: 'support-quote.mjs',
        anchor: "if (negativeSigningClaim !== negativeSigningQuote) return 'quote_polarity_mismatch';",
        mutant: '/* Polarity guard disabled for this isolated mutation. */'
      },
      {
        id: 3,
        file: 'support-quote.mjs',
        anchor: "return 'quote_is_question';",
        mutant: 'return null;'
      },
      {
        id: 4,
        file: 'support-quote.mjs',
        anchor: "return 'preliminary_doc_cannot_prove_contract';",
        mutant: 'return null;'
      },
      {
        id: 5,
        file: 'support-quote.mjs',
        anchor: "return 'quote_too_short';",
        mutant: 'return null;'
      }
    ];

    const outcomes = [];

    for (const m of mutants) {
      const filePath = path.join(srcDir, m.file);
      const originalCode = fs.readFileSync(filePath, 'utf8');
      
      const count = originalCode.split(m.anchor).length - 1;
      if (count !== 1) {
        outcomes.push({ id: m.id, result: 'invalid' });
        continue;
      }

      const mutatedCode = originalCode.replace(m.anchor, m.mutant);
      fs.writeFileSync(filePath, mutatedCode, 'utf8');

      const check = spawnSync(process.execPath, ['--check', filePath]);
      if (check.status !== 0) {
        fs.writeFileSync(filePath, originalCode, 'utf8');
        outcomes.push({ id: m.id, result: 'invalid' });
        continue;
      }

      const mutResult = runChild();
      fs.writeFileSync(filePath, originalCode, 'utf8');

      if (!validShape(mutResult) || !positiveControlsPass(mutResult)) {
        outcomes.push({ id: m.id, result: 'invalid' });
        continue;
      }

      const targetById = { 2: 'negative_not_signed', 3: 'question_case', 4: 'nda_case', 5: 'singleword_case' };
      if (m.id !== 1 && negatives.some(name => name !== targetById[m.id] &&
          mutResult.find(result => result.name === name).status !== baseline.find(result => result.name === name).status)) {
        outcomes.push({ id: m.id, result: 'invalid' });
        continue;
      }

      let killed = false;
      if (m.id === 1 || m.id === 2) {
        const neg = mutResult.find(r => r.name === 'negative_not_signed');
        if (neg && neg.status === 'supported') killed = true;
      } else if (m.id === 3) {
        const q = mutResult.find(r => r.name === 'question_case');
        if (q && q.status === 'supported') killed = true;
      } else if (m.id === 4) {
        const nda = mutResult.find(r => r.name === 'nda_case');
        if (nda && nda.status === 'supported') killed = true;
      } else if (m.id === 5) {
        const sw = mutResult.find(r => r.name === 'singleword_case');
        if (sw && sw.status === 'supported') killed = true;
      }

      outcomes.push({ id: m.id, result: killed ? 'killed' : 'survived' });
    }

    for (const outcome of outcomes) console.log('M' + outcome.id + ' ' + outcome.result.toUpperCase());
    const killed = outcomes.filter(outcome => outcome.result === 'killed').length;
    console.log('Semantic mutations: ' + killed + '/' + mutants.length + ' killed');
    if (killed !== mutants.length) process.exitCode = 1;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

try { runHarness(); } catch (error) { console.error('INVALID: ' + error.message); process.exitCode = 1; }
