# Replanning Protocol

Use this protocol when new evidence invalidates a material part of the current problem model or plan.

## Replan Triggers

Replan when evidence changes any of these:

- user goal, non-goals, scope, or constraints;
- authorization or required permissions;
- current-state model or critical assumption;
- public contract, dependency direction, or affected consumers;
- unit acceptance criteria or verification feasibility;
- material safety, compatibility, cost, or reversibility risk;
- dependency ordering or the validity of parallel execution.

Do not replan for a local implementation choice that remains within the active unit contract.

## Replan Procedure

1. Stop affected state-changing work at a safe boundary.
2. Preserve completed evidence and identify which units and assumptions are invalidated.
3. Determine the earliest affected phase: UNDERSTAND for an invalid problem model, DESIGN for an invalid plan, or ACT for a local execution failure.
4. Update only the affected subtree and dependency edges unless the root outcome changed.
5. Recheck risks, authorization, acceptance mapping, and ready leaves.
6. Increment `plan_version` and record a concise reason for the change.
7. Resume only after the relevant phase exit gate passes again.

Bound retries and replans according to cost and risk. Escalate to the user when repeated failure shows that required information, authority, or external state is unavailable.
