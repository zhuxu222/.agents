# Controlled Parallelism Protocol

Use this protocol only after DESIGN identifies multiple ready units that may be independent. Parallelism is an optimization, not a default execution mode.

## Eligibility Gate

Parallelize units only when all conditions hold:

- no dependency path exists between them;
- they do not mutate the same file, record, service, branch, environment, or shared state;
- each has a complete input packet and one independently verifiable output;
- each uses permissions already granted for its scope;
- merge ownership, result format, and conflict handling are defined;
- failure of one unit cannot make another unit's action unsafe.

Use sequential execution when independence is uncertain.

## Worker Contract

Give each worker only the stable goal summary, its leaf contract, necessary evidence, allowed tools, output schema, and stop conditions. Keep one active leaf per worker. Do not give a worker authority to expand its scope, modify sibling units, or merge results.

## Fork And Barrier

1. Snapshot the shared state and identify the ready frontier.
2. Dispatch eligible leaves with isolated context and mutable resources.
3. Collect outcomes and verification evidence without advancing dependent work.
4. Wait for every dispatched unit to complete, fail, or block.
5. Merge through one coordinator, resolve conflicts, and verify the combined parent outcome.
6. Checkpoint the synchronized state before releasing the next frontier.

Do not allow parallel workers to update the canonical plan directly. Route discovered plan changes to the coordinator and use the replanning protocol.
