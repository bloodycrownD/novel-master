/**
 * 测试夹具：造一个空白全局 agent 并落盘。
 *
 * 后端版 `AgentRegistry.createBlank` 已随「新建空白智能体改为前端草稿」移除
 * （提交 b0534c12b：起名去重 + 默认模板 + 落盘那套契约改由两端本地构造、保存才 insert）。
 * 测试里仍需要一个「已存在的 agent」做前置，本夹具在测试侧复刻同款行为：
 * 生成 id + 起名去重 + `AgentDefault` 模板 + 经 `AgentRegistry.insert` 落盘。
 */
import { AgentDefault } from "@novel-master/core/model/agent";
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
            version: 0,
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