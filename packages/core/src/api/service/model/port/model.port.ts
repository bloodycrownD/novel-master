/**
 * Provider model 域对外服务端口契约：方法名与模型管理器、拉取管理器一一对应，
 * 实现只做转手（原 service/provider/port.ts 拆分落位：现存 provider / model 两组）。
 *
 * @module api/service/model/port/model.port
 */

import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Model } from "@/api/model/provider/model.js";
import type { CreateModelInput, ModelQueryParams, UpdateModelInput } from "@/internal/domain/model/model/model-service-types.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ModelPickerRow } from "@/internal/domain/model/model/model-picker.js";

/** 选择器行类型随端口转出。 */
export type { ModelPickerRow } from "@/internal/domain/model/model/model-picker.js";

export interface ModelService {
    /**
     * 向服务商拉取模型列表，拉到的名单直接返回，不落库。
     * 同一服务商已有在途拉取时返回同一个 Promise（兑现同一个在途请求）；结果从在途请求上等，终止也从它上面发。
     */
    fetchByProviderId(providerId: string): Promise<InFlightRequest<FetchedModel[]>>;

    /** 新增一个模型；省略展示名时用模型编号，同一服务商下重名会被拒。 */
    insert(input: CreateModelInput): Promise<Result<Model, AppError>>;

    /** 按条件列模型；条件都可省略，要「某服务商下已启用的」就传 { providerId, enabled: true }。 */
    queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>>;

    /** 按编号取一个模型；没有这一行时返回 null。 */
    queryById(savedModelId: string): Promise<Result<Model | null, AppError>>;

    /** 会话现在该用的模型：智能体定义 pin 的模型优先，会话记录的兜底模型其次；会话不存在、没绑智能体、两边都没配模型、模型查不到都报错。 */
    queryBySession(sessionId: string): Promise<Result<Model, AppError>>;

    /** 改一个模型：改名、开关、改设置、恢复默认上下文窗口；没给的字段不动，返回改完的模型。 */
    updateByParams(input: UpdateModelInput): Promise<Result<Model, AppError>>;

    /** 删一个模型；没有这一行时报找不到。 */
    deleteById(savedModelId: string): Promise<Result<void, AppError>>;

    /** 模型下拉选项框要的行：所有服务商下已启用的模型，按显示名排序。 */
    queryValidModels(): Promise<Result<ModelPickerRow[], AppError>>;

    /**
     * 设为当前模型：编号校验 + 「已关闭的模型不允许设为当前」（错误键 PROVIDER_MODEL_UNAVAILABLE，
     * 裁决⑦统一进核心、两端都生效）+ 当前模型指针写入（含 prompt 占用失效副作用）。
     */
    updateDefaultById(savedModelId: string): Promise<Result<void, AppError>>;
}
