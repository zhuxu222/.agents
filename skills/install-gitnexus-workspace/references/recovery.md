# Recovery

## Integrity failure

Do not use `--force` to bypass a hash error. Re-acquire the clean user Skill payload, regenerate manifests only from the trusted source repository, publish it, and rerun `doctor`.

## Unmanaged project Skill

Inspect `<workspace>/.agents/skills/gitnexus-workspace` and the platform `state/installation.json`. Use `--force` only when the directory is a known earlier deployment that should be adopted. Otherwise move it manually to a user-selected backup location before installing.

## Interrupted runtime installation

The installer stages runtime beside the versioned destination and switches only after native load and version checks pass. A failed staging directory named `.gitnexus-1.6.9.install-*` contains no index or configuration and may be removed after confirming no installer process is active. Then run `repair`.

## Installer lock

Do not delete `locks/installer.lock` while its recorded local PID is alive or when its hostname belongs to another active machine. If the process is definitively gone, remove only that lock file and run `doctor`, then `repair`.

## Live MCP refusal

Close Codex/VS Code windows using this workspace or stop their GitNexus STDIO sessions. Do not kill unrelated Node processes. Rerun the operation after `run/mcp` has no live record. Stale run records are handled by the project-level orchestrator, not this installer.

## Device probe failure

Review the persisted workspace device policy and installer output. On Windows, verify the copied OpenSSL 3 x64 hashes and try CPU fallback. On Ubuntu, verify the NVIDIA driver visible to the Node process and try CPU fallback. Never record DML or CUDA based only on a DLL, driver, or provider listing; the 384-dimensional embedding probe is authoritative.

## Uninstall and reinstall

Uninstall preserves policy, registry, inventory, caches, logs, and repository `.gitnexus` directories. Reinstall can therefore reuse valid cached packages and model artifacts. If indexes are stale, refresh them afterward through the deployed project-level orchestrator; never remove indexes as an installation repair step.
