/**
 * LazyRegistry 引擎单测（spec di §测试用例 T-R1~T-R4 + Step 1 的 callRow 防重入）：
 * 条目优先于行缓存、行缓存与 install 换代、undefined 条目视同未装、构造期成环抛
 * AssertionError、未登记抛 AssertionError、pick 懒载体读属性那一刻才触发行构造、
 * callRow 直调不经缓存且防重入对行内自读成环红。不经任何具体业务，行表全是本地桩。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AssertionError } from "../../src/api/common/util/assert.js";
import { LazyRegistry } from "../../src/api/common/registry/lazy-registry.js";
import type { RegistryAccessor } from "../../src/api/common/registry/registry.port.js";

/** 测试行表形状：条目同名行 + 计数行 + 取件器探针行。 */
interface TestSet {
    entry: string;
    counted: {id: number};
    probe: RegistryAccessor<TestSet>;
}

/** 行工厂返回的哨兵：读到的不是它 = 条目优先生效。 */
const ROW_SENTINEL = "row-was-built";
/** 计数行的构造次数（fresh 归零；行体 `++countedCalls` 即本代第几份实例）。 */
let countedCalls = 0;

/** 一代新引擎：行表逐次新建，计数闭包各自独立。 */
const fresh = (): LazyRegistry<TestSet> => {
    countedCalls = 0;
    return new LazyRegistry<TestSet>({
        entry: () => ROW_SENTINEL,
        counted: () => ({id: ++countedCalls}),
        probe: get => get,
    });
};

/** try/catch 收抛错（assert.test.ts 同款形态）；没抛返回 null。 */
const caught = (run: () => void): unknown => {
    try {
        run();
    } catch (error) {
        return error;
    }
    return null;
};

describe("common/registry/lazy-registry（T-R1~T-R4）", () => {
    it("T-R1：条目优先于行缓存——install 过的条目直读，同名行工厂不执行", () => {
        const registry = fresh();
        registry.install({entry: "from-entries"});
        assert.equal(registry.get("entry"), "from-entries");
    });

    it("T-R1：行 get 时才造、造过缓存——同一代两次 get 同一实例", () => {
        const registry = fresh();
        registry.install({entry: "gen1"});
        const first = registry.get("counted");
        assert.strictEqual(registry.get("counted"), first);
        assert.equal(countedCalls, 1);
    });

    it("T-R1：install 清行缓存——换代后再取行得到新实例", () => {
        const registry = fresh();
        registry.install({entry: "gen1"});
        const first = registry.get("counted");
        registry.install({entry: "gen2"});
        const second = registry.get("counted");
        assert.notStrictEqual(second, first);
        assert.equal(countedCalls, 2);
    });

    it("T-R1：install 的 undefined 条目读法视同未装——落到行工厂", () => {
        const registry = fresh();
        registry.install({entry: undefined});
        assert.equal(registry.get("entry"), ROW_SENTINEL);
    });

    it("T-R2：行 A 构造期现取行 B、B 现取 A——抛 AssertionError 且消息含行名", () => {
        const ring = new LazyRegistry<{a: unknown; b: unknown}>({a: get => get("b"), b: get => get("a")});
        const thrown = caught(() => ring.get("a"));
        assert.ok(thrown instanceof AssertionError);
        assert.equal((thrown as Error).name, "AssertionError");
        assert.ok((thrown as Error).message.endsWith("：a"));
    });

    it("T-R2：行自读同一行成环——抛 AssertionError 且消息含行名", () => {
        const ring = new LazyRegistry<{self: unknown}>({self: get => get("self")});
        const thrown = caught(() => ring.get("self"));
        assert.ok(thrown instanceof AssertionError);
        assert.ok((thrown as Error).message.endsWith("：self"));
    });

    it("T-R3：未登记的名字抛 AssertionError", () => {
        const registry = fresh();
        registry.install({entry: "v"});
        const missing = "missing" as keyof TestSet;
        const thrown = caught(() => registry.get(missing));
        assert.ok(thrown instanceof AssertionError);
        assert.ok((thrown as Error).message.includes("未登记"));
        assert.ok((thrown as Error).message.endsWith("：missing"));
    });

    it("标了可选的名字没装读作 undefined，不抛；装了读到值", () => {
        interface WithOptional extends TestSet {
            maybe?: { flag: boolean };
            reader: boolean;
        }
        const registry = new LazyRegistry<WithOptional>(
            {
                counted: () => ({ id: 1 }),
                reader: get => get("maybe") === undefined,
            },
            ["maybe"],
        );
        registry.install({ entry: "v" });
        assert.equal(registry.get("maybe"), undefined);
        assert.equal(registry.get("reader"), true);
        registry.install({ entry: "v", maybe: { flag: true } });
        assert.deepEqual(registry.get("maybe"), { flag: true });
    });

    it("T-R4：pick 返回懒载体——读属性那一刻才触发行构造（计数行验证）", () => {
        const registry = fresh();
        registry.install({entry: "v"});
        const probe = registry.get("probe");
        const lazy = probe.pick("counted");
        assert.equal(countedCalls, 0);
        assert.equal(lazy.counted.id, 1);
        assert.equal(countedCalls, 1);
        assert.strictEqual(probe("counted"), lazy.counted);
    });

    it("rowNames 返回行表键清单", () => {
        assert.deepEqual(fresh().rowNames(), ["entry", "counted", "probe"]);
    });

    it("callRow：以假件取件器直调行工厂且不经条目与缓存", () => {
        const registry = fresh();
        registry.install({entry: "v"});
        const fake = {
            get: (name: string) => registry.get(name as keyof TestSet),
            pick: (...names: readonly (keyof TestSet)[]) => {
                const out = {} as Pick<TestSet, (typeof names)[number]>;
                for (const name of names) Object.defineProperty(out, name, {enumerable: true, get: () => registry.get(name)});
                return out;
            },
        } as unknown as RegistryAccessor<TestSet>;
        const first = registry.callRow("counted", fake);
        assert.equal(countedCalls, 1);
        assert.notStrictEqual(registry.callRow("counted", fake), first);
        assert.equal(countedCalls, 2);
        // callRow 不进行缓存：此后 get 仍是重造的一代实例。
        assert.strictEqual(registry.get("counted"), registry.get("counted"));
        assert.equal(countedCalls, 3);
    });

    it("callRow：行工厂内 get 同名行在防重入之下成环红", () => {
        const ring = new LazyRegistry<{a: unknown}>({a: get => get("a")});
        const fake = {
            get: (name: string) => ring.get(name as "a"),
            pick: () => {
                throw new Error("测试桩不应走到 pick");
            },
        } as unknown as RegistryAccessor<{a: unknown}>;
        const thrown = caught(() => ring.callRow("a", fake));
        assert.ok(thrown instanceof AssertionError);
        assert.ok((thrown as Error).message.endsWith("：a"));
    });
});

