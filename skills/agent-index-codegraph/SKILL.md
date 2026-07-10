---
name: agent-index-codegraph
description: Lifecycle provider for CodeGraph indexes in the current project. Use for building, refreshing, validating, repairing, or checking repo-level .codegraph indexes through .agent-index/bin/agent-index. Do not use for daily symbol lookup when agent-codegraph-usage matches.
---

# Agent Index CodeGraph

Use this provider lifecycle skill for CodeGraph index maintenance.

## Provider Interface

```text
.agent-index/bin/agent-index provider codegraph index
.agent-index/bin/agent-index provider codegraph validate
.agent-index/bin/agent-index provider codegraph repair
.agent-index/bin/agent-index provider codegraph mcp
```

On Windows, use `.agent-index\bin\agent-index.cmd` with the same arguments.

Pass `--project-root <path>` before `provider` when running from outside the project root.

## Policy

- Keep CodeGraph indexes repo-level.
- Do not create a parent `.codegraph/` unless the user explicitly asks for a cross-repo CodeGraph index.
- Treat missing repo `.codegraph/` directories as blank state and initialize them during build/refresh.
- New installs and upgrades set `providers.codegraph.version: latest` when no CodeGraph command or version is already configured, so CodeGraph runs through the project-local `npx` cache. Runtime still falls back to `codegraph` from PATH for legacy manifests that do not have a version. `CODEGRAPH_VERSION` overrides the manifest version; `CODEGRAPH_COMMAND` or `providers.codegraph.command` selects a specific executable path.
- Use `.agent-index/bin/agent-index provider codegraph`.
- Daily code lookup belongs in `agent-codegraph-usage`.
