# Understand The Problem

Use this phase to establish sufficient verified context before choosing a solution. Keep all investigation read-only unless the user explicitly requested an action whose purpose is information collection.

## 1. Collect Relevant Information

- Capture the user's request, supplied inputs, constraints, exclusions, and desired deliverable.
- Inspect the current environment, project structure, existing behavior, interfaces, tests, and prior decisions relevant to the request.
- Prefer authoritative and local sources. Use indexed retrieval before broad search when project indexes are available.
- Retrieve external information when facts are current, uncertain, source-dependent, or explicitly requested.
- Record source references and findings in an evidence ledger. Do not copy entire sources into active context.
- Stop collecting when the remaining uncertainty cannot materially change the problem definition or solution choice.

## 2. Define The Problem

Produce a compact problem brief containing:

- the outcome to achieve;
- observable acceptance criteria;
- non-goals and scope boundaries;
- constraints and authorization limits;
- stakeholders, affected systems, and interfaces when relevant;
- assumptions and open questions.

Ask the user only when an unresolved question would materially change scope, risk, compatibility, cost, or an external side effect. Otherwise state the reasonable assumption and continue.

## 3. Analyze The Current State

- Separate observed facts from inferences.
- Identify the current behavior, expected behavior, and the gap between them.
- Identify ownership boundaries, dependencies, existing extension points, and likely impact.
- Identify risks that could invalidate an otherwise plausible solution.
- Avoid proposing detailed implementation while the current state remains uncertain.

## Exit Gate

Advance to DESIGN only when the goal and requested terminal phase are clear, acceptance criteria are testable, material constraints are known, current-state claims have evidence, and remaining assumptions are explicit.

Return to the user when the missing information cannot be obtained safely and no reasonable bounded assumption exists.
