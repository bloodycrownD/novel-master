/**
 * 聊天发送服务：三端发送入口的薄门面。
 *
 * 一轮运行的完整链路（用户消息落库、前奏、运行器调用、子代理派生、失败收口）住内部行 agentTurnManager，
 * 本类只把发送选项原样交给它，并转交在途登记表的查询与取消。运行状态、写通、水合均已收进回合管理器
 * 与会话仓储，本端口不再承担 R14 状态机转调。
 *
 * 契约：
 * - App `attachments` 入参仅 `source===attach` 生效；误传的 `user_ops` 预览一律丢弃；
 *   `@` 扫描仍由 Core 合并；禁止 composer status 原样当 payload。
 * - workplace 不走附件通道：每轮按条目规则直接评估，常驻前缀注入。
 *
 * @module api/service/agent/impl/run-agent-turn.service
 */

import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import type {InFlightRequest} from "@/api/common/cancel/in-flight-request.js";
import type {UserInput} from "@/api/model/agent/user-input.js";
import type {AgentTurnService} from "../port/agent-turn.port.js";
import {CoreContainer} from "@/api/registry/core-container.js";
import type {AgentTurnManager} from "@/internal/domain/manager/agent/agent-turn.manager.js";

// nm-style: keep-tmp-rule — 文件名 run-agent-turn 的 run 是动作词，导出是装配函数与类型，不为文件名另造假导出。
export class AgentTurnServiceImpl implements AgentTurnService {
    // —— 依赖取值属性 ——

    private get agentTurnManager(): AgentTurnManager { return CoreContainer.get("agentTurnManager"); }

    submitRun(sessionId: string, input: UserInput): InFlightRequest<AgentRunResult> {
        return this.agentTurnManager.submitRun(sessionId, input);
    }

    queryRun(sessionId: string): InFlightRequest<AgentRunResult> | null {
        return this.agentTurnManager.queryRun(sessionId);
    }

    cancelRun(sessionId: string): void {
        this.agentTurnManager.cancelRun(sessionId);
    }
}
