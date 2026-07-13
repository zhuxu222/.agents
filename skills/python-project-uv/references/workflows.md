# Workspace uv workflows

Read this reference before changing dependencies, synchronizing a project, repairing an environment, or handling more than one Python project.

## Path conventions

Derive every path from the one host-supplied workspace root selected by `SKILL.md`:

| Placeholder | Windows | Ubuntu |
| --- | --- | --- |
| `<workspace>` | absolute workspace folder | absolute workspace folder |
| `<env>` | `<workspace>\.venv` | `<workspace>/.venv` |
| `<python>` | `<env>\Scripts\python.exe` | `<env>/bin/python` |
| `<project>` | absolute dependency-owner directory | absolute dependency-owner directory |

Use absolute paths in commands. Do not save expanded machine-specific paths in this Skill or in private state. Quote paths according to the active shell.

## Preflight and environment identity

Run `uv --version` first. An absent `uv` is a stop condition, not permission to install it.

When `<env>` is absent, choose the Python request according to `SKILL.md` and run one of:

```text
uv venv "<env>" --python "<python-request>" --managed-python --no-python-downloads --no-project
uv venv "<env>" --managed-python --no-python-downloads --no-project
```

The second form is only for a workspace with no Python requirement. Record the Python version selected by `uv` in the task result. If a compatible uv-managed Python is not already available, stop; this Skill does not authorize uv to download Python into its host-level installation directory.

When `<env>` exists, perform all checks below before installing or executing anything. These filesystem checks do not establish that an executable is trustworthy. If the workspace is not already trusted for code execution, obtain trust or approval to recreate the environment before invoking its interpreter.

1. Confirm `<env>` itself is a normal directory, not a symbolic link, Windows junction, or reparse point.
2. Confirm `<env>/pyvenv.cfg` exists and contains `include-system-site-packages = false` case-insensitively.
3. Confirm the platform-specific `<python>` exists as a file.
4. Invoke that interpreter with `-I`; compare the normalized `sys.prefix` with `<env>` and confirm `sys.base_prefix` differs.
5. Inspect `sys.version` against the selected Python requirement.

Check the directory and standard files with platform-native, read-only commands. On Windows PowerShell:

```powershell
$item = Get-Item -LiteralPath '<env>' -Force
if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The workspace .venv is not a normal directory.'
}
if (-not (Test-Path -LiteralPath '<env>\pyvenv.cfg' -PathType Leaf)) {
    throw 'pyvenv.cfg is missing.'
}
if (-not (Select-String -LiteralPath '<env>\pyvenv.cfg' -Pattern '^\s*include-system-site-packages\s*=\s*false\s*$' -Quiet)) {
    throw 'System site packages are enabled or not declared.'
}
if (-not (Test-Path -LiteralPath '<python>' -PathType Leaf)) {
    throw 'The workspace Python interpreter is missing.'
}
```

On Ubuntu:

```sh
test -d '<env>' && test ! -L '<env>'
test -f '<env>/pyvenv.cfg'
grep -Eiq '^[[:space:]]*include-system-site-packages[[:space:]]*=[[:space:]]*false[[:space:]]*$' '<env>/pyvenv.cfg'
test -x '<python>'
```

Use an explicit exit status for the interpreter identity check. This shape works on both platforms once placeholders are quoted safely for the active shell:

```text
"<python>" -I -c "import pathlib,sys; expected=pathlib.Path(sys.argv[1]).resolve(); actual=pathlib.Path(sys.prefix).resolve(); ok=actual==expected and pathlib.Path(sys.base_prefix).resolve()!=actual; print(f'prefix={actual}'); print(f'base_prefix={sys.base_prefix}'); raise SystemExit(0 if ok else 1)" "<env>"
```

Do not require `sys.executable` to resolve inside `<env>`: on platforms where a venv interpreter is a symlink, it may resolve to the managed base interpreter even though `sys.prefix` correctly identifies the venv.

If any check fails, stop. A repair may clear or delete packages, so only recreate after explicit user approval and after re-verifying that the resolved target is exactly the selected workspace's `.venv`. Never combine `--clear` with `--force` against an unverified path.

## Select one dependency owner

Select only the metadata relevant to the requested Python task:

| Project shape | Dependency owner | Safe action |
| --- | --- | --- |
| Root uv project | root `pyproject.toml` | bind the root environment and sync from its lock |
| Declared uv workspace | directory whose `pyproject.toml` declares `[tool.uv.workspace]`, plus the requested member set | use the shared lock and root environment; select one member or all members deliberately |
| Explicit nested uv project | that nested project directory | bind the outer workspace root environment; never create `<project>/.venv` |
| `requirements.txt` or `pylock.toml` | the explicitly selected input file | synchronize it directly into the root interpreter |
| No dependency metadata | none | create/validate `.venv` only; do not invent metadata or install packages without authorization |
| Multiple independent projects | user-selected project or a user-approved shared design | stop before an exact sync unless one owner is selected |

The filesystem may contain unrelated `pyproject.toml` files. Their existence does not authorize recursive discovery, merging, or installation.

## Synchronize a uv project

For `uv sync`, set `UV_PROJECT_ENVIRONMENT` to the absolute `<env>` only for the child process. Also pass the absolute root interpreter with `--python`. Do not persist the environment variable with `setx`, shell profile edits, or global configuration.

Ubuntu:

