# Design The Solution

Use this phase to construct and validate the solution before material state changes. Continue read-only inspection when needed to resolve planning facts.

## 1. Construct The Problem Model

- Start from the root outcome and recursively define child units only where current complexity requires them.
- Give each unit one objective, scope, acceptance criteria, and verification method.
- Represent parent-child ownership separately from dependency edges.
- Mark units `pending`, `ready`, or `blocked`; do not mark a unit `active` during planning.
- Stop decomposition when a leaf has one coherent outcome and a bounded, independently verifiable action sequence.

## 2. Build The Execution Plan

- Map every requirement and acceptance criterion to one or more units.
- Define dependency order, required evidence, tools, permissions, side effects, rollback or recovery needs, and verification.
- Reuse existing structures and interfaces unless the evidence proves a new boundary is necessary.
- Compare alternatives only when they materially differ in correctness, compatibility, risk, maintainability, cost, or reversibility.
- Select a default solution and record why it best satisfies the constraints.

## 3. Review The Plan

Check that:

- every planned action traces to the goal or required verification;
- no unit silently expands scope or changes an existing contract;
- dependencies are acyclic and all leaves have required inputs;
- parallel candidates satisfy the parallel protocol;
- high-impact actions have an explicit authorization gate;
- verification can distinguish success from a plausible but incorrect result;
- the plan does not mix implementation output into planning artifacts.

## 4. Freeze A Versioned Baseline

Assign or increment `plan_version`. Record the root problem, units, dependency edges, acceptance mapping, risks, authorization gates, and expected evidence. Treat this as the execution baseline, not as an immutable prediction.

## Exit Gate

Advance to ACT only when the user requested execution, the plan covers the requested outcome, ready leaves are identifiable, permissions are sufficient for the next action, and verification is defined before execution.

If the user requested only analysis or a proposal, route directly to ASSURE and verify the design deliverable instead of executing it.
