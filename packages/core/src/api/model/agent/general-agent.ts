/**
 * 出厂通用 subagent 定义（general.yaml 的种子内容）与内置 general 的身份常量。
 *
 * general 已落成文件（变更点 31 / §3.4）：身份是文件名
 * {@link GENERAL_AGENT_ID}，本模块只承载身份与出厂内容——启动段缺失重种
 * （seed-general-agent）与迁移落盘（Step 11）用它编码。registry 侧的
 * general 规则（首位排序、不可删门）见 agent-registry.service.ts。
 *
 * @module domain/model/agent/general-agent
 */

import type { AgentDefinition } from "./agent-definition.js";

/**
 * 内置 general 的身份（= 文件名 `general.yaml` 去扩展名）。
 *
 * `listAgentIds` 固定把它排在首位（空值回落目标），registry.delete 只拒删
 * 解析成功（valid）的 general 文件——坏文件可经管理页删除，由启动重种兜回。
 */
export const GENERAL_AGENT_ID = "general";

/**
 * 出厂 `general` 定义：全部注册工具可用，禁止递归（递归基线）。
 *
 * `model` 不 pin，运行时跟随父 agent；`tools` 为 `undefined` 表示全部
 * 注册工具可用。内容不设防（有意行为，§3.4）：文件可被改写，改写结果即
 * 新的回落目标。
 */
export const DEFAULT_SUBAGENT_DEFINITION: AgentDefinition = {
    name: "general",
    description: "通用助手，可以读写文件、搜索内容，完成主代理委派的任务。",
    mode: "subagent",
    prompts: {
        system: "你是一个通用助手，可以读写文件、搜索内容，完成主代理委派的任务。",
        persist: [],
        dynamic: [],
        // 常驻工作区开启：子 agent 每轮注入 <workplace> 前缀（按父工作区规则评估、
        // 快照存子 session 自己的 KKV）。确记语沿用 DEFAULT_WORKPLACE_ASSISTANT_TEXT。
        workplace: "i have seen workplace",
    },
    tools: undefined,
};
