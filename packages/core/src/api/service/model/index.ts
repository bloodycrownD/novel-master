/**
 * 模型域对外服务出口：已保存模型的增删改查，和向模型发请求。
 *
 * @module api/service/model/index
 */

export type { ModelService } from "./port/model.port.js";
export type { ModelRequestParams, ModelRequestService } from "./port/model-request.port.js";
export type { CreateModelInput, ModelQueryParams, UpdateModelInput } from "@/internal/domain/model/model/model-service-types.js";
export type { ModelPickerRow } from "@/internal/domain/model/model/model-picker.js";
