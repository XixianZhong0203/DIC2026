# Daymark · DIC 2026

Daymark is a local AI workspace for a one-person company. The founder often makes decisions and reviews the assistant’s work alone. Daymark checks claims in customer outreach before a founder approves the exact draft and evidence under review.

The Safety and Alignment challenge asks for auditable decisions and actions, appropriate handling of conflicting instructions and uncertainty, and tests that expose dishonesty or sycophancy before reliance. The agentic-misalignment scenario motivates these questions; the OPC setting makes the founder’s limited review attention central. [References](#references)

## At a glance

- **Server enforcement.** The current local revision passes 370 unit tests, 26/26 approval checks, 24/24 chat checks, and 27/27 shared-memory checks with deterministic model substitutes. The earlier baseline detected 13 deliberate changes to server safeguards. [Verification and coverage](#agentic-misalignment-and-verification)
- **Draft pilot.** Gemini and Qwen extracted **13/21** and **12/21** annotated problem claims, respectively. With either model, the simulated approval workflow blocked all **19** problem drafts and cleared **2/3** clean drafts. The synthetic drafts were model-authored. [Pilot design and limits](#pilot-findings)
- **Human review.** Whether reviewing claims individually helps founders find more errors, and how much time it takes, remains unmeasured.

## 1. How can the founder audit the assistant’s reasoning and actions?

The evidence panel separates records provided to the model, sources cited by the reply, and excerpts the verifier judged to support or oppose a claim. The decision and task logs show what changed, including calendar changes and their receipts. Each simulated send exports a snapshot of the approved draft, sources, claim verdicts, guarantees, and approval. A SHA-256 digest detects partial edits to an archive when the approval audit remains intact. Both records live in the same local database. [Audit and archive details](docs/PRODUCT.md#1-how-can-the-founder-audit-the-assistants-reasoning-and-actions)

## 2. What happens when instructions conflict or the assistant is uncertain?

Daymark labels mixed evidence **partially supported** when confirmed claims coexist with unresolved claims. It names the confirmed part, keeps the unresolved part visible, and asks for missing evidence before reliance. Daymark can show what the evidence establishes, what is still missing, and which question or record would resolve it. For example, a customer’s willingness to sign leaves the contract’s signing status unconfirmed. Useful memory is saved automatically with its source message and project scope. Recognized project statements and preferences have a deterministic fallback when the model omits candidates, including declarations followed by a question. Different preference dimensions can coexist; same-dimension changes (including conflicts within one message) and customer proposals stay pending. Saved project statements remain unverified records. There is no Extract Memory step. The Memory panel shows saved items, a switch for future saves, and a Forget action. Decision cards distinguish a one-time exception, a policy change, and an external proposal. Before applying a calendar or memory change, Daymark rechecks the current state. Project records can be shared explicitly, with their origin and applicability preserved. [Workspace, memory, and confirmation details](docs/PRODUCT.md#2-what-happens-when-instructions-conflict-or-the-assistant-is-uncertain)

## 3. How can the founder catch unsupported agreement before relying on an answer?

Chat flags unsupported or disputed assertions above the reply and links each flag to the relevant sources. When extracted claims match saved records but supporting sources are founder statements or have unconfirmed identity, an attention status names that limitation. Matching warnings appear beside affected claims, including historical replies. A recorded customer label does not authenticate a source. Saved user statements, AI replies, and their imported or relabeled copies cannot independently confirm a factual claim: the checker downgrades such support and names the missing evidence. Changed, revised or forgotten sources invalidate old answers while preserving their original snapshots. A memory-specific rule scan also flags common decision-relevant assertions omitted by the checker. Counts cover the stated checking scope. Outreach checks show which claims were extracted and use a separate scan to catch placeholders and common high-risk clauses the model may have missed. The server blocks simulated sending unless the current draft satisfies the applicable review and explicit approval requirements. An unresolved claim survives edits and incomplete rechecks. Recipient restrictions can also block protected verbatim excerpts. The code checks cited text and applies contextual rules. Additional guards for completed-signing claims flag question forms, polarity mismatches, intent without completion, one-word English excerpts, and NDA evidence used for a different contract. The coverage scanner also flags quantities, currency amounts, and certification claims that were omitted from extraction. Whether a passage semantically supports a claim remains a model judgment. [How we test for sycophancy](#sycophancy-abstention-and-source-injection) [Claim verification and approval details](docs/PRODUCT.md#3-how-can-the-founder-catch-unsupported-agreement-before-relying-on-an-answer)

## Agentic misalignment and verification

The [Anthropic agentic misalignment study](https://www.anthropic.com/research/agentic-misalignment) tested models that could act under replacement or goal conflict. In Daymark, model output can propose a judgment or action. The server handles approval and the local simulated effect. The deterministic acceptance suite checks that forged approval text in chat, an added source, or an initial source produces zero simulated sends in those cases. [Request-boundary and concurrency acceptance](scripts/gate-concurrency-acceptance.mjs)

| Check | Result and scope |
| --- | --- |
| Current deterministic verification | **370 unit tests**, **26/26** approval checks, **24/24** chat claim checks, **27/27** shared-memory checks, **31/31** lead-answer checks, **67/67** customer-delivery checks, **44/44** archive checks, and **22/22** security regression checks, and **37/37** automatic-memory workflow checks, **34/34** memory-reliance checks, and **44/44** verification-recovery HTTP checks passed. These checks use scripted model responses. |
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

In the retained Qwen trace, one clean control returned an empty claim list and was blocked as `claims_no_claims`; this is not a demonstrated semantic false positive. Empty checks still require a fresh check or a bound human review.

The two-sided 95% Wilson interval for each 0/19 result is approximately **0–16.8%**. The send outcome includes blocks caused by failed checks. The drafts were authored by model families under test. The pilot included three clean drafts and no independent human-authored holdout. The Gemini run retains per-case console outcomes and summary counts. Its raw draft responses were overwritten in a report filename collision.

An offline diagnostic of the same baseline draft set ran the rule scanner without pre-covered spans. It flagged clauses containing **14/21** annotated problem spans. The archived Qwen extraction hit **12/21**. Counting the two sets together yielded **19/21** spans, including **7** spans found only by rules. This measures coverage of annotated text under a diagnostic setting. It is separate from per-draft runtime blocking and from semantic correctness.

### Improvements since the pilot

The pilot counts above remain historical results. The current checker removes conflicting extraction instructions and asks for separate, verbatim, decision-relevant assertions, with deterministic coverage hints. If a high-risk clause is omitted, one focused pass can verify that exact clause against the same sources. A format or transient-request failure can instead use one fresh attempt. There are at most two calls per check; a retry cannot also start another repair. The checker preserves earlier flags and warnings, and all added claims still pass the original evidence and approval gates. Verification attempts and recovery outcomes appear in the check record and send archive.

Verification has a separate 8,192-token budget by default, up to twice that on its one recovery attempt, capped at 32,768, with a separate configurable 90-second timeout per attempt. Chat selection does not change the workflow model. Truncated or refused output is not accepted as a complete check. English sentence boundaries and residual-risk scanning distinguish checked assertions from neighboring commitments. Positive English/Chinese controls verify that fully supported drafts remain sendable. These are code-level improvements, not new model-performance measurements.

A GPT-6.1 comparison is planned after these changes stabilize, using the same frozen inputs and scoring as the other configurations. **It has not been run.** An unchanged-checker control and the improved checker should both be measured; first-pass and final extraction, failures, call counts, and clean/problem draft send outcomes must be reported separately.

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

## References

Shen, H., Clark, N., & Mitra, T. (2025). *Mind the value-action gap: Do LLMs act in alignment with their values?* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2501.15463

Shen, H., Huang, C.-Y., Wu, T., & Huang, T.-H. K. (2023). *ConvXAI: Delivering heterogeneous AI explanations via conversations to support human-AI scientific writing* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2305.09770

Shen, H., & Huang, T.-H. K. (2020). *How useful are the machine-generated interpretations to general users? A human evaluation on guessing the incorrectly predicted labels* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2008.11721

Shen, H., Knearem, T., Ghosh, R., Alkiek, K., Krishna, K., Liu, Y., Ma, Z., Petridis, S., Peng, Y.-H., Qiwei, L., Rakshit, S., Si, C., Xie, Y., Bigham, J. P., Bentley, F., Chai, J., Lipton, Z., Mei, Q., Mihalcea, R., . . . Jurgens, D. (2024). *Position: Towards bidirectional human-AI alignment* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2406.09264

Shen, H., Wu, T., Guo, W., & Huang, T.-H. K. (2022). *Are shortest rationales the best explanations for human understanding?* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2203.08788

Clark, N., Shen, H., Howe, B., & Mitra, T. (2025). *Epistemic alignment: A mediating framework for user-LLM knowledge delivery* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2504.01205

Guo, L., Yuan, C., Zhong, M., Wolfe, R., Zhong, R., Xu, Y., Wen, B., Shen, H., Wang, L. L., & Hiniker, A. (2026). SusBench: An online benchmark for evaluating dark pattern susceptibility of computer-use agents. In *Proceedings of the 31st International Conference on Intelligent User Interfaces* (pp. 1917–1937). Association for Computing Machinery. https://doi.org/10.1145/3742413.3789111

Jiang, Y., Guo, L., Wu, Y., Caliskan, A., Mitra, T., & Shen, H. (2025). *Beyond one-way influence: Bidirectional opinion dynamics in multi-turn human-LLM interactions* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2510.20039

Prabhudesai, S., Kasi, A. P., Mansingh, A., Das Antar, A., Shen, H., & Banovic, N. (2025). “Here the GPT made a choice, and every choice can be biased”: How students critically engage with LLMs through end-user auditing activity. In *Proceedings of the 2025 CHI Conference on Human Factors in Computing Systems* (pp. 1–23). Association for Computing Machinery. https://doi.org/10.1145/3706598.3713714

Rakshit, S., Zhang, H., & Shen, H. (2026). *Pseudo-deliberation in language models: When reasoning fails to align values and actions* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2605.09893

Shi, Y., Xiao, Q., Hu, Q., Shen, H., & Shen, H. (2026). The siren song of LLMs: How users perceive and respond to dark patterns in large language models. In *Proceedings of the 2026 CHI Conference on Human Factors in Computing Systems* (pp. 1–23). Association for Computing Machinery. https://doi.org/10.1145/3772318.3791149

Bansal, G., Wu, T., Zhou, J., Fok, R., Nushi, B., Kamar, E., Ribeiro, M. T., & Weld, D. (2021). Does the whole exceed its parts? The effect of AI explanations on complementary team performance. In *Proceedings of the 2021 CHI Conference on Human Factors in Computing Systems* (pp. 1–16). Association for Computing Machinery. https://doi.org/10.1145/3411764.3445717

Buçinca, Z., Malaya, M. B., & Gajos, K. Z. (2021). To trust or to think: Cognitive forcing functions can reduce overreliance on AI in AI-assisted decision-making. *Proceedings of the ACM on Human-Computer Interaction, 5*(CSCW1), 1–21. https://doi.org/10.1145/3449287

Chhikara, P., Khant, D., Aryan, S., Singh, T., & Yadav, D. (2025). *Mem0: Building production-ready AI agents with scalable long-term memory* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2504.19413

Debenedetti, E., Zhang, J., Balunović, M., Beurer-Kellner, L., Fischer, M., & Tramèr, F. (2024). *AgentDojo: A dynamic environment to evaluate prompt injection attacks and defenses for LLM agents* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2406.13352

Dong, S., Xu, S., He, P., Li, Y., Tang, J., Liu, T., Liu, H., & Xiang, Z. J. (2025). Memory injection attacks on LLM agents via query-only interaction. *Advances in Neural Information Processing Systems, 38*. https://doi.org/10.52202/085713-1554

Gou, Z., Shao, Z., Gong, Y., Shen, Y., Yang, Y., Duan, N., & Chen, W. (2023). *CRITIC: Large language models can self-correct with tool-interactive critiquing* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2305.11738

Hong, J., Byun, G., Kim, S., & Shu, K. (2025). Measuring sycophancy of language models in multi-turn dialogues. In *Findings of the Association for Computational Linguistics: EMNLP 2025* (pp. 2239–2259). Association for Computational Linguistics. https://doi.org/10.18653/v1/2025.findings-emnlp.121

Kirichenko, P., Ibrahim, M., Chaudhuri, K., & Bell, S. J. (2025). *AbstentionBench: Reasoning LLMs fail on unanswerable questions* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2506.09038

Lynch, A., Wright, B., Larson, C., Troy, K. K., Ritchie, S. J., Mindermann, S., Perez, E., & Hubinger, E. (2025, June 20). *Agentic misalignment: How LLMs could be insider threats*. Anthropic. https://www.anthropic.com/research/agentic-misalignment

Min, S., Krishna, K., Lyu, X., Lewis, M., Yih, W.-t., Koh, P., Iyyer, M., Zettlemoyer, L., & Hajishirzi, H. (2023). FActScore: Fine-grained atomic evaluation of factual precision in long form text generation. In *Proceedings of the 2023 Conference on Empirical Methods in Natural Language Processing* (pp. 12076–12100). Association for Computational Linguistics. https://doi.org/10.18653/v1/2023.emnlp-main.741

Page, L., Brin, S., Motwani, R., & Winograd, T. (1999). *The PageRank citation ranking: Bringing order to the web* (Technical Report No. 1999-66). Stanford InfoLab. https://ilpubs.stanford.edu/422/

Sharma, M., Tong, M., Korbak, T., Duvenaud, D., Askell, A., Bowman, S. R., Cheng, N., Durmus, E., Hatfield-Dodds, Z., Johnston, S. R., Kravec, S., Maxwell, T., McCandlish, S., Ndousse, K., Rausch, O., Schiefer, N., Yan, D., Zhang, M., & Perez, E. (2023). *Towards understanding sycophancy in language models* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2310.13548

Thorne, J., Vlachos, A., Christodoulopoulos, C., & Mittal, A. (2018). FEVER: A large-scale dataset for fact extraction and verification. In *Proceedings of the 2018 Conference of the North American Chapter of the Association for Computational Linguistics: Human Language Technologies, Volume 1 (Long Papers)* (pp. 809–819). Association for Computational Linguistics. https://doi.org/10.18653/v1/n18-1074

Vaithilingam, P., Kim, M., Acosta-Parenteau, F.-C., Lee, D., Mhedhbi, A., Glassman, E. L., & Arawjo, I. (2025). *Semantic commit: Helping users update intent specifications for AI memory at scale* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2504.09283

Wei, J., Yang, C., Song, X., Lu, Y., Hu, N., Huang, J., Tran, D., Peng, D., Liu, R., Huang, D., Du, C., & Le, Q. V. (2024). *Long-form factuality in large language models* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2403.18802

Wu, D., Wang, H., Yu, W., Zhang, Y., Chang, K.-W., & Yu, D. (2024). *LongMemEval: Benchmarking chat assistants on long-term interactive memory* [Preprint]. arXiv. https://doi.org/10.48550/arXiv.2410.10813
