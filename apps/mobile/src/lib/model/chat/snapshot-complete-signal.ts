/** 快照完成信号盒：webview 侧 notify，回滚链侧 consumeNext。 */
export interface SnapshotCompleteSignal {
    /** 快照全部片 post 且 deferred actions 排空后调用（组件侧）。 */
    notify(): void;
    /**
   * 等待下一次快照完成信号。
   *
   * @returns 'signaled'（等到了信号）或 'timeout'（超时兜底）。
   */
    consumeNext(timeoutMs: number): Promise<'signaled' | 'timeout'>;
}
