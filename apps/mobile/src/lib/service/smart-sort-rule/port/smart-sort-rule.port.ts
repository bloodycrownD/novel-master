/**
 * 智能排序规则域服务端口：core 的 SmartSortRuleService 以手机端窄句柄露出（成员名
 * 原样保留，`rule` 只是两个智能排序屏实际调用过的八个小方法，不再是 core 服务
 * 对象），YAML 导入导出（系统文档选择器）是手机侧编排。编辑器草稿校验与匹配
 * 测试原是屏对 core 零件单例的直引（§3.3/§一表 23），现收进本行两个转调成员。
 * 实现住 `impl/smart-sort-rule.service.ts`。
 */
import type {CreateSmartSortRuleInput, SmartSortCaptureKind, SmartSortRule, UpdateSmartSortRuleInput} from '@novel-master/core/model/smart-sort-rule';
import type {MatchSmartSortPatternResult, SmartSortPartsService, SmartSortRuleMoveTarget, SmartSortRuleService} from '@novel-master/core/service/smart-sort-rule';
import type {AppError, Result} from '@novel-master/core/common';
import type {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';

/** 工厂依赖：成员名 = 登记表条目名（spec §2.2）——核心条目撞服务行名 smartSortRule，加 core 前缀；YAML 编排取登记行 yamlDocumentManager。 */
export interface SmartSortRuleServiceDeps {
    readonly coreSmartSortRule: SmartSortRuleService;
    /** 编辑器零件单例（registry 行体直供核心值，runtime 契约不扩字段——装配通道先例见 registry 构造期绑定行注释）。 */
    readonly coreSmartSortParts: SmartSortPartsService;
    readonly yamlDocumentManager: YamlDocumentManager;
}

/**
 * 规则服务的手机端窄句柄：SmartSortRulesScreen / SmartSortRuleEditorScreen 实际
 * 调用过的八个小方法（列表/建改删/启停/批量启停/调序/恢复默认），逐调用点镜像
 * core SmartSortRuleService（core 完整服务值结构上可赋给本接口）。
 */
export interface SmartSortRuleHandle {
    listRules(): Promise<SmartSortRule[]>;
    createRule(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;
    updateRule(ruleId: string, patch: UpdateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;
    /** 删除用户规则；`builtin-` 前缀一律拒绝（仅可禁用，spec D3）。 */
    deleteRule(ruleId: string): Promise<Result<void, AppError>>;
    setEnabled(ruleId: string, enabled: boolean): Promise<Result<SmartSortRule, AppError>>;
    setEnabledBatch(ruleIds: readonly string[], enabled: boolean): Promise<void>;
    /** 调序（整表重编号，D2）；返回重排后的全量列表。 */
    moveRule(ruleId: string, to: SmartSortRuleMoveTarget): Promise<Result<SmartSortRule[], AppError>>;
    /** 删除 `builtin-%` 后重灌内置规则，用户规则不动。 */
    resetDefaults(): Promise<void>;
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
    /** 草稿校验（非法正则/flags/捕获组——smart 档才强制捕获组）：核心零件一行转调，成员名逐字保留（§3.3）。 */
    validateDraft(fields: SmartSortDraftFields, options?: {ruleId?: string}): Result<void, AppError>;
    /** 测试预览匹配（§一表 23：SmartSortPattern 收核心后屏经本行转调）。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult;
    /** 用户在文档选择器取消时成功位的值为 null，否则是导入条数。 */
    importRules(): Promise<Result<number | null, Error>>;
    exportRules(): Promise<'saved' | 'cancelled'>;
}
