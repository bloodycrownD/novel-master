/**
 * Zod schemas for {@link AgentDefinition} JSON/YAML payloads.
 *
 * @module api/model/agent/agent-definition.schema
 */

import { z } from "zod";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { AgentPromptLayoutWire } from "./agent-prompt-layout-wire.js";
import { WORKPLACE_TRUE_COMPAT_ASSISTANT_TEXT } from "@/api/model/prompt/agent-prompt-layout.js";
import { AgentPromptLayoutNormalize } from "./normalize-agent-prompt-layout.js";
import { AgentDefinitionPreprocess } from "./agent-definition-preprocess.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { DynamicPromptBlock, PersistTextPromptBlock } from "@/api/model/prompt/agent-prompt-layout.js";

/**
 * 文本块 wire 值 schema：剥 lifecycle 键后 strict 解析。
 *
 * @remarks 常驻开关下线后 dynamic 一律 once 语义，persist 恒无该字段。存量定义
 * （`lifecycle:"once"` / `"always"` / 非法值）一律静默剥键照常 decode，不拒载、不迁移；
 * 与 raw-map 校验层（`validate-agent-prompt-layout`）同为 strip 语义，避免双入口分歧。
 * persist 与 dynamic 两区文本块形态一致（type/role/content），共用本常量。
 */
const textBlockStrictSchema = z.object({ type: z.literal("text"), role: z.enum(["user", "assistant"]), content: z.string() }).strict();

const textBlockValueSchema = z.preprocess(AgentDefinitionPreprocess.stripLifecycleFromTextBlock, textBlockStrictSchema);

const promptsWorkplaceSchema = z.union([z.boolean(), z.string().refine((s) => s.trim().length > 0, { message: "error.agent.invalid_schema.workplace_nonempty_string" })]).optional();
const promptsCustomAttachSchema = z.string().refine((s) => s.trim().length > 0, { message: "error.agent.invalid_schema.custom_attach_nonempty_string" }).optional();
const promptsSkillsPrefixSchema = z.string().refine((s) => s.trim().length > 0, { message: "error.agent.invalid_schema.skills_prefix_nonempty_string" }).optional();

const promptsObjectShape = {
    system: z.string().optional(),
    persist: z.record(z.string().min(1), textBlockValueSchema).default({}),
    dynamic: z.record(z.string().min(1), textBlockValueSchema).default({}),
    persistEnabled: z.boolean().default(false),
    dynamicEnabled: z.boolean().default(false),
    /** wire：关 omit；开为非空 string；兼容旧 `true`（空串 / 仅空白非法）。 */
    workplace: promptsWorkplaceSchema,
    /** wire：关 omit；开为 trim 后非空 string（新字段，无历史值，无需 boolean 兼容）。 */
    customAttach: promptsCustomAttachSchema,
    /** 技能能力总开关：wire 缺省 = 开；仅显式 false 表示关闭。 */
    skillsEnabled: z.boolean().optional(),
    /** 技能索引前缀语：wire 缺省/空 = 默认前缀；trim 后须非空。 */
    skillsPrefix: promptsSkillsPrefixSchema,
};

const promptsObjectSchema = z.object(promptsObjectShape).strict();

