# Risk And Authorization Protocol

Use this protocol before actions that are external, privileged, destructive, irreversible, security-sensitive, costly, or capable of affecting people or systems outside the stated workspace.

## Classify The Action

- **Read-only**: observe without changing state.
- **Local reversible**: change scoped workspace state with a clear review and recovery path.
- **External or privileged**: change remote systems, credentials, permissions, published artifacts, or shared infrastructure.
- **Destructive or irreversible**: delete, overwrite, release, charge, notify, migrate, or otherwise create difficult-to-reverse effects.

## Apply Controls

- Confirm that the action is necessary for an accepted unit.
- Verify the exact target, scope, identity, environment, and expected effect.
- Use the least privilege and the smallest tool set needed for the active unit.
- Require explicit user authorization when the current request does not clearly authorize an external, destructive, irreversible, or materially broader action.
- Prefer dry runs, previews, validation, checkpoints, or reversible staging when supported.
- Do not expose secrets in prompts, logs, commands, outputs, or persisted state.
- Define success, failure detection, and recovery before executing the action.
- Stop when the observed target or effect differs from the preflight model.

The presence of credentials, network access, an installed tool, or an approval mechanism does not itself authorize the action.
