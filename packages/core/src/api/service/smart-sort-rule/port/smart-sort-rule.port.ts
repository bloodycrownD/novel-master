/**
 * Smart sort rule application service port（对外服务接口；数据类型在
 * `domain/model/smart-sort-rule/smart-sort-rule-service-types`）。
 *
 * @module api/service/smart-sort-rule/port/smart-sort-rule.port
 */

import type { CompiledSmartSortRule } from "@/internal/domain/component/workplace/smart-sort.js";
import type { SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { SmartSortRuleBundleDocument } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-io.js";
import type { SmartSortRuleMoveTarget } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-service-types.js";
import type { MatchSmartSortPatternResult, SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";
import type { SmartSortImportOutcome } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";
import type { CreateSmartSortRuleInput, UpdateSmartSortRuleInput } from "@/api/model/smart-sort-rule/smart-sort-rule.schema.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { SmartSortRuleMoveTarget, SmartSortRulePreviewDraft, SmartSortRulePreviewLine, SmartSortRulePreviewResult } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule-service-types.js";
/** R5 编排成员的出入类型（internal 同居转出，既有导入路径不变）。 */
export type { SmartSortImportOutcome } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";

/**
 * Application service for smart sort rules (flat table, spec D2).
 *
 * @remarks 已知失败（校验不通过、规则不存在、builtin 保护、撞号）走
 * `Result.err(AppError)`；未知异常（含事务回滚）仍走 throw。
 */
export interface SmartSortRuleService {
    listRules(): Promise<Result<SmartSortRule[], AppError>>;

    createRule(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;

    updateRule(ruleId: string, patch: UpdateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;

    /** 删除用户规则；`builtin-` 前缀一律拒绝（仅可禁用，spec D3）。 */
    deleteRule(ruleId: string): Promise<Result<void, AppError>>;

    /** 批量删除；任一 `builtin-` 前缀则整体拒绝。 */
    deleteBatch(ruleIds: readonly string[]): Promise<Result<void, AppError>>;

    setEnabled(ruleId: string, enabled: boolean): Promise<Result<SmartSortRule, AppError>>;

    setEnabledBatch(ruleIds: readonly string[], enabled: boolean): Promise<Result<void, AppError>>;

    /** 调序（整表重编号，D2）；返回重排后的全量列表。 */
    moveRule(ruleId: string, to: SmartSortRuleMoveTarget): Promise<Result<SmartSortRule[], AppError>>;

    /** 按给定 id 顺序整表重排（须恰好覆盖全部规则）。 */
    reorderRules(orderedIds: readonly string[]): Promise<Result<SmartSortRule[], AppError>>;

    /** 全量导出（按 sortOrder）为 bundle 文档。 */
    exportRules(): Promise<Result<SmartSortRuleBundleDocument, AppError>>;

    /** 替换式导入（清空全部含内置 → 按文件顺序插入，D10）。 */
    importRules(raw: unknown): Promise<Result<SmartSortRule[], AppError>>;

    /** 删除 `builtin-%` 后重灌内置规则，用户规则不动。 */
    resetDefaults(): Promise<Result<void, AppError>>;

    /** 启用规则按 sortOrder 预编译（workplace 排序输入）；编译失败走 `Result.err`。 */
    listCompiledRules(): Promise<Result<CompiledSmartSortRule[], AppError>>;

    /** 全量导出为 YAML 字符串（bundle → yaml，R5；对话框与文件名是两端平台壳）。 */
    exportYaml(): Promise<Result<string, AppError>>;

    /**
     * 解析 YAML 文本并替换式导入（parse→importRules→错误归一串进核心，R5）。
     * 失败载荷与两端原编排逐字同构（`Errors.normalizeSmartSortImport` 产物，
     * 存储/事务类故障原样上抛、其余套「YAML 无效」前缀——红线 R8 文案不变）。
     */
    importYaml(text: string): Promise<Result<SmartSortImportOutcome, Error>>;

    /** 正则匹配测试预览（R5；签名以 match-smart-sort-pattern 零件成员为准，非法正则内联 ok:false）。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult;
}
