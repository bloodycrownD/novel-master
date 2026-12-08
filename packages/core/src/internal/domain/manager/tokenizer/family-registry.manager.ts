/**
 * 家族计数器注册中心单例（manager）——沿用 create-driver-registry 的容器语义：
 * 注册表住私有字段，同家族重复注册 = 覆盖。驱动包在装配时经 `mount` 携带
 * driverName 与家族计数器工厂；无驱动时预注册 core 字符折算 approximation，
 * `approximation` 恒可用。
 *
 * @module domain/manager/tokenizer/family-registry
 */

import type { TokenCounterFactory, TokenCounterFactoryDeps, TokenizerFamilyRegistry as TokenizerFamilyRegistryPort } from "@/internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
import type { TokenizerFamily } from "@/internal/domain/model/tokenizer/tokenizer-family.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { HeuristicTokenCounter } from "@/internal/domain/component/tokenizer/heuristic-token-counter.js";

/** `mount` 装配入参：字段提供即覆盖、未提供保留旧值（驱动 register 与两端 runtime 注入能力槽可任意先后）。 */
interface MountTokenizerFamilyRegistryDeps {
    /** 驱动身份段（L1/L2 scope 拼装用；现值 "node"/"rn"）。 */
    readonly driverName?: string;
    /** 本次装配要注册的家族计数器工厂（同家族覆盖）。 */
    readonly factories?: Readonly<Partial<Record<TokenizerFamily, TokenCounterFactory>>>;
    /** 分词器偏好 override 读口（desktop 注 prefs，mobile 注会话 pref）。 */
    readonly getTokenizerOverride?: () => Promise<TokenizerOverride>;
    /** 平台取消能力（RN 注入桥的 cancelSessionCounts）。 */
    readonly cancelSessionCounts?: (sessionId: string) => void;
}

class FamilyRegistryContainer implements TokenizerFamilyRegistryPort {
    /** 预注册 core 字符折算工厂：无驱动时 `forFamily("heuristic", deps)` 仍可用。 */
    private factories: Partial<Record<TokenizerFamily, TokenCounterFactory>> = { heuristic: () => new HeuristicTokenCounter() };
    private readonly charFallback = new HeuristicTokenCounter();
    private identity = "";

    get driverName(): string {
        return this.identity;
    }

    get approximation() {
        return this.charFallback;
    }

    /** 能力槽：注入即有值、缺省 undefined（消费方经 `?.` 调用）。 */
    getTokenizerOverride: (() => Promise<TokenizerOverride>) | undefined;
    cancelSessionCounts: ((sessionId: string) => void) | undefined;

    mount(deps: MountTokenizerFamilyRegistryDeps): void {
        if (deps.driverName != null) {
            this.identity = deps.driverName;
        }
        if (deps.factories != null) {
            Object.assign(this.factories, deps.factories);
        }
        if (deps.getTokenizerOverride !== undefined) {
            this.getTokenizerOverride = deps.getTokenizerOverride;
        }
        if (deps.cancelSessionCounts !== undefined) {
            this.cancelSessionCounts = deps.cancelSessionCounts;
        }
    }

    forFamily(family: TokenizerFamily, deps: TokenCounterFactoryDeps) {
        const factory = this.factories[family];
        return factory != null ? factory(deps) : null;
    }

    /**
     * 测试用：复位驱动身份、能力槽与家族表（保留 core 字符折算预注册）。
     * nm-style: keep-public — TokenizerFamilyRegistry 模块单例的测试复位口，复位容器
     * 内部共享可变状态（factories 表 / identity / 能力槽）；唯一生产引用是
     * tokenizer-driver-node 的测试装配入口 register-for-tests，跨包复位语义无法内联。
     */
    clearForTests(): void {
        this.factories = { heuristic: () => new HeuristicTokenCounter() };
        this.identity = "";
        this.getTokenizerOverride = undefined;
        this.cancelSessionCounts = undefined;
    }
}

/** 家族注册中心单例：驱动 register 与两端 runtime 装配都挂它，manager 编排从它取计数器。 */
export const TokenizerFamilyRegistry = new FamilyRegistryContainer();
