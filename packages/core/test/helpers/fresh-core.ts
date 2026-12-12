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
import type { CoreInternalRows, CoreSet } from "../../src/api/registry/core-set.port.js";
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

/** CoreServices 对外只露窄取件口（get/register 不认内部行名）；夹具经此断言拿到引擎全名域形态（键 = keyof CoreSet，含内部行）。 */
const asFullRegistry = (): LazyRegistry<CoreSet> => CoreServices as unknown as LazyRegistry<CoreSet>;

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
        // 最小可用真值：providerBundle / compactionConditions / mcp / agentTurn 行都
        // 经 get('secretStore') 消费本条目（Step 4「没有行消费」的原判不成立，T-R6
        // 生产形态两代也装 memSecretStore()），undefined 视同未装会让行构造抛未登记。
        skspDb: memSecretStore(),
        skspEnv: undefined,
        agentTurnExtras: undefined,
    });
    bindCoreInternal(asFullRegistry());
    return CoreServices;
}

/** 测试登记内部行假件的入口：对外取件口（CoreServices.get/register）不认内部行名，测试经此登记假件（register 只盖同名，不清别的行的缓存；要换掉别的行已用过的依赖时用 freshCore 新建一代）。 */
export function registerInternalRow<K extends keyof CoreInternalRows>(name: K, value: CoreInternalRows[K]): void {
    asFullRegistry().register(name, value);
}

/** 测试读取内部行的入口：与 registerInternalRow 同一名域（键 = keyof CoreInternalRows），novel-master 夹具的 sessionKkv 走此通道。 */
export function getInternalRow<K extends keyof CoreInternalRows>(name: K): CoreInternalRows[K] {
    return asFullRegistry().get(name);
}
