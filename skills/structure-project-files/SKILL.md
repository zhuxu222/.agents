---
name: structure-project-files
description: Enforce structured, multi-level project file placement by ownership, domain, capability, and lifecycle instead of flat or type-only folders. Use whenever Codex creates, moves, renames, scaffolds, or reorganizes project files or directories; audits a project layout; adds a module, feature, tool, document set, test suite, configuration, or generated artifact; or encounters unrelated files collected in one directory. Preserve tool- and framework-mandated paths, but never add arbitrary project content to a flat folder.
---

# Structure Project Files

Treat every path as an architectural address. Place ordinary project files below meaningful ownership and capability boundaries; never use a broad directory as a bag of unrelated files.

## Apply the structure grammar

Use this default grammar for ordinary project content:

```text
<structure-root>/<owner-or-domain>/<capability>/<cohesive-unit>/<file>
```

Require at least two semantic directory levels—owner/domain and capability—between a structure root and an ordinary file. Add a cohesive-unit level when it communicates a real sub-feature, workflow, or lifecycle boundary. A tool-defined container such as `src`, `tests`, or `docs` does not replace those semantic levels.

Classify directories before placing files:

- **Contract root**: Holds only required repository, package, framework, build, or agent entrypoints plus semantic owner directories.
- **Container**: Routes to narrower ownership or capability directories. Do not place ordinary implementation files here.
- **Cohesive leaf**: Holds files with one owner, one capability, and one change lifecycle. Multiple files are allowed only when they form one indivisible module.
- **Tool-owned tree**: Follows a framework or generator's required layout. Preserve it and organize by ownership at the first supported level.

Do not create directory-per-file chains merely to increase depth. Every directory name must add ownership, capability, lifecycle, or contract meaning.

## Respect contract files without creating a flat root

Treat a required root file as a structural anchor, not as ordinary content. Allow only files that must remain at that root, such as:

- repository guidance, navigation, license, and version-control contracts;
- package, build, workspace, and dependency manifests or lock files;
- framework, deployment, or agent discovery entrypoints that are location-sensitive.

Do not extend this exception to convenience files, loose scripts, ad hoc notes, examples, tests, or implementation modules. Put those under semantic owner and capability directories.

Honor platform contracts before this Skill's preferred layout. For Agent Skills, keep `SKILL.md` at the Skill root and use the standard `agents/`, `scripts/`, `references/`, and `assets/` directories only when needed. When a standard resource directory contains several unrelated resources, subdivide it by task or domain while keeping every resource directly linked from `SKILL.md`.

## Resolve placement before writing

1. Read host-provided workspace roots and keep all inspection and mutation within the selected root.
2. Identify the target repository, package, or module root from explicit manifests and repository boundaries. Do not use the current working directory as architectural evidence.
3. Read applicable `AGENTS.md`, framework conventions, manifests, import rules, build configuration, and nearby structure.
4. Assign the artifact an owner/domain, capability, consumers, lifecycle, and source-of-truth status.
5. Reuse the most specific existing subtree with the same assignment. Otherwise create the smallest meaningful multi-level hierarchy.
6. State the placement decision as `root -> owner -> capability -> unit -> file` before mutation when it is not obvious from established structure.
7. Stop and ask for the missing ownership decision when two placements remain materially plausible.

Prefer framework/tool contract, then explicit workspace architecture, then established ownership boundaries, then the default grammar. Never override auto-discovery or build behavior merely to make a tree look uniform.

## Group by ownership and function

- Put all artifacts for one capability together when the framework permits: implementation, tests, local documentation, schemas, fixtures, and migrations should follow the same owner path.
- If a framework requires a type-specific root, mirror ownership and capability below it; for example, use `tests/<domain>/<capability>/...`, not a flat `tests/` directory.
- Use technical type directories only inside an already cohesive functional subtree and only when several same-type artifacts justify the split.
- Create `shared` or `common` only for proven multi-owner reuse with a stable boundary. Keep single-owner helpers with their owner.
- Separate authored source, generated output, runtime state, archival material, and vendored dependencies by lifecycle. Do not mix them in one directory.
- Reject vague containers such as `misc`, `stuff`, `temp`, `new`, `old`, or an unqualified `utils`.

## Create and change safely

For a new file, create its semantic directory path first and then create the file. Do not add a file to a broad existing folder merely because nearby files are already flat.

For a layout audit, migration, or multi-file move, read [references/placement-policy.md](references/placement-policy.md) before mutation. Inventory the selected structure, classify violations, and present an old-to-new path map. Obtain approval before broad moves or compatibility-breaking path changes unless the user's request already authorizes that exact restructuring.

When moving files:

- preserve repository boundaries and history where possible;
- update imports, references, manifests, discovery globs, build inputs, documentation links, and tests in the same change;
- never move generated, vendored, cached, environment, or tool-owned files unless the task explicitly targets them;
- avoid unrelated cleanup outside the authorized scope;
- stop if a location-sensitive tool contract conflicts with the proposed move.

## Validate every result

After creating or reorganizing files:

1. print or inspect the affected tree;
2. confirm ordinary files have owner and capability ancestors;
3. confirm every multi-file leaf is cohesive by owner, purpose, and lifecycle;
4. confirm containers do not hold loose ordinary files;
5. confirm broad type-only or vague directories were not introduced;
6. confirm no empty placeholder directories or orphan files remain;
7. run relevant import, build, discovery, link, and test checks;
8. report any pre-existing flat layout left untouched because it was outside scope.

Do not claim compliance from directory depth alone. Names and boundaries must explain who owns the files, what capability they implement, and why they change together.

## Stop instead of forcing structure

Stop before mutation when ownership is ambiguous, the target crosses workspace or repository boundaries, a framework requires a conflicting path, or restructuring would break an interface the user did not authorize changing. Present the conflicting constraints and a concrete placement choice rather than inventing a generic folder.
