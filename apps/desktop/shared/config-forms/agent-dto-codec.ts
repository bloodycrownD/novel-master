/**
 * Agent 实体 ↔ IPC DTO 编解码（`shared/logic/agent.ts` 再导出；参照 skills 域 `SkillDtoCodec`）。
 *
 * 单独住本文件：`shared/logic` 的 X1 结构快照对 core 的静态导入只放行登记过的翻译边界，
 * 本文件落在 config-forms 侧，经 `shared/logic/agent.ts` 对外暴露同一份 `AgentDtoCodec`。
 */

import { Agent } from "@novel-master/core/model/agent";
import type { AgentDto, AgentLocationDto, IpcResult } from "../ipc-types.js";

export const AgentDtoCodec = {
    to(agent: Agent): AgentDto {
        return {
            id: agent.id,
            layer: agent.layer,
            projectId: agent.projectId,
            source: agent.source,
            version: agent.version,
            definition: agent.definition,
            valid: agent.valid,
            ...(agent.invalidReason !== undefined ? { invalidReason: agent.invalidReason } : {}),
            overridden: agent.overridden,
            locked: agent.locked,
        };
    },
    from(dto: AgentDto): Agent {
        return Object.assign(Object.create(Agent.prototype) as Agent, dto);
    },
    toLocation(agent: Agent): AgentLocationDto {
        return {
            layer: agent.layer,
            ...(agent.projectId != null ? { projectId: agent.projectId } : {}),
            id: agent.id,
        };
    },
    revive(result: IpcResult<AgentDto>): IpcResult<Agent> {
        return result.ok ? { ok: true, data: AgentDtoCodec.from(result.data) } : result;
    },
    reviveAll(result: IpcResult<AgentDto[]>): IpcResult<Agent[]> {
        return result.ok ? { ok: true, data: result.data.map((dto) => AgentDtoCodec.from(dto)) } : result;
    },
} as const;