```sh
UV_PROJECT_ENVIRONMENT='<env>' uv sync --project '<project>' --python '<python>' --locked --no-python-downloads
```

Windows PowerShell:

```powershell
$hadProjectEnvironment = Test-Path Env:UV_PROJECT_ENVIRONMENT
$oldProjectEnvironment = $env:UV_PROJECT_ENVIRONMENT
$status = 1
try {
    $env:UV_PROJECT_ENVIRONMENT = '<env>'
    uv sync --project '<project>' --python '<python>' --locked --no-python-downloads
    $status = $LASTEXITCODE
} finally {
    if ($hadProjectEnvironment) {
        $env:UV_PROJECT_ENVIRONMENT = $oldProjectEnvironment
    } else {
        Remove-Item Env:UV_PROJECT_ENVIRONMENT -ErrorAction SilentlyContinue
    }
}
if ($status -ne 0) { exit $status }
```

Keep `--locked` for setup, execution, testing, and verification. If the lock is missing or stale, report that fact. Do not substitute `--frozen`, because it can accept a lock that no longer matches project metadata.

For a declared uv workspace, choose the sync scope from the request:

```text
uv sync --project "<workspace-project>" --package "<member-name>" --python "<python>" --locked --no-python-downloads
uv sync --project "<workspace-project>" --all-packages --python "<python>" --locked --no-python-downloads
```

Use the first form for one requested member. Use `--all-packages` only when the task explicitly targets all members. Validate `<member-name>` from the workspace's declared project names rather than copying arbitrary user text.

An exact `uv sync` removes packages not selected by that project. Before running it against the one root environment, ensure the selected project is the intended dependency owner. Do not add `--inexact` to conceal ownership ambiguity.

When the user explicitly requests a dependency declaration change, use the same process-local `UV_PROJECT_ENVIRONMENT` binding and target arguments:

```text
uv add --project "<project>" --python "<python>" --no-python-downloads -- "<requirement>"
uv remove --project "<project>" --python "<python>" --no-python-downloads -- "<package>"
uv lock --project "<project>" --python "<python>" --no-python-downloads
```

Before substitution, require `<package>` to be a valid package name and `<requirement>` to be valid PEP 508 input; reject either when it begins with `-`. Supply requested groups, extras, or upgrade scope without changing the environment target. Treat modifications to `pyproject.toml` and `uv.lock` as project source changes, review their diff, and then run a locked sync and verification.

Leave uv's default PEP 517 build isolation enabled for source distributions unless the project has an explicit, reviewed reason to disable it. An isolated build sandbox may prepare a wheel, but never use it to execute the project or satisfy the one-root-environment contract.

## Synchronize requirement or pylock input

For a complete, explicitly selected `requirements.txt` or `pylock.toml`, synchronize only the root interpreter:

```text
uv pip sync --python "<python>" --strict --no-python-downloads -- "<input-file>"
uv pip check --python "<python>" --no-python-downloads
```

An exact pip sync can remove unrelated packages. Do not run it until the input file is confirmed as the dependency owner for the task. Refuse `--system`, `--target`, `--prefix`, and an implicit interpreter.

For an environment-only install that the user explicitly requests and that has no dependency declaration to update:

```text
uv pip install --python "<python>" --no-python-downloads -- "<requirement>"
uv pip check --python "<python>" --no-python-downloads
```

Require the environment-only `<requirement>` to be valid PEP 508 input and reject a value beginning with `-`. Explain that an environment-only install is not reproducible project metadata. If the project already has dependency metadata, prefer an authorized metadata change instead of bypassing it.

Do not compile `requirements.in`, generate a lock, or replace dependency files unless the user's request includes that source change.

## Run Python tools

Do not activate the environment. Invoke the absolute root interpreter directly:

```text
"<python>" path/to/script.py
"<python>" -m package.module
"<python>" -m pytest
```

Use the target project's working directory when its imports or configuration require it, but keep the interpreter path rooted at `<workspace>/.venv`. Working directory does not determine environment ownership.

Do not fall back to a bare console command. If a Python tool has no supported `python -m` entry point, report that the current policy cannot execute it without an explicit exception.

## Handle multiple projects and roots

One workspace root still has one `.venv` when it contains several independent Python projects. The Skill does not maintain composite profiles or merge locks privately.

- To work on one project, identify it as the active dependency owner before exact synchronization.
- To work on several projects simultaneously, require compatible constraints expressed by the workspace itself, preferably a declared uv workspace or another user-approved shared dependency design.
- Stop when `requires-python`, pinned versions, package sources, platform wheels, ABI requirements, or local project names conflict.
- Do not solve a conflict by creating a nested, sibling, external, Conda, system, or temporary environment.

In a multi-root editor workspace, each host-supplied root owns a separate `.venv`. Never point one root's uv project at another root's environment. Split cross-root work into separate invocations or ask the user which root owns a task that cannot be split.

## Verify completion

After creation or dependency changes:

1. repeat the interpreter identity check;
2. run `uv pip check --python "<python>" --no-python-downloads`;
3. run a relevant import, test, or tool command through `"<python>"`;
4. inspect the selected project and confirm no nested `.venv` appeared;
5. review project metadata and lock diffs when the task authorized dependency changes;
6. report exact root, environment, Python version, dependency owner, validation results, and any remaining stop condition.

Do not report success from environment creation alone when dependency synchronization or task-level verification was part of the request.