/** 常驻行名单用例的行表形状：条目 + 每代重建的普通行 + 名单内的常驻行（与上面的 TestSet 分开，现有断言零改动）。 */
interface StickySet {
    entry: string;
    counted: {id: number};
    sticky: {id: number};
}

describe("common/registry/lazy-registry（常驻行名单）", () => {
    /** 普通行与常驻行的构造次数（fresh 归零；行体 ++ 即本代第几份实例）。 */
    let countedCalls = 0;
    let stickyCalls = 0;

    /** 一代新引擎：sticky 行进第三参名单，两个计数行各自独立计数。 */
    const freshSticky = (): LazyRegistry<StickySet> => {
        countedCalls = 0;
        stickyCalls = 0;
        return new LazyRegistry<StickySet>({entry: () => "e", counted: () => ({id: ++countedCalls}), sticky: () => ({id: ++stickyCalls})}, [], ["sticky"]);
    };

    it("install 换代清名单之外的行缓存——再取得到新实例", () => {
        const registry = freshSticky();
        registry.install({entry: "gen1"});
        const first = registry.get("counted");
        registry.install({entry: "gen2"});
        const second = registry.get("counted");
        assert.notStrictEqual(second, first);
        assert.equal(countedCalls, 2);
    });

    it("install 换代保留名单内的行缓存——再取得同一实例，不重跑行工厂", () => {
        const registry = freshSticky();
        registry.install({entry: "gen1"});
        const first = registry.get("sticky");
        registry.install({entry: "gen2"});
        assert.strictEqual(registry.get("sticky"), first);
        assert.equal(stickyCalls, 1);
    });

    it("条目先于常驻行缓存——install 装了同名条目读到条目值，条目清空后缓存重新可见", () => {
        const registry = freshSticky();
        registry.install({entry: "gen1"});
        const cached = registry.get("sticky");
        registry.install({entry: "gen2", sticky: {id: 99}});
        assert.deepEqual(registry.get("sticky"), {id: 99});
        registry.install({entry: "gen3"});
        assert.strictEqual(registry.get("sticky"), cached);
        assert.equal(stickyCalls, 1);
    });
});
