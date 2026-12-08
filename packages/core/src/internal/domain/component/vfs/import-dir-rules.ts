/**
 * 导入链路目录规则补行的纯内核：构造默认行、候选目录求差补行。
 *
 * IO 编排（导入事务内查目录全集 / 读已有行）在 `domain/manager/vfs/ensure-import-dir-rules`；
 * 本模块零 IO（写入载体由调用方注入），工具侧（overflow-sink）与导入侧共用。
 *
 * @module domain/component/vfs/import-dir-rules
 */

import { Path } from "@/api/common/path.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { WorkplaceDirRule } from "@/api/model/workplace/workplace-types.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/api/model/workplace/default-dir-rule.js";

/** 写入一条默认启用行的载体；Err 即中断补行并原样接力。 */
export type WriteDefaultDirRule = (dirPath: string) => Promise<Result<void, AppError>>;

/** 目录规则补行纯内核集合（构造默认行 / 求差补行）。 */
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
} as const;
