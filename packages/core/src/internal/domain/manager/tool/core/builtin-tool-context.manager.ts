/**
 * 内置工具共享上下文（BuiltinToolContext）：注入到内置工具 `run()` 的运行时依赖
 * ——vfs、会话/范围、回合工具名单、取消信号，以及 task / skill / website / curl
 * 各自的窄切片闭包（对 service 层的引用以就地窄切片声明，装配点传完整实现按结构兼容）。
 */

import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { Session } from "@/api/model/session/session.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import type { SkillFileContent, SkillListScope, SkillListItem } from "@/internal/domain/model/skills/skill-service-types.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { AgentDefinitionEntry } from "@/internal/domain/repository/agent/port/agent-definition.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";

/** task 工具消费的智能体清单窄切片（AgentRegistryService.list）。 */
interface SubagentRegistrySlice {
    list(projectId?: string): Promise<Result<readonly AgentDefinitionEntry[], AppError>>;
}

/** task 工具消费的消息读窄切片（MessageService 两读口）。 */
interface SubagentMessagesSlice {
    listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
    listBySessionTailOfRole(sessionId: string, options: { role: string; limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
}

/** task 工具消费的会话读窄切片（SessionService.get）。 */
interface SubagentSessionsSlice {
    get(id: string): Promise<Result<Session, AppError>>;
}

/** skill 工具消费的服务窄切片（SkillService 两读口）。 */
interface SkillToolServiceSlice {
    listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>>;
    readSkillFile(domain: SkillDomain | undefined, name: string, path?: string, projectId?: string): Promise<Result<SkillFileContent, AppError>>;
}

/** `runChildAgent` 透传给子 agent run 的解析后模型信息。 */
interface ResolveChildModelIdResult {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
}

/** `runChildAgent` 接收的运行选项。 */
export interface RunChildAgentOptions {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
    readonly signal: AbortSignal;
    readonly maxSteps?: number;
    /** task 工具入参的 prompt 正文：run 前写进子 session 作为第一条 user 消息（UI 可见、LLM 能看到任务描述）。 */
    readonly prompt?: string;
    /** task 工具入参 `fileAttachment` 物化出的附件，随子 session 首条 user 消息落库（与主会话 `@path` 附件同链路）。 */
    readonly attachments?: readonly MessageAttachment[];
}

/** `task` 工具读取的子代理装配闭包；仅 depth=0/1 注入（孙 agent 无 task 工具）。 */
export interface BuiltinToolSubagentContext {
    readonly agentRegistry: SubagentRegistrySlice;
    readonly messages: SubagentMessagesSlice;
    readonly sessions: SubagentSessionsSlice;
    /** 创建子 session（title 由调用方决定）；返回新 sessionId，已知失败沿 Result 回传。 */
    readonly createChildSession: (title: string) => Promise<Result<string, AppError>>;
    /** 直接父会话 id：主装配点填 `scope.sessionId`、子装配点填 `childSessionId`；task 的 sessionId 续用参数据此校验归属。 */
    readonly parentSessionId: string;
    /** 目标子会话当前是否有 in-flight run（软闸，给出可读引导文案）；缺 registry 时保守拒绝。 */
    readonly isSessionRunActive: (sessionId: string) => boolean;
    /** 派生 AbortController 并跑完子 agent；已知失败沿 Result 回传，返回值不含文本（task 自己取末条 assistant text）。 */
    readonly runChildAgent: (def: AgentDefinition, childSessionId: string, opts: RunChildAgentOptions) => Promise<Result<AgentRunResult, AppError>>;
    /** 解析子 agent 模型：子 pin → 父 savedModelId → 报错（不走 workspace fallback）。 */
    readonly resolveChildModelId: (def: AgentDefinition) => Result<ResolveChildModelIdResult, AppError>;
    /** 当前 agent 的递归深度：主 agent depth=0，子 depth=1，孙 depth=2。 */
    readonly depth: number;
    /** 父 agent run 的 abort signal；子 agent 内部派生自己的 controller 监听它。 */
    readonly parentSignal: AbortSignal;
    /** 装配期预算好的候选子代理列表（已排除当前 agent 自身、仅含非 primary 的 agent，至少含 general）。 */
    readonly callableAgents: readonly {
        readonly name: string;
        readonly description?: string;
    }[];
}

/** `skill` 工具读取的技能闭包；装配点（runAgentTurn / runChildAgent）注入。 */
export interface BuiltinToolSkillsContext {
    /** SkillService 实例（{@link SkillToolServiceSlice} 窄切片）。 */
    readonly service: SkillToolServiceSlice;
    /** 解析上下文：当前会话（子代理时为父会话）的 projectId。 */
    readonly projectId: string;
    /** 装配期预算好的生效技能清单；skill 的 description 从此拼「可用技能」文案，回合内技能启停不即时反映。 */
    readonly effective: readonly EffectiveSkill[];
    /** 本请求提示词可见窗口内已 `$` 引用的技能名集合；load 命中时返回短提示，避免同一技能全文注入两遍。 */
    readonly referencedNames?: Set<string>;
}

/** `website` 工具读取的网站闭包；装配点（runAgentTurn / runChildAgent）注入。 */
export interface BuiltinToolWebsiteContext {
    /** 按站点编号点查站点 DTO（含可运行判定）；不存在返回 null。 */
    readonly queryById: (id: string) => Promise<Result<WebsiteSiteDto | null, AppError>>;
    /** 发一次站点请求（DuckDuckGo 由管理器内置解析，其余走请求模板）。 */
    readonly run: (site: WebsiteSiteDto, params: Readonly<Record<string, unknown>>, signal?: AbortSignal) => InFlightRequest<string>;
    /** 装配期描述快照（id / displayName / paramHint）；空数组表示当前没有可运行站点。 */
    readonly siteSnapshot: readonly {
        readonly id: string;
        readonly displayName: string;
        readonly paramHint: string;
    }[];
}

/** 注入到内置工具 `run()` 的运行时上下文。 */
export type BuiltinToolContext = {
    readonly vfs: VfsManager;
    readonly projectId: string;
    readonly sessionId: string;
    /** 可选：`write` 成功后 upsert `file_cache` `full:{path}`；`edit` / delete / rename / move 不读写此字段。 */
    readonly sessionKkv?: SessionKkvService;
    /**
     * 可选：VFS 内允许访问的路径前缀白名单（全树绝对路径前缀，如 `/projects/{pid}/meta`）。
     * `ToolPathPolicy` 在 schema 校验之后从 input 抽取路径做第二道闸，越界报 `TOOL_FORBIDDEN`；
     * `undefined` 表示不限制（用户界面编辑通道有意如此，智能体链路已注入）。
     */
    readonly allowedPaths?: readonly string[];
    /** 可选：本回合可用的工具名集合；ToolRunner 按它做准入闸，在册但不在名单的名字报 TOOL_NOT_FOUND。 */
    readonly toolNames?: ReadonlySet<string>;
    /** 可选：仅 `task` 工具读取（主 agent depth=0，子 agent +1；depth >= 2 时名单筛选已 deny task）。 */
    readonly subagent?: BuiltinToolSubagentContext;
    /** 可选：仅 `skill` 工具读取；未注入时 skill 的 run 返回 FAILED 错误，是否对 LLM 可见由 tools.allow/deny 控制。 */
    readonly skills?: BuiltinToolSkillsContext;
    /** 可选：仅 `website` 工具读取，未注入时 run 返回 FAILED 错误、描述走中性「未装配网站能力」文案。 */
    readonly website?: BuiltinToolWebsiteContext;
    /** 可选：仅 `curl` 工具读取；缺省回落 `globalThis.fetch`（类型就地定义，不跨层 import FetchFn）。 */
    readonly fetchFn?: typeof globalThis.fetch;
    /** 回合级取消信号：用户点停止 / 回合中断时 abort；长耗时工具须监听它并 abort 在途请求。 */
    readonly signal?: AbortSignal;
};

/** @deprecated Use {@link BuiltinToolContext}. */
// nm-style: keep-public — `index.ts` 与 `vfs-tools.ts` 的公开别名（三端 barrel 已转出）；撤导出需同步改本片之外的 barrel，本轮只登记不删。
export type VfsToolContext = BuiltinToolContext;
