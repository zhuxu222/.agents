---
name: install-gitnexus-workspace
description: Install, update, repair, diagnose, or uninstall the isolated project-level GitNexus workspace tool on Windows or Ubuntu. Use when Codex needs to publish this user Skill into $HOME/.agents, deploy the gitnexus-workspace project Skill into a workspace, provision the pinned workspace-local GitNexus 1.6.9 runtime under Node.js 24, select DirectML/CUDA/CPU embeddings, or repair installation drift without discovering, indexing, cleaning, or modifying repositories.
---

# Install GitNexus Workspace

Use this Skill only for the installation plane. Leave repository discovery, registry updates, indexing, MCP configuration, and daily operation to the deployed project-level `gitnexus-workspace` Skill.

## Install or update a workspace

1. Resolve the intended workspace root. Never infer that it is a Git repository.
2. Require Node.js 24 x64 on Windows or Ubuntu/glibc.
3. Run the installer with an explicit workspace:

   ```text
   node <this-skill>/scripts/install-workspace.mjs install --workspace <workspace> --json
   ```

4. For an existing managed installation, use `update`; use `repair` when static files, runtime files, or device state may be damaged.
5. After installation, invoke the deployed project Skill to initialize, discover, configure MCP, or index. Installation never builds an index.

Run a dry-run before state-changing work when the workspace is unfamiliar:

```text
node <this-skill>/scripts/install-workspace.mjs install --workspace <workspace> --dry-run --json
```

Use `--force` only to adopt a known existing `gitnexus-workspace` project Skill. Never use it merely to bypass an integrity or path error.

## Diagnose or uninstall

Run `doctor` for read-only validation:

```text
node <this-skill>/scripts/install-workspace.mjs doctor --workspace <workspace> --json
```

Run `uninstall` to remove the managed project Skill, pinned runtime, and managed MCP block. It preserves `.workspace/gitnexus/workspace.json`, inventories, registry data, caches, logs, and every repository's `.gitnexus` index. Add `--keep-runtime` to preserve the runtime too.

## Publish this user Skill

From a clean source checkout, publish only files declared by `user-root-manifest.json`:

```text
node scripts/publish-user-skill.mjs --target-agents <home>/.agents --dry-run --json
node scripts/publish-user-skill.mjs --target-agents <home>/.agents --json
```

The publisher replaces only `skills/install-gitnexus-workspace` and records ownership under `.agents/.managed`. It preserves every other user Skill. Do not recursively copy a Git checkout into the user directory.

## Safety rules

- Require valid bundle manifests and hashes before any mutation.
- Reject symbolic links and paths escaping the selected workspace or user root.
- Use the bundled `package-lock.json`, `npm ci`, optional dependencies, and lifecycle scripts.
- Never use a global GitNexus installation, `npx`, `latest`, `gitnexus setup`, `--ignore-scripts`, or `--omit=optional`.
- Keep runtime, registry, caches, process homes, logs, locks, and generated absolute paths under `.workspace/gitnexus`.
- Refuse updates, repairs, and uninstall while a recorded MCP process is alive.
- Never delete or rewrite source repositories, workspace policy, inventory, registry, or repository indexes.
- Never make Windows and Ubuntu share one checkout's `.gitnexus` directory.

Read [references/contract.md](references/contract.md) before changing paths, manifests, state schemas, or runtime policy. Read [references/recovery.md](references/recovery.md) when an operation fails or a prior installation is partially present.
