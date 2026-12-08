/**
 * Tokenizer registry test drivers: fake family counters + registry mounting.
 *
 * Replaces the old registerNodeTokenizerDriverForTests helper — core tests must
 * not import driver package sources (drivers register themselves in their own
 * packages); the manager/count orchestration is locked with fake counters here.
 *
 * @module test/helpers/mount-tokenizer-registry-for-tests
 */

import { TokenizerFamilyRegistry } from "../../src/internal/domain/manager/tokenizer/family-registry.manager.js";
import { ChunkSplitter } from "../../src/internal/infra/tokenizer/logic/chunk-splitter.js";
import { TokenizerTextCount } from "../../src/internal/infra/tokenizer/logic/count-text-with-tokenizer.js";
import type { TokenCountReading } from "../../src/internal/domain/repo/tokenizer/port/token-counter.port.js";
import type { TokenChunkCachePort } from "../../src/internal/domain/repo/tokenizer/port/token-chunk-cache.port.js";
import type { TokenCounterFactory, TokenCounterFactoryDeps } from "../../src/internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
import type { TokenizerFamily } from "../../src/internal/domain/model/tokenizer/tokenizer-family.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";

/** 假计数器工厂的观测面：每次构造收到的 deps 与每次 countText 收到的文本。 */
export interface FakeCounterProbe {
    readonly family: TokenizerFamily;
    readonly factory: TokenCounterFactory;
    /** 每次构造收到的 deps（模型上下文 / 注入的 L2 端口）。 */
    readonly depsSeen: TokenCounterFactoryDeps[];
    /** 每次 countText 收到的文本。 */
    readonly calls: string[];
}

/** 固定读数的假家族计数器工厂；`onCount` 给定时替代默认读数（可抛取消哨兵）。 */
export function fakeCounterFactory(family: TokenizerFamily, options?: { tokenCount?: number; estimated?: boolean; onCount?: (text: string) => Promise<TokenCountReading> }): FakeCounterProbe {
    const depsSeen: TokenCounterFactoryDeps[] = [];
    const calls: string[] = [];
    const factory: TokenCounterFactory = (deps) => {
        depsSeen.push(deps);
        return {
            family,
            async countText(text: string): Promise<TokenCountReading> {
                calls.push(text);
                if (options?.onCount != null) {
                    return options.onCount(text);
                }
                return { tokenCount: options?.tokenCount ?? 1, estimated: options?.estimated ?? false };
            },
        };
    };
    return { family, factory, depsSeen, calls };
}

/**
 * 消费注入 L2 端口的假计数器工厂（模仿驱动 JS 族的切块流）：split → 逐块查
 * 注入端口 → miss 用字符长度现算并写回 → 求和。用于锁「manager 注入的端口
 * scope 正确」与读口侧代际推进/落盘挂钩（读数本身无真词表语义）。
 */
export function chunkCountingFakeFactory(family: TokenizerFamily): FakeCounterProbe {
    const depsSeen: TokenCounterFactoryDeps[] = [];
    const calls: string[] = [];
    const factory: TokenCounterFactory = (deps) => {
        depsSeen.push(deps);
        return {
            family,
            async countText(text: string): Promise<TokenCountReading> {
                calls.push(text);
                let total = 0;
                for (const chunk of ChunkSplitter.splitText(text)) {
                    const hit = deps.chunks?.lookup(chunk);
                    if (hit !== undefined) {
                        total += hit;
                        continue;
                    }
                    const count = TokenizerTextCount.count((t) => t.length, chunk);
                    deps.chunks?.record(chunk, count);
                    total += count;
                }
                return { tokenCount: total, estimated: false };
            },
        };
    };
    return { family, factory, depsSeen, calls };
}

/** mount 装配入参（driverName 缺省 "node"，与旧 NODE_DRIVER_NAME 同值——scope 断源护栏依赖同值）。 */
export interface MountTokenizerRegistryOptions {
    readonly driverName?: string;
    readonly families?: Partial<Record<TokenizerFamily, TokenCounterFactory>>;
    readonly getTokenizerOverride?: () => Promise<TokenizerOverride>;
    readonly cancelSessionCounts?: (sessionId: string) => void;
}

/** 复位并装配家族注册中心（每个用例的 beforeEach 调用，保证用例间隔离）。 */
export function mountTokenizerRegistryForTests(options?: MountTokenizerRegistryOptions): void {
    TokenizerFamilyRegistry.clearForTests();
    TokenizerFamilyRegistry.mount({
        driverName: options?.driverName ?? "node",
        factories: options?.families,
        getTokenizerOverride: options?.getTokenizerOverride,
        cancelSessionCounts: options?.cancelSessionCounts,
    });
}

/** 构造一次 forFamily 的最小 deps（模型上下文按需覆盖）。 */
export function counterFactoryDeps(overrides?: { vendorModelId?: string; tokenizerOverride?: TokenizerOverride; sessionId?: string; chunks?: TokenChunkCachePort }): TokenCounterFactoryDeps {
    return {
        model: {
            vendorModelId: overrides?.vendorModelId ?? "openai/gpt-4o",
            tokenizerOverride: overrides?.tokenizerOverride ?? "auto",
            ...(overrides?.sessionId != null ? { sessionId: overrides.sessionId } : {}),
        },
        ...(overrides?.chunks != null ? { chunks: overrides.chunks } : {}),
    };
}
