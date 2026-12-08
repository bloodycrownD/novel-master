/**
 * 从 tool 调用提取突变路径（与 ToolRunner 同源逻辑，不修改 ToolRunner）。
 *
 * @module domain/manager/tool/extract-mutating-paths
 */

import { FsCommandOps } from "./fs-command.manager.js";

/** 单次 tool 调用描述。 */
interface MutatingToolCall {
    readonly name: string;
    readonly input: unknown;
}

export const MutatingPaths = {
    /**
   * 提取突变 tool 调用涉及的路径；非突变 tool 返回 null。
   */
    extract: (call: MutatingToolCall): readonly string[] | null => {
        return FsCommandOps.classifyMutatingToolCall(call.name, call.input).paths;
    },

    /**
     * 合并一次 op 内所有突变路径（去重、保序）。
     * nm-style: keep-public — 唯一生产调用点是 api/service/chat/impl/user-vfs-turn.service.ts
     * （跨层消费），内联落点在 service 层文件；方法承载「多调用路径合并去重且保序」的
     * 路径集合不变量，不是薄转手。
     */
    collectFromCalls: (calls: readonly MutatingToolCall[]): readonly string[] => {
        const seen = new Set<string>();
        const paths: string[] = [];
        for (const call of calls) {
            const mutating = MutatingPaths.extract(call);
            if (mutating == null) {
                continue;
            }
            for (const path of mutating) {
                if (!seen.has(path)) {
                    seen.add(path);
                    paths.push(path);
                }
            }
        }
        return paths;
    },
} as const;
