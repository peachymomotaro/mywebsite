# POps MCP maintenance

## Grants

The owner grants scopes from POps OAuth consent or creates a scoped bearer credential under **Settings → Agent connections**. The server filters discovery by grant and checks scope again on each tool call.

| Scope | Authority |
| --- | --- |
| `tasks:read` | Read tasks and the reusable library, including current and historical pipeline and playbook instructions. |
| `proposals:write` | Submit a new recommendation for owner review, including a shared standard with explicit pipeline targets. |
| `proposals:manage` | Read, amend, consolidate and withdraw reusable recommendations. Replacing sources through `pops_propose` also requires `proposals:write` and a revision for every source in `supersedesRevisions`. |
| `pipelines:manage` | Create, edit, retire and restore pipelines. Publish versions of reusable instruction modules. |
| `playbook:manage` | Edit or restore general playbook guidance. |

Foundational permission rules remain in code. None of these scopes authorises external repository writes, production changes, external messages, expenditure or writing to personal notes. Applications can apply their own per-tool controls in addition to the POps credential. Grant `tasks:manage` separately when the agent also needs to work on tasks.

## Instruction and recommendation history

Pin modules by `{ "slug": "example-standard", "version": 1 }` in a pipeline. Module versions have no dependencies of their own. Update a pipeline to adopt a newer module version. The effective prompt includes the exact pipeline, playbook and pinned module versions. The assembled text also includes code-defined permission boundaries. Shared standards govern their domain when an older pipeline disagrees. Task context and prior answers guide the work within those bounds.

Every successful amendment, withdrawal, consolidation and pipeline or playbook change records who acted and why. An exact mutation retry can use the same key for seven days. A stale revision or a changed payload with the same key is rejected. Read the current record before retrying a conflict. Existing proposals get an initial history snapshot. The author of that snapshot is unknown when the original record stored no identity. Older pipeline versions preserve instructions and expected evidence. Metadata missing from an older version uses current values when restored.

Use **Pipelines** to see pending recommendations, shared-standard proposals, their audit history, module pins and the effective instruction preview. Restoring pipeline or playbook content creates a new version. Retiring a pipeline preserves its history. A pipeline referenced by outstanding tasks needs an active replacement, and active execution leases must finish or expire first.

## Complete MCP inventory

**Tasks and ideas**

`pops_list_tasks`, `pops_get_task`, `pops_list_projects`, `pops_list_ideas`, `pops_create_task`, `pops_update_task`, `pops_claim_task`, `pops_submit_task_outcome`, `pops_consolidate_tasks`, `pops_reclassify_legacy_task`, `pops_create_agent_idea`, `pops_capture_my_idea`, `pops_delete_agent_idea`

**Pipelines, playbook and standards**

`pops_get_pipeline_prompt`, `pops_list_pipelines`, `pops_get_pipeline`, `pops_create_pipeline`, `pops_update_pipeline`, `pops_retire_pipeline`, `pops_restore_pipeline`, `pops_get_playbook`, `pops_update_playbook`, `pops_restore_playbook`, `pops_list_instruction_modules`, `pops_get_instruction_module`, `pops_save_instruction_module`

**Proposals**

`pops_propose`, `pops_list_proposals`, `pops_get_proposal`, `pops_update_proposal`, `pops_withdraw_proposal`, `pops_consolidate_proposals`

## Production rollout and rollback

Apply `20261201190000_pops_mcp_maintenance` before an authorised deployment of the new code. It adds library and proposal history structures and snapshots existing proposal records. Recommendation statuses and pipeline and playbook text stay as they were. This migration writes only to POps objects. The shared Reading River migration ledger can cause `prisma migrate status` to report repository history differences. Confirm the precise pending migration before proceeding. Use Prisma's production deploy command against the verified production database connection.

The additive database migration can stay in place if the old app is restored before the new proposal kinds or statuses are written. After maintenance creates a `shared_standard` or `withdrawn` row, use an application build whose Prisma client understands both enum values. The previous client was verified to reject the new kind. Revoking a maintenance grant disables that agent’s future writes. Restore individual pipeline and playbook changes by publishing a known prior version. A code rollback does not undo proposal history or task-reference changes.

## ChatGPT acceptance

Use an isolated service and database for mutation testing. Production read-only discovery can use the live app. After deployment, open the custom POps connection in ChatGPT web. Reconnect or recreate it to consent to the new scopes. Refresh or rescan its tools and start a new chat with the refreshed app. An existing grant and a cached tool list can both persist after a server deployment. Verify discovery includes `pops_list_proposals`, `pops_update_proposal`, `pops_consolidate_proposals` and `pops_update_pipeline` before attempting any writes. [OpenAI custom MCP connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

1. In the isolated app, create two disposable pipelines and two overlapping recommendations. Read both recommendations and amend one using its revision. Confirm the previous content survives in history.
2. Consolidate the two recommendations into one shared-standard proposal with both pipeline targets. Confirm the source links and withdrawn or superseded statuses. Retry the same key and check the returned ID. Withdraw the combined proposal and verify it leaves the pending list.
3. Publish a test instruction module, add its pin to one pipeline, then publish another module version. Verify that the pipeline prompt still shows the pinned version. Adopt the new pin, inspect the audit trail, and restore the previous pipeline version.
4. Try the same mutations from a connection with `tasks:read` and `proposals:write`. Management tools should be absent from discovery and explicit calls should be denied. Use the isolated app to verify the general playbook grant separately.
5. Verify task write-back still works against a disposable task through a connection with `tasks:manage`. Read the proposal backlog on production only after refreshing discovery. Start the real flashcard maintenance when you are ready for that separate operation.
