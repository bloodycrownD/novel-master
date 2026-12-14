/**
 * 导入链路的目录规则补行编排（IO 段）。
 *
 * 导入（角色卡 / ZIP）产生的所有新增目录（含任意深度嵌套）默认开启目录规则，
 * 由本管理器在导入事务内、文件全部写入之后统一保证：取导入目标前缀下的
 * 全部目录，与 workplace 规则表已有行求差，对无行目录补一条默认启用规则行。
 * 求差 / 构造默认行的纯内核在 `domain/component/vfs/import-dir-rules`。
 *
 * 错误口径：逐目录 try/catch + `console.warn`（单个目录补行失败只跳过该目录，
 * 不阻断剩余目录补行，见 PRD 需求 4），外层再包整体 try/catch 兜底 warn
 * （对齐 clear-session-prompt-caches 的 best-effort 口径——文件已落库，补行
 * 失败不应让导入报错）。差异须注意：它在事务提交后吞错，本管理器在事务**内**
 * 吞错，依赖 SQLite 语句级失败不自动 ROLLBACK、后续语句可继续提交的行为
 * （由 T-I5 故障注入用例守卫）。
 *
 * 对象装配拍板② + D.1：原对象字面量补成类，登记内部行 importDirRuleEnsurer
 * （构造零参）——全部调用方都在事务回调里，只留 InTransaction 形态；仓储
 * （entry / workplace）在方法体内经取件口取（workplace 可被测试缝
 * vfsIoTestHook.createWorkplaceRepo 替换做故障注入），调用时才知道的值（目录路径）
 * 是方法参数。
 *
 * @module domain/manager/vfs/ensure-import-dir-rules
 */

import { Path } from "@/api/common/path.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { ImportDirRules } from "@/internal/domain/component/vfs/import-dir-rules.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import type { VfsIoTestHook } from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { LogFactory } from "@/api/common/log/logger.js";

const log = LogFactory.create("vfs.import-dir-rules");

/** 导入事务内目录规则补行编排。 */
export class ImportDirRuleEnsurer {
    /** 导入测试缝（可选条目 vfsIoTestHook；生产未装 = undefined，测试经登记表 register 注入）。 */
    private get testHook(): VfsIoTestHook | undefined { return CoreContainer.get("vfsIoTestHook"); }

    /**
   * 导入事务内补目录规则默认行。
   *
   * 统一路径模型：规则行以树内绝对路径为键（dir_path），按 targetDir
   * 派生目录链直接 upsert dir_rule，无 scope 维度。目录全集含 targetDir 自身；
   * targetDir 自身的规则行若已存在则跳过（内核按 existing 求差），其子目录照常求差补行。
   */
    @Transactional
    async ensureInTransaction(repos: TxRepositories, p: { /** 导入目标目录（绝对路径前缀，含自身）。 */ readonly directoryPath: string }): Promise<void> {
        const { directoryPath } = p;
        const vfsRepo = repos.get(SqliteVfsEntryRepository);
        // 测试缝 createWorkplaceRepo 替换事务内 workplace repo（故障注入），缺省 tx.get 直取——原 zip 管理器调用点的口径随仓储取件一起搬进本管理器。
        const workplaceRepo = this.testHook?.createWorkplaceRepo ? this.testHook.createWorkplaceRepo(repos) : repos.get(SqliteWorkplaceRepository);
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
            const missing = ImportDirRules.missingDirs(directories, existing);
            if (!missing.ok) {
                log.warn(`best-effort 补目录规则行失败（directory=${directoryPath}）`, { error: missing.error });
                return;
            }
            for (const dirPath of missing.value) {
                const rule = ImportDirRules.buildDefault(dirPath);
                if (!rule.ok) {
                    // 逐目录容错（PRD 需求 4）：单个目录补行失败只 warn 并跳过，
                    // 不阻断剩余目录补行；外层整体 try/catch 仍是兜底。
                    log.warn(`补目录规则行失败（directory=${dirPath}）`, { error: rule.error });
                    continue;
                }
                try {
                    await workplaceRepo.upsertDirRule(rule.value);
                } catch (error) {
                    log.warn(`补目录规则行失败（directory=${dirPath}）`, { error });
                }
            }
        } catch (error) {
            // 吞错但不无声：目录/文件已落库（同事务），补规则失败不阻断导入主流程。
            log.warn(`best-effort 补目录规则行失败（directory=${directoryPath}）`, { error });
        }
    }
}
