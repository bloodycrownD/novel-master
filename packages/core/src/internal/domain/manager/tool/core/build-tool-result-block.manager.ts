/**
 * 工具结果块拼装（ToolResultBlock）：把一次工具调用结果转成持久化的
 * `tool_result` 块——成功时格式化模型文本、生成界面摘要并透传 meta，失败时
 * 生成 `Error:` 文案与摘要。
 */

import { Guards } from "@/api/common/util/guards.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Number } from "@/api/common/util/number.js";
import { AppErrorOps } from "@/api/common/errors/app-error.js";
import type { ToolResultBlock as ChatToolResultBlock } from "@/api/model/chat/content-block.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref-resolver.js";
import { ToolOutput } from "./format-tool-output.manager.js";
import type { ParallelToolOutcome } from "./tool-runner.manager.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../../model/tool/tool-output-limits.js";

// nm-style: keep-public — `packages/core/src/index.ts` 公开类型（barrel 在本片之外），且是 build 的入参契约。
export interface BuildToolResultBlockMeta {
    readonly toolName?: string;
    /** `task` 工具输出中的 `subagentSessionId`，透传到 `ToolResultBlock.meta.subagentSessionId`。 */
    readonly subagentSessionId?: string;
    /** `skill` project 域解析上下文（当前会话 projectId）；read 缺省域命中生效副本时补进 `meta.skillRef`。 */
    readonly skillProjectId?: string;
}

