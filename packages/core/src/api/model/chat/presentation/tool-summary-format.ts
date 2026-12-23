/**
 * 工具调用入参摘要（**三端唯一单源**）。
 *
 * @module domain/component/chat/presentation/tool-summary
 *
 * 历史背景：本函数此前在三个地方各有一份副本（desktop renderer / mobile WebView /
 * mobile RN），三份各带不同的特判分支——同一条 `skill` 调用在 desktop 显示
 * `read global:my-skill`、在 mobile 两面显示裸 JSON；同一条 `task` 调用反过来。
 * 现已收敛到本文件，三处改为引用 core 公共面导出（`@novel-master/core/chat`）。
 *
 * ⚠️ **公共尾巴的取值语义定死为 `??`（不是 `||`）**：`input.path ?? input.dir ?? input.from`
 * 只在 `null`/`undefined` 时回落，空串算「明确给出的值」直接返回空串。
 * WebView 旧副本用的是 `||`（空串会回落 `dir`），那是历史偶然；单源取 `??`，
 * 差异由 `test/chat/tool-summary.test.ts` 的「空串 path 回落语义」用例钉住。
 */

import { Text } from "@/api/common/util/text.js";
import { Guards } from "@/api/common/util/guards.js";
import type { SkillToolRef } from "@/api/model/chat/skill-tool-ref.js";
import type { ToolResultBlock } from "@/api/model/message/content-block.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref-resolver.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";

// nm-style: keep-tmp-rule — 公开展示视图类型与 ToolSummary / ToolInput 同文件出口，文件名由既有 presentation/tool-summary-format 约定固定，不为接口改名。
/** tool_result 块经 {@link ToolSummary.resultView} 算出的展示字段。 */
export interface ToolResultView {
    readonly ok: boolean;
    readonly summary: string | undefined;
    readonly text: string;
    readonly subagentSessionId?: string;
    readonly skillRef?: SkillToolRef;
}

/** 摘要入参（取三份旧签名的并集：WebView 侧允许 null/undefined）。 */
export type ToolInput = Record<string, unknown> | null | undefined;

/**
 * 工具摘要操作族（三端单源）。
 */
