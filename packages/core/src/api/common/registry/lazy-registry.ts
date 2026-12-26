/**
 * 懒登记表引擎（spec di §总体方案「引擎」）：从手机端登记表（apps/mobile/src/lib/container/index.ts
 * 的条目表、行缓存、构造防重入、取件器、测试钩子段）抽出的通用件，不含任何端业务；
 * 核心包 CoreServices 与手机端 Container 各持一个实例、各持一张行表（行表不合并），
 * 准入条件即本文件不知道任何具体业务。语义与手机端现状逐条相同：一行一个对象，
 * get 时才造、造过缓存；条目先于行缓存（值为 undefined 的条目读法视同未装）；
 * 行缓存只在 install 时清（构造期绑定行攥本代快照的换代通道）——例外是常驻行（构造
 * 第三参名单）：今天以模块级单例存在的对象跨代保留缓存，换代语义与进程级单例一致
 * （di 方案「常驻行」）；构造防重入，行工厂
 * 互读/自读成环抛 AssertionError（不变量破坏，不占产品码）；未登记的名字抛
 * AssertionError；pick 用 Object.defineProperty 给 getter，读属性那一刻才触发行构造。
 * 不用 Proxy（Hermes 顾虑）。
 *
 * @module api/common/registry
 */
import { AssertionError } from "../util/assert.js";
import type { RegistryAccessor, RegistryRow } from "./registry.port.js";

/** 取件器的两种运行时形态：生产 callable（call + pick）；测试档假件对象（{pick, get}，经 as unknown 强转入参）。 */
type AccessorLike<TSet> = RegistryAccessor<TSet> | { pick: RegistryAccessor<TSet>["pick"]; get: (name: string) => unknown };

