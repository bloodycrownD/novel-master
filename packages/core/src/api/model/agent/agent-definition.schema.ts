/**
 * {@link AgentDefinition} 的 JSON / YAML 载荷格式：wire 文档与域定义互转。
 * 只读认识的键，其余键（含已下线的字段）一律忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module api/model/agent/agent-definition.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import { AgentPromptLayoutWire } from "./agent-prompt-layout-wire.js";
import { AgentPromptLayoutNormalize } from "./normalize-agent-prompt-layout.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { DynamicPromptBlock, PersistTextPromptBlock } from "@/api/model/prompt/agent-prompt-layout.js";

/** wire 文本块；常驻区与动态区同形。 */
interface TextBlockDocument {
    readonly type: "text";
    readonly role: "user" | "assistant";
    readonly content: string;
}

/** 落盘与导入导出的 wire 文档。 */
interface AgentDefinitionDocument {
    readonly schemaVersion: 1;
    readonly name: string;
    readonly description?: string;
    readonly mode?: "primary" | "subagent" | "all";
    readonly prompts: {
        readonly system?: string;
        readonly persist: Record<string, TextBlockDocument>;
        readonly dynamic: Record<string, TextBlockDocument>;
        /** 纯开关：`true` = 开；`false` / 缺省 = 关。 */
        readonly workplace?: boolean;
        /** 关则不写；开为 trim 后非空的 string。 */
        readonly customAttach?: string;
    };
    readonly model?: string;
    readonly runtime?: { readonly maxSteps?: number };
    readonly tools?: { readonly allow?: string[]; readonly deny?: string[] };
}

/** 「块名 → 文本块」映射解码：块名非空，块是 `type: text` 的文本块。 */
function decodeBlockMap(raw: unknown, path: string): Result<Record<string, TextBlockDocument>, AppError> {
    if (Guards.isRecord(raw)) {
        const blocks: Record<string, TextBlockDocument> = {};
        for (const [name, block] of Object.entries(raw)) {
            const at = `${path}.${name}`;
            if (name.length === 0) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected non-empty block names`].filter(Boolean).join(": ")}));
            }
            if (!Guards.isRecord(block) || block.type !== "text") {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${at}.type: expected ${'"text"'}`}));
            }
            if (block.role !== "user" && block.role !== "assistant") {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${at}.role: expected ${'"user" | "assistant"'}`}));
            }
            if (typeof block.content !== "string") {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${at}.content: expected string`}));
            }
            blocks[name] = { type: "text", role: block.role, content: block.content };
        }
        return Result.ok(blocks);
    }
    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected object`].filter(Boolean).join(": ")}));
}

/** 工具名单（非空字符串数组）解码；缺省不落字段。 */
function decodeToolNames(raw: unknown, path: string): Result<string[] | undefined, AppError> {
    if (raw === undefined) {
        return Result.ok(undefined);
    }
    if (!Array.isArray(raw) || !raw.every(Guards.isNonEmptyString)) {
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected array of non-empty strings`].filter(Boolean).join(": ")}));
    }
    return Result.ok([...raw]);
}

