from __future__ import annotations

import os
from pathlib import Path

from .. import manifest
from ..errors import AgentIndexError
from ..process import run, which
from .common import project_env

DEFAULT_CODEGRAPH_PACKAGE = "@colbymchenry/codegraph"


def npx_command() -> str:
    return which("npx.cmd", "npx")


def _provider_config(root: Path) -> dict[str, object]:
    try:
        data = manifest.load(root)
    except Exception:
        return {}
    provider = (data.get("providers") or {}).get("codegraph") or {}
    return provider if isinstance(provider, dict) else {}


def codegraph_env(root: Path) -> dict[str, str]:
    result = project_env(root)
    npm_cache = root / ".agent-index" / "npm-cache"
    npm_cache.mkdir(parents=True, exist_ok=True)
    result["npm_config_cache"] = str(npm_cache)
    return result


def codegraph_version(root: Path) -> str | None:
    env_version = os.environ.get("CODEGRAPH_VERSION")
    if env_version and env_version.strip():
        return env_version.strip()
    configured = _provider_config(root).get("version")
    if configured is not None and str(configured).strip():
        return str(configured).strip()
    return None


def codegraph_command(root: Path) -> list[str]:
    env_command = os.environ.get("CODEGRAPH_COMMAND")
    if env_command and env_command.strip():
        return [env_command.strip()]
    configured = _provider_config(root).get("command")
    if configured is not None and str(configured).strip():
        return [str(configured).strip()]
    version = codegraph_version(root)
    if version:
        return [npx_command(), "-y", f"{DEFAULT_CODEGRAPH_PACKAGE}@{version}"]
    return [which("codegraph.cmd", "codegraph")]


def run_codegraph(root: Path, args: list[str]) -> None:
    run([*codegraph_command(root), *args], cwd=root, env=codegraph_env(root))


def mcp(root: Path) -> None:
    run_codegraph(root, ["serve", "--mcp"])


def index(root: Path, rebuild: bool = False, repo_filter: list[str] | None = None) -> None:
    data = manifest.load(root)
    repos = manifest.repo_entries(data)
    selected = [repo for repo in repos if not repo_filter or repo["path"] in repo_filter or repo["name"] in repo_filter]
    if not selected:
        raise AgentIndexError("No repos selected from manifest.")
    for repo in selected:
        full = root / repo["path"]
        if not full.exists():
            raise AgentIndexError(f"Repo path does not exist: {full}")
        codegraph_dir = full / ".codegraph"
        if not codegraph_dir.exists():
            print(f"CodeGraph init: {repo['path']}")
            run_codegraph(root, ["init", str(full)])
        elif rebuild:
            print(f"CodeGraph rebuild: {repo['path']}")
            run_codegraph(root, ["index", "--force", str(full)])
        else:
            print(f"CodeGraph sync: {repo['path']}")
            run_codegraph(root, ["sync", str(full)])


def validate(root: Path) -> None:
    data = manifest.load(root)
    repos = manifest.repo_entries(data)
    if not repos:
        raise AgentIndexError("No repos configured.")
    for repo in repos:
        full = root / repo["path"]
        if not full.exists():
            raise AgentIndexError(f"Repo path missing: {repo['path']}")
        if not (full / ".codegraph").exists():
            print(f"CodeGraph index missing: {repo['path']}")
    print("CodeGraph validation completed.")