export const promptsDocumentSchema = z.preprocess((raw, ctx) => {
    const fail = (error: AppError): never => {
        // zod 回调签名由框架锁定，无法返 Result（五期门⑦同款）：removed-feature
        // 拦截的域 AppError 挂进 issue params 走**数据通道**出 zod 管道，decode()
        // 失败分支原样提取进 Err——key / detail 零漂移。
        ctx.addIssue({ code: "custom", message: error.message, params: { appError: error } });
        return z.NEVER;
    };
    // nm-style: keep-branch — 预处理防御：非对象入参原样交 zod 校验，主体保持平铺。
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
        return raw;
    }
    const record = raw as Record<string, unknown>;
    // prompts 区 removed-feature 拦截 + persist 旧 worktree 块剥离。
    if ("blocks" in record) {
        return fail(new AppError("AGENT_INVALID_SCHEMA", { detail: "prompts.blocks is removed; use prompts.system / persist / dynamic" }));
    }
    if ("regions" in record) {
        return fail(new AppError("AGENT_INVALID_SCHEMA", { detail: "prompts.regions is not supported; use prompts.system / persist / dynamic" }));
    }
    if ("chat" in record) {
        return fail(new AppError("AGENT_INVALID_SCHEMA", { detail: "prompts.chat is not supported; chat is a runtime slot only" }));
    }
    const persist = record.persist;
    if (persist == null || typeof persist !== "object" || Array.isArray(persist)) {
        return raw;
    }
    return { ...record, persist: AgentPromptLayoutNormalize.stripLegacyWorktreeBlocksFromPersistMap(persist as Record<string, unknown>) };
}, promptsObjectSchema);

const agentToolPolicyDocumentSchema = z.object({ allow: z.array(z.string().min(1)).optional(), deny: z.array(z.string().min(1)).optional() }).strict();

const agentRuntimeShape = {
    maxSteps: z.number().int().positive().optional(),
    doomLoopThreshold: z.number().int().positive().optional(),
    doomLoopCrossRoundWindow: z.number().int().positive().optional(),
};

const agentRuntimeSchema = z.object(agentRuntimeShape).strict().optional();

const agentDefinitionDocumentShape = {
    schemaVersion: z.literal(1),
    name: z.string().min(1),
    description: z.string().optional(),
    /** 暴露范围：缺省按 "all" 解释（消费侧 fallback）。 */
    mode: z.enum(["primary", "subagent", "all"]).optional(),
    prompts: promptsDocumentSchema,
    model: z.string().uuid().optional(),
    runtime: agentRuntimeSchema,
    tools: agentToolPolicyDocumentSchema.optional(),
};

/** Root agent definition wire document schema (strict — rejects legacy keys). */
export const agentDefinitionDocumentSchema = z.object(agentDefinitionDocumentShape).strict();

type AgentDefinitionDocument = z.infer<typeof agentDefinitionDocumentSchema>;

const agentDefinitionWireSchema = z.preprocess((raw, ctx) => {
    const fail = (error: AppError): never => {
        // 数据通道同款（见 promptsDocumentSchema）：preferredModelId / legacy nested
        // model 拦截的 AppError 原样进 decode() 的 Err。
        ctx.addIssue({ code: "custom", message: error.message, params: { appError: error } });
        return z.NEVER;
    };
    // nm-style: keep-branch — 预处理防御：非对象入参原样交 zod 校验，主体保持平铺。
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
        return raw;
    }
    const record = raw as Record<string, unknown>;
    // 根文档 wire 预处理：preferredModelId / legacy nested model 拦截。
    // nm-style: keep-branch — removed 字段命名拦截需提前短路，后续模型形状检查为主流程。
    if ("preferredModelId" in record) {
        return fail(new AppError("AGENT_INVALID_SCHEMA", { detail: "preferredModelId is removed; use optional model: <savedModelId UUID>" }));
    }
    const model = record.model;
    if (model != null && typeof model === "object" && !Array.isArray(model)) {
        return fail(new AppError("AGENT_INVALID_SCHEMA", { detail: "legacy nested model block is not supported" }));
    }
    // subagentCallable 已废弃且功能未发布，无旧数据需兼容：strict schema 直接拒绝。
    return raw;
}, agentDefinitionDocumentSchema);

