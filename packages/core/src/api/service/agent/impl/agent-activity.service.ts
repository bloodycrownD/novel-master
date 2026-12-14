/**
 * Agent 运行活动计数服务实现（对象装配方案「agentActivityService 换名转发删除，
 * 新类逐方法转调内部行」）：实例经登记表 agentActivity 行取，方法体逐方法转调
 * 内部行 agentActivityTracker（常驻行——进程内引用计数与订阅者集合跨 install
 * 换代保留，与原模块级单例 tracker 的进程级单例语义一致；maintenance 域守卫经
 * 同一内部行取同一实例，R11 服务不调服务不变）。
 *
 * @module api/service/agent/impl/agent-activity.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AgentActivityService as AgentActivityServicePort } from "../port/agent-parts.port.js";

/** Agent 运行活动计数服务：备份 / 云同步等操作须在 Agent 空闲时执行（端口契约见 agent-parts.port）。 */
export class AgentActivityService implements AgentActivityServicePort {
    private get tracker() { return CoreContainer.get("agentActivityTracker"); }

    /** 订阅运行状态变化；返回取消订阅函数。 */
    subscribe(listener: (active: boolean) => void): () => void {
        return this.tracker.subscribe(listener);
    }

    /** 运行开始：计数 +1，0→1 时通知订阅者。 */
    increment(): void {
        this.tracker.increment();
    }

    /** 运行结束：计数 -1（已归零时幂等忽略），1→0 时通知订阅者。 */
    decrement(): void {
        this.tracker.decrement();
    }

    /** 直接覆盖运行标记（迁移期兼容：true→1，false→0）；状态变化时通知。 */
    setActive(active: boolean): void {
        this.tracker.setActive(active);
    }

    /** 是否正在运行。 */
    isActive(): boolean {
        return this.tracker.isActive();
    }
}