export const agentDefinitionSchema = {
    /** wire 文档 → {@link AgentDefinition}；布局是否成立由调用方另做布局校验。 */
    decode(raw: unknown): Result<AgentDefinition, AppError> {
        // nm-style: keep-branch — 前置检查：其后是整个解码主体，倒挂没有意义，主体保持平铺。
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
        }
        // 已下线字段给出迁移提示；其余不认识的键直接忽略。
        if ("preferredModelId" in raw) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "preferredModelId is removed; use optional model: <savedModelId UUID>" }));
        }
        if (Guards.isRecord(raw.model)) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "legacy nested model block is not supported" }));
        }
        if (raw.schemaVersion !== 1) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `schemaVersion: expected 1`}));
        }
        if (!Guards.isNonEmptyString(raw.name)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `name: expected non-empty string`}));
        }
        if (raw.description !== undefined && typeof raw.description !== "string") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `description: expected string`}));
        }
        if (raw.mode !== undefined && raw.mode !== "primary" && raw.mode !== "subagent" && raw.mode !== "all") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `mode: expected ${'"primary" | "subagent" | "all"'}`}));
        }
        if (raw.model !== undefined && !Guards.isUuid(raw.model)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `model: expected UUID`}));
        }
        const prompts = raw.prompts;
        if (!Guards.isRecord(prompts)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `prompts: expected object`}));
        }
        if ("blocks" in prompts) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "prompts.blocks is removed; use prompts.system / persist / dynamic" }));
        }
        if ("regions" in prompts) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "prompts.regions is not supported; use prompts.system / persist / dynamic" }));
        }
        if ("chat" in prompts) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "prompts.chat is not supported; chat is a runtime slot only" }));
        }
        if (prompts.system !== undefined && typeof prompts.system !== "string") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `prompts.system: expected string`}));
        }
        if (prompts.workplace !== undefined && typeof prompts.workplace !== "boolean" && typeof prompts.workplace !== "string") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `prompts.workplace: expected boolean`}));
        }
        // 老版本这里写的是一句助手确认语：非空字符串算开，内容丢弃，只取「开 / 关」。
        const workplace = prompts.workplace === true || Guards.isNonEmptyString(prompts.workplace);
        // nm-style: keep-branch — 最后一条字段校验：其后是整个映射主体，倒挂没有意义，主体保持平铺。
        if (prompts.customAttach !== undefined && (typeof prompts.customAttach !== "string" || prompts.customAttach.trim().length === 0)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `prompts.customAttach: expected non-blank string`}));
        }
        let persistSource: unknown = {};
        if (Guards.isRecord(prompts.persist)) {
            persistSource = AgentPromptLayoutNormalize.stripLegacyWorktreeBlocksFromPersistMap(prompts.persist);
        } else if (prompts.persist !== undefined) {
            persistSource = prompts.persist;
        }
        const persist = decodeBlockMap(persistSource, "prompts.persist");
        if (!persist.ok) {
            return Result.err(persist.error);
        }
        const dynamic = decodeBlockMap(prompts.dynamic ?? {}, "prompts.dynamic");
        if (!dynamic.ok) {
            return Result.err(dynamic.error);
        }
        let runtime: AgentDefinition["runtime"];
        if (raw.runtime !== undefined) {
            if (!Guards.isRecord(raw.runtime)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `runtime: expected object`}));
            }
            const maxSteps = raw.runtime.maxSteps;
            if (maxSteps !== undefined && (typeof maxSteps !== "number" || !Number.isInteger(maxSteps) || maxSteps <= 0)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `runtime.maxSteps: expected positive integer`}));
            }
            if (maxSteps !== undefined) {
                runtime = { maxSteps };
            }
        }
        let tools: AgentDefinition["tools"];
        if (raw.tools !== undefined) {
            if (!Guards.isRecord(raw.tools)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `tools: expected object`}));
            }
            const allow = decodeToolNames(raw.tools.allow, "tools.allow");
            if (!allow.ok) {
                return Result.err(allow.error);
            }
            const deny = decodeToolNames(raw.tools.deny, "tools.deny");
            if (!deny.ok) {
                return Result.err(deny.error);
            }
            if (allow.value !== undefined || deny.value !== undefined) {
                tools = { ...(allow.value !== undefined ? { allow: allow.value } : {}), ...(deny.value !== undefined ? { deny: deny.value } : {}) };
            }
        }
        // 布局规则（块的角色、动态区块数等）不在这里判，由调用方做布局校验。system 原样透传（含空串）。
        const persistBlocks: PersistTextPromptBlock[] = Object.entries(persist.value).map(([name, block]) => ({ name, type: "text", role: block.role, content: block.content }));
        const dynamicBlocks: DynamicPromptBlock[] = Object.entries(dynamic.value).map(([name, block]) => ({ name, type: "text", role: block.role, content: block.content }));
        return Result.ok({
            name: raw.name,
            ...(typeof raw.description === "string" && raw.description.length > 0 ? { description: raw.description } : {}),
            ...(raw.mode !== undefined ? { mode: raw.mode } : {}),
            prompts: {
                ...(typeof prompts.system === "string" ? { system: prompts.system } : {}),
                ...(workplace ? { workplace: true } : {}),
                ...(typeof prompts.customAttach === "string" ? { customAttach: prompts.customAttach } : {}),
                persist: persistBlocks,
                dynamic: dynamicBlocks,
            },
            ...(typeof raw.model === "string" ? { model: raw.model } : {}),
            ...(runtime !== undefined ? { runtime } : {}),
            ...(tools !== undefined ? { tools } : {}),
        });
    },

    /** {@link AgentDefinition} → wire 文档；块名唯一性等布局规则由调用方在编码前另做布局校验。 */
    toWire(def: AgentDefinition): Result<AgentDefinitionDocument, AppError> {
        const persist: AgentDefinitionDocument["prompts"]["persist"] = {};
        for (const block of def.prompts.persist) {
            persist[block.name] = AgentPromptLayoutWire.persistBlock(block);
        }
        const dynamic: AgentDefinitionDocument["prompts"]["dynamic"] = {};
        for (const block of def.prompts.dynamic) {
            dynamic[block.name] = AgentPromptLayoutWire.dynamicBlock(block);
        }
        return Result.ok({
            schemaVersion: 1,
            name: def.name.trim(),
            ...(def.description != null && def.description.trim().length > 0 ? { description: def.description } : {}),
            ...(def.mode != null ? { mode: def.mode } : {}),
            prompts: {
                ...(def.prompts.system != null ? { system: def.prompts.system } : {}),
                ...(def.prompts.workplace === true ? { workplace: true } : {}),
                ...(typeof def.prompts.customAttach === "string" && def.prompts.customAttach.trim().length > 0 ? { customAttach: def.prompts.customAttach } : {}),
                persist,
                dynamic,
            },
            ...(def.model != null ? { model: def.model } : {}),
            ...(def.runtime != null ? { runtime: def.runtime } : {}),
            ...(def.tools != null
                ? {
                      tools: {
                          ...(def.tools.allow != null ? { allow: [...def.tools.allow] } : {}),
                          ...(def.tools.deny != null ? { deny: [...def.tools.deny] } : {}),
                      },
                  }
                : {}),
        });
    },
} as const;
