---
name: python-project-uv
description: Enforce one uv-managed Python environment in the root .venv of every active workspace. Use whenever Codex needs to execute Python, run Python tests or project tools, create or repair a virtual environment, or install, synchronize, add, remove, or verify Python dependencies on Windows or Ubuntu. Resolve the workspace root only from host-provided workspace context and never use system Python, Conda, an external environment, or a nested project environment.
---

# Python Project uv

Use the standalone `uv` executable that is already available on the host. Treat this Skill as a workspace execution policy, not as an installer: do not install or update `uv`, Python globally, or global `uv` configuration.

In this document, `<workspace>` means one root supplied by the host's active workspace context. It never means the Skill installation directory, the current working directory, or a discovered Git root.

## Enforce the contract

- Use exactly `<workspace>/.venv` as the Python environment for that workspace.
- Create the environment with `uv`; do not use `python -m venv`, Conda, or another environment manager.
- Require an already provisioned uv-managed Python. Do not let environment creation download or install Python outside the workspace.
- Invoke Python with the absolute interpreter inside `<workspace>/.venv`. Do not depend on activation or `PATH`.
- Target dependency operations explicitly at that interpreter. Never let `uv` infer a system, active, external, or nested environment.
- Keep runtime state out of this Skill's source and installation directories. Do not create private profiles, ownership files, inventories, or lock files for the Skill itself.
- Preserve project metadata and the user's indexes, mirrors, proxy, TLS, cache, and credential configuration unless the task explicitly asks to change them.
- Do not edit the workspace-root `.gitignore` merely to accommodate `.venv`. An ignore file created inside `.venv` by `uv` is acceptable.

Never use any of the following for project work:

- bare `python`, `python3`, `py`, `pip`, or `pytest` commands;
- `uv pip --system`, `--target`, or `--prefix`;
- `uvx`, `uv run --isolated`, `uv run --with`, or another temporary project-execution environment;
- an activated environment as proof of the selected interpreter;
- a `.venv` below a nested project, beside the workspace, or outside the workspace;
- a persistent `UV_PROJECT_ENVIRONMENT` setting.

Avoid ordinary `uv run` as well. It may discover, create, or synchronize a different project environment. Run modules and scripts through the absolute workspace interpreter instead.

The execution-environment rule does not prohibit uv's default PEP 517 isolated build sandbox for a source distribution. That sandbox is an internal build mechanism, not a place to run project code or tools. Do not disable build isolation merely to force build dependencies into the workspace environment.

## Resolve the workspace before acting

1. Read the host-provided `workspace_roots` or equivalent active-workspace field.
2. If there is one root, use it only when every target file belongs to that root.
3. If there are multiple roots, select the single root that unambiguously contains the target files. Treat each root as a separate environment domain with its own `.venv`.
4. If no supplied root contains the target, more than one root could own it, or the task spans roots, stop before mutation and ask the user to select or split the scope.
5. Normalize the selected root and derive the environment and interpreter paths from it. Do not search upward for `.git`, `pyproject.toml`, `.agents`, or another marker to invent a root.

Use these interpreter locations:

- Windows: `<workspace>\.venv\Scripts\python.exe`
- Ubuntu: `<workspace>/.venv/bin/python`

State the selected workspace root, environment path, and dependency owner before changing the environment. Use absolute paths in commands; relative paths are only for human-readable explanations.

## Follow the workflow

### 1. Inspect without mutating

- Confirm `uv` is callable with `uv --version`. If it is absent, stop and report that this Skill requires a separately installed standalone `uv`.
- Inspect the selected root and selected dependency owner for `.python-version`, `pyproject.toml`, `uv.lock`, `uv.toml`, `requirements*.txt`, and `pylock.toml` as relevant to the requested task.
- Determine whether `<workspace>/.venv` is absent, valid, or unsafe.
- Identify one dependency owner: a root project, a declared uv workspace, one explicitly targeted nested project, or one requirements/pylock input.
- Do not recursively discover unrelated projects merely because they are below the workspace.

### 2. Select Python deliberately

