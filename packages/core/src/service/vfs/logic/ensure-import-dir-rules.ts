/**
 * 导入链路的目录规则补行 helper。
 *
 * 导入（角色卡 / ZIP）产生的所有新增目录（含任意深度嵌套）默认开启目录规则，
 * 由本 helper 在导入事务内、文件全部写入之后统一保证：取导入目标前缀下的
 * 全部目录，与 workplace 规则表已有行求差，对无行目录补一条默认启用规则行。
 *
 * 错误口径：逐目录 try/catch + `console.warn`（单个目录补行失败只跳过该目录，
 * 不阻断剩余目录补行，见 PRD 需求 4），外层再包整体 try/catch 兜底 warn
 * （对齐 clear-session-prompt-caches 的 best-effort 口径——文件已落库，补行
 * 失败不应让导入报错）。差异须注意：它在事务提交后吞错，本 helper 在事务**内**
 * 吞错，依赖 SQLite 语句级失败不自动 ROLLBACK、后续语句可继续提交的行为
 * （由 T-I5 故障注入用例守卫）。
 *
 * @module service/vfs/logic/ensure-import-dir-rules
 */

import { Path } from "@/common/path.js";
import type { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import type { VfsEntryRepository } from "@/domain/vfs/repositories/vfs-entry.port.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/domain/workplace/logic/default-dir-rule.js";
import type { WorkplaceDirRule } from "@/domain/workplace/model/workplace-types.js";
import type { WorkplaceRepository } from "@/domain/workplace/repositories/workplace.port.js";
import { LogFactory } from "@/infra/log/logger.js";

const log = LogFactory.create("vfs.import-dir-rules");

/** 导入链路目录规则补行 helper 集合（构造默认行 / 求差补行 / 导入事务内保证）。 */
export const ImportDirRules = {
    /**
   * 构造「默认启用」目录规则行。
   *
   * 必须与 `WorkplaceService.setDirRule({ dirPath })` 在无既有行时的产物
   * 逐字段等价（含 dir_path 规范化），等价性由单测锁定。
   *
   * nm-style: keep-local — 默认规则行构造契约（等价性注记）由单测 3 处直接构造期望行，
   * 内联会丢注记且须改测试。
   * 错误通道迁移四期：Path.normalize 失败走返回值通道（输入来自已入库路径），决定权交给上层。
   */
    buildDefault(dirPath: string): Result<WorkplaceDirRule, AppError> {
        const normalized = Path.normalize(dirPath);
        if (!normalized.ok) return Result.err(normalized.error);
        return Result.ok({
            dirPath: normalized.value,
            ruleEnabled: true,
            sortField: DEFAULT_WORKPLACE_DIR_RULE.sortField,
            sortOrder: DEFAULT_WORKPLACE_DIR_RULE.sortOrder,
            headCount: DEFAULT_WORKPLACE_DIR_RULE.headCount,
            tailCount: DEFAULT_WORKPLACE_DIR_RULE.tailCount,
            fillPolicy: DEFAULT_WORKPLACE_DIR_RULE.fillPolicy,
        });
    },

    /**
   * 求差补行内核：候选目录中无既有行的（跳根规则行）逐个补默认启用行。
   *
   * 写入载体由调用方注入（导入侧走 repo `upsertDirRule` 直构行，工具侧走
   * service `setDirRule`），求差 / 跳根 / 路径规范化逻辑在此共享。
   *
   * @param candidates 候选目录绝对路径集合
   * @param existing 已有规则行的目录绝对路径集合（有行即跳过，含 rule_off 不覆盖）
   * @param writeDefaultRule 写入一条默认启用行的载体；Err 即中断补行并原样接力
   */
    async backfillMissing(candidates: readonly string[], existing: ReadonlySet<string>, writeDefaultRule: WriteDefaultDirRule): Promise<Result<void, AppError>> {
        for (const candidate of candidates) {
            const normalized = Path.normalize(candidate);
            if (!normalized.ok) return Result.err(normalized.error);
            const dirPath = normalized.value;
            if (existing.has(dirPath)) {
                continue;
            }
            const written = await writeDefaultRule(dirPath);
            if (!written.ok) return Result.err(written.error);
        }
        return Result.ok(undefined);
    },

    /**
   * 导入事务内补目录规则默认行。
   *
   * 统一路径模型（变更点 35）：规则行以树内绝对路径为键（dir_path），按 targetDir
   * 派生目录链直接 upsert dir_rule，无 scope 维度。目录全集含 targetDir 自身；
   * targetDir 自身的规则行若已存在则跳过（内核按 existing 求差），其子目录照常求差补行。
   */
    async ensure(deps: EnsureImportDirRulesDeps): Promise<void> {
        const { vfsRepo, workplaceRepo, directoryPath } = deps;
        try {
            const normalizedPrefix = Path.normalize(directoryPath);
            if (!normalizedPrefix.ok) {
                log.warn(`best-effort 补目录规则行失败（directory=${directoryPath}）`, { error: normalizedPrefix.error });
                return;
            }
            const prefix = normalizedPrefix.value;
            const directories = await vfsRepo.listDirectoryPathsUnderPrefix(prefix);
            const existing = new Set<string>();
            for (const rule of await workplaceRepo.listDirRulesUnderPrefix(prefix)) {
                const normalized = Path.normalize(rule.dirPath);
                if (!normalized.ok) {
                    log.warn(`best-effort 补目录规则行失败（directory=${directoryPath}）`, { error: normalized.error });
                    return;
                }
                existing.add(normalized.value);
            }
            // nm-style: keep-closure — API 契约要求闭包形态：匹配具名回调类型 WriteDefaultDirRule 注入 ImportDirRules.backfillMissing；绑定的 workplaceRepo 是每次 ensure 的逐调用配置，提升模块级后调用点仍要包一层适配闭包，纯搬家。
            const writeDefaultRule = async (dirPath: string): Promise<Result<void, AppError>> => {
                const rule = ImportDirRules.buildDefault(dirPath);
                if (!rule.ok) {
                    // 逐目录容错（PRD 需求 4）：单个目录补行失败只 warn 并跳过，
                    // 不阻断剩余目录补行；外层整体 try/catch 仍是兜底。
                    log.warn(`补目录规则行失败（directory=${dirPath}）`, { error: rule.error });
                    return Result.ok(undefined);
                }
                try {
                    await workplaceRepo.upsertDirRule(rule.value);
                } catch (error) {
                    log.warn(`补目录规则行失败（directory=${dirPath}）`, { error });
                }
                return Result.ok(undefined);
            };
            const backfilled = await ImportDirRules.backfillMissing(directories, existing, writeDefaultRule);
            if (!backfilled.ok) {
                log.warn(`best-effort 补目录规则行失败（directory=${directoryPath}）`, { error: backfilled.error });
            }
        } catch (error) {
            // 吞错但不无声：目录/文件已落库（同事务），补规则失败不阻断导入主流程。
            log.warn(`best-effort 补目录规则行失败（directory=${directoryPath}）`, { error });
        }
    },
} as const;

type WriteDefaultDirRule = (dirPath: string) => Promise<Result<void, AppError>>;

/** {@link ImportDirRules.ensure} 依赖。 */
interface EnsureImportDirRulesDeps {
    /** 事务级 VFS repo（用于查导入前缀下的目录全集）。 */
    readonly vfsRepo: VfsEntryRepository;
    /** 事务级 workplace repo（用于读已有行 / 补默认行）。 */
    readonly workplaceRepo: WorkplaceRepository;
    /** 导入目标目录（绝对路径前缀，含自身）。 */
    readonly directoryPath: string;
}
