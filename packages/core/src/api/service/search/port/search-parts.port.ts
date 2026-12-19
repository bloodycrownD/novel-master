/**
 * 搜索引擎编辑零件服务 port（layer-exports-plan §3.1 根出口表
 * H1 §4-08）：模板校验与 curl 导入解析逐字转调
 * `domain/component/tool/search` 本体，返回值与错误码不变。
 *
 * @module api/service/search/port/search-parts.port
 */

import type { SearchTemplateValidationError } from "@/internal/domain/component/tool/search/search-engine.validator.js";
import type { CurlCommandDraft, CurlParseError } from "@/internal/domain/component/tool/search/curl-import.parser.js";

import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { Result } from "@/api/common/errors/result.js";

/** 解析的已知失败沿原零件的 `Result` 通道回传（curl 草稿类型随零件同居 internal）。 */
export type { CurlCommandDraft, CurlParseError };

/**
 * 搜索引擎编辑零件服务（无状态纯规则；实例经登记表 searchParts 行取，模块级单例随对象装配删除）。
 */
export interface SearchPartsService {
    /** 保存前模板统一校验（Result 失败直接展示原因，错误码不变）。 */
    validateTemplate(raw: unknown): Result<SearchEngineTemplate, SearchTemplateValidationError>;

    /** 解析一条 curl 命令为表单草稿（service-rules §一表 19 扩员；纯解析，不写 KKV / secret 表）。 */
    parseCurlImport(text: string): Result<CurlCommandDraft, CurlParseError>;
}
