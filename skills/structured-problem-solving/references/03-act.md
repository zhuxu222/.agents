# Act On The Plan

Use this phase to execute the versioned plan under explicit unit and dependency control.

## 1. Select One Ready Leaf

- Select a leaf whose dependencies are complete and whose inputs and permissions are available.
- Set it as the executor's only `active_leaf_id`.
- Assemble the minimal context packet for that leaf.
- Recheck preconditions immediately before any state-changing action.

## 2. Execute And Observe

- Perform only actions inside the active unit's scope.
- Capture environment results, changed artifacts, tool failures, and unexpected observations as evidence.
- Preserve existing contracts and unrelated user work unless the approved plan explicitly requires otherwise.
- Do not perform opportunistic cleanup or refactoring outside the active unit.
- Stop and invoke the replanning protocol when a material planning assumption becomes false.

## 3. Test The Unit

- Run the narrowest objective check that exercises the unit's acceptance criteria.
- Include relevant failure paths, boundaries, and compatibility behavior.
- Distinguish a test that could not run from a test that failed.
- Mark the unit `done` only when its criteria have evidence; otherwise mark it `failed` or `blocked` with the reason.

## 4. Compact And Continue

Store only the unit outcome, evidence references, changes, unresolved issues, and parent impact. Clear `active_leaf_id`, update dependent units, and select the next ready leaf.

When approved units are independent, follow the parallel protocol and synchronize before advancing beyond their shared barrier.

## 5. Integrate And Converge

- Verify interactions at each completed parent boundary, not only at individual leaves.
- Run broader checks when shared contracts, cross-unit behavior, or blast radius requires them.
- Remove temporary artifacts created by this run when removal is safe and in scope.
- Review the resulting change set for unrelated edits, accidental interface changes, duplicated logic, dead additions, and missing evidence.

## Exit Gate

Advance to ASSURE only when every in-scope unit is `done` or explicitly excluded with a documented reason, integration checks have run at the required boundaries, and the result has converged to the approved scope.