export const ToolSummary = {
    /**
   * 生成工具调用入参的一行摘要。
   *
   * 分支顺序：`!input` → `""`；`skill` → skill 摘要；`task` → `@agent · desc`；
   * `fs` → `action path`（mv/cp 带 `from → to`）；`agent` → `action name`；
   * `curl` → `METHOD url`；`website` → `site`（params 带搜索词时 `site · query`）；
   * 其余走公共尾巴（path/dir/from → 120 字符截断的 JSON → 键名列表）。
   *
   * @param name 工具名
   * @param input 工具入参原始对象（可为 null/undefined）
   */
    summarizeInput(name: string, input: ToolInput): string {
        if (!input) {
            return "";
        }
        // skill 摘要：`action domain:name`；缺省域时只展示 action + name。
        if (name === "skill") {
            const action = typeof input.action === "string" ? input.action : "";
            const skillName = typeof input.name === "string" ? input.name : "";
            const domain = input.domain === "global" || input.domain === "project" ? input.domain : undefined;
            return domain != null ? `${action} ${domain}:${skillName}` : `${action} ${skillName}`.trim();
        }
        // task 摘要：`@agent · description`，比裸 JSON 可读。
        if (name === "task") {
            const desc = typeof input.description === "string" ? input.description.trim() : "";
            const agent = typeof input.subagentName === "string" ? input.subagentName : "";
            const parts: string[] = [];
            if (agent) parts.push(`@${agent}`);
            if (desc) parts.push(desc);
            return parts.join(" · ");
        }
        // fs 摘要：`action path`（mv/cp 为 `action from → to`）。卡片工具名只写「fs」，
        // 不带子命令时用户看不出这次是 ls 还是 mkdir；ls 省略 path = 列根目录，显示
        // `ls /`。空串 path 按省略处理（fs 无「明确空值」语义，与公共尾巴的 `??` 定死
        // 语义无关）。缺参（如 cp 少 to）展示已有部分，不全则回落公共尾巴。
        if (name === "fs") {
            const action = typeof input.action === "string" ? input.action.trim() : "";
            const from = input.from;
            const to = input.to;
            if (action === "mv" || action === "cp") {
                const fromText = typeof from === "string" ? from : "";
                const toText = typeof to === "string" ? to : "";
                if (fromText !== "" && toText !== "") {
                    return `${action} ${fromText} → ${toText}`;
                }
                if (fromText !== "" || toText !== "") {
                    return `${action} ${fromText || toText}`;
                }
            }
            const path = input.path;
            if (typeof path === "string" && path !== "") {
                return action !== "" ? `${action} ${path}` : path;
            }
            if (action === "ls") {
                return "ls /";
            }
            if (action !== "") {
                return action;
            }
            // action 与 path 全缺：回落公共尾巴（JSON 截断兜底）
        }
        // agent 摘要：`action name`（照 fs 的 action 前缀模式——卡片只写「agent」
        // 看不出在管理哪个智能体，且 definition 大对象会撑成 JSON 截断一坨）。
        // 名字取值 name > definition.name（create/update 的定义体必带 name 作
        // upsert key）> `id:agentId`；list 无目标显示裸 action。
        if (name === "agent") {
            const action = typeof input.action === "string" ? input.action.trim() : "";
            const definition = input.definition != null && typeof input.definition === "object" && !Array.isArray(input.definition) ? (input.definition as Record<string, unknown>) : undefined;
            const nameFromDefinition = typeof definition?.name === "string" ? definition.name : undefined;
            const agentName = typeof input.name === "string" && input.name !== "" ? input.name : nameFromDefinition;
            const idText = typeof input.agentId === "string" && input.agentId !== "" ? `id:${input.agentId}` : undefined;
            if (action !== "") {
                const target = agentName != null && agentName !== "" ? agentName : idText;
                return target != null && target !== "" ? `${action} ${target}` : action;
            }
            // action 缺失：回落公共尾巴（JSON 截断兜底）
        }
        // curl 摘要：`METHOD url`。卡片只写「curl」看不出这次请求打哪、方法是什么，
        // 而 headers/body/timeout 三个字段会让裸 JSON 撑成一坨带截断后缀的噪声
        // （这正是用户投诉的那张卡）。method 缺省按工具 schema 的默认值 GET 补齐；
        // url 缺失（非 string 或空串）不造假值，回落公共尾巴。
        if (name === "curl") {
            const url = typeof input.url === "string" ? input.url : "";
            if (url !== "") {
                const method = typeof input.method === "string" && input.method.trim() !== "" ? input.method.trim().toUpperCase() : "GET";
                return ToolSummary.clampSummary(`${method} ${url}`);
            }
            // url 缺失：回落公共尾巴（JSON 截断兜底）
        }
        // website 摘要：`site`（params 里带常见搜索词时补 ` · query`）。同 curl 的理由——
        // params 裸 JSON 无信息量。
        if (name === "website") {
            const site = typeof input.site === "string" ? input.site.trim() : "";
            if (site !== "") {
                const params: Record<string, unknown> = Guards.isRecord(input.params) ? input.params : {};
                const query = ["q", "query", "search_query"].map((key) => params[key]).find((value): value is string => typeof value === "string" && value.trim() !== "");
                return ToolSummary.clampSummary(query == null ? site : `${site} 路 ${query.trim()}`);
            }
            // site 缺失：回落公共尾巴（JSON 截断兜底）
        }
        const path = input.path ?? input.dir ?? input.from;
        if (typeof path === "string") {
            return path;
        }
        const keys = Object.keys(input);
        if (keys.length === 0) {
            return "";
        }
        try {
            return ToolSummary.clampSummary(JSON.stringify(input));
        } catch {
            return keys.join(", ");
        }
    },

    /**
   * 摘要长度收敛：复用 `Text.truncate(raw, 117)`，总长上限 118。
   *
   * 公共尾巴的 JSON 兜底与 curl/website 分支共用；此前这里手写
   * `raw.slice(0, 117)`，与 common/text 的截断口径重复。
   */
    clampSummary(raw: string): string {
        return Text.truncate(raw, 117);
    },

    /**
     * tool_result 块 → 两端展示入口：成败、一行短话、给模型看的完整文本、
     * 子会话编号与技能跳转引用（按需才带）。
     *
     * 成败取 `result.ok`；`task` 成功但 `stopped === true`（用户停掉子代理）按失败展示，
     * 短话用 `failureReason`。给模型看的文本不受影响。
     */
    // nm-style: keep-public — 两端主进程经公开模型出口计算 tool_result 的展示字段，impl-desktop / impl-mobile 消费。
    resultView(block: ToolResultBlock): ToolResultView {
        const value: unknown = block.result.ok ? block.result.value : undefined;
        const record = Guards.isRecord(value) ? value : undefined;
        const stoppedTask = block.tool === "task" && block.result.ok && record?.stopped === true;
        let summary = ToolResultFormatter.summarize(block);
        if (stoppedTask) {
            summary = typeof record?.failureReason === "string" ? record.failureReason : undefined;
        }
        const subagentSessionId = block.tool === "task" && typeof record?.subagentSessionId === "string" ? record.subagentSessionId : undefined;
        const skillRef = SkillToolRefResolver.fromBlock(block);
        return {
            ok: block.result.ok && !stoppedTask,
            summary,
            text: ToolResultFormatter.forLlm(block),
            ...(subagentSessionId != null ? { subagentSessionId } : {}),
            ...(skillRef != null ? { skillRef } : {}),
        };
    },

    /**
   * 工具卡片一行摘要（**三端单源**）：失败摘要首行 → 入参摘要 → 结果正文首段 → 空串。
   *
   * 失败摘要只取首行（多行诊断全文见工具详情）；两处截断口径
   * 一致（> 120 字符取前 117 + `…`）。此前 RN `components/chat/message-blocks.ts`
   * 与 WebView `runtime/render/tool-logic.ts` 各持一份逐字相同的副本，现只此一份。
   */
    callSummary(tool: ToolCallSummarySource): string {
        if (tool.status === "error" && tool.summary) {
            const firstLine = String(tool.summary).split("\n")[0]?.trim() ?? "";
            return firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine;
        }
        const fromInput = ToolSummary.summarizeInput(tool.name || "", tool.input || {});
        if (fromInput) return fromInput;
        if (tool.resultContent) {
            const text = String(tool.resultContent).trim();
            return text.length > 120 ? `${text.slice(0, 117)}…` : text;
        }
        return "";
    },
} as const;

/** 工具卡片摘要入参（RN `ToolCallView` 与 WebView `ToolCallRow` 的结构并集）。 */
export interface ToolCallSummarySource {
        readonly name?: string | null;
        readonly input?: Record<string, unknown> | null;
        readonly status?: string;
        readonly summary?: string | null;
        readonly resultContent?: unknown;
}
