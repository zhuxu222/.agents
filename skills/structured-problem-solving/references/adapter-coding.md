# Coding Adapter

Apply these rules when the active problem unit changes, reviews, explains, or plans source code and related project artifacts.

## Understand The Codebase

- Use project indexes and symbol-aware retrieval before broad text search when available.
- Identify the owning repository, module, existing abstractions, interfaces, dependency direction, data flow, tests, and local conventions.
- Read the smallest sufficient source context, then expand only when callers, consumers, or impact require it.
- Preserve unrelated user changes in a dirty worktree.

## Design The Change

- Derive module, submodule, feature, class, function, and code-block boundaries recursively from current responsibilities. Do not predeclare layers from task size.
- Put behavior in the existing owner when that boundary remains coherent.
- Add an abstraction only when it removes current complexity, meaningful duplication, or a proven boundary violation.
- Preserve public APIs, schemas, configuration, storage formats, events, and user-visible behavior unless the requirement explicitly changes them.
- Map affected callers and consumers before a breaking change.

## Implement Precisely

- Make the smallest compatible change that satisfies the unit contract.
- Avoid speculative features, unrelated refactors, broad formatting, drive-by cleanup, and hidden migrations.
- Keep planning artifacts separate from implementation changes.
- Trace every changed line to an accepted requirement, necessary compatibility handling, or verification support.

## Verify The Code

- For a bug, demonstrate the failing behavior or evidence, apply the fix, and verify the regression.
- For a feature, test requested behavior, relevant boundaries, and affected consumers.
- For a refactor, verify behavioral equivalence.
- Run focused tests first and broaden according to shared contracts and blast radius.
- Review the final diff for unrelated edits, misplaced logic, interface breakage, overengineering, and missing tests.
