/**
 * agent-prelude-terminal-mock-agent-run.mjs 的类型声明（测试专用 mock，见该文件头注释）。
 */

/** 让挂起的 run 以 resolve 收尾（模拟 core 正常返回 Result wire：`{ ok: true, value }`）。 */
export function __settleRun(value?: unknown): void;

/** 让挂起的 run 以 reject 收尾（模拟 core 抛错）。 */
export function __failRun(error?: unknown): void;
