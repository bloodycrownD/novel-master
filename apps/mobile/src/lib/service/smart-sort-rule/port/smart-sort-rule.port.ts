/**
 * 智能排序规则域服务端口：core 的 SmartSortRuleService 以手机端窄句柄露出（成员名
 * 原样保留，`rule` 只是两个智能排序屏实际调用的小方法）；编辑器草稿校验与匹配测试
 * 收进本行两个转调成员。实现住 `impl/smart-sort-rule.service.ts`。
 */
import type {CreateSmartSortRuleInput, SmartSortCaptureKind, SmartSortRule, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams} from '@novel-master/core/model/smart-sort-rule';
import type {MatchSmartSortPatternResult} from '@novel-master/core/service/smart-sort-rule';
import type {AppError, Result} from '@novel-master/core/common';
/**
 * 规则服务的手机端窄句柄：SmartSortRulesScreen / SmartSortRuleEditorScreen 实际
 * 调用的小方法（查询/增改删/启停/重排/恢复默认），逐调用点镜像
 * core SmartSortRuleService（core 完整服务值结构上可赋给本接口）。
 */
export interface SmartSortRuleHandle {
    queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>>;
    insert(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;
    updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<void, AppError>>;
    deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<void, AppError>>;
    setEnabledByParams(params: {readonly ids: readonly number[]; readonly enabled: boolean}): Promise<Result<void, AppError>>;
    reorderByIds(orderedIds: readonly number[]): Promise<Result<void, AppError>>;
    /** 清空全部规则并重新种入出厂内置规则。 */
    resetDefaults(): Promise<Result<void, AppError>>;
}

/** 草稿校验入参（核心 SmartSortParts.validateDraft 首参同形镜像；核心类型不占公开面，形状随本行自有）。 */
export interface SmartSortDraftFields {
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    readonly captureKind?: SmartSortCaptureKind;
}

/** 匹配测试入参（核心 SmartSortPatternMatchParams 同形镜像：零件 match(pattern, flags, text, captureKind) 的对象形态）。 */
export interface SmartSortPatternMatchParams {
    readonly pattern: string;
    readonly flags: string;
    readonly text: string;
    readonly captureKind?: SmartSortCaptureKind;
}

/** 匹配测试结果（类型随核心零件转出，屏经本域出口取用，不再直引 core/service）。 */
export type {MatchSmartSortPatternResult};

export interface SmartSortRuleDomainService {
    readonly rule: SmartSortRuleHandle;
    /** 草稿校验（非法正则/flags/捕获组——smart 档才强制捕获组）：核心零件一行转调，成员名逐字保留。 */
    validateDraft(fields: SmartSortDraftFields, options?: {id?: number}): Result<void, AppError>;
    /** 测试预览匹配（SmartSortPatternScanner 收核心后屏经本行转调）。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult;
}
