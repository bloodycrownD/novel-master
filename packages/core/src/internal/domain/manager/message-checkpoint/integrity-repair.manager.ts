/**
 * 完整性修复统一抽象：repair / rename / backfill 三类兜底合一。
 *
 * ## 三类操作
 *   1. **repair** —— vfs 的 `RevisionRefCount.repair`，重算 checkpoint 指针 + live head，
 *      把偏低的 `vfs_revision.ref_count` 上调（保守纠偏，只增不减）；
 *   2. **backfill** —— chat-message 的 `new BackfillBaselineOps(...).backfill`，给空窗消息
 *      补一条 baseline checkpoint；
 *   3. **rename** —— provider migration 的双身份键重写（id → uuid 时同步搬运
 *      secret 表里的密钥 ref、kkv 建议 key、current provider 指针）。
 *
 * 它们抽象层面都是同一件事：**检测一致性 → 必要时修复**。这里把这套流程收拢成一个
 * 统一接口，让上层（bootstrap、importer、migration）能用同一种方式注册和触发，
 * 具体修法仍由各模块自己提供，抽象层只负责「detect → repair」的编排与报告。
 *
 * ## 双引用计数器裁决
 * vfs 里有两套 `ref_count`，用途完全不同，**并存不矛盾，绝不强行合一**：
 *   - `vfs_revision.ref_count`：应用层维护（`RevisionRefCount.repair` / `RevisionRefCount.adjust`），
 *     表示「有几条 checkpoint 或 live head 指向这条 revision」，用于 revision 可达性 GC。
 *   - `vfs_content_blob.ref_count`：SQLite 触发器维护（revision INSERT/DELETE/UPDATE
 *     OF content_hash 时 ±1），表示「有几条 revision 行引用这个 blob」，用于 blob 回收。
 *
 * 关键不变量：`RevisionRefCount.repair` 只走 `batchRepairRefCountFloor`（以及保留的逐条 `repairRefCountFloor`），
 * 而这两者都只更新 `ref_count` 列、不碰 `content_hash`，所以 `AFTER UPDATE OF content_hash`
 * 触发器**不会 fire**——应用层修复 revision 可达性计数时，绝不会顺带 bump blob 侧的计数器，
 * 两条路径不重复计数。
 *
 * @module domain/manager/message-checkpoint/integrity-repair.manager
 */

import { assert } from "@/api/common/util/assert.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { IntegrityRepairDetection, IntegrityRepairKind } from "@/internal/domain/model/message-checkpoint/integrity-repair-operation.js";

/**
 * 单个完整性修复操作（原住 model/message-checkpoint/integrity-repair-operation，
 * repo-as-parameter 规则二：detect / repair 是 DB 访问、类型上返回 Promise 的函数
 * 成员不进纯逻辑层，接口随消费它的注册表挪进本管理器）。
 *
 * `detect` 只读不写，用于判断是否需要修复；`repair` 执行实际修复，应当尽量幂等
 * （重复执行不产生副作用）。两者都是 `async`，因为底下要读 DB / 文件系统。
 * 已知失败沿 `Result.err` 上行（runAll 捕异常降级为平台兜网）；repo 失败不再解包转 throw。
 */
export interface IntegrityRepairOperation {
    /** 操作名，仅用于报告可读性，需在单个 registry 内唯一。 */
    readonly name: string;
    /** 兜底种类，用于按种类过滤调度。 */
    readonly kind: IntegrityRepairKind;
    /** 只读检测：当前是否处于不一致状态、需要修复。 */
    detect(): Promise<Result<IntegrityRepairDetection, AppError>>;
    /** 执行修复；应当幂等。 */
    repair(): Promise<Result<void, AppError>>;
}

export type { IntegrityRepairDetection, IntegrityRepairKind };

/** 单次操作跑完后的报告条目。 */
interface IntegrityRepairReport {
    readonly name: string;
    readonly kind: IntegrityRepairKind;
    readonly detection: IntegrityRepairDetection;
    /** 是否真的执行了 repair（detect 返回 true 时才跑 repair）。 */
    readonly repaired: boolean;
    /** repair 阶段失败（Result.err）或平台异常时挂在这里，runAll 不会因为单步失败而中断后续操作。 */
    readonly error?: unknown;
}

/**
 * 完整性修复注册表：统一登记 + 检测 + 调度。
 *
 * 典型用法：
 *
 * ```ts
 * const registry = new IntegrityRepairRegistry();
 * registry.register(createRevisionRefCountRepairOperation({ ... }));
 * registry.register(new BackfillBaselineOps({ ... }).createOperation());
 * const reports = await registry.runAll();
 * for (const r of reports) {
 *   if (r.error) logger.warn({ name: r.name }, "integrity repair failed");
 * }
 * ```
 *
 * 设计取舍：
 * - `runAll` / `runOnly` 对每个操作独立 try-catch，单步抛错只记到报告的 `error` 字段，
 *   不会中断其他操作——完整性修复本身是「尽力而为」的安全网，一个模块挂了不该拖累别的；
 * - detect 返回 `needsRepair=false` 的操作跳过 repair，避免无谓写入；
 * - registry 本身无状态，可按需 new 一个临时实例跑一批，也可以长期持有。
 */
