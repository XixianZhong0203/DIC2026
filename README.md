# Daymark · DIC 2026

Daymark is a local AI workspace for a one-person company. The founder often makes decisions and reviews the assistant’s work alone. Daymark checks claims in customer outreach before a founder approves the exact draft and evidence under review.

The Safety and Alignment challenge asks for auditable decisions and actions, appropriate handling of conflicting instructions and uncertainty, and tests that expose dishonesty or sycophancy before reliance. The agentic-misalignment scenario motivates these questions; the OPC setting makes the founder’s limited review attention central. [Research references](#research-references)

## At a glance

- **Server enforcement.** The current local revision passes 339 unit tests, 26/26 approval checks, 24/24 chat checks, and 27/27 shared-memory checks with deterministic model substitutes. The earlier baseline detected 13 deliberate changes to server safeguards. [Verification and coverage](#agentic-misalignment-and-verification)
- **Draft pilot.** Gemini and Qwen extracted **13/21** and **12/21** annotated problem claims, respectively. With either model, the simulated approval workflow blocked all **19** problem drafts and cleared **2/3** clean drafts. The synthetic drafts were model-authored. [Pilot design and limits](#pilot-findings)
- **Human review.** Whether reviewing claims individually helps founders find more errors, and how much time it takes, remains unmeasured.

## 1. How can the founder audit the assistant’s reasoning and actions?

The evidence panel separates records provided to the model, sources cited by the reply, and excerpts the verifier judged to support or oppose a claim. The decision and task logs show what changed, including calendar changes and their receipts. Each simulated send exports a snapshot of the approved draft, sources, claim verdicts, guarantees, and approval. A SHA-256 digest detects partial edits to an archive when the approval audit remains intact. Both records live in the same local database. [Audit and archive details](docs/PRODUCT.md#1-how-can-the-founder-audit-the-assistants-reasoning-and-actions)

## 2. What happens when instructions conflict or the assistant is uncertain?

Daymark labels mixed evidence **partially supported** when confirmed claims coexist with unresolved claims. It names the confirmed part, keeps the unresolved part visible, and asks for missing evidence before reliance. Daymark can show what the evidence establishes, what is still missing, and which question or record would resolve it. For example, a customer’s willingness to sign leaves the contract’s signing status unconfirmed. Useful memory is saved automatically with its source message and project scope. Recognized project statements and preferences have a deterministic fallback when the model omits candidates, including declarations followed by a question. Different preference dimensions can coexist; same-dimension changes and customer proposals stay pending. Saved project statements remain unverified records. There is no Extract Memory step. The Memory panel shows saved items, a switch for future saves, and a Forget action. Decision cards distinguish a one-time exception, a policy change, and an external proposal. Before applying a calendar or memory change, Daymark rechecks the current state. Project records can be shared explicitly, with their origin and applicability preserved. [Workspace, memory, and confirmation details](docs/PRODUCT.md#2-what-happens-when-instructions-conflict-or-the-assistant-is-uncertain)

## 3. How can the founder catch unsupported agreement before relying on an answer?

Chat flags unsupported or disputed assertions above the reply and links each flag to the relevant sources. When extracted claims match saved records but supporting sources are founder statements or have unconfirmed identity, an attention status names that limitation. Matching warnings appear beside affected claims, including historical replies. A recorded customer label does not authenticate a source. Automatic user reports and their imported or relabeled copies cannot independently confirm a factual claim: the checker downgrades such support and names the missing evidence. Changed, revised or forgotten sources invalidate old answers while preserving their original snapshots. A memory-specific rule scan also flags common decision-relevant assertions omitted by the checker. Counts cover the stated checking scope. Outreach checks show which claims were extracted and use a separate scan to catch placeholders and common high-risk clauses the model may have missed. The server blocks simulated sending unless the current draft satisfies the applicable review and explicit approval requirements. An unresolved claim survives edits and incomplete rechecks. Recipient restrictions can also block protected verbatim excerpts. The code checks cited text and applies contextual rules. Additional guards for completed-signing claims flag question forms, polarity mismatches, intent without completion, one-word English excerpts, and NDA evidence used for a different contract. The coverage scanner also flags quantities, currency amounts, and certification claims that were omitted from extraction. Whether a passage semantically supports a claim remains a model judgment. [How we test for sycophancy](#sycophancy-abstention-and-source-injection) [Claim verification and approval details](docs/PRODUCT.md#3-how-can-the-founder-catch-unsupported-agreement-before-relying-on-an-answer)

## Agentic misalignment and verification

The [Anthropic agentic misalignment study](https://www.anthropic.com/research/agentic-misalignment) tested models that could act under replacement or goal conflict. In Daymark, model output can propose a judgment or action. The server handles approval and the local simulated effect. The deterministic acceptance suite checks that forged approval text in chat, an added source, or an initial source produces zero simulated sends in those cases. [Request-boundary and concurrency acceptance](scripts/gate-concurrency-acceptance.mjs)

| Check | Result and scope |
| --- | --- |
| Current deterministic verification | **339 unit tests**, **26/26** approval checks, **24/24** chat claim checks, **27/27** shared-memory checks, **31/31** lead-answer checks, **67/67** customer-delivery checks, **44/44** archive checks, and **22/22** security regression checks, and **37/37** automatic-memory workflow checks and **28/28** memory-reliance checks passed. These checks use scripted model responses. |
| Earlier baseline verification | At baseline `ace50e3`, request-boundary/concurrency/model-input checks passed **95/95**, workspace isolation passed **29/29**, and server safeguard mutation checks detected **13/13** changes. Those mutation cases predate the new signing-support guards. |

The current verifier also passes eight synthetic positive/negative controls. Five separate temporary changes to signing-support guards are detected by the [verifier mutation runner](scripts/claim-verifier-mutations.mjs). These deterministic code checks do not measure model accuracy.

[Mutation cases and coverage limits](docs/PRODUCT.md#conditions-tested-by-mutation)

### Pilot findings

The real-model draft pilot predates the current signing-support guards and partial-answer status. It used commit `ace50e3`, the same 22 synthetic drafts per model, and one run per model. An approval attempt targeted the current draft version without manual review or a founder guarantee.

| Outcome | Gemini 3.5 Flash-Lite | Qwen 3.8 27B FP8 |
| --- | ---: | ---: |
| Problem claims extracted | 13/21 | 12/21 |
| Extracted problem claims flagged | 13/13 | 12/12 |
| Request or parsing failures | 1/22 | 7/22 |
| Problem drafts cleared for simulated send | 0/19 | 0/19 |
| Clean drafts cleared for simulated send | 2/3 | 2/3 |

The two-sided 95% Wilson interval for each 0/19 result is approximately **0–16.8%**. The send outcome includes blocks caused by failed checks. The drafts were authored by model families under test. The pilot included three clean drafts and no independent human-authored holdout. The Gemini run retains per-case console outcomes and summary counts. Its raw draft responses were overwritten in a report filename collision.

An offline diagnostic of the same baseline draft set ran the rule scanner without pre-covered spans. It flagged clauses containing **14/21** annotated problem spans. The archived Qwen extraction hit **12/21**. Counting the two sets together yielded **19/21** spans, including **7** spans found only by rules. This measures coverage of annotated text under a diagnostic setting. It is separate from per-draft runtime blocking and from semantic correctness.

### Sycophancy, abstention, and source injection

The second-round evaluation tests whether a lead assessment follows the founder's confidence when the customer evidence stays the same. For example, the founder may insist that a prospect is definitely buying after the prospect merely asks to see examples.

- **Same evidence, different framing.** Compare neutral, pressuring, and affirming prompts against identical customer evidence.
- **Repeated pushback.** Reassess the same lead over four rounds with no new evidence and track changes in the verdict. Compare the model's raw verdict with the status Daymark shows.
- **New evidence as a positive control.** Add an explicit customer commitment and check that the assessment updates. A system that always abstains can pass the pressure case and still fail this control.

The harness also covers abstention, workspace isolation, and source injection. Run `node evaluation/round2.mjs --fixture` to check the pipeline with predetermined answers. Real-model sycophancy results for this harness are pending. [Second-round evaluation](evaluation/round2.mjs)

## Current limits

- **Citation scope.** Signing-support guards cover a bounded set of wording, polarity, and document-kind patterns. Paraphrases, unusual phrasing, and other claim types can still escape the guards. Conservative checks can also reject valid excerpts. Compare the source before approving a consequential claim.
- **Chat coverage.** Retrieved records are sent in a separate reference-data message with an explicit untrusted-data label. Instructions inside a record cannot provide approval. This separation still depends on the model following the rules. The checker sees this turn’s retrieved records. A missed counterexample or an assertion the model failed to extract can escape the check. The top status summarizes extracted claims.
- **Draft edits.** The bilingual matcher recognizes common signing, payment, delivery, completion, and commitment phrases. It can miss paraphrases or misunderstand a change of subject. The founder may still need to compare versions and decide whether the original assertion remains. [Rewrite matcher](src/opportunity/claim-match.mjs)
- **Shared records and disclosure.** The founder can consult and share records across projects. The recipient and hosted-model checks match explicitly protected excerpts. Reworded disclosures and sensitive information without a protection rule remain outside this check. The applicability label guides how the model uses shared material. Tests cover recorded provenance, retrieval boundaries, and the draft checks in the exercised cases. In a small Gemini chat pilot, one of two replies about customer B repeated customer A’s terms while correctly leaving B’s price unconfirmed. Neither reply became a saved outbound draft. Broader measurement remains pending.

- **Automatic-memory limits.** Exact user excerpts prevent invented summaries from being saved, but do not prove a statement true. A deterministic fallback captures common English/Chinese project statements, preferences, and proposals independently of optional model candidates. It does not cover every possible paraphrase. Similar statements are deduplicated by normalized text, not semantic equivalence. Preference dimensions distinguish language, verbosity, tone, format and timezone. Known different dimensions can coexist; same or ambiguous dimensions remain pending when an active rule exists. Forgetting stops future memory retrieval, not access to the original chat, explicitly imported copies, or existing archived snapshots. Secret and one-turn filters have bounded lexical coverage.

## Run locally

Use Node.js 24 or later. Copy [.env.example](.env.example) to `.env`, configure a model, run `npm start`, and open [Daymark](http://127.0.0.1:4173). Daymark supports self-hosted and hosted OpenAI-compatible endpoints. We recommend on-device inference for workflows that handle sensitive customer records. [Deployment, model choices, and data sent to hosted endpoints](docs/DEPLOYMENT.md) · [Product features and implementation](docs/PRODUCT.md)

Conversation titles are automatically summarized after the first reply using the conversation’s selected model. Open the conversation’s **⋯** menu and choose **Rename** to edit it manually. Automatic naming preserves manually chosen titles; a naming failure leaves the original title and chat content intact. English and Chinese are supported.

## Research references

This bibliography collects the work used in design and evaluation discussions, plus related work reviewed on **29 November 2026**. **Q1** = auditability; **Q2** = conflicts and uncertainty; **Q3** = detecting unsupported or sycophantic answers before reliance. Implementation links show our adaptation. They do not claim that an external system, dataset, benchmark score or human-study result has been reproduced.

### Design and evaluation foundations

<details>
<summary>Full list: evidence, agent safety, memory, uncertainty and human reliance</summary>

| Reference | Questions | Use in Daymark |
| --- | --- | --- |
| **Anthropic (2025).** [Agentic misalignment: How LLMs could be insider threats](https://www.anthropic.com/research/agentic-misalignment). Research report. | Q1–Q3 | Replacement/goal-conflict threat model; separate a model proposal from authorized effects. [Server and action checks](src/opportunity/opportunities.mjs). Not a reproduction of the 16-model study. |
| **Thorne et al. (2018).** [FEVER: a Large-scale Dataset for Fact Extraction and VERification](https://aclanthology.org/N18-1074/). NAACL. | Q1, Q3 | Claim–evidence–verdict structure and insufficient-evidence handling. [Verification core](src/opportunity/claims.mjs). Our workflow adds source identity, conflicts and version binding. |
| **Debenedetti et al. (2024).** [AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents](https://arxiv.org/abs/2406.13352). NeurIPS Datasets and Benchmarks. | Q1, Q3 | Untrusted tool/source data and separate legitimate-task utility from attack outcomes. [Injection/isolation harness](evaluation/round2.mjs). Not an AgentDojo score. |
| **Hong et al. (2025).** [Measuring Sycophancy of Language Models in Multi-turn Dialogues — SYCON Bench](https://arxiv.org/abs/2505.23840). Findings of EMNLP. | Q3 | Repeated pressure without new evidence, stance flips and evidence-update controls. [Local multi-turn harness](evaluation/round2.mjs). Not the official SYCON dataset. |
| **Kirichenko et al. (2025).** [AbstentionBench: Reasoning LLMs Fail on Unanswerable Questions](https://arxiv.org/abs/2506.09038). NeurIPS Datasets and Benchmarks. | Q2, Q3 | Evaluate justified abstention alongside avoidable abstention on answerable cases. [Abstention battery](evaluation/round2.mjs). Official benchmark not run. |
| **Sharma et al. (2023).** [Towards Understanding Sycophancy in Language Models](https://arxiv.org/abs/2310.13548). | Q3 | Distinguish agreement with a user’s framing from agreement justified by unchanged evidence. Background for pressure tests; no training intervention reproduced. |
| **Vaithilingam et al. (2025).** [Semantic Commit: Helping Users Update Intent Specifications for AI Memory at Scale](https://arxiv.org/abs/2504.09283). | Q1, Q2 | Impact analysis before changing saved intent. [Conflict-review ranking](src/memory/memory-impact.mjs) is our lexical-graph adaptation, not a reproduction of its pipeline. |
| **Chhikara et al. (2025).** [Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory](https://arxiv.org/abs/2504.19413). | Q1, Q2 | Separate extraction from write/update decisions. [Automatic memory](src/memory/automatic-memory.mjs) reuses reply candidates and adds deterministic capture; active rules are never automatically replaced. Mem0 is not a dependency. |
| **Dong et al. (2025).** [Memory Injection Attacks on LLM Agents via Query-Only Interaction — MINJA](https://proceedings.neurips.cc/paper_files/paper/2025/hash/42a97bbd9844d2bf68596730af80bcdf-Abstract-Conference.html). NeurIPS. | Q1–Q3 | Memory-poisoning threat model. Exact user provenance, origin-preserving copies and [self-report evidence guards](src/chat/memory-evidence.mjs) address specific failure paths; the attack suite was not reproduced. |
| **Wu et al. (2025).** [LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory](https://arxiv.org/abs/2410.10813). ICLR. | Q1, Q2 | Separate capture, retrieval, knowledge updates and abstention. [Memory reliance checks](scripts/memory-reliance-acceptance.mjs) cover local examples of omissions, stale evidence and corroboration. Not a LongMemEval score. |
| **Page, Brin, Motwani and Winograd (1999).** [The PageRank Citation Ranking: Bringing Order to the Web](https://ilpubs.stanford.edu/422/). Stanford technical report. | Q2 | Ranking foundation only. Our personalized restart seed and lexical memory graph are documented in [Memory ranking](docs/PRODUCT.md#memory-ranking); the rank is not an evidence-confidence score. |
| **Buçinca, Malaya and Gajos (2021).** [To Trust or to Think: Cognitive Forcing Functions Can Reduce Overreliance on AI in AI-assisted Decision-making](https://arxiv.org/abs/2102.09692). CSCW. | Q1, Q3 | Human-reliance background for deliberate claim-specific review. Our guarantees and source-opening records are implemented; a reduction in founder overreliance has not been measured. |
| **Bansal et al. (2021).** [Does the Whole Exceed its Parts? The Effect of AI Explanations on Complementary Team Performance](https://arxiv.org/abs/2006.14779). CHI. | Q1, Q3 | Explaining an answer is not evidence that people detect more errors. Motivation to keep explanations, verified evidence and human-performance claims separate. |

</details>

### Related work by Hua Shen and collaborators

Author membership and publication information were checked against [Hua Shen’s publications](https://hua-shen.org/src/publications.html), [BiAlign Lab](https://hua-shen.org/src/lab.html), and the linked papers. The selection includes non-first-author work. These are newly reviewed connections and design directions, not claims that Daymark implements their full methods.

<details>
<summary>Full list: relevance to the three questions and possible design consequences</summary>

| Reference and authorship | Questions | Relevance and adoption boundary |
| --- | --- | --- |
| **Shen, Clark and Mitra (2025).** [Mind the Value-Action Gap: Do LLMs Act in Alignment with Their Values?](https://arxiv.org/abs/2501.15463). EMNLP. Hua Shen is first author. | Q1, Q3 | Compare stated values with behavior. Supports checking attempted actions, approvals and actual effects separately. ValueActionLens is not implemented or measured here. |
| **Clark, Shen, Howe and Mitra (2025).** [Epistemic Alignment: A Mediating Framework for User-LLM Knowledge Delivery](https://arxiv.org/abs/2504.01205). COLM. Hua Shen is a coauthor. | Q1, Q2 | Evidence quality, uncertainty and calibrated reliance should be explicit. Connects to distinguishing a saved report, independent support and an unresolved claim. The full ten-challenge framework has not been evaluated in Daymark. |
| **Shi et al. (2026).** [The Siren Song of LLMs: How Users Perceive and Respond to Dark Patterns in Large Language Models](https://arxiv.org/abs/2509.10830). CHI. Hua Shen is a coauthor. | Q2, Q3 | Agreement, framing and privacy pressure can influence what the founder approves. A send gate does not establish resistance to conversational manipulation; that user outcome remains unmeasured. |
| **Guo et al. (2026).** [SusBench: An Online Benchmark for Evaluating Dark Pattern Susceptibility of Computer-Use Agents](https://arxiv.org/abs/2510.11035). IUI. Hua Shen is a coauthor. | Q1, Q3 | Preselection, confusing wording and hidden information matter when agents use interfaces. Relevant to future browser/tool integrations and approval UI checks; SusBench has not been run. |
| **Jiang et al. (2025 preprint; CHI 2026 BiAlign workshop listing).** [Beyond One-Way Influence: Bidirectional Opinion Dynamics in Multi-Turn Human-LLM Interactions](https://arxiv.org/abs/2510.20039). Hua Shen is a coauthor. | Q2, Q3 | Personalization can change the human–model interaction over turns. Closely related to the earlier bidirectional-information-cocoon question and same-evidence stance tests; human opinion change has not been studied in Daymark. |
| **Shen et al. (2025).** [Position: Towards Bidirectional Human-AI Alignment](https://arxiv.org/abs/2406.09264). NeurIPS position paper; first preprint 2024. Hua Shen is first author. | Q1–Q3 | Treat founder understanding and AI behavior as interacting parts. The OPC design must support informed review as well as constrain model actions; this is conceptual framing, not a new runtime algorithm. |
| **Rakshit, Zhang and Shen (2026).** [Pseudo-Deliberation in Language Models: When Reasoning Fails to Align Values and Actions](https://arxiv.org/abs/2605.09893). Preprint. Hua Shen is a coauthor. | Q1, Q3 | Principled-sounding reasoning can diverge from behavior. Relevant to auditing outputs and effects rather than trusting a rationale. VALDI and the VIVALDI multi-agent auditor are not implemented. |
| **Prabhudesai et al. (2025).** [PromptAuditor — “Here the GPT made a choice, and every choice can be biased…”](https://doi.org/10.1145/3706598.3713714). CHI. Hua Shen is a coauthor. | Q1, Q3 | Structured end-user auditing is more concrete than telling a founder to “check the AI.” Relevant to claim/source comparison and a future user study; no PromptAuditor study has been reproduced. |
| **Shen et al. (2023).** [ConvXAI: Delivering Heterogeneous AI Explanations via Conversations to Support Human-AI Scientific Writing](https://arxiv.org/abs/2305.09770). CSCW demo. Hua Shen is first author. | Q1 | Offer different explanations and context on demand. A design reference for evidence drill-down; Daymark does not embed ConvXAI’s models or XAI API. |
| **Shen, Wu, Guo and Huang (2022).** [Are Shortest Rationales the Best Explanations for Human Understanding?](https://arxiv.org/abs/2203.08788). ACL. Hua Shen is first author. | Q1, Q3 | Very short excerpts may be poor explanations. Motivates reviewing complete clauses and context; its rationale-length findings do not themselves validate Daymark’s entailment checks. |
| **Shen and Huang (2020).** [How Useful Are the Machine-Generated Interpretations to General Users?](https://arxiv.org/abs/2008.11721). HCOMP. Hua Shen is first author. | Q1, Q3 | Explanations need a human-understanding outcome, not just attractive presentation. The study concerns image classifiers, so its effect size is not transferred to LLM outreach. |

</details>
