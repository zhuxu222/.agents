---
name: agent-index-gitnexus
description: Lifecycle provider for GitNexus indexes in the current project. Use for analyze, force rebuild, refresh, validate, repair, group sync, project-local GitNexus registry, and cleanup of generated repo-local skill files. Do not use for daily architecture or impact queries when agent-gitnexus-usage matches.
---

# Agent Index GitNexus

Use this provider lifecycle skill for GitNexus index maintenance.

## Provider Interface

```text
.agent-index/bin/agent-index provider gitnexus index
.agent-index/bin/agent-index provider gitnexus status
.agent-index/bin/agent-index provider gitnexus repair
.agent-index/bin/agent-index provider gitnexus clean-injections
.agent-index/bin/agent-index provider gitnexus mcp
```

On Windows, use `.agent-index\bin\agent-index.cmd` with the same arguments.

Pass `--project-root <path>` before `provider` when running from outside the project root.

## Policy

- Keep GitNexus code indexes repo-level.
- Keep GitNexus registry, groups, and contracts project-local under `.agent-index/gitnexus-home`.
- Resolve the GitNexus npm package version in this order: `GITNEXUS_VERSION`, then `providers.gitnexus.version` in `.agent-index/agent-index.yaml`, then `latest`.
- Set `providers.gitnexus.version` only when a project needs a pinned GitNexus version; otherwise use `latest`.
- Group sync defaults to exact + BM25 matching for portability. Set `providers.gitnexus.group_sync_embeddings: true` in `.agent-index/agent-index.yaml`, or in `.agent-index/agent-index.local.yaml` for one machine, only when the optional embedding runtime/model is available and semantic cross-repo matching is desired. Run workspace init after changing it so `group.yaml` matches.
- On Windows, installs/upgrades may write project-local `.agent-index/agent-index.local.yaml` with `providers.gitnexus.embedding_device: dml`, because GitNexus `auto` does not select DirectML. User environment variable `GITNEXUS_EMBEDDING_DEVICE` still takes precedence. Tune with `GITNEXUS_EMBEDDING_BATCH_SIZE` and `GITNEXUS_EMBEDDING_SUB_BATCH_SIZE` when needed.
- Do not generate repo-local `AGENTS.md`, `CLAUDE.md`, or `.claude/skills/...`.
- Use `.agent-index/bin/agent-index provider gitnexus`; do not use bare `gitnexus` or bare `npx gitnexus`.
- Daily architecture and impact queries belong in `agent-gitnexus-usage`.