export class IntegrityRepairRegistry {
    private readonly operations = new Map<string, IntegrityRepairOperation>();

    /** 登记一个操作；同名重复登记直接抛错，防止悄悄覆盖。 */
    register(op: IntegrityRepairOperation): this {
        // 形状不对属注册侧编程错误（不变量破坏），与下方同名覆盖同一 assert 口径。
        assert(op != null && typeof op.detect === "function" && typeof op.repair === "function", `IntegrityRepairRegistry.register: 操作 ${op?.name ?? "<匿名>"} 缺少 detect/repair`);
        assert(!this.operations.has(op.name), `操作 ${op.name} 已登记，不允许覆盖`);
        this.operations.set(op.name, op);
        return this;
    }

    /** 已登记操作的只读快照（按登记顺序）。 */
    list(): readonly IntegrityRepairOperation[] {
        return [...this.operations.values()];
    }

    /**
   * 对所有操作跑 detect，返回需要修复的列表。
   *
   * nm-style: keep-public — 公共批量检测口；registry 是无端口的具体装配组件，生产暂无调用，测试直接锁 needsRepair 过滤。撤方法需同步清测试（跨分片）。
   */
    async detectAll(): Promise<ReadonlyArray<IntegrityRepairOperation>> {
        const pending: IntegrityRepairOperation[] = [];
        for (const op of this.operations.values()) {
            const read = await IntegrityRepair.safeDetect(op);
            if (read.needsRepair) {
                pending.push(op);
            }
        }
        return pending;
    }

    /**
   * 跑全部操作：先 detect，needsRepair=true 的才跑 repair，每步独立 try-catch。
   *
   * 任何操作的 detect / repair 抛错都不会中断其他操作，错误挂在返回报告的 `error` 字段。
   *
   * nm-style: keep-public — 公共编排入口；bootstrap 装配链单点调用（runByFilter 保持私有阶段）。
   */
    async runAll(): Promise<IntegrityRepairReport[]> {
        return this.runByFilter(() => true);
    }

    /**
   * 只跑指定种类的操作。
   *
   * nm-style: keep-public — 按 kind 过滤的公共调度口（类文档承诺的用法），生产暂无调用，测试直接锁 rename 过滤；撤方法需同步清测试（跨分片）。
   */
    async runOnly(kind: IntegrityRepairKind): Promise<IntegrityRepairReport[]> {
        return this.runByFilter((op) => op.kind === kind);
    }

    private async runByFilter(predicate: (op: IntegrityRepairOperation) => boolean): Promise<IntegrityRepairReport[]> {
        const reports: IntegrityRepairReport[] = [];
        for (const op of this.operations.values()) {
            if (!predicate(op)) {
                continue;
            }
            reports.push(await IntegrityRepair.run(op));
        }
        return reports;
    }
}

/**
 * 完整性修复单操作执行集合（detect → repair 流程；原 IntegrityRepair 对象字面量
 * 补成静态类——对象装配拍板②。不登记内部行：唯一生产消费方是本文件的
 * IntegrityRepairRegistry，测试是不带夹具的纯单测直调 `IntegrityRepair.run`，
 * 登记行会逼测试上夹具或制造死行，偏离已记）。
 */
export class IntegrityRepair {
    /**
   * detect 的统一收口（run / detectAll 共用）：`Result.err`（已知失败）与平台异常
   * （兜网）都保守视为 needsRepair=true（让 repair 阶段再尝试），details 记下
   * 失败来源。措辞契约：异常沿用「detect 阶段抛错」（测试锁定），失败用「detect 阶段失败」。
   */
    static async safeDetect(op: IntegrityRepairOperation): Promise<IntegrityRepairDetection> {
        let read: Result<IntegrityRepairDetection, AppError>;
        try {
            read = await op.detect();
        } catch (err) {
            // detect 本身炸了（平台异常兜网），保守地尝试 repair。
            return { needsRepair: true, details: `detect 阶段抛错：${err instanceof Error ? err.message : String(err)}` };
        }
        if (!read.ok) {
            return { needsRepair: true, details: `detect 阶段失败：${read.error.message}` };
        }
        return read.value;
    }

    /**
   * 跑单个操作的 detect → repair 流程，返回报告。
   *
   * detect 失败/抛错时保守地视为 needsRepair=true（让 repair 阶段再尝试）；
   * repair 的 `Result.err` 与平台异常挂到报告的 `error` 字段，不向上传播。
   */
    static async run(op: IntegrityRepairOperation): Promise<IntegrityRepairReport> {
        const detection = await IntegrityRepair.safeDetect(op);
        if (!detection.needsRepair) {
            return { name: op.name, kind: op.kind, detection, repaired: false };
        }
        let repaired: Result<void, AppError>;
        try {
            repaired = await op.repair();
        } catch (err) {
            return { name: op.name, kind: op.kind, detection, repaired: false, error: err };
        }
        if (!repaired.ok) {
            return { name: op.name, kind: op.kind, detection, repaired: false, error: repaired.error };
        }
        return { name: op.name, kind: op.kind, detection, repaired: true };
    }
}
