/**
 * di 登记表测试助手：装一代核心条目并返回 `CoreServices`。
 *
 * 每次调用 `install` 一次 = 一代新实例、行缓存清空；同一个测试里原来直调工厂、
 * 每次要新实例的调用点，各调一次 {@link freshCore}，取行写
 * `freshCore(conn).get(行名)`（di 方案 Step 4）。
 *
 * @module test/helpers/fresh-core
 */
import { LazyRegistry, SimpleEventBus } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { CoreServices } from "@novel-master/core/registry";
import { bindCoreInternal } from "../../src/api/registry/core-internal.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { SecretStore } from "../../src/internal/domain/model/sksp/secret-store.js";

/** 最小可用密钥库（进程内 Map 存储，T-R6 行表测试同款）：secretStore 行消费 skspDb 条目，测试代也要给真值才能构造。 */
const memSecretStore = (): SecretStore => {
    const map = new Map<string, string>();
    return {
        get: async (ref) => map.get(ref) ?? null,
        set: async (ref, plain) => {
            map.set(ref, plain);
        },
        delete: async (ref) => map.delete(ref),
        has: async (ref) => map.has(ref),
    };
};

/** 测试登记/读取行假件用的引擎形态（键 = keyof CoreSet 全名域）：CoreSet 是三表交叉，泛型 K 上 `CoreInternalRows[K]` 对 `CoreSet[K]` 不可证赋值，按全名域断言（实例是同一个引擎，运行时同名同缓存）。管理器取件行如 vfs 在 CoreRows 名域，测试换装同属「登记假件」一节口径，名域收窄成 CoreInternalRows 会让这类假件登记不进。 */
const asInternalRowRegistry = (): LazyRegistry<CoreSet> => CoreServices as unknown as LazyRegistry<CoreSet>;

/** 装一代测试默认条目（conn 真值，八个条目键全部显式写，di 方案 Step 4）并返回 CoreServices，调用方用 `.get(行名)` 取行。新建一代同时把登记表实例绑给内部取件口 CoreInternal（di 方案「核心代码」；幂等——core-services.ts 装载时已绑过同一实例，换代不换实例）。 */
export function freshCore(conn: TdbcConnection): typeof CoreServices {
    CoreServices.install({
        conn,
        // 不做事的假件：进程内新总线，与两端运行时的总线互不相干。
        eventBus: new SimpleEventBus(),
        // 不做事的假件：核心测试不连真实 MCP 请求通道，误取即抛，不静默走空。
        requestFnFor: (timeoutMs: number) => { throw new Error(`requestFnFor is not wired in core tests (timeoutMs=${timeoutMs})`); },
        yieldFn: undefined,
        sessionFsOptions: undefined,
        // 最小可用真值：provider 域四行 / searchConfig / compactionConditions / mcp /
        // agentTurn 等行都经 get('secretStore') 消费本条目（Step 4「没有行消费」的
        // 原判不成立，T-R6 生产形态两代也装 memSecretStore()），undefined 视同未装
        // 会让行构造抛未登记。
        skspDb: memSecretStore(),
        skspEnv: undefined,
        agentTurnExtras: undefined,
    });
    // bindCoreInternal 的形参要引擎全名域形态（键 = keyof CoreSet，含内部行），CoreServices
    // 的对外窄口在类型上不认内部行名——单点直呼处断言拿到全名域。
    bindCoreInternal(CoreServices as unknown as LazyRegistry<CoreSet>);
    return CoreServices;
}

/** 测试登记行假件的入口：对外取件口（CoreServices.get/register）不认内部行名，测试经此登记假件（register 只盖同名，不清别的行的缓存；要换掉别的行已用过的依赖时用 freshCore 新建一代）。名域 = keyof CoreSet 全名域（CoreInternalRows ∪ CoreRows ∪ CoreEntries），管理器取件行的换装（如 vfs）同走此口。 */
export function registerInternalRow<K extends keyof CoreSet>(name: K, value: CoreSet[K]): void {
    asInternalRowRegistry().register(name, value);
}

/** 测试读取行的入口：与 registerInternalRow 同一名域（键 = keyof CoreSet），novel-master 夹具的 sessionKkv 走此通道。 */
export function getInternalRow<K extends keyof CoreSet>(name: K): CoreSet[K] {
    return asInternalRowRegistry().get(name);
}
