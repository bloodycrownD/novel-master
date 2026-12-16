/**
 * 导入链路目录规则补行的纯内核：构造默认行、候选目录求差出缺行清单。
 *
 * 本模块零 IO：取数（查目录全集 / 读已有行）与写入默认行都在调用方管理器——
 * 导入侧 `domain/manager/vfs/ensure-import-dir-rules`（repo `upsertDirRule`）、
 * 工具侧 `domain/manager/tool/overflow-sink`（service `setDirRule`）共用本内核。
 *
 * @module domain/component/vfs/import-dir-rules-calculator
 */

import { Path } from "@/api/common/path.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/api/model/workplace/default-dir-rule.js";

/** 目录规则补行纯内核集合（构造默认行 / 求差出缺行清单）。 */
export const ImportDirRulesCalculator = {
    /**
   * 构造「默认启用」目录规则行。
   *
   * 必须与目录规则写入（`setDirRule`，无既有行时）的产物逐字段等价
   * （含 dir_path 规范化），等价性由单测锁定。
   *
   * nm-style: keep-local — 默认规则行构造契约（等价性注记）由单测 3 处直接构造期望行，
   * 内联会丢注记且须改测试。
   * Path.normalize 失败走返回值通道（输入来自已入库路径），决定权交给上层。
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
   * 求差补行清单内核：候选目录逐个规范化后与已有行求差，按候选顺序给出
   * 无行目录的规范化绝对路径清单（已有行——含 rule_off——即跳过）。
   *
   * 写入由调用方管理器按清单顺序执行：导入侧走 repo `upsertDirRule` 直构行，
   * 工具侧走 service `setDirRule`；求差 / 路径规范化逻辑在此共享。
   *
   * @param candidates 候选目录绝对路径集合
   * @param existing 已有规则行的目录绝对路径集合（有行即跳过，含 rule_off 不覆盖）
   * @returns 按候选顺序排列、需补默认行的规范化目录绝对路径；候选规范化失败即整单报错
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
