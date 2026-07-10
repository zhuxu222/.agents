from __future__ import annotations

import os
import shutil
from pathlib import Path

from . import manifest
from .errors import AgentIndexError
from .paths import venv_python
from .process import run, which
from .templates import agent_instructions, codex_config, launcher_cmd, launcher_py, launcher_sh


VERIFY_VENV_CODE = "import pathlib, sys; expected = pathlib.Path(sys.argv[1]).resolve(); prefix = pathlib.Path(sys.prefix).resolve(); executable = pathlib.Path(sys.executable).resolve(); print(executable); print(prefix); assert prefix == expected, f'sys.prefix {prefix} does not match {expected}'; assert str(executable).lower().startswith(str(prefix).lower())"


def source_root() -> Path:
    env_root = os.environ.get("AGENT_INDEX_SOURCE_ROOT")
    candidates = [Path(env_root).resolve()] if env_root else []
    here = Path(__file__).resolve()
    candidates.extend(here.parents)
    for candidate in candidates:
        assets = candidate / "skills" / "agent-index-installer" / "assets"
        package = candidate / "tools" / "agent_index"
        if assets.exists() and package.exists():
            return candidate
    raise AgentIndexError("Cannot locate agent-index source root. Set AGENT_INDEX_SOURCE_ROOT to the .agents checkout.")


def copy_children(src: Path, dst: Path, force: bool) -> None:
    if not src.exists():
        return
    dst.mkdir(parents=True, exist_ok=True)
    for item in src.iterdir():
        target = dst / item.name
        if item.is_dir():
            if target.exists() and force:
                shutil.rmtree(target)
            if not target.exists():
                shutil.copytree(item, target)
        else:
            if force or not target.exists():
                shutil.copy2(item, target)


def write_if_missing(path: Path, text: str) -> None:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def ensure_gitignore(path: Path, text: str, required_lines: list[str]) -> None:
    write_if_missing(path, text)
    existing = path.read_text(encoding="utf-8")
    lines = existing.splitlines()
    changed = False
    for line in required_lines:
        if line not in lines:
            lines.append(line)
            changed = True
    if changed:
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _windows_onnxruntime_arch() -> str | None:
    machine = os.environ.get("PROCESSOR_ARCHITECTURE", "").lower()
    if machine in {"amd64", "x86_64"}:
        return "x64"
    if machine in {"arm64", "aarch64"}:
        return "arm64"
    return None


def _cached_directml_runtime_available(root: Path, arch: str) -> bool | None:
    npx_root = root / ".agent-index" / "npm-cache" / "_npx"
    if not npx_root.exists():
        return None
    candidates = list(
        npx_root.glob(
            f"*/node_modules/onnxruntime-node/bin/napi-*/win32/{arch}/DirectML.dll"
        )
    )
    if candidates:
        return True
    # A populated npx cache without DirectML means this install should not opt in.
    return False


def detect_gitnexus_embedding_device(root: Path) -> str | None:
    if os.name != "nt":
        return None
    arch = _windows_onnxruntime_arch()
    if arch is None:
        return None
    cached = _cached_directml_runtime_available(root, arch)
    if cached is False:
        return None
    # GitNexus auto does not select DirectML on Windows; opt in locally. If the
    # runtime is not cached yet, GitNexus will download it later and falls back
    # to CPU if DirectML cannot load on this machine.
    return "dml"


def configure_gitnexus_embedding_device(root: Path) -> str | None:
    if os.environ.get("GITNEXUS_EMBEDDING_DEVICE"):
        return None
    if manifest.gitnexus_embedding_device(root):
        return None
    device = detect_gitnexus_embedding_device(root)
    if not device:
        return None
    local = manifest.load_local(root)
    providers = local.setdefault("providers", {})
    if not isinstance(providers, dict):
        providers = {}
        local["providers"] = providers
    gitnexus = providers.setdefault("gitnexus", {})
    if not isinstance(gitnexus, dict):
        gitnexus = {}
        providers["gitnexus"] = gitnexus
    gitnexus["embedding_device"] = device
    manifest.write_local(root, local)
    return device