/** 类型里标 ? 的键：这些名字没装是正常状态，不是装配错误。Record<never, never> 是空对象类型（lint 禁 {}）的等价替身，extends 语义与 {} 逐项相同。 */
type OptionalKeys<T> = { [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? K : never }[keyof T];

/** 懒登记表：行表一行一个对象，条目整体替换与行缓存清空只发生在 install（常驻行缓存除外）。第二泛型 TEntries 是条目子集：给定时第三参（常驻行名单）的键约束收窄为「条目之外的行与内部行」，填条目名编译即红。 */
export class LazyRegistry<TSet extends object, TEntries extends object = object> {
    /** 底层条目：install 整体重灌，读法先于行缓存（条目优先）。键位 PropertyKey：泛型 keyof TSet 含 symbol，两端实际全是 string 键。 */
    private readonly entries = new Map<PropertyKey, unknown>();
    /** 行实例缓存：install 清非常驻行——构造期绑定行（攥本代快照）的换代通道；常驻行（stickyKeys 名单）跨代保留。 */
    private readonly cache = new Map<PropertyKey, unknown>();
    /** 构造防重入：行工厂构造期内互读/自读同一行在此暴露成环。 */
    private readonly creating = new Set<PropertyKey>();
    /** 行工厂查表面：行表强类型之外的键查表（getEntry 用，手机端 rowMap 同形态；显式 undefined 的行视同未登记）。 */
    private readonly rowMap = new Map<PropertyKey, (get: RegistryAccessor<TSet>) => unknown>();
    /** 行体内 get('name') 现取 + pick(...) 懒载体共用的取件器（构造期绑定行由此攥本代快照，换代靠 install 清行缓存）。两个成员都是箭头——pick 若写成方法简写，方法体 this 会绑到 accessor 接收者而非本实例。 */
    private readonly accessor: RegistryAccessor<TSet> = Object.assign(
        <K extends keyof TSet>(name: K): TSet[K] => this.getEntry(name) as TSet[K],
        {
            pick: <K extends readonly (keyof TSet)[]>(...names: K): Pick<TSet, K[number]> => {
                const out = {} as Pick<TSet, K[number]>;
                for (const name of names) Object.defineProperty(out, name, { enumerable: true, get: () => this.getEntry(name) });
                return out;
            },
        },
    );

    /** 可选名字（类型里标 ? 的键）：没装就是「没装」，读作 undefined，不抛。 */
    private readonly optionalKeys: ReadonlySet<PropertyKey>;
    /** 常驻行名单：install 换代时这些行的缓存保留（跨代单例语义），名单之外的行照旧清空。 */
    private readonly stickyKeys: ReadonlySet<PropertyKey>;
    /** 范围行名单：这些行能进事务范围容器（openScoped 造事务内实例），名单之外的行照旧给事务外实例。 */
    private readonly scopeKeys: ReadonlySet<PropertyKey>;

    constructor(private readonly rows: { [K in keyof TSet]?: RegistryRow<TSet, K> }, optionalKeys: readonly OptionalKeys<TSet>[] = [], stickyKeys: readonly Exclude<keyof TSet, keyof TEntries>[] = [], scopeKeys: readonly Exclude<keyof TSet, keyof TEntries>[] = []) {
        for (const [name, row] of Object.entries(rows)) if (row != null) this.rowMap.set(name, row as (get: RegistryAccessor<TSet>) => unknown);
        this.optionalKeys = new Set<PropertyKey>(optionalKeys);
        this.stickyKeys = new Set<PropertyKey>(stickyKeys);
        this.scopeKeys = new Set<PropertyKey>(scopeKeys);
    }

    // nm-style: keep-public — 方案 §总体方案「引擎」点名的类签名：组装根唯一写入口（两端消费，手机端 Container.install 委托于此；并行改造中生产引用尚未接线）
    /** 组装根启动与重建时调用：条目整体替换 + 清非常驻行缓存（常驻行缓存保留；值为 undefined 的条目读法视同未装）。 */
    install(entries: Partial<TSet>): void {
        this.entries.clear();
        // 先收集再删：迭代中不改动本表。名单之外的行缓存照旧清空——换代后类的下一次取值拿到的就是新的。
        for (const name of [...this.cache.keys()]) if (!this.stickyKeys.has(name)) this.cache.delete(name);
        for (const [name, value] of Object.entries(entries)) this.entries.set(name, value);
    }

    /** 组装根补登一个已造好的实例（只进条目，不动行缓存）。 */
    register<K extends keyof TSet>(name: K, value: TSet[K]): void {
        this.entries.set(name, value);
    }

    /** 组装侧现取（行体内允许；impl 方法体一律走 pick 懒解析）。 */
    get<K extends keyof TSet>(name: K): TSet[K] {
        return this.getEntry(name) as TSet[K];
    }

    /** 造一个事务内实例（事务范围容器按行名取范围行时用，Transactional.execute 的回调里）：不缓存、不进条目；行不在范围名单里返回 undefined。连接绑定行（fromConnection 标记）用事务连接造实例；仓储行（repositoryRow 或带 repository 标记的显式行工厂）经范围取件口调行工厂（tdbcTemplate 走传入的范围容器，其余依赖照常取）；别的行按行表现造，取件口经 bindContainer 换成调用方给的事务范围容器，实例没有 bindContainer 是装配错误（AssertionError）。 */
    openScoped<K extends keyof TSet>(name: K, container: { get(name: PropertyKey): unknown }, conn: unknown): TSet[K] | undefined {
        if (!this.scopeKeys.has(name)) return undefined;
        const row = this.rows[name] as { readonly repository?: new (dependency: never) => unknown; readonly fromConnection?: (conn: unknown) => unknown } | undefined;
        // nm-style: keep-branch — 连接绑定行、仓储行各自早退，未命中继续走一般范围行的 bindContainer 路径。
        if (row?.fromConnection != null) {
            return row.fromConnection(conn) as TSet[K];
        }
        // nm-style: keep-branch — 仓储行分派完毕即返回，未命中继续走一般范围行的 bindContainer 路径。
        if (row?.repository != null) {
            const scopedAccessor: RegistryAccessor<TSet> = Object.assign(
                <Key extends keyof TSet>(key: Key): TSet[Key] => container.get(key) as TSet[Key],
                {
                    pick: <Keys extends readonly (keyof TSet)[]>(...names: Keys): Pick<TSet, Keys[number]> => {
                        const out = {} as Pick<TSet, Keys[number]>;
                        for (const name of names) Object.defineProperty(out, name, { enumerable: true, get: () => container.get(name) });
                        return out;
                    },
                },
            );
            return this.callRow(name, scopedAccessor);
        }
        const made: unknown = this.callRow(name, this.accessor);
        if ((typeof made === "object" || typeof made === "function") && made !== null && "bindContainer" in made) {
            (made as { bindContainer(container: { get(name: PropertyKey): unknown }): void }).bindContainer(container);
            // made 经上面的对象检查，类型上仍是 unknown：这里断回行类型（与 getEntry 同一口径）。
            return made as TSet[K];
        }
        // nm-throw: keep — 不变量破坏：范围名单里的行必须实现 ScopeAware，装配错了才可达
        throw new AssertionError(`范围行 ${String(name)} 的实例没有 bindContainer：进范围名单的行必须实现 ScopeAware`);
    }

    // nm-style: keep-public — 方案点名的测试钩子（核心行表 T-R5/T-R6 遍历用，手机端 __rowEntries 的委托目标），生产零消费是设计目标
    /** 测试专用：行名清单（遍历行表逐行构造用，生产零消费）。 */
    rowNames(): string[] {
        return Object.keys(this.rows);
    }

    // nm-style: keep-public — 方案点名的测试钩子（手机端 __callRow 的委托目标），生产零消费是设计目标
    /** 测试专用：以给定取件器构造该行（直调行工厂，不经条目与缓存），并置于 creating 防重入之下——构造期互读/自读的环在此红（生产零消费）。 */
    callRow<K extends keyof TSet>(name: K, get: AccessorLike<TSet>): TSet[K] {
        if (this.creating.has(name)) {
            // nm-throw: keep — 不变量破坏（与 getEntry 同一防重入口径）：构造期互读/自读成环，装配错了才可达
            throw new AssertionError(`LazyRegistry 登记行构造期互读/自读：${String(name)}`);
        }
        this.creating.add(name);
        try {
            // 测试档 {pick, get} 形状的假件不是函数，行体的 get('name') 直调需要 callable 形态——经成员适配（生产取件器本身可调用，原样通过）。形参位必须是 AccessorLike union，typeof 才收得出「假件对象」分支；窄成 RegistryAccessor 会让该分支变 never。
            if (typeof get !== "function") {
                const call = ((row: keyof TSet) => get.get(row as string)) as RegistryAccessor<TSet>;
                return this.rows[name]!(Object.assign(call, { pick: (...names: readonly (keyof TSet)[]) => get.pick(...names) }));
            }
            return this.rows[name]!(get);
        } finally {
            this.creating.delete(name);
        }
    }

    /** 取件总入口：条目先于行缓存；防重入成环与未登记（不在可选名单里的）走 AssertionError 总纲。 */
    private getEntry(name: PropertyKey): unknown {
        const installed = this.entries.get(name);
        if (installed !== undefined) return installed;
        const cached = this.cache.get(name);
        if (cached !== undefined) return cached;
        if (this.creating.has(name)) {
            // nm-throw: keep — 不变量破坏（行工厂构造期互读/自读成环，装配错了才可达）走 AssertionError 总纲，不占产品码
            throw new AssertionError(`LazyRegistry 登记行构造期互读/自读：${String(name)}`);
        }
        const row = this.rowMap.get(name);
        if (row == null) {
            if (this.optionalKeys.has(name)) return undefined;
            // nm-throw: keep — 不变量破坏（未 install 就取件 / 名字不在全表），装配顺序错了才可达
            throw new AssertionError(`LazyRegistry 未登记：${String(name)}`);
        }
        this.creating.add(name);
        try {
            const created = row(this.accessor);
            this.cache.set(name, created);
            return created;
        } finally {
            this.creating.delete(name);
        }
    }
}
