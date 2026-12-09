/**
 * 会话流式单元的状态谓词（纯函数）：`isSettled` 原是 SessionStreamUnit 的
 * namespace 静态成员（impl/session-stream-unit.ts），随 service-composition
 * §5.2 搬来 lib/logic/chat——域出口不转出实现值（裁决 7），状态机无关的
 * 纯判定归纯函数区。消费方：ChatStreamMetricsBarLive 与
 * session-stream-unit-manager impl（manager 侧 8 处调用随其主人改引本文件）。
 *
 * @module lib/logic/chat/stream-unit-status
 */
import type {SessionStreamUnitSettledStatus, SessionStreamUnitStatus} from '@/lib/service/chat';

/** 会话流式单元状态判定（SessionStreamUnit 状态机的只读谓词面）。 */
export const StreamUnitStatus = {
    /** 状态是否为终态（settled 单元不阻塞同会话新 run，仅占 LRU 槽位）。 */
    // prettier-ignore
    isSettled: (status: SessionStreamUnitStatus): status is SessionStreamUnitSettledStatus => {
        return (
            status === 'interrupted' || status === 'finished' || status === 'failed'
        );
    },
} as const;
