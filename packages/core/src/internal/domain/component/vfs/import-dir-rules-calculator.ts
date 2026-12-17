/**
 * 导入链路目录规则补写的纯内核：构造默认目录规则、候选目录求差出缺规则清单。
 *
 * 本模块零 IO：取数（查目录条目元信息）与写入默认规则都在调用方管理器——
 * 导入侧 `domain/manager/vfs/ensure-import-dir-rules`（vfsMetaManager.update）。
 *
 * @module domain/component/vfs/import-dir-rules-calculator
 */

import { Path } from "@/api/common/path.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";

/** 目录规则补写纯内核集合（构造默认规则 / 求差出缺规则清单）。 */
export const ImportDirRulesCalculator = {
    /** 构造默认启用的目录规则（与未设过规则时读出的默认值一致）。 */
    buildDefault(): VfsEntryRule {
        return VfsRuleCodec.defaultRule("directory");
    },

    /**
     * 求差补写清单内核：候选目录逐个规范化后与已有非默认规则集求差，按候选顺序给出
     * 需补默认规则的规范化绝对路径清单（已有非默认规则即跳过，含显式关闭不覆盖）。
     *
     * @param candidates 候选目录绝对路径集合
     * @param existing 已有非默认规则的目录绝对路径集合
     * @returns 按候选顺序排列、需补默认规则的规范化目录绝对路径；候选规范化失败即整单报错
     */
    missingDirs(candidates: readonly string[], existing: ReadonlySet<string>): Result<readonly string[], AppError> {
        const missing: string[] = [];
        for (const candidate of candidates) {
            const normalized = Path.normalize(candidate);
            if (!normalized.ok) return Result.err(normalized.error);
            if (!existing.has(normalized.value)) missing.push(normalized.value);
        }
        return Result.ok(missing);
    },
} as const;
