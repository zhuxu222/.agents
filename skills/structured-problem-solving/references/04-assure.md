# Assure And Close The Outcome

Use this phase to verify the requested outcome independently of the execution narrative and to produce a compact final record.

## 1. Build The Verification Matrix

For every acceptance criterion, record:

- the responsible unit or deliverable;
- the evidence and verification method;
- the observed result;
- `pass`, `fail`, or `unverified`;
- any residual risk or limitation.

Do not convert missing evidence into a pass. Prefer direct environment evidence and deterministic checks over agent judgment.

## 2. Verify End To End

- Re-evaluate the original user request, non-goals, constraints, and authorization boundary.
- Verify parent outcomes after aggregating child results.
- Check interfaces and consumers affected across unit boundaries.
- Confirm that cleanup did not remove required output or alter unrelated state.
- Review the final artifact or change set as a whole, not only individual tests.

If verification fails because execution is incomplete, return to ACT. If it exposes an invalid plan or problem definition, invoke the replanning protocol and return to DESIGN or UNDERSTAND.

## 3. Organize The Run Record

Retain:

- the final outcome and plan version;
- material decisions and changes;
- verification commands or methods and their results;
- unresolved gaps, assumptions, and residual risks;
- useful source and artifact references.

Discard repetitive working notes and raw tool transcripts from the active context after preserving necessary evidence references.

## Exit Gate

Close only when the requested deliverable is present, every acceptance criterion has an explicit result, failures and unverified items are visible, no required action remains silently pending, and the final response accurately reflects what was and was not achieved.
