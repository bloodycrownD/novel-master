/**
 * 测试夹具：agent 域的造数小件（空白 agent + 按定义 upsert）。
 *
 * 后端版 `AgentRegistry.createBlank` 已随「新建空白智能体改为前端草稿」移除
 * （提交 b0534c12b：起名去重 + 默认模板 + 落盘那套契约改由两端本地构造、保存才 insert）。
 * 测试里仍需要一个「已存在的 agent」做前置，本夹具在测试侧复刻同款行为：
 * 生成 id + 起名去重 + `AgentDefault` 模板 + 经 `AgentRegistry.insert` 落盘。
 *
 * 同理，旧的 `rt.agentRegistry.upsert(agentId, definition)`（create-or-update 一个
 * 带指定定义的 agent）也随 `agentRegistry` 行退役消失——现 runtime 只有 `agentService`，
 * 其上只有 `insert` / `updateByParams` 两个分立动作。`upsertAgentDefinition` 按 id 先查
 * 后决定走哪条，复刻旧 upsert 的可观察行为。
 */
import { Agent, AgentDefault } from "@novel-master/core/model/agent";
import type { AgentDefinition } from "@novel-master/core/model/agent";
import type { AgentService } from "@novel-master/core/service/agent";
import { Result } from "@novel-master/core/common";
import type { AppError } from "@novel-master/core/common";
import type { IpcResult } from "../shared/ipc-types.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";

export type BlankAgentOptions = {
    /** 暴露范围三态，透传进 definition.mode（对齐旧 createBlank 的 mode 入参）。 */
    readonly mode?: "primary" | "subagent" | "all";
    /** 直接用此显示名、跳过起名去重（测起名契约本身时用）。 */
    readonly name?: string;
};

/** 同毫秒内防 id 撞车的自增序号（旧实现只靠 Date.now()，这里补一位更稳）。 */
let idSeq = 0;

/** 造一个空白 agent，返回与旧 handler 同款的 `IpcResult<{ agentId }>`。 */
export async function createBlankAgent(opts: BlankAgentOptions = {}): Promise<IpcResult<{ agentId: string }>> {
    const agentId = `agent-${Date.now()}-${idSeq++}`;
    const name = opts.name ?? (await nextFreeName());
    const definition = {
        ...AgentDefault.build(name),
        ...(opts.mode != null ? { mode: opts.mode } : {}),
    };
    const inserted = await AgentRegistry.insert({
        agent: {
            id: agentId,
            layer: "global",
            projectId: null,
            source: "",
            version: null,
            definition,
            valid: true,
            overridden: false,
        },
    });
    if (!inserted.ok) {
        return inserted;
    }
    return { ok: true, data: { agentId } };
}

/** 起名去重：列现有 agent，取未被占用的最小 `agent<n>`（对齐旧 createBlank 的分配口径）。 */
async function nextFreeName(): Promise<string> {
    const listed = await AgentRegistry.list();
    const used = new Set<string>();
    if (listed.ok) {
        for (const row of listed.data) {
            const label = row.valid && row.definition != null ? row.definition.name : row.id;
            const trimmed = label.trim();
            if (trimmed.length > 0) {
                used.add(trimmed);
            }
        }
    }
    let n = 1;
    while (used.has(`agent${n}`)) {
        n += 1;
    }
    return `agent${n}`;
}

/**
 * 复刻旧 `rt.agentRegistry.upsert(agentId, definition)`：按 id 先查全局层，已存在走
 * `updateByParams` 整篇替换、不存在走 `insert` 新建。返回与 agentService 同款的
 * `Result<void, AppError>`（调用方照常 `if (!r.ok) throw r.error`）。
 */
export async function upsertAgentDefinition(
    rt: { agentService: AgentService },
    agentId: string,
    definition: AgentDefinition,
): Promise<Result<void, AppError>> {
    const agent = new Agent(agentId, "global", null, null, "", Result.ok(definition));
    const existing = await rt.agentService.queryByParams({ layer: "global", id: agentId });
    if (!existing.ok) {
        // queryByParams 错误分支是 Result<Agent[], AppError>，与本夹具对外的
        // Result<void, AppError> 不同款；剥出 error 重建 Err，保持调用方 `if (!r.ok)` 契约。
        return Result.err(existing.error);
    }
    if (existing.value.length > 0) {
        return rt.agentService.updateByParams({ layer: "global", id: agentId }, agent);
    }
    return rt.agentService.insert(agent);
}