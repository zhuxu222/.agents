# Installation contract

## Static inputs

The user Skill owns these immutable payloads:

```text
assets/gitnexus-workspace/
├── defaults/workspace.json
├── runtime/package.json
├── runtime/package-lock.json
└── project-skill/
    └── package/bundle-manifest.json
```

The installer Skill itself has `package/bundle-manifest.json`. Manifests use schema version 1 and SHA-256 hashes keyed by portable `/`-separated relative paths. The manifest file does not hash itself. Reject missing, changed, extra, absolute, backslash, dot, parent, symlink, and non-file payload entries.

The runtime package must declare exactly `"gitnexus": "1.6.9"`. Install it with the npm CLI belonging to the active Node.js 24 process. Do not search for or execute a global `gitnexus` binary. During `install`, `update`, or `repair`, provision the LadybugDB `fts` extension into the isolated process home and prove it can be loaded by a fresh LOAD-only process before reporting success.

## Workspace paths

Expand configured relative paths from the canonical workspace root at runtime. Persist portable relative paths in user policy; permit absolute paths only in generated machine state and `.codex/config.toml`.

```text
<workspace>/.agents/skills/gitnexus-workspace
<workspace>/.workspace/gitnexus/workspace.json
<workspace>/.workspace/gitnexus/platforms/<os>-x64-node24/
├── runtime/gitnexus-1.6.9
├── gitnexus-home
├── process-home
├── cache/{npm,huggingface,cuda}
├── native/openssl3
├── locks
├── logs
├── run/mcp
└── state/{installation.json,device.json}
```

GitNexus stores each repository graph in `<repository>/.gitnexus`; `GITNEXUS_HOME` does not relocate it.

## State ownership

`state/installation.json` is generated and contains the canonical workspace, platform, Node executable, runtime path, GitNexus version, package-lock hash, bundle versions, device selection, and verified FTS-extension state. The project-level orchestrator must derive the same platform key and runtime path.

`workspace.json`, inventory, registry data, caches, logs, and repository indexes survive uninstall. `installation.json` remains as an `uninstalled` tombstone so later operations can distinguish a managed directory from unrelated content.

## Device and environment policy

Attempt DirectML on Windows and CUDA on Ubuntu when policy is `auto` or the platform default; fall back to CPU. Accept a provider only after GitNexus produces a finite 384-dimensional embedding on that provider. Persist the observed provider, not merely the requested provider.

Build child environments from an allowlist. Set isolated `GITNEXUS_HOME`, `HOME`, `USERPROFILE` on Windows, XDG homes on Ubuntu, Hugging Face cache, npm cache, CUDA cache, and temporary directories. Do not inherit credentials, Git repository overrides, npm behavior overrides, `NODE_OPTIONS`, proxy variables, or arbitrary `GITNEXUS_*` values. Add proxies only from `workspace.json`.

Windows OpenSSL 3 DLLs belong under the platform `native/openssl3` directory. Locate them from an explicit relative policy path or Git for Windows, copy them, hash them, and prepend only the child process PATH. Never modify the system PATH.

## Operation boundaries

`install`, `update`, and `repair` may create workspace configuration, provision runtime and native dependencies, probe embeddings, deploy the project Skill, and write installation state. They do not discover repositories, generate inventory, update registry, configure MCP, or build indexes.

`doctor` is read-only. `uninstall` removes only the managed project Skill, exact versioned runtime unless retained, and the delimited managed MCP block. No operation resets, cleans, checks out, or writes a Git repository.
