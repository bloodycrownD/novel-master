/** 注入依赖：`encode` 由宿主绑定（真 tiktoken 或测试假实现）。 */
export interface IncrementalTokenCounterDeps {
    /** 把一段文本编码为 token 数；抛错表示这段文本不可编码（调用方吞掉）。 */
    readonly encode: (text: string) => number;
    /** 尾窗字符数（尾窗每次读值重算），默认可由常量 {@link DEFAULT_TAIL_CHARS} 取。 */
    readonly tailChars?: number;
    /** 固化切点回看 / 边界搜索上限（字符），缺省 {@link DEFAULT_LOOKBACK_CHARS}。 */
    readonly lookbackChars?: number;
    /** 固化步长（字符），缺省 {@link DEFAULT_COMMIT_STEP_CHARS}。 */
    readonly commitStepChars?: number;
}

/** 尾窗增量计数器的读口：`push` 追加、`tokens` 读值、`reset` 归零。 */
export interface IncrementalTokenCounter {
    /** 追加一段增量（不做全量重算；超长增量内部按固定步长批量固化）。 */
    push(delta: string): void;
    /** 当前估算 token 数（已固化前缀 + 尾窗重算；失败时保持上一次成功值）。 */
    readonly tokens: number;
    /**
   * 诊断量：**已按 1:1 兜底计入 `tokens` 的不可编码字符数**（只统计固化路径）。
   *
   * 语义收窄的原因：读值路径失败时尾窗没被消费、没丢字，把它计进来会让这一个
   * 字段同时表达「丢了字」与「暂时读不出」两件事，排查时无法区分。读值路径的
   * 失败只走一次性 `console.warn`。
   *
   * 跨 run 累计（`reset()` **不清零**）——它表达的是「这个计数器一生里吞掉过多少
   * 不可编码字符」，清零会让「切模型后又开始丢字」在日志里消失；随对象消亡即可。
   * 不进入任何投影 / 持久层。
   */
    readonly unencodableChars: number;
    /** 归零（新 run / 换会话）。 */
    reset(): void;
}
