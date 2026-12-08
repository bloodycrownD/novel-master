import type {SessionRunState} from '@novel-master/core/model/session-run-state';

/** 写通 coalescer 实例（三态语义见模块注释）。 */
export interface RunStateWritethrough {
    /** 全量快照暂存 + 节流调度（大载荷自动升到慢档）。 */
    append(state: SessionRunState): void;
    /** 立即写（同步发起；无待写数据 no-op；dispose 后 no-op）。 */
    flush(): void;
    /** 丢弃未写数据并停用（此后一切方法 no-op）。 */
    dispose(): void;
    /** 是否已停用（诊断/测试用）。 */
    isDisposed(): boolean;
    /** 是否有待写数据（诊断/测试用）。 */
    hasPending(): boolean;
}