/** Domain parser: wire document → {@link AgentDefinition}（toWire 由下面的 {@link agentDefinitionSchema} 挂载）。 */
const agentDefinitionBaseSchema = agentDefinitionWireSchema
    .transform((doc) => {
        // 裁决 I：布局校验上移消费侧（AgentYamlCodec / AgentDefinitionWire /
        // AgentDefinitionValidator / 迁移链 agent-materializer 在解析成功后显式调用
        // AgentPromptLayoutValidator），schema 不得向上引用零件层——这里只做纯结构
        // strip/parse 与 wire→域映射。映射规则与旧 validateFromMaps 的 Ok 分支逐字段
        // 一致（开关 `=== true` 缺省关、workplace boolean 兼容、skillsPrefix 透传——
        // trim 非空已由上方 strict schema 保证）；非法布局由消费侧显式校验拒绝，
        // 不会从 decode 出口逃逸。system 原样透传（含空串，禁在这里静默洗白）。
        const persist: PersistTextPromptBlock[] = [];
        for (const [name, block] of Object.entries(doc.prompts.persist)) {
            persist.push({ name, type: "text", role: block.role, content: block.content });
        }
        const dynamic: DynamicPromptBlock[] = [];
        for (const [name, block] of Object.entries(doc.prompts.dynamic)) {
            dynamic.push({ name, type: "text", role: block.role, content: block.content });
        }
        const workplaceWire = doc.prompts.workplace;
        // workplace 布尔兼容：`true` → 预置 assistant 文案（wire 布尔形态），
        // 字符串原样透传，`false`/缺省 → 不落字段。
        let workplaceMapped: { workplace?: string } = {};
        if (workplaceWire === true) {
            workplaceMapped = { workplace: WORKPLACE_TRUE_COMPAT_ASSISTANT_TEXT };
        } else if (workplaceWire != null && workplaceWire !== false) {
            workplaceMapped = { workplace: workplaceWire };
        }
        return {
            name: doc.name,
            ...(doc.description != null && doc.description.length > 0 ? { description: doc.description } : {}),
            ...(doc.mode != null ? { mode: doc.mode } : {}),
            prompts: {
                ...(doc.prompts.system != null ? { system: doc.prompts.system } : {}),
                ...(doc.prompts.persistEnabled === true ? { persistEnabled: true } : {}),
                ...(doc.prompts.dynamicEnabled === true ? { dynamicEnabled: true } : {}),
                ...workplaceMapped,
                ...(doc.prompts.customAttach != null ? { customAttach: doc.prompts.customAttach } : {}),
                ...(doc.prompts.skillsEnabled === false ? { skillsEnabled: false } : {}),
                ...(doc.prompts.skillsPrefix != null ? { skillsPrefix: doc.prompts.skillsPrefix } : {}),
                persist,
                dynamic,
            },
            model: doc.model,
            runtime: doc.runtime,
            ...(doc.tools != null ? { tools: doc.tools } : {}),
        };
    });

/** Domain parser + serializer（decode / encode 共用）。 */
export const agentDefinitionSchema = Object.assign(agentDefinitionBaseSchema, {
    toWire: (def: AgentDefinition): Result<AgentDefinitionDocument, AppError> => {
        // 裁决 I：布局校验（含 RT-04 块名唯一性门禁——wire 形态是「块名 → 块」的对象映射，
        // 同名块会被后写静默覆盖）不再内联在 schema，改由各调用点在 toWire 之前显式调用
        // AgentPromptLayoutValidator.validate：AgentDefinitionValidator.validate（写入门禁）与
        // AgentYamlCodec.encode（注册表持久化 / 导出）已各自补齐，错误 key / detail 不变。
        // 剩余调用点 project-agent-config.schema.toWire 为已下线功能（生产零消费），不留门禁。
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
                persistEnabled: def.prompts.persistEnabled ?? false,
                dynamicEnabled: def.prompts.dynamicEnabled ?? false,
                ...(typeof def.prompts.workplace === "string" && def.prompts.workplace.length > 0 ? { workplace: def.prompts.workplace } : {}),
                ...(typeof def.prompts.customAttach === "string" && def.prompts.customAttach.trim().length > 0 ? { customAttach: def.prompts.customAttach } : {}),
                ...(def.prompts.skillsEnabled === false ? { skillsEnabled: false } : {}),
                ...(typeof def.prompts.skillsPrefix === "string" && def.prompts.skillsPrefix.trim().length > 0 ? { skillsPrefix: def.prompts.skillsPrefix } : {}),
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
});
