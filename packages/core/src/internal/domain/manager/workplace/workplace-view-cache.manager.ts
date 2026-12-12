/**
 * workplace 评估链进程内缓存（L1 memo，一行一代）。
 *
 * 背景：三端工厂 `runtime.workplace(rootPath)` 每次调用都 new 新 service 实例，
 * 实例级 memo 命中率极低（agent-runner L328 已记录被工厂击穿的教训）；裸模块级
 * `Map<rootPath,…>` 又会在 core 多库同进程测试与 mobile/desktop rebootstrap 下串库。
 * 因此放点为 **内部行 `workplaceViewCache`**（行体 `() => new WorkplaceViewCacheSlot()`，
 * 见 core-rows.ts）：一行一套槽，install 换代清行缓存——rebootstrap 新连接天然
 * 冷缓存，同代内所有实例（无论谁取的）共享同一份缓存，与原模块级
 * `WeakMap<TdbcConnection, …>` 语义一致；管理器不碰连接（拍板⑨）由行体承载。
 *
 * 失效完全依赖读时校验（签名比对），不挂任何写路径钩子；entry 记录的是
 * **计算开始前**采样的校验值，计算期间发生写入时下一个读者比对不匹配即重算，
 * 脏结果最多存活一次读取，无需 epoch/锁。
 *
 * @module domain/manager/workplace/workplace-view-cache
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { WorkplaceRuleContext, WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";

/** 读时校验用的校验值三元组（vfs 聚合签名 + 规则表/智能规则表序列化签名）。 */
export interface WorkplaceViewSigs {
    readonly vfs: string;
    readonly rules: string;
    /** smart_sort_rule 全量按 sort_order 排序后的确定性序列化（core/B-3）。 */
    readonly smartRules: string;
}

/** 缓存的完整评估结果（三个评估入口共享同一次计算）。 */
export interface WorkplaceViewCacheValue {
    /** mtimeByPath 供 persist 链读-改-写一致性使用。 */
    readonly ctx: WorkplaceRuleContext;
    readonly view: WorkplaceRuleView;
    readonly filetreeDisplay: string;
}

/**
 * 单 scope 缓存条目。
 *
 * 可变对象：`inFlight` 由 service 在起算时挂载、完成时清除（跨实例并发去重）。
 */
interface WorkplaceViewCacheEntry {
    /** 计算开始前采样的校验值——发布与读取都以它为准；undefined = 尚未发布过。 */
    sigs: WorkplaceViewSigs | undefined;
    ctx?: WorkplaceRuleContext;
    view?: WorkplaceRuleView;
    filetreeDisplay?: string;
    /** 承接原实例级 liveViewInFlight 的并发去重语义（升级为 conn 级跨实例）。 */
    inFlight?: Promise<Result<WorkplaceViewCacheValue, AppError>>;
}

/** 缓存槽（conn 级 L1 memo）：一行一代——行缓存随 install 换代清空即冷缓存，与原 WeakMap 以连接为键的语义一致。 */
export class WorkplaceViewCacheSlot {
    private readonly scopes = new Map<string, WorkplaceViewCacheEntry>();

    /**
   * ensure 语义：取（无则建）scope 的缓存条目，供 service 挂载/清除 inFlight。
   */
    ensureEntry(rootPath: string): WorkplaceViewCacheEntry {
        let entry = this.scopes.get(rootPath);
        if (entry == null) {
            entry = { sigs: undefined };
            this.scopes.set(rootPath, entry);
        }
        return entry;
    }

    /**
   * 发布：以**计算开始前**采样的校验值写入（若计算期间有写，下一个读者比对
   * 当前签名不匹配即重算——脏结果最多存活一次读取）。
   */
    publish(rootPath: string, sigs: WorkplaceViewSigs, value: WorkplaceViewCacheValue): void {
        const entry = this.ensureEntry(rootPath);
        entry.sigs = sigs;
        entry.ctx = value.ctx;
        entry.view = value.view;
        entry.filetreeDisplay = value.filetreeDisplay;
    }

    /** 测试专用：清空本连接（当代槽）的缓存。 */
    // nm-style: keep-public — 测试支持 API：清空实例内缓存以隔离用例；生产零调用、不进 public allowlist，无法内联（11 处测试调用点）。
    clearAll(): void {
        this.scopes.clear();
    }
}