export const ToolResultBlock = {
    /** UI / legacy: explicit `ok` wins; otherwise infer from `Error:` prefix only. */
    resolveOk(block: ChatToolResultBlock): boolean {
        return typeof block.ok === "boolean" ? block.ok : !block.content.trimStart().startsWith("Error:");
    },

    // nm-style: keep-local — summary 与 format-tool-output 抬头同词（响应文本 / 已落盘 / N 条结果），且整段必须整体先于泛化 matches/paths 兜底求值；这条跨工具一致口径是单点契约，拆进 assembler 会与持久化装配混层。
    summarizeToolSuccess(toolName: string | undefined, output: unknown): string | undefined {
        if (!Guards.isRecord(output)) {
            return undefined;
        }
        const name = toolName ?? "";

        if (name === "read") {
            const returned = output.returnedLines;
            const total = output.totalLines;
            if (typeof returned === "number" && typeof total === "number") {
                return output.truncated === true ? `truncated · ${returned}/${total} lines` : `${returned} lines`;
            }
        }

        if (name === "edit") {
            const replacements = output.replacements;
            if (typeof replacements === "number") {
                return replacements === 1 ? "ok" : `${replacements} replacements`;
            }
        }

        if (name === "write" || output.ok === true) {
            if (typeof output.version === "number" || output.ok === true) {
                return "ok";
            }
        }

        if (name === "fs" && Array.isArray(output.entries)) {
            const count = output.entries.length;
            const total = typeof output.total === "number" ? output.total : count;
            return output.truncated === true ? `${count}/${total} entries` : `${count} entries`;
        }

        // skill：按输出 action 分发（load 域+文件数 / read 行数 / write 域+路径 / edit 替换数 / list 条数），先于下方泛化 matches/paths 分支。
        if (name === "skill" && typeof output.action === "string") {
            if (output.action === "load") {
                const parts: string[] = [];
                if (typeof output.domain === "string" && typeof output.name === "string") {
                    parts.push(`${output.domain}:${output.name}`);
                }
                if (output.alreadyReferenced === true) {
                    parts.push("已在提示词中");
                } else if (Array.isArray(output.files)) {
                    parts.push(`${output.files.length} files`);
                }
                if (parts.length > 0) {
                    return parts.join(" · ");
                }
            }
            if (output.action === "read") {
                const returned = output.returnedLines;
                const total = output.totalLines;
                if (typeof returned === "number" && typeof total === "number") {
                    return output.truncated === true ? `truncated · ${returned}/${total} lines` : `${returned} lines`;
                }
            }
            if ((output.action === "write" || output.action === "edit") && typeof output.domain === "string" && typeof output.name === "string" && typeof output.path === "string") {
                const target = `${output.domain}:${output.name}/${output.path}`;
                if (output.action === "edit" && typeof output.replacements === "number") {
                    return output.replacements === 1 ? target : `${output.replacements} replacements · ${target}`;
                }
                return target;
            }
            if (output.action === "list" && Array.isArray(output.entries)) {
                return `${output.entries.length} skills`;
            }
        }

        // agent：按输出 action 分发（list 条数 / get 定义名 / create+update 保存名），同样先于下方泛化分支。
        if (name === "agent" && typeof output.action === "string") {
            if (output.action === "list" && Array.isArray(output.entries)) {
                const count = output.entries.length;
                const total = typeof output.total === "number" ? output.total : count;
                return output.truncated === true ? `${count}/${total} agents` : `${count} agents`;
            }
            if (output.action === "get") {
                const def = output.definition;
                if (Guards.isRecord(def) && typeof def.name === "string") {
                    return def.name;
                }
            }
            if ((output.action === "create" || output.action === "update") && typeof output.name === "string") {
                return `已保存 ${output.name}`;
            }
        }

        // search：引擎 · N 条结果；模板引擎透传形态 results 为 JSON 文本 → 「引擎 · 响应文本」；落盘形态显示路径。
        if (name === "search") {
            if (typeof output.engine === "string" && Array.isArray(output.results)) {
                return `${output.engine} · ${output.results.length} 条结果`;
            }
            if (typeof output.engine === "string" && typeof output.results === "string") {
                return `${output.engine} · 响应文本`;
            }
            if (typeof output.savedPath === "string") {
                return `已落盘 ${output.savedPath}`;
            }
        }

        // curl：状态 · 原始体积；截断时保留量/原始量；落盘形态优先显示已落盘路径。
        if (name === "curl") {
            if (typeof output.savedPath === "string") {
                return `已落盘 ${output.savedPath}`;
            }
            const status = output.status;
            const originalBytes = output.originalBytes;
            if (typeof status === "number" && typeof originalBytes === "number") {
                if (output.truncated === true) {
                    const bodyBytes = typeof output.body === "string" ? Encoding.utf8ByteLength(output.body) : undefined;
                    // 正常截断路径 body 含标注行会略超预算，展示上按预算值口径。
                    const kept = bodyBytes != null && bodyBytes < TOOL_OUTPUT_MAX_BYTES ? bodyBytes : TOOL_OUTPUT_MAX_BYTES;
                    return `truncated · ${Number.formatBytes(kept)}/${Number.formatBytes(originalBytes)}`;
                }
                return `${status} · ${Number.formatBytes(originalBytes)}`;
            }
        }

        const matchItems = output.matches ?? output.paths;
        if (Array.isArray(matchItems) && typeof output.total === "number") {
            const n = matchItems.length;
            const label = name === "glob" ? "paths" : "matches";
            return output.truncated === true ? `${n}/${output.total} ${label}` : `${n} ${label}`;
        }

        return undefined;
    },

    /** Maps one parallel tool outcome to a block ready for session persistence. */
    // nm-style: keep-public — `index.ts` 公开导出（barrel 与 29 处测试在本片之外），生产侧唯一装配点 agent-runner 依赖其持久化契约。
    build(toolUseId: string, outcome: ParallelToolOutcome, meta?: BuildToolResultBlockMeta): ChatToolResultBlock {
        if (outcome.ok) {
            const content = ToolOutput.formatForLlm(outcome.output);
            const summary = ToolResultBlock.summarizeToolSuccess(meta?.toolName, outcome.output);
            // task 工具输出对象形如 { text, subagentSessionId }：透传 subagentSessionId 到 meta。
            const subagentOutput = outcome.output;
            const outputSubagentSessionId = Guards.isRecord(subagentOutput) && typeof subagentOutput.subagentSessionId === "string" ? subagentOutput.subagentSessionId : undefined;
            const subagentSessionId = outputSubagentSessionId ?? (typeof meta?.subagentSessionId === "string" && meta.subagentSessionId.length > 0 ? meta.subagentSessionId : undefined);
            // skill 成功输出携带实际 domain/name（read 缺省域命中生效副本也在这里）：自动检测透传到 meta.skillRef。
            const skillToolName = meta?.toolName;
            const skillRef = skillToolName == null ? undefined : SkillToolRefResolver.fromOutput(skillToolName, outcome.output, meta?.skillProjectId);

            // 子 agent 被用户中断：outcome.ok=true 但 output.stopped=true，tool-result 标 ok=false，meta 带 failureReason。
            if (Guards.isRecord(subagentOutput) && subagentOutput.stopped === true) {
                const rawReason = (outcome.output as { failureReason?: unknown }).failureReason;
                const failureReason = typeof rawReason === "string" ? rawReason : undefined;
                let stoppedMeta: { subagentSessionId?: string; failureReason?: string } | undefined;
                if (subagentSessionId != null) {
                    stoppedMeta = failureReason != null ? { subagentSessionId, failureReason } : { subagentSessionId };
                } else if (failureReason != null) {
                    stoppedMeta = { failureReason };
                }
                return {
                    type: "tool_result",
                    toolUseId,
                    ok: false,
                    content,
                    ...(stoppedMeta != null ? { meta: stoppedMeta } : {}),
                };
            }

            return {
                type: "tool_result",
                toolUseId,
                ok: true,
                content,
                ...(summary != null ? { summary } : {}),
                ...(subagentSessionId != null || skillRef != null
                    ? {
                            meta: {
                                ...(subagentSessionId != null ? { subagentSessionId } : {}),
                                ...(skillRef != null ? { skillRef } : {}),
                            },
                        }
                    : {}),
            };
        }

        // 取消（TOOL_CANCELLED）是控制流信号不是错误：块仍标 ok=false，但不产出 summary。
        const cancelled = AppErrorOps.is(outcome.error, "TOOL_CANCELLED");
        const content = ToolOutput.formatErrorForLlm(outcome.error);
        const trimmed = content.trimStart();
        let summary: string | undefined;
        if (!cancelled && trimmed.startsWith("Error:")) {
            const msg = trimmed.slice("Error:".length).trimStart();
            summary = msg.length > 120 ? `${msg.slice(0, 117)}…` : msg;
        }
        return {
            type: "tool_result",
            toolUseId,
            ok: false,
            content,
            ...(summary != null ? { summary } : {}),
        };
    },
} as const;
