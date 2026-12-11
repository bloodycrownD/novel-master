/**
 * di 登记表测试助手：装一代核心条目并返回 `CoreServices`。
 *
 * 每次调用 `install` 一次 = 一代新实例、行缓存清空；同一个测试里原来直调工厂、
 * 每次要新实例的调用点，各调一次 {@link freshCore}，取行写
 * `freshCore(conn).get(行名)`（di 方案 Step 4）。
 *
 * @module test/helpers/fresh-core
 */
import { SimpleEventBus } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { CoreServices } from "@novel-master/core/registry";

/** 装一代测试默认条目（conn 真值，七个条目键全部显式写，di 方案 Step 4）并返回 CoreServices，调用方用 `.get(行名)` 取行。 */
export function freshCore(conn: TdbcConnection): typeof CoreServices {
    CoreServices.install({
        conn,
        // 不做事的假件：进程内新总线，与两端运行时的总线互不相干。
        eventBus: new SimpleEventBus(),
        // 不做事的假件：核心测试不连真实 MCP 请求通道，误取即抛，不静默走空。
        requestFnFor: (timeoutMs: number) => { throw new Error(`requestFnFor is not wired in core tests (timeoutMs=${timeoutMs})`); },
        yieldFn: undefined,
        sessionFsOptions: undefined,
        skspDb: undefined,
        skspEnv: undefined,
        agentTurnExtras: undefined,
    });
    return CoreServices;
}
