# .agents

Workspace-scoped agent standards, skills, and tooling.

## Install

Clone this repository directly into the target workspace root:

```text
git clone https://github.com/zhuxu222/.agents.git .agents
```

Codex discovers the checked-out skills from `.agents/skills`. Use the
`agent-index-installer` skill to install project-local index wrappers and
configuration, then initialize and build the workspace indexes.

## Development

Develop and validate this project from the workspace-root `.agents` checkout.
The former `repos/.agent` checkout is legacy and is not the development source.