Choose the Python request in this order:

1. an explicit user requirement;
2. the selected workspace root's `.python-version`;
3. the selected dependency owner's `.python-version` when it is in a different directory;
4. the selected dependency owner's `requires-python`;
5. an established policy already present in that workspace.

Combine compatible constraints when more than one applies. If they conflict, or if multiple projects make the choice ambiguous, stop and present the conflict. Do not hard-code a preferred Python version. If no requirement exists, omit `--python` and let `uv` select its managed default, then report the selected version.

### 3. Create or validate the root environment

If the environment is absent, create only the exact root path:

```text
uv venv "<workspace>/.venv" --python "<python-request>" --managed-python --no-python-downloads --no-project
```

Omit `--python "<python-request>"` when no requirement exists. If no compatible managed Python is already installed, stop and report that Python provisioning is outside this Skill. Do not add `--system-site-packages`, `--allow-existing`, `--clear`, or `--force` during normal creation.

If `.venv` already exists, validate it before use. It must be a normal directory rather than a symlink, junction, or reparse point; contain `pyvenv.cfg`; set `include-system-site-packages = false`; contain the platform interpreter above; and report that exact `.venv` as `sys.prefix` with a different `sys.base_prefix`.

Treat a non-directory, unsafe link, incomplete environment, incompatible Python, or failed interpreter check as unsafe. Treat an existing interpreter as executable workspace content: if the workspace is not already trusted for code execution, do not run it merely to validate it. Ask the user to trust the workspace or approve a verified-path recreation. Do not adopt, clear, delete, or overwrite an unsafe environment automatically.

### 4. Apply the matching dependency workflow

Read [references/workflows.md](references/workflows.md) before any dependency mutation, project synchronization, environment repair, or multi-project decision. Use its command matrix rather than improvising environment selection.

For a locked uv project or declared uv workspace, bind `UV_PROJECT_ENVIRONMENT` to `<workspace>/.venv` for that child command only and use `uv sync --locked`. Select the requested workspace member with `--package`, or use `--all-packages` only when the task targets every member. For requirements or pylock input, use `uv pip sync --python "<workspace-python>" --strict`. For environment-only installs explicitly requested by the user, use `uv pip install --python "<workspace-python>"`.

Validate package names and requirements before placing them on a command line. Reject values beginning with `-`, require valid package-name or PEP 508 syntax, and use `--` to terminate uv options where the command accepts positional dependency values.

Do not create or update a lock file merely to run or test code. `--locked` must fail rather than rewrite a stale lock. Only mutate dependency declarations or locks when the user's request authorizes that change.

### 5. Execute through the root interpreter

Use the absolute interpreter for every Python process, regardless of the current directory or activated shell:

```text
"<workspace-python>" path/to/script.py
"<workspace-python>" -m package.module
"<workspace-python>" -m pytest
```

If a Python tool cannot be invoked as a module through this interpreter, stop and report the limitation instead of falling back to a global or temporary executable.

### 6. Verify and report

After environment creation or dependency mutation:

1. verify `sys.prefix` and `sys.base_prefix` with the root interpreter in isolated mode;
2. run `uv pip check --python "<workspace-python>" --no-python-downloads`;
3. run the task-relevant import, test, or tool check through the same interpreter;
4. confirm no nested `.venv` was created in the selected project;
5. report the root, interpreter, Python version, dependency source, commands run, and any unresolved conflict.

Use an explicit nonzero exit in verification code; do not rely on `assert`, which can be disabled.

## Stop instead of guessing

Stop before mutation when any of these conditions holds:

- the host does not provide an unambiguous workspace root;
- standalone `uv` is unavailable;
- the root `.venv` exists but fails safety or identity checks;
- Python requirements or dependency constraints conflict;
- multiple independent projects would overwrite one another in the single root environment;
- completing the request would require a second environment, global installation, silent lock rewrite, or unrequested project restructuring.

Offer a concrete next decision. Valid resolutions include choosing one active project, reconciling constraints, or having the workspace explicitly declare a uv workspace. Creating another environment is not a resolution under this Skill.
