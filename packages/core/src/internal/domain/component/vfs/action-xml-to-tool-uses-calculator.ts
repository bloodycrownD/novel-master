/**
 * 从 `<action name="…">` JSON 推导 tool 名与 input。
 *
 * XML 结构解析统一在 `user-vfs-action-xml.ts`；本模块只做领域映射。
 *
 * @module domain/component/vfs/action-xml-to-tool-uses-calculator
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { UserVfsActionXmlCodec } from "./user-vfs-action-xml.codec.js";

export interface DerivedToolUseInput {
    readonly name: string;
    readonly input: Record<string, unknown>;
}

export const ActionXmlToolUsesCalculator = {
    /**
     * 解析 action XML 字符串，按序返回推导的 tool 名与 input（不含 id）。
     *
     * nm-style: keep-public — action XML 方言 → tool_use 的映射表（write/edit/mkdir/delete/rename·move 五种 action 的 input 形状与 recursive 双形态收窄）是检查点恢复链的 wire 契约；唯一生产调用方 user-vfs-turn-view 是渲染侧消费，9 处测试逐 action 钉映射。
     */
    toToolUses: (actionXml: string): DerivedToolUseInput[] => {
        const results: DerivedToolUseInput[] = [];
        for (const action of UserVfsActionXmlCodec.parseFromText(actionXml)) {
            const params = action.params;
            switch (action.name) {
                case "write":
                    results.push({ name: "write", input: { path: Coerce.string(params.path), content: Coerce.string(params.content) } });
                    break;
                case "edit":
                    results.push({ name: "edit", input: { path: Coerce.string(params.path), oldString: Coerce.string(params.oldString), newString: Coerce.string(params.newString) } });
                    break;
                case "mkdir":
                    results.push({ name: "fs", input: { action: "mkdir", path: Coerce.string(params.path) } });
                    break;
                case "delete":
                    results.push({ name: "fs", input: { action: "rm", path: Coerce.string(params.path), recursive: params.recursive === true || params.recursive === "true" } });
                    break;
                case "rename":
                case "move": {
                    if (action.name === "move" && Array.isArray(params.paths)) {
                        const paths = params.paths.map((path) => Coerce.string(path)).filter((path) => path !== "");
                        results.push({ name: "fs", input: { action: "mv", paths, to: Coerce.string(params.to) } });
                        break;
                    }
                    results.push({ name: "fs", input: { action: "mv", from: Coerce.string(params.from), to: Coerce.string(params.to) } });
                    break;
                }
            }
        }
        return results;
    },
} as const;