def ensure_tool_venv(root: Path, python_version: str = "3.12", skip_install: bool = False) -> Path:
    venv = root / ".agent-index" / ".venv"
    python = venv_python(venv)
    env = os.environ.copy()
    uv = which("uv")
    if not python.exists():
        run([uv, "venv", str(venv), "--python", python_version, "--managed-python"], cwd=root, env=env)
    run([str(python), "-c", VERIFY_VENV_CODE, str(venv)], cwd=root, env=env)
    if not skip_install:
        run([uv, "pip", "install", "--python", str(python), "PyYAML"], cwd=root, env=env)
        run([str(python), "-c", VERIFY_VENV_CODE, str(venv)], cwd=root, env=env)
    if not python.exists():
        raise AgentIndexError(f"uv did not create expected Python executable: {python}")
    return python


def ensure_project_venv(project_root: Path, python_spec: str = "3.12", install_deps: bool = True) -> int:
    ensure_tool_venv(project_root.resolve(), python_version=python_spec, skip_install=not install_deps)
    return 0


def ensure_manifest_defaults(root: Path) -> None:
    path = manifest.manifest_path(root)
    if not path.exists():
        manifest.write(root, manifest.default_manifest(root.name))
        return
    data = manifest.load(root)
    providers = data.get("providers") or {}
    if not isinstance(providers, dict):
        return
    changed = False
    codegraph = providers.get("codegraph")
    if isinstance(codegraph, dict) and not codegraph.get("command") and "version" not in codegraph:
        codegraph["version"] = "latest"
        changed = True
    gitnexus = providers.get("gitnexus")
    if isinstance(gitnexus, dict) and "group_sync_embeddings" not in gitnexus:
        gitnexus["group_sync_embeddings"] = "auto"
        changed = True
    if changed:
        manifest.write(root, data)


def install(project_root: Path, force: bool = False, skip_venv: bool = False, python_version: str = "3.12") -> int:
    root = project_root.resolve()
    src = source_root()
    assets = src / "skills" / "agent-index-installer" / "assets"

    project_skills = root / ".agents" / "skills"
    agent_index = root / ".agent-index"
    bin_dir = agent_index / "bin"
    tools_dir = agent_index / "tools"
    templates_dir = agent_index / "templates"
    gitnexus_home = agent_index / "gitnexus-home"
    for directory in (project_skills, bin_dir, tools_dir, templates_dir, gitnexus_home):
        directory.mkdir(parents=True, exist_ok=True)

    copy_children(assets / "common", templates_dir, force)
    copy_children(assets / "providers" / "gitnexus" / "templates", templates_dir / "gitnexus", force)

    package_src = src / "tools" / "agent_index"
    package_dst = tools_dir / "agent_index"
    if package_dst.exists() and force:
        shutil.rmtree(package_dst)
    if force or not package_dst.exists():
        shutil.copytree(package_src, package_dst)

    (bin_dir / "agent-index.py").write_text(launcher_py(), encoding="utf-8")
    (bin_dir / "agent-index.cmd").write_text(launcher_cmd(), encoding="utf-8")
    sh = bin_dir / "agent-index"
    sh.write_text(launcher_sh(), encoding="utf-8")
    if os.name != "nt":
        sh.chmod(0o755)

    ensure_gitignore(
        agent_index / ".gitignore",
        "/.venv/\n/.uv-cache/\n/npm-cache/\n/xdg-config/\n/agent-index.local.yaml\n/gitnexus-home/*\n!/gitnexus-home/.gitignore\n!/gitnexus-home/groups/\n!/gitnexus-home/groups/*/\n!/gitnexus-home/groups/*/group.yaml\n",
        ["/agent-index.local.yaml"],
    )
    write_if_missing(gitnexus_home / ".gitignore", "/*\n!.gitignore\n!/groups/\n/groups/*\n!/groups/*/\n!/groups/*/group.yaml\n")

    ensure_manifest_defaults(root)
    embedding_device = configure_gitnexus_embedding_device(root)
    if not skip_venv:
        ensure_tool_venv(root, python_version=python_version)
    write_if_missing(root / ".codex" / "config.toml", codex_config(root))
    write_if_missing(root / "AGENTS.md", agent_instructions())
    print(f"Installed project index tools under {root}; skills are provided by {src / 'skills'}")
    if embedding_device:
        print(f"Configured local GitNexus embedding device: {embedding_device}")
    print("Next: run .agent-index/bin/agent-index workspace init, then .agent-index/bin/agent-index lifecycle build")
    return 0


def upgrade(project_root: Path, skip_venv: bool = False, python_version: str = "3.12") -> int:
    return install(project_root, force=True, skip_venv=skip_venv, python_version=python_version)
