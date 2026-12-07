/**
 * 取消哨兵（repo/port）——原生计数被取消时沿异常通道穿透的唯一类型。
 *
 * @module domain/repo/tokenizer/port/token-cancel.port
 */

/** 原生计数被取消。沿异常通道穿透，manager 与计数器实现均不得 catch 成兜底（C3）。 */
export class TokenCountCancelledError extends Error {}
