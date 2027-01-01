# Bug Replay issue register

[All GitHub issues](https://github.com/wasti4/bug-replay/issues?q=is%3Aissue) ·
[Report a bug](https://github.com/wasti4/bug-replay/issues/new/choose)

BR-01 through BR-05 were tracked locally and imported on 1 January 2027
when the [release snapshot](https://github.com/wasti4/bug-replay/tree/12d5b867836fd0ebd1ed89c9c59cf6ec85338120)
was published. BR-06 was reported directly on GitHub during the final
walkthrough. Each entry links to reproduction steps and source references.

## Report an issue

1. Search open and closed issues for the same behaviour.
2. For a repeat, add a comment with the first step that differs. For a new problem, open a bug report and copy the details below.
3. A Share URL includes the entire program. Only include a small public example or a redacted screenshot.

```text
Mode and symptom
Existing BR number, if known
Operating system, browser and Node.js versions
Packaged demo or development setup
Example, MAX_LOOP and seed or thread choices
Steps to reproduce
Expected result
Observed result and first incorrect step
State count and completion flag, if available
```

## Release records

| ID                                                     | Status | Symptom                                                             | Resolution and check                                                                                                                                             |
| ------------------------------------------------------ | ------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BR-01](https://github.com/wasti4/bug-replay/issues/1) | Fixed  | Opening a shared run or history item could change the loop bound.   | Run at MAX_LOOP 2, share, change to 9, then reopen history and the link separately. Both restore 2.                                                              |
| [BR-02](https://github.com/wasti4/bug-replay/issues/2) | Fixed  | A trace could remain visible after editing the source or bound.     | Run a sample and change the bound. Run again and edit a line. Each edit clears the old outcome.                                                                  |
| [BR-03](https://github.com/wasti4/bug-replay/issues/3) | Fixed  | An encoded seed of 33 could be mistaken for a run without a seed.   | Encoding and decoding a run preserves seed 33. An unseeded schedule still has a null seed.                                                                       |
| [BR-04](https://github.com/wasti4/bug-replay/issues/4) | Fixed  | Malformed or excessively large repeat counts could be expanded.     | Schedule decoding rejects invalid counts and expansions above 500,000 choices.                                                                                   |
| [BR-05](https://github.com/wasti4/bug-replay/issues/5) | Fixed  | The presentation script sent offline users to the development port. | Follow [the demo script](../DEMO.md). Open the address printed by the launcher, including any fallback port.                                                     |
| [BR-06](https://github.com/wasti4/bug-replay/issues/6) | Fixed  | Closing Show diff raised an uncaught Monaco error.                  | Detach the comparison before releasing its models. Check Escape, Close and Verify fix. The original trace remains at step 3 and the repair passes all 72 states. |

BR-01, BR-02 and BR-06 are covered by `e2e/smoke.spec.ts`. BR-03 and BR-04 are
covered by `packages/engine/test/explorer.test.ts`. For BR-05, use the
packaged application without installing dependencies.

[Return to the user guide](USER_GUIDE.md#report-a-problem)
