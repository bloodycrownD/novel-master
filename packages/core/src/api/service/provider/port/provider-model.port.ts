/**
 * Provider model 域对外服务端口契约（原 service/provider/port.ts 拆分落位：
 * 现存 provider / provider-model 两组；model-request / model-retry-policy /
 * model-request-options 已降级进 internal/domain/manager/provider）。
 *
 * @module api/service/provider/port/provider-model.port
 */

import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { CreateSavedModelInput } from "@/internal/domain/model/provider/provider-service-types.js";
import type { SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ModelPickerRows } from "@/internal/domain/model/provider/model-picker.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";
/** 选择器行类型随端口转出。 */
export type { ModelPickerRow, ModelPickerRows, ModelPickerCurrentDto } from "@/internal/domain/model/provider/model-picker.js";

export interface ProviderModelService {
    /**
     * 向服务商拉取模型列表，拉到的名单直接返回，不落库。
     * 同一服务商已有在途拉取时返回同一个 Promise（兑现同一个在途请求）；结果从在途请求上等，终止也从它上面发。
     */
    fetch(providerId: string): Promise<InFlightRequest<FetchedModel[]>>;
    /** 已知失败走返回值（五期门⑦）：模型名非法收 `Result.err`；未知异常仍抛。 */
    save(input: CreateSavedModelInput): Promise<Result<SavedModel, AppError>>;
    /** 管理列表：全量（含已关闭），模型管理页签消费。 */
    savedList(providerId: string): Promise<Result<SavedModel[], AppError>>;
    /** 可选列表：仅启用模型（`savedList` 过滤 `enabled`），模型选择/默认模型/智能体编辑下拉消费。 */
    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>>;
    /** When `modelName` is omitted, existing model name is kept. */
    editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>>;
    deleteSaved(savedModelId: string): Promise<Result<void, AppError>>;
    /** 启用/关闭开关（管理路径）：关闭的模型也能重新打开——本方法不做 enabled 前置校验。 */
    setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>>;

    updateSettings(
        savedModelId: string,
        patch: SavedModelSettingsPatch
    ): Promise<Result<SavedModel, AppError>>;

    resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>>;

    getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>>;
    getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>>;
    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>>;
    /**
     * 模型选择器行（service-rules §二 R19，两端三处镜像合并后的一份）：全服务商可选模型
     * 行（duplicate 查重 subtitle=vendorModelId、label 按 zh-CN 排序）；传 currentId 时
     * 解析 currentModel（悬空指针省略）、传 selectedId 时关闭态选中行插回。
     * 返回形状是两端口形状的超集：desktop 读 currentId/currentModel、mobile 读 selectedId。
     */
    modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>>;
    /**
     * 设置默认模型：UUID 校验 + 「已关闭的模型不允许设为默认」（错误键 PROVIDER_MODEL_UNAVAILABLE，
     * 裁决⑦统一进核心、两端都生效）+ 当前模型指针写入（含 prompt 占用失效副作用）。
     */
    setDefaultModel(params: { savedModelId: string }): Promise<Result<void, AppError>>;
}
