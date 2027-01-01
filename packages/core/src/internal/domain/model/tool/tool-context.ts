/**
 * 内置工具的运行时上下文：每回合的运行信息按「关心的事」分组（{@link ToolRunScope}），
 * 各工具再用泛型挂上自己独有的一片。静态服务（vfs、各 manager）不进上下文——工具是
 * 登记表托管的 manager，运行时自己从登记表取；这里只留每回合都不一样的东西。
 * 描述要读的名单（生效技能 / 站点 / 可派生代理）不在这里，归 ToolDescriptionInput。
 *
 * @module domain/model/tool/tool-context
 */

import type { Session } from "@/api/model/session/session.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** `runChildAgent` 递传给子 agent run 的解析后模型信息。 */
interface ResolveChildModelIdResult {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
}

/** `runChildAgent` 接收的运行选项。 */
export interface RunChildAgentOptions {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
    readonly maxSteps?: number;
    /** task 工具入参的 prompt 正文；run 前写进子 session 作为第一条 user 消息（UI 可见、LLM 能看到任务描述）。 */
    readonly prompt?: string;
    /** task 工具入参 `fileAttachment` 物化出的附件，随子 session 首条 user 消息落库（与主会话 `@path` 附件同链路）。 */
    readonly attachments?: readonly MessageAttachment[];
}

/**
 * 每回合的运行信息：所有工具共用。
 * - `session`：本 run 落在哪个项目 / 会话（子代理时 projectId 是父工作区归属、sessionId 是子会话）。
 * 工具准入名单不在这里：持有名单的是 agent-runner，它在派发前校验。
 */
export interface ToolRunScope {
    readonly session: Session;
}

/** task 工具的执行接线：由服务层（运行前奏）提供、经运行器递给组装点；子运行手里没有 task，不需要它。 */
export interface TaskRunWiring {
    /** 目标子会话当前是否有 in-flight run（软闸，给出可读引导文案）；abort 登记表是回合服务的私有状态，所以由装配点绑好。 */
    readonly isSessionRunActive: (sessionId: string) => boolean;
    /** 派生 AbortController 并跑完子 agent；已知失败沿 Result 回传，返回值不含正文（task 自己取末条 assistant text）。 */
    readonly runChildAgent: (def: AgentDefinition, agentId: string, childSessionId: string, opts: RunChildAgentOptions) => InFlightRequest<AgentRunResult>;
    /** 解析子 agent 模型：子 pin → 父 savedModelId → 报错（不走 workspace fallback）。 */
    readonly resolveChildModelId: (def: AgentDefinition) => Result<ResolveChildModelIdResult, AppError>;
    /** 当前 agent 的递归深度：主 agent depth=0，子 depth=1，孙 depth=2。 */
    readonly depth: number;
}

/** `task` 工具独有的子代理上下文：执行接线 + 直接父会话；主运行装配点注入（孙 agent 时 task 已被名单筛选 deny）。 */
export type BuiltinToolSubagentContext = TaskRunWiring & {
    /** 直接父会话 id：主装配点填 `session.id`；建子会话与续用归属校验都用它。 */
    readonly parentSessionId: string;
};

/** `skill` 工具读取的技能闭包；装配点（runAgentTurn / runChildAgent）注入。 */
export interface BuiltinToolSkillsContext {
    /** 本请求提示词可见窗口里已 `$` 引用的技能名集合；load 命中时返回短提示，避免同一技能全文注入两遍。 */
    readonly referencedNames?: Set<string>;
}

/**
 * 带路径的工具（文件工具 read / write / edit / fs / glob / grep，以及 task 的 `fileAttachment`）的上下文。
 * `allowedPaths` 是 VFS 内允许访问的路径前缀（全树绝对路径，如 `/projects/{pid}/meta`）；`undefined` 表示不限制
 * （用户界面编辑通道有意如此，智能体链路已注入）。范围由各工具入口自己校验，越界报 VFS_FORBIDDEN。
 */
export type VfsToolContext = ToolRunScope & { readonly allowedPaths?: readonly string[] };

/** `curl` 工具的上下文：可用 `fetchFn` 换掉网络入口，缺省回落 `globalThis.fetch`。 */
export type CurlToolContext = ToolRunScope & { readonly fetchFn?: typeof globalThis.fetch };

/** `skill` 工具的上下文。 */
export type SkillToolContext = ToolRunScope & { readonly skills: BuiltinToolSkillsContext };

/** `website` 工具的上下文：运行时只按站点 id 自己查配置，不需要额外装配。 */
export type WebsiteToolContext = ToolRunScope;

/** `task` 工具的上下文。 */
export type TaskToolContext = VfsToolContext & { readonly subagent: BuiltinToolSubagentContext };
