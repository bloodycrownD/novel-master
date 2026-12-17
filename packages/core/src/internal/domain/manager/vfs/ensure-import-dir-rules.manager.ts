/**
 * 导入链路的目录规则补写编排（IO 段）。
 *
 * 导入（角色卡 / ZIP）产生的所有新增目录（含任意深度嵌套）默认开启目录规则，
 * 由本管理器在导入事务内、文件全部写入之后统一保证：取导入目标前缀下的全部
 * 目录条目，对规则仍是默认值的目录补写显式默认规则。
 * 默认规则构造与求差的纯内核在 `domain/component/vfs/import-dir-rules-calculator`。
 *
 * 错误口径：逐目录 try/catch + `console.warn`（单个目录补写失败只跳过该目录，
 * 不阻断剩余目录补写），外层再包整体 try/catch 兜底 warn（best-effort——文件已
 * 落库，补写失败不应让导入报错）。
 *
 * 事务范围行：事务内实例经 scope.get("importDirRuleEnsurer") 取，容器换成事务
 * 范围容器后仓储自动绑定事务连接；方法与事务外同一签名。
 *
 * @module domain/manager/vfs/ensure-import-dir-rules
 */

import { Path } from "@/api/common/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { ImportDirRulesCalculator } from "@/internal/domain/component/vfs/import-dir-rules-calculator.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { LogFactory } from "@/api/common/log/logger.js";

const log = LogFactory.create("vfs.import-dir-rules");

/** 导入事务内目录规则补写编排。 */
export class ImportDirRuleEnsurer extends BaseManager {
    protected readonly row = "importDirRuleEnsurer";

    /**
     * 导入事务内补写目录默认规则。
     *
     * 统一路径模型：按 targetDir 前缀取条目元信息；目录条目里规则不是默认值的
     * 跳过（含显式关闭），其余经 vfsMetaManager.update 写入显式默认规则。
     */
    async ensure(p: { /** 导入目标目录（绝对路径前缀，含自身）。 */ readonly directoryPath: string }): Promise<void> {
        const { directoryPath } = p;
        const vfsRepo = this.container.get("vfsEntryRepository");
        const vfsMetaManager = this.container.get("vfsMetaManager");
        try {
            const normalizedPrefix = Path.normalize(directoryPath);
            if (!normalizedPrefix.ok) {
                log.warn(`best-effort 补目录规则失败（directory=${directoryPath}）`, { error: normalizedPrefix.error });
                return;
            }
            const entriesResult = await vfsRepo.listEntryMetaUnderPrefix(normalizedPrefix.value);
            if (!entriesResult.ok) {
                log.warn(`best-effort 补目录规则失败（directory=${directoryPath}）`, { error: entriesResult.error });
                return;
            }
            const directories: string[] = [];
            const existing = new Set<string>();
            for (const entry of entriesResult.value) {
                if (entry.kind !== "directory") {
                    continue;
                }
                const normalized = Path.normalize(entry.path);
                if (!normalized.ok) {
                    log.warn(`best-effort 补目录规则失败（directory=${directoryPath}）`, { error: normalized.error });
                    return;
                }
                directories.push(normalized.value);
                if (!VfsRuleCodec.isDefault(entry.rule)) {
                    existing.add(normalized.value);
                }
            }
            const missing = ImportDirRulesCalculator.missingDirs(directories, existing);
            if (!missing.ok) {
                log.warn(`best-effort 补目录规则失败（directory=${directoryPath}）`, { error: missing.error });
                return;
            }
            for (const dirPath of missing.value) {
                const updated = await vfsMetaManager.update(dirPath, { rule: ImportDirRulesCalculator.buildDefault() });
                if (!updated.ok) {
                    // 逐目录容错：单个目录补写失败只 warn 并跳过，不阻断剩余目录补写。
                    log.warn(`补目录规则失败（directory=${dirPath}）`, { error: updated.error });
                }
            }
        } catch (error) {
            // 吞错但不无声：目录/文件已落库（同事务），补规则失败不阻断导入主流程。
            log.warn(`best-effort 补目录规则失败（directory=${directoryPath}）`, { error });
        }
    }
}
