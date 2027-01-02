/**
 * 内置工具的运行时上下文：每回合的运行信息按「关心的事」分组（{@link ToolRunScope}），
 * 各工具再用泛型挂上自己独有的一片。静态服务（vfs、各 manager）不进上下文——工具是
 * 登记表托管的 manager，运行时自己从登记表取；这里只留每回合都不一样的东西。
 * 描述要读的名单（生效技能 / 站点 / 可派生代理）不在这里，归 ToolDescriptionInput。
 *
 * @module domain/model/tool/tool-context
 */

import type { Session } from "@/api/model/session/session.js";


/**
 * 每回合的运行信息：所有工具共用。
 * - `session`：本 run 落在哪个项目 / 会话（子代理时 projectId 是父工作区归属、sessionId 是子会话）。
 * 工具准入名单不在这里：持有名单的是 AgentTurnManager，它在派发前校验。
 */
export interface ToolRunScope {
    readonly session: Session;
}

/** task 工具的运行期数据：主运行的装配点给、经组装点递给组装点；子运行手里没有 task，不需要它。仓储与派生入口工具自己从容器取。 */
export interface TaskRunContext {
    /** 父运行已解析的已保存模型 id：子 pin 优先，没有才回落到它，再没有就报错（不回落到工作区当前模型）。 */
    readonly savedModelId: string;
}

/** `task` 工具独有的子代理上下文：运行期数据 + 直接父会话；主运行装配点注入（子 agent 时 task 已被名单禁掉）。 */
export type BuiltinToolSubagentContext = TaskRunContext & {
    /** 直接父会话 id：主装配点填 `session.id`；建子会话与续用归属校验都用它。 */
    readonly parentSessionId: string;
};

/** `skill` 工具读取的技能闭包；主运行的装配点注入。 */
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
