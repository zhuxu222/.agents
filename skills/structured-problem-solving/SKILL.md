---
name: structured-problem-solving
description: "Use when Codex must solve a non-trivial problem through structured information gathering, problem definition, recursive decomposition, planning, controlled execution, testing, verification, and synthesis. Apply to implementation, debugging, refactoring, architecture, research, tool setup, cross-repository analysis, or other multi-step work where hidden assumptions, premature actions, instruction overload, conflicting subtasks, broad changes, or unverifiable outcomes are risks. 中文触发场景：当 Codex 需要进行结构化分析、递归分解、方案构建、受控执行、测试与验证闭环时使用；适用于编码、调试、重构、架构、调研、工具安装配置、跨模块或跨仓库分析等多步骤任务，尤其是存在隐含假设、依赖冲突、执行越界、改动过宽或结果难以验证的情况。"
---

# Structured Problem Solving

Solve problems with a small stable kernel, one active phase, one active leaf unit per executor, and evidence-based closure. Load details progressively instead of placing the entire framework in context.

## Core Invariants

- Keep the user goal, constraints, authorization boundary, and acceptance criteria visible throughout the run.
- Keep exactly one primary phase active. Do not execute later-phase instructions early.
- Keep exactly one leaf unit active per executor. Ancestor units may remain open only as containers.
- Separate planning from state-changing execution. Read-only investigation is allowed during understanding and planning.
- Prefer the smallest coherent solution that preserves existing structures and contracts.
- Require environment evidence for material claims. Do not treat an agent's own assertion as proof.
- Honor the user's requested terminal phase. Analysis or review requests do not authorize implementation.
- Record concise decisions and evidence, not hidden reasoning transcripts.
- Do not classify work into fixed simple, medium, or complex modes before analyzing it.

## Maintain Compact Run State

Maintain these fields in the conversation, a plan tool, or a persisted state artifact when the run is long-lived:

- `goal`, `non_goals`, `constraints`, and `authorization`
- `phase` and `plan_version`
- `units`, dependency edges, and `active_leaf_id`
- `evidence`, `decisions`, `risks`, and `open_questions`
- `acceptance_criteria`, verification results, and unresolved gaps

Use [assets/problem-state.yaml](assets/problem-state.yaml) when persistent structured state is useful. Keep raw source material outside the active context and retain references plus compact findings.

## Route One Phase At A Time

Select the earliest incomplete phase required by the user's requested outcome. If prior evidence already satisfies a phase, summarize that evidence and advance without repeating work.

1. **UNDERSTAND**: collect relevant information, define the problem, and analyze the current state. Read [references/01-understand.md](references/01-understand.md) only while this phase is active.
2. **DESIGN**: build the recursive solution, dependency graph, acceptance criteria, and versioned plan baseline. Read [references/02-design.md](references/02-design.md) only while this phase is active.
3. **ACT**: execute approved plan units, test them, integrate results, and converge the change. Read [references/03-act.md](references/03-act.md) only while this phase is active.
4. **ASSURE**: verify the requested outcome end to end, organize evidence, and close the run. Read [references/04-assure.md](references/04-assure.md) only while this phase is active.

Do not preload the next phase. Transition only after the current phase's exit gate passes. Move backward when new evidence invalidates an earlier result.

## Build Recursive Problem Units

Represent ownership with a recursive tree and execution order with dependency edges. Do not force cross-branch dependencies into the tree.

For every unit, define:

- one objective and explicit in-scope and out-of-scope boundaries;
- required inputs, known evidence, assumptions, and dependencies;
- acceptance criteria and a concrete verification method;
- risk, side effects, status, children, and final output.

Use [assets/unit-contract.yaml](assets/unit-contract.yaml) when a machine-readable unit record is useful.

Split a unit when it contains multiple independently verifiable outcomes, mixed responsibilities, different tool or permission domains, meaningful internal dependencies, conflicting failure handling, or too much context for focused execution.

Stop splitting when one bounded action sequence can produce one coherent outcome and verify it independently. Do not add levels merely to make the plan look architectural.

## Freeze Plans Without Making Them Rigid

Complete the requested planning scope before material state-changing actions. Establish a versioned plan baseline that maps requirements to units, dependencies, risks, actions, and verification.

During execution, allow local implementation choices that preserve the unit contract. If evidence changes the goal, scope, dependencies, acceptance criteria, authorization, or material risk, stop the affected work and follow [references/protocol-replan.md](references/protocol-replan.md).

## Assemble A Minimal Context Packet

For each model call or delegated unit, include only:

- the stable goal, constraints, and global invariants;
- the active phase instructions;
- the active leaf unit contract;
- the minimum evidence needed for that unit;
- one relevant scenario adapter and any triggered protocol;
- only the tools allowed for that phase and unit.

After completing a unit, compact its working context into its outcome, evidence references, changes, unresolved issues, and impact on its parent. Do not carry completed tool transcripts forward by default.

## Control Execution And Concurrency

Execute ready units sequentially by default. Read [references/protocol-parallel.md](references/protocol-parallel.md) before parallel work, and parallelize only independent units with isolated mutable state, explicit worker contracts, independent verification, and a defined merge barrier.

Read [references/protocol-risk.md](references/protocol-risk.md) before external, privileged, destructive, irreversible, security-sensitive, or otherwise high-impact actions. Never infer authorization from the existence of a tool.

Checkpoint compact state after each phase and after each parallel synchronization barrier when the runtime supports checkpoints.

## Load One Primary Scenario Adapter

Load an adapter only after the problem type is known. Use one primary adapter; load another only when the active unit genuinely crosses domains.

- For implementation, refactoring, architecture, or code review, read [references/adapter-coding.md](references/adapter-coding.md).
- For fault investigation and bug correction, read [references/adapter-debugging.md](references/adapter-debugging.md).
- For external research, comparison, or evidence synthesis, read [references/adapter-research.md](references/adapter-research.md).

## Verify And Close

Map every acceptance criterion to evidence and a pass, fail, or unverified result. Prefer deterministic checks, source inspection, tests, builds, queries, and observed environment state over self-evaluation. Use [assets/verification-matrix.md](assets/verification-matrix.md) for multi-criterion work.

Finish only when the requested outcome is satisfied, unresolved gaps are explicit, temporary artifacts created by the run are handled, and the final report states the outcome, material actions, verification evidence, and remaining risks.
