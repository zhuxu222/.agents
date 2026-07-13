# Placement policy

Use this reference for whole-tree audits, migrations, broad scaffolding, or any placement that remains unclear after applying `SKILL.md`.

## Contents

- [Decision precedence](#decision-precedence)
- [Placement test](#placement-test)
- [Directory role test](#directory-role-test)
- [Patterns](#patterns)
- [Audit and migration workflow](#audit-and-migration-workflow)
- [Non-violations and exceptions](#non-violations-and-exceptions)

## Decision precedence

Apply rules in this order:

1. host workspace and repository boundaries;
2. tool, framework, and auto-discovery contracts;
3. explicit workspace architecture and applicable `AGENTS.md` files;
4. established owner, domain, package, and capability boundaries;
5. lifecycle separation for source, generated data, runtime state, vendor content, and archives;
6. the default owner/capability/unit grammar.

Do not use a naming preference to override a higher-priority contract.

## Placement test

Answer these questions before selecting a path:

1. Who owns the artifact or makes decisions about it?
2. Which domain or product capability does it serve?
3. Is it source, test support, documentation, automation, generated output, runtime state, or vendor content?
4. Which files change with it?
5. Which consumers may import, discover, publish, or execute it?
6. Does a tool require a fixed root or filename?

The chosen path must make answers 1–4 visible without relying on a long filename.

## Directory role test

| Role | May contain | Must not become |
| --- | --- | --- |
| Contract root | Required entrypoints and semantic owner directories | A location for convenience files |
| Owner/domain | Capability subdirectories | A flat implementation folder |
| Capability | Cohesive units or a genuinely cohesive leaf | A mixture of unrelated workflows |
| Cohesive leaf | Files that share owner, purpose, and lifecycle | A type bucket spanning features |
| Tool-owned | Tool-required contents with semantic subdivision where supported | A target for manual cleanup without authorization |

A directory containing several files is acceptable only when removing any one of them would still leave a clearly named, single-purpose module. Split the directory when the files merely share an extension, technical type, or broad project area.

## Patterns

Prefer feature-first source structure:

```text
src/
  commerce/
    orders/
      fulfillment/
        handler.py
        policy.py
```

Avoid type-first flattening:

```text
src/
  handlers/
    order.py
    user.py
  models/
    order.py
    user.py
```

When a test root is mandatory, mirror functional ownership:

```text
tests/
  commerce/
    orders/
      fulfillment/
        test_handler.py
```

For cross-cutting tooling, name the owner and capability rather than using a flat `scripts` bucket:

```text
platform/
  indexing/
    maintenance/
      rebuild-index.mjs
```

For an Agent Skill, preserve the discovery contract and keep optional resources focused:

```text
skill-name/
  SKILL.md
  agents/
    openai.yaml
  references/
    focused-policy.md
```

## Audit and migration workflow

1. Inventory files without following untrusted links or entering vendor, cache, environment, generated, and runtime-state trees unless explicitly in scope.
2. Mark each directory as contract root, container, cohesive leaf, or tool-owned.
3. Flag loose root content, files in containers, type-first cross-feature buckets, vague directories, mixed lifecycles, and scattered capability artifacts.
4. Produce a mapping table with current path, proposed path, owner, capability, reason, and affected references.
5. Group moves into atomic capability-sized changes. Do not mix unrelated owners in one migration.
6. Verify the destination does not collide with existing files or change case ambiguously across Windows and Ubuntu.
7. Move only after authorization, then update all path consumers and run relevant checks.
8. Re-inventory the affected scope and report both resolved and intentionally deferred violations.

## Non-violations and exceptions

- A required manifest or discovery entrypoint at its mandated root is not flat content.
- Several files in one cohesive leaf are not a violation merely because they are siblings.
- A standard framework directory is not a violation when changing it would break tooling; organize at the first extensible level.
- An untouched pre-existing violation outside the authorized task is not permission to create another one. Report it without expanding scope.
- A semantic two-level path is preferable to a deeper chain of vague or single-purpose wrapper names.
