---
name: gitnexus-workspace
description: Operate a preinstalled workspace-local GitNexus runtime across multiple Git repositories. Use when Codex needs to initialize project GitNexus state, recursively discover repositories under repos, inspect index freshness, build or refresh indexes, configure or validate the read-only STDIO MCP server, clean stale process records, or unlock proven-stale workspace locks on Windows or Ubuntu.
---

# GitNexus Workspace

Use the bundled orchestrator for every GitNexus write. Treat GitNexus MCP as read-only.

## Workflow

1. Resolve the workspace root; never treat the workspace as a Git repository.
2. Run `node scripts/gitnexus-workspace.mjs status --json` before changing state.
3. Run `node scripts/gitnexus-workspace.mjs init` only when `workspace.json` is absent.
4. Run `node scripts/gitnexus-workspace.mjs discover` to refresh generated inventory.
5. Keep `.workspace/gitnexus/workspace.json` minimal unless the user explicitly requests a policy override; rerun discovery after an intentional override.
6. Run `node scripts/gitnexus-workspace.mjs index --all` or target a configured alias/path.
7. Run `node scripts/gitnexus-workspace.mjs configure`, then `validate`.

## Rules

- Keep `.agents` static. Store machine and workspace state under `.workspace/gitnexus`, except the required per-repository `.gitnexus` index.
- Configure only `repositories.root: "repos"` to enable recursive discovery. Identify repositories by generated alias or canonical root, never by basename alone.
- Preserve neutral defaults for unclassified repositories: ownership `unassigned`, capability `unclassified`, and enabled `true`.
- Treat `workspace.json` as create-once user input. Discovery writes only generated inventory and must never populate repository rules or disable repositories automatically.
- Never edit generated files under `.workspace/gitnexus/inventory` by hand.
- Always index through the orchestrator. It invokes `gitnexus analyze` with `--index-only` and verifies that source worktrees do not change.
- Never run a package manager, downloader, global GitNexus, or `npx` from this Skill. If runtime or device state is missing, run the user-level `install-gitnexus-workspace` installer.
- Keep MCP tools read-only. Raw Cypher, rename, and group synchronization are not exposed.
- Stop workspace MCP processes before indexing. Remove only proven-stale locks or records.
- Do not let Windows and Ubuntu write the same checkout's `.gitnexus`; use separate clones or worktrees.

## Resources

- Run `scripts/gitnexus-workspace.mjs` for `init`, `discover`, `status`, `index`, `configure`, `validate`, `cleanup`, and `unlock`.
- Run `scripts/mcp-launcher.mjs` only through generated Codex MCP configuration.
- Read `references/operations.md` for configuration fields, command examples, storage, and recovery.
