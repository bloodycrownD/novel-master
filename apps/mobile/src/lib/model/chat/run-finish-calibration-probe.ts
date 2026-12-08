export interface RunFinishCalibrationProbe {
    /** 触发一次校准（轮询周期到 / 前台回焦等外部触发点共用）。 */
    calibrate(): void;
    /**
   * 启停轮询（幂等）：存在待校准会话时开启、全部收尾后关闭——空闲期
   * 不留常驻 interval（测试/析构场景零残留）。手动 calibrate() 不受
   * 轮询开关影响。
   */
    setPollingEnabled(enabled: boolean): void;
    /** 全量清理：停轮询、清掉全部未决的复询定时器（之后不再触发 onRunLost）。 */
    dispose(): void;
}
