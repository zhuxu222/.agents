# Operations

## Storage contract

```text
<workspace>/
├── repos/<repository>/.gitnexus/       GitNexus repository index
├── .agents/skills/gitnexus-workspace/  static project Skill
├── .codex/config.toml                  managed STDIO MCP block
└── .workspace/gitnexus/
    ├── workspace.json                  user-owned workspace policy
    ├── inventory/                      generated discovery results
    └── platforms/<platform>/
        ├── runtime/gitnexus-1.6.9/      installer-owned runtime
        ├── gitnexus-home/               isolated registry
        ├── process-home/                isolated HOME and Git config
        ├── cache/                       platform caches
        ├── locks/                       serialized writer locks
        ├── run/mcp/                     live process records
        └── state/                       installation, device, repository state
```

`GITNEXUS_HOME` relocates the registry and global GitNexus state. GitNexus stores each graph in the repository's `.gitnexus` directory; the project Skill does not relocate it.

## Configuration

The minimal valid `.workspace/gitnexus/workspace.json` is:

```json
{
  "schemaVersion": 2,
  "repositories": {
    "root": "repos"
  }
}
```

The installer or `init` creates this file only when it is absent. It persists this
minimal form; full defaults are merged in memory. `discover` never rewrites it and
stores scan results only in `inventory/discovered.json` and `inventory/effective.json`.
Do not add repository rules merely because a repository was discovered. Rules are
explicit user policy overrides, not generated inventory.

All omitted settings receive safe defaults. Paths stored in user configuration use relative POSIX syntax. `repositories.root` is fixed to `repos`, discovery is recursive, and links are not followed by default.

Unclassified repositories are enabled with:

```json
{
  "ownership": "unassigned",
  "capability": "unclassified",
  "pdg": "auto",
  "embeddings": "auto"
}
```

For `pdg: "auto"` and `embeddings: "auto"`, discovery enables the feature only
when Git tracks a recognized source-code file. Documentation-only repositories
remain indexed through graph and FTS without forcing an empty embedding pass.
An explicit `true` remains a strict requirement. Automatic embeddings also honor
GitNexus's built-in node-count safety cap; a cap-based skip is healthy, while an
explicitly required embedding pass must persist at least one embedding.

The default alias is the complete workspace-relative repository path, such as `repos/team/service`; it is never only `service`.

Add explicit rules when ownership or function is known:

```json
{
  "schemaVersion": 2,
  "repositories": {
    "root": "repos",
    "rules": [
      {
        "match": "repos/platform/**",
        "ownership": "platform",
        "capability": "infrastructure"
      },
      {
        "match": "repos/archive/legacy",
        "enabled": false
      }
    ]
  }
}
```

Rules use `*`, `?`, and `**` glob syntax and apply in order; the first matching rule wins. A rule may override the alias, but aliases must remain unique ignoring case.

Use a structured platform policy when a repository should build embeddings differently on Windows and Ubuntu:

```json
{
  "match": "repos/large-service",
  "embeddings": {
    "windows": { "enabled": false },
    "ubuntu": { "enabled": true, "limit": 300000 }
  }
}
```

Both platform entries are required. Limits are positive integers and are passed to
`gitnexus analyze --embeddings <limit>`. Runtime device policy is stored under
`runtime.embeddingDevice`: Windows accepts `dml`, `cpu`, or `auto`; Ubuntu accepts
`cuda`, `cpu`, or `auto`; fallback must remain `cpu`.

## Commands

Run commands from the deployed Skill directory or pass an absolute script path:

```text
node scripts/gitnexus-workspace.mjs init
node scripts/gitnexus-workspace.mjs discover --json
node scripts/gitnexus-workspace.mjs status --json
node scripts/gitnexus-workspace.mjs index --all
node scripts/gitnexus-workspace.mjs index repos/team/service
node scripts/gitnexus-workspace.mjs configure
node scripts/gitnexus-workspace.mjs validate --json
```

Use `--dry-run` with discovery, indexing, or configuration. Use `--force` only for an explicit full rebuild. Use `--adopt-existing` only after proving that an unmarked legacy index belongs to this workspace and platform.

Every real index command:

- requires the pinned installer-owned runtime and persisted device probe;
- refuses to run while workspace MCP processes are active;
- holds a workspace writer lock and a repository-level claim;
- invokes `analyze` with `--index-only`;
- uses an isolated, offline environment;
- verifies source hashes and Git worktree state;
- writes the workspace/platform marker only after validation succeeds.

## Runtime boundary

The project Skill never installs, upgrades, repairs, or downloads runtime components. If a command reports missing runtime, native dependency, model cache, or device state, invoke the user-level `install-gitnexus-workspace` Skill and run its `install` or `repair` operation.

The child environment fixes `GITNEXUS_HOME`, HOME/XDG paths, caches, selected device, CJK mode, telemetry opt-outs, offline model flags, and Ladybug extension `load-only` mode. Proxy and credential variables are not inherited.

## MCP boundary

`configure` updates only the marked `[mcp_servers.gitnexus]` block and preserves unrelated Codex settings. It fails if an unmanaged server with the same name already exists.

The STDIO proxy exposes only:

```text
list_repos, query, context, detect_changes, check, impact, explain,
pdg_query, route_map, tool_map, shape_check, api_impact, group_list, trace
```

It filters `tools/list` and rejects all other `tools/call` requests, including raw Cypher, rename, and group synchronization.

## Recovery

Inspect status before recovery:

```text
node scripts/gitnexus-workspace.mjs status --json
node scripts/gitnexus-workspace.mjs cleanup --stale
node scripts/gitnexus-workspace.mjs unlock --stale writer
node scripts/gitnexus-workspace.mjs unlock --stale --repository repos/team/service
```

Cleanup deletes only local MCP records whose recorded processes are dead. Unlock requires complete owner metadata, matching host and platform, and a dead PID. Remote or ambiguous ownership fails closed.

MCP records bind each PID to an operating-system process birth identity (Windows creation
FILETIME or Ubuntu boot ID plus `/proc` start ticks). A reused PID is stale only when that
identity differs. Legacy Node records and identity-query failures remain ambiguous and are
preserved; a clearly non-Node reused PID may be removed as proven stale.

Never reset, clean, overwrite, or otherwise change a repository to make indexing succeed. Diagnose source, runtime, registry, or ownership state instead.
