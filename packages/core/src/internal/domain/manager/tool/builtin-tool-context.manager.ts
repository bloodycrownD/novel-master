/**
 * 内置 Agent 工具共享上下文。
 *
 * 对 service 层服务接口（AgentRegistryService / MessageService / SessionService /
 * SkillService）的引用以就地窄切片声明（OverflowSinkContext 先例）：manager 不引
 * service 契约，装配点传入的完整实现按结构化类型兼容。
 *
 * @module domain/manager/tool/builtin-tool-context
 */

import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { Session } from "@/api/model/session/session.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { AgentVfsManager } from "@/internal/domain/manager/vfs/agent-vfs.manager.js";
import type { SessionKkvService } from "@/api/common/session-kkv.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import type { SkillFileContent, SkillListScope, SkillListItem } from "@/internal/domain/model/skills/skill-service-types.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { SetDirRuleInput, WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { AgentDefinitionEntry } from "@/internal/domain/repository/agent/port/agent-definition.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { ResolvedEngineConfig } from "@/internal/domain/component/tool/search/types.js";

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

/** 文件工具消费的 workplace 窄切片（WorkplaceManager 三成员；就地定义，tool 域不引 workplace 域——R3 账上无 manager:tool → manager:workplace 边）。 */
interface BuiltinToolWorkplaceSlice {
    setDirRule(rootPath: string, input: SetDirRuleInput): Promise<Result<void, AppError>>;
    getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>>;
    listDirRules(rootPath: string): Promise<Result<WorkplaceDirRule[], AppError>>;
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
    /**
   * task 工具入参的 prompt 正文：run 前写进子 session 作为第一条 user 消息，
   * 使子 agent 对话历史完整（UI 浏览可见、LLM 能看到任务描述）。
   */
    readonly prompt?: string;
    /**
   * task 工具入参 `fileAttachment` 全量物化出的附件（`attachmentsFromPaths`
   * 合规形态），随子 session 首条 user 消息落库——与主会话 `@path` 附件同链路
   * （`content:null` 落库、view-time hydrate）。
   *
   * 体积预算与降级由**子会话自己的 prepare 链**负责：派发侧不再自带预算软闸。
   */
    readonly attachments?: readonly MessageAttachment[];
}

/** `task` 工具读取的子代理装配闭包；仅 depth=0/1 注入（孙 agent 无 task 工具）。 */
export interface BuiltinToolSubagentContext {
    readonly agentRegistry: SubagentRegistrySlice;
    readonly messages: SubagentMessagesSlice;
    readonly sessions: SubagentSessionsSlice;
    /** 创建子 session（title 由调用方决定）；返回新 sessionId。 */
    /** 四期门⑦：子会话创建的已知失败沿 Result 回传给 task 工具闭包。 */
    readonly createChildSession: (title: string) => Promise<Result<string, AppError>>;
    /**
   * 直接父会话 id（**直接父**口径，spec D2）：主装配点填 `scope.sessionId`、
   * 子装配点填 `childSessionId`。`task` 的 `sessionId` 续用参数据此校验归属
   * ——目标子会话的 `parentSessionId` 必须等于本值（跨 project 的会话同样
   * 因父 id 不同而被拒）。
   */
    readonly parentSessionId: string;
    /**
   * 目标子会话当前是否有 in-flight run（软闸，给出可读引导文案）。
   *
   * 装配点绑 `runtime.abortRegistry?.has(id) ?? true`——**缺 registry 保守拒绝**，
   * 不放行续用（真正的并发硬互斥在 `runChildAgent` 内的 `tryRegister` claim）。
   */
    readonly isSessionRunActive: (sessionId: string) => boolean;
    /**
   * 派生 `AbortController`（监听父 signal 一次）并装配子 agent runner 跑完。
   *
   * 返回值 {@link AgentRunResult} 不带文本——`task` 工具跑完后自己
   * `messages.listBySession(childSessionId)` 取末条 assistant text。
   */
    /** 四期门⑦：子 run 的已知失败沿 Result 回传给 task 工具闭包（未知异常仍 reject）。 */
    readonly runChildAgent: (def: AgentDefinition, childSessionId: string, opts: RunChildAgentOptions) => Promise<Result<AgentRunResult, AppError>>;
    /** 解析子 agent 模型：子 pin → 父 savedModelId → 报错（不走 workspace fallback）。 */
    readonly resolveChildModelId: (def: AgentDefinition) => Result<ResolveChildModelIdResult, AppError>;
    /** 当前 agent 的递归深度：主 agent depth=0，子 depth=1，孙 depth=2。 */
    readonly depth: number;
    /** 父 agent run 的 abort signal；子 agent 内部派生自己的 controller 监听它。 */
    readonly parentSignal: AbortSignal;
    /**
   * 装配期预算好的候选子代理列表（name + 可选描述），
   * `task` 工具的 description lambda 从这里拼给 LLM 看的候选文案。
   * 已排除当前 agent 自身、且仅含 `mode !== "primary"` 的 agent，
   * 至少含内置 `general`，所以 task 描述始终有内容。
   */
    readonly callableAgents: readonly {
        readonly name: string;
        readonly description?: string;
    }[];
}

/**
 * `skill` 工具读取的技能闭包；装配点（runAgentTurn / runChildAgent）注入。
 *
 * 工具内部只经 `service` 调 SkillService，不直接持有 vfs；`projectId` 是
 * 解析上下文（D2：子代理按父会话 projectId 解析清单，与「子代理共享父
 * 工作区」语义一致）。
 */
export interface BuiltinToolSkillsContext {
    /** SkillService 实例（{@link SkillToolServiceSlice} 窄切片）。 */
    readonly service: SkillToolServiceSlice;
    /** 解析上下文：当前会话（子代理时为父会话）的 projectId。 */
    readonly projectId: string;
    /**
   * 装配期预算好的生效技能清单（name + 描述），`skill` 的
   * description lambda 从这里拼「可用技能」文案。每 run 预算一次，
   * 回合内技能启停不即时反映（与 task 工具一致，有意行为）。
   */
    readonly effective: readonly EffectiveSkill[];
    /**
   * 本请求提示词可见窗口内已 `$` 引用（skillAttach）的技能名集合
   * （seen 共享方向 A）：装配点建空集合，agent-runner 每步 prepare
   * 后回填；`load` 命中时返回短提示，避免同一技能全文注入两遍。
   * 可选字段：旧测试 ctx 可不传（load 视作未引用）。
   */
    readonly referencedNames?: Set<string>;
}

/**
 * `search` 工具读取的搜索闭包；装配点（runAgentTurn / runChildAgent）
 * 从 `runtime.searchConfigService`（SearchConfigStore 工厂装配）注入。
 *
 * 两个读取面：
 * - `resolveEngineChain`：引擎链解析与凭证明文读取全部发生在工具 run 内，
 *   装配期不预读 key 明文；
 * - `engineSnapshot`：装配期一次 `readConfig()` 预算的描述快照（照
 *   `skills.effective` 先例）——工具 description 是同步 lambda，逐引擎参数
 *   说明只能在此预算。口径与串行链同款：enabled ∩ 配置完整（key 存在性经
 *   secretStore.has），按 engineOrderV2 序，回合内改配置下回合生效。
 *
 * 未注入时（CLI 无 kkv、旧测试 mock）search 的 run 抛 ToolError（FAILED），
 * 工具对 LLM 仍可见；description 走中性「未装配搜索能力」文案（不承诺
 * 「返回配置指引」）。已注入但快照为空时 description 渲染链空配置指引
 *（软化为不承诺 run 返回——实际行为以 run 内链解析为准）。
 */
export interface BuiltinToolSearchContext {
    /**
   * 解析本次调用的串行引擎链（engineOrderV2 优先级序；显式 inputEngine
   * 时钉链首或沿序顺位回落；只含 enabled ∩ 配置完整的引擎；链空返回
   * 空数组，工具回落中性配置指引文案）。无效引擎名返回
   * `Result.err(TOOL_SEARCH_INVALID_ARGUMENT)`（工具侧解包进 ToolError 通道）。
   */
    readonly resolveEngineChain: (inputEngine?: string) => Promise<Result<ResolvedEngineConfig[], AppError>>;
    /**
   * 装配期描述快照：`id` / `name` / `paramHint`（paramHint 不限长，装配期
   * 原样透传——v3 起已废除「保存拒绝 + 装配期截断 500」双道限长）。空数组
   * = 当前没有可跑引擎。
   */
    readonly engineSnapshot: readonly {
        readonly id: string;
        readonly name: string;
        readonly paramHint: string;
    }[];
}

/** 注入到内置工具 `run()` 的运行时上下文。 */
export type BuiltinToolContext = {
    readonly vfs: VfsManager | AgentVfsManager;
    readonly projectId: string;
    readonly sessionId: string;
    /**
   * 可选：`write` 成功后 upsert `file_cache` `full:{path}`。
   * `edit` / delete / rename / move **不**读写此字段。
   */
    readonly sessionKkv?: SessionKkvService;
    /**
   * 可选：VFS 内允许访问的路径前缀白名单（智能体
   * 链路已接线）。
   *
   * @remarks
   * 语义是「全树绝对路径前缀」（spec §3.3，如 `/projects/{pid}/meta`），
   * 生成入口是 `AgentVfsManager.sessionAllowedPaths(projectId, sessionId)`。
   *
   * 两道闸（spec §3.3）：主闸是 `ctx.vfs` 上的 `AgentVfsManager`——越界
   * 读/写/删报 `VFS_FORBIDDEN`，list/glob/grep 结果先过滤再返回；本字段喂
   * `ToolPathPolicy` 第二道闸——`ToolRunner.call()` 在 schema 校验之后从
   * input 抽取 `path` / `from` / `to` 与 `options.cwd` / `options.pathPrefix`
   * （及 `fileAttachment` 数组），任一路径（normalize 消解 `..` 后）不在任一
   * 前缀下即拒（`TOOL_FORBIDDEN`）。
   *
   * `undefined` 表示不限制——用户界面编辑通道（`chat-service-factory.ts` 的
   * resolveToolCtx）**有意**保持不限制（用户通道不接范围包装）；智能体链路
   *（`run-agent-turn.ts` 主/子两处装配）已注入 `allowedPaths` 且 vfs 换装 `AgentVfsManager`。
   */
    readonly allowedPaths?: readonly string[];
    /**
   * 可选：本回合可用的工具名集合（名单筛选 + mcp 占位替换 + search 可用性
   * 的回合产物）。ToolRunner 按它做准入闸：在册但不在名单的名字与未注册
   * 同款报 TOOL_NOT_FOUND（与改前「按回合表查询」的模型可见错误一致）。
   * 未注入（用户 VFS 通道 / 探针 / 旧 mock）不设限，按整表准入。
   */
    readonly toolNames?: ReadonlySet<string>;
    /**
   * 可选：仅 `task` 工具读取。vfs-tools 完全不感知。
   *
   * 主 agent run 装配 depth=0；子 agent run 装配 depth=parent+1。
   * depth >= 2 时 `AgentTools.resolveNames` 已强制 deny `task`，
   * 故孙 agent 的 LLM 看不到 `task` 工具，不会尝试调用。
   */
    readonly subagent?: BuiltinToolSubagentContext;
    /**
   * 可选：仅 `skill` 工具读取。vfs-tools / task 完全不感知。
   *
   * 主 agent run 与子 agent run 两个装配点都会注入（D2）；未注入时
   * skill 的 run 抛 ToolError（FAILED）。是否对 LLM 可见由
   * `AgentTools.resolveNames` 的 tools.allow/deny 控制。
   */
    readonly skills?: BuiltinToolSkillsContext;
    /**
   * 可选：仅 `write`（新建文件时）/ `fs(mkdir)` 读取——新建路径时为各层
   * 祖先目录补默认目录规则（无 `workplace_dir_rule` 行的目录会被判
   * rule_off，新目录默认应启用规则）；编辑已有文件不补，不融存量状态。
   * 未注入时跳过，行为向后兼容。规则读写按 {@link workplaceRootPath} 上传
   * （workplace 服务不再绑定根）。
   */
    readonly workplace?: BuiltinToolWorkplaceSlice;
    /** 可选：与 {@link workplace} 成对注入的会话工作区根（listDirRules / setDirRule 的取数与根锁边界）。 */
    readonly workplaceRootPath?: string;
    /**
   * 可选：仅 `search` 工具读取。未注入时（CLI 无 kkv、旧测试 mock）
   * search 的 run 抛 ToolError（FAILED），工具对 LLM 仍可见，
   * description 走中性「未装配搜索能力」文案（不承诺「返回配置指引」）。
   *
   * 是否对 LLM 可用由 `AgentTools.resolveNames` 的 tools.allow/deny 控制
   * （search 不在任何摘除分支内，主/子/孙 agent 全深度可用，照 curl）。
   */
    readonly search?: BuiltinToolSearchContext;
    /**
   * 可选：仅 `curl` 工具读取。缺省回落 `globalThis.fetch`（双端一致）。
   *
   * 类型就地定义为 `typeof globalThis.fetch`，与 infra/llm-protocol 的
   * `FetchFn` 结构相同但不跨层 import（domain/tool 不依赖 infra）；
   * 测试经此注入 mock（先例：llm-sse-transport.test.ts 的 mock FetchFn）。
   */
    readonly fetchFn?: typeof globalThis.fetch;
    /**
   * 回合级取消信号：用户点停止 / 回合中断时 abort。
   *
   * 长耗时工具（search / curl）必须监听它把在途 fetch 一起 abort——否则
   * 「waiting」中的回合线程被网络请求占住，停止按钮点不动。
   * 未注入（旧装配点 / 测试 mock）时工具按不取消处理，向后兼容。
   */
    readonly signal?: AbortSignal;
};

/** @deprecated Use {@link BuiltinToolContext}. */
// nm-style: keep-public — `index.ts` 与 `vfs-tools.ts` 的公开别名（三端 barrel 已转出）；撤导出需同步改本片之外的 barrel，本轮只登记不删。
export type VfsToolContext = BuiltinToolContext;
