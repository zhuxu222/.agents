# Debugging Adapter

Apply these rules when the active problem is a failure, warning, incorrect result, regression, or unexplained behavior.

## Establish The Failure

- Capture the expected behavior, observed behavior, environment, inputs, timing, and reproducibility.
- Preserve exact error text, logs, traces, or failing checks as evidence.
- Distinguish the primary failure from downstream symptoms and unrelated warnings.

## Investigate By Hypothesis

- Build a short ranked set of falsifiable hypotheses from the evidence.
- Select the smallest observation or experiment that can distinguish among them.
- Change one relevant variable at a time when practical.
- Update the evidence ledger after each experiment and discard contradicted hypotheses.
- Avoid source edits until evidence identifies a plausible ownership boundary and mechanism.

## Correct The Root Cause

- Explain the causal path from defect to symptom.
- Fix the earliest appropriate cause inside the owning boundary.
- Preserve interfaces and unrelated behavior unless the root cause requires a contract change.
- Do not suppress warnings, broaden exception handling, or weaken tests merely to hide the symptom.

## Verify The Correction

- Re-run the original reproduction.
- Add or run a regression check that fails for the original mechanism.
- Test nearby boundary and failure behavior when the fix affects shared code.
- Confirm that diagnostic instrumentation or temporary changes created during investigation are removed or intentionally retained.
