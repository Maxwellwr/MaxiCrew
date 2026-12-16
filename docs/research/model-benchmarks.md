# Model selection: three comparisons, thirteen solutions

**Field notes, December 2026.** An anonymized engineering case study, not a general model leaderboard. The underlying application, prompts and transcripts are private. The tables support checking the arithmetic and designing a replication; they do not make the original runs independently reproducible.

## Decision in brief

GLM-5.4 high ranked first in each comparison. In the two direct effort comparisons, low used 69.2% fewer output-plus-reasoning tokens for planned implementation and 84.1% fewer for design. It placed second in implementation but fourth of six in design. Start a pilot with low for well-specified tasks and high for decisions that define correctness.

## Method and limitations

Three tasks came from two engineering problems. New runs used separate Git worktrees and the same base within each comparison. Authors were asked not to inspect competing solutions. This was an instruction, not a technical sandbox. Two historical Claude runs came from actual development sessions. The implementation task used one accepted plan, not each model's own design.

GPT-6.3 Astra high reviewed all three comparisons. Implementation candidates were labeled without model names or usage. Some design paths could reveal authorship. Several candidates were added to existing review sessions later. There was one run per setting, no randomized order and no statistical confidence interval. Tied ranks indicate no convincing difference.

`I` is input, `O` output, `R` separately reported reasoning, `CR` cache reads and `CW` cache writes, in tokens. `O+R` is a comparison proxy, not a price. A dash means reasoning was not separately available; the column then shows output alone. Providers account for caching and reasoning differently. `Steps/tools` counts model turns and tool calls. Minutes include tool and test waits, with known quota interruptions removed where marked.

## A. Port a usage-reporting tool to another runtime

The tool needed reliable time windows, session deduplication, read-only storage access and a compatible command-line interface.

| Rank | Model | I | O | R | O+R | CR | CW | Steps/tools | Minutes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | GLM-5.4 high | 207687 | 39914 | 87090 | 127004 | 12025408 | 0 | 90/147 | 32.4 |
| 2 | Kimi K3.1 Pro high | 112403 | 15941 | 8541 | 24482 | 2090687 | 0 | 40/65 | ~7.7 |

The reviewer favored the separation of storage and reporting, handling of concurrent database writes, and broader CLI tests in the first solution. Its token proxy was 5.19 times higher. Initial tests passed in both variants (73 and 43 respectively). A later combined implementation reached 93 passing tests. Its repairs are not charged to either initial result. The Kimi session included a quota interruption of about 71 minutes, excluded above.

## B. Design a recurring-cost feature

The main constraint was preventing double counting when a new seasonal charge was already included in two flat budget totals. A correct transfer can change monthly spending while preserving the annual total and smoothed requirement. A comparison of monthly totals alone can reject a correct transfer.

| Rank | Model | I | O | R | O+R | CR | CW | Steps/tools | Minutes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | GLM-5.4 high | 373462 | 47506 | 80699 | 128205 | 20166016 | 0 | 101/234 | 26.1 |
| 2 | Kimi K3.1 Pro high | 186089 | 21116 | 18715 | 39831 | 3409981 | 0 | 32/103 | ~11.5 |
| 3 | Fable 5.1, reviewed version | 1134 | 88330 | - | 88330 | 6232394 | 223814 | 39/112 | 29.4 |
| 4 | GLM-5.4 low | 81078 | 15567 | 4855 | 20422 | 878912 | 0 | 18/72 | 3.7 |
| 5 | GLM-5.3 Flash high | 159292 | 17433 | 50582 | 68015 | 7414016 | 0 | 97/96 | 22.4 |
| 6 | GLM-5.3 high | 168676 | 21179 | 36036 | 57215 | 5644032 | 0 | 64/101 | 12.2 |

The historical Fable result included three rounds of edits. Its unranked first draft took 16 steps, 48 tools and 11.5 minutes (I 482, O 44179, CR 1622953, CW 163076). Do not add these to the reviewed version. Kimi's time excludes an interruption of about eight minutes.

All six designs needed changes. High retained the inclusive budget and redistributed the reserved amount. Kimi proposed an atomic transfer with a preview and version check. Fable covered historical behavior well but used multiple writes. Low modeled exact calendar weeks, yet checked the wrong monthly invariant and missed partial-year boundaries. Flash introduced a useful inclusion flag but coupled the reserved amount to the changing price. Standard GLM-5.3 relied on manual reconciliation and changed the identity of recorded facts without a sufficient compatibility plan.

## C. Implement the calculation core from an accepted plan

| Rank | Model | I | O | R | O+R | CR | CW | Steps/tools | Minutes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | GLM-5.4 high | 194112 | 31317 | 53022 | 84339 | 12289984 | 0 | 106/167 | 39.6 |
| 2 | GLM-5.4 low | 113390 | 22850 | 3133 | 25983 | 3389184 | 0 | 48/111 | 51.5 |
| 3-4 | GLM-5.3 high | 169907 | 21599 | 65166 | 86765 | 8684544 | 0 | 80/114 | 40.1 |
| 3-4 | Sonnet 5.5 | 86 | 34497 | - | 34497 | 3135108 | 108065 | 42/53 | 20.2 |
| 5 | Kimi K3.1 Pro high | 143101 | 25022 | 8280 | 33302 | 9528158 | 0 | 102/135 | 37.5 |

Sonnet was measured before review fixes and a late background notification. All five reported passing suites, with 4756 to 4758 tests passed. Three tests requiring private fixtures were skipped in the new runs. The reviewer found no blocking production defect. Low and standard GLM-5.3 tied for first on production code. High won on tests. Low took longer despite fewer tokens.

### A passing test that could not catch the error

The goal forecast used a smoothed requirement, even in months with no payment. In temporary copies of both GLM-5.4 solutions, the evaluator first ran the specific goal test successfully, then replaced the smoothed requirement with the actual seasonal payment. The high test failed under mutation; the low test still passed.

High chose a threshold between correct and incorrect coverage in a no-payment month. Low chose a threshold reached in the same month under both formulas. Independent arithmetic suggested the same weakness in the other three candidates, but only the two GLM-5.4 variants were mutation-tested. Other tests checked smoothing separately. This finding applies to the goal test, not the entire suite.

## Review overhead

| Reviewer and scope | I | O | R | O+R | CR | CW | Steps/tools |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Astra, A and rechecks | 110165 | 6617 | 171 | 6788 | 1230087 | 0 | 20/63 |
| Astra, B including later candidates | 243681 | 10082 | 460 | 10542 | 2205075 | 0 | 28/96 |
| Astra, C including low | 256277 | 7003 | 665 | 7668 | 1953541 | 0 | 25/110 |
| Kimi, C effort comparison | 76444 | 2725 | 2919 | 5644 | 281353 | 0 | 7/19 |

Kimi independently preferred high's tests. Review sessions may span multiple requests and long idle periods. Coordinator overhead and infrastructure are excluded.

## Follow-up observation: count repairs

In a separate asynchronous accounting task, the low-effort implementation used 78505 output-plus-reasoning tokens initially and 189227 cumulatively by the fifth repair, before acceptance. Across six reviews, findings fell from ten to one, yet variants of the same interval and status bugs recurred. There was no matched high-effort implementation. This is a reason to test escalation, not evidence that high would have cost less.

For a replication, freeze the base, prompts, permitted tools, timeouts, failure cases and acceptance tests before dispatch. Hide model and cost labels from reviewers. Repeat on unrelated tasks, rotate run order, and report initial and accepted costs separately. Measure [provider credits](subscription-accounting.md) rather than converting tokens into subscription percentages.
