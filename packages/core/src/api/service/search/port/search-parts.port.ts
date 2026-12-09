/**
 * 搜索引擎模板校验零件服务 port（layer-exports-plan §3.1 根出口表
 * H1 §4-08）：模板校验逐字转调 `domain/component/tool/search` 本体，返回值与
 * 错误码不变。curl 导入已改 `@novel-master/core/common` 直接导出
 * （CurlImport.parseCommand），不再占端口成员。
 *
 * @module api/service/search/port/search-parts.port
 */

import type { SearchTemplateValidationError } from "@/internal/domain/component/tool/search/types.js";

import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { CurlCommandDraft, CurlParseError } from "@/api/common/search/curl-import.js";
import type { Result } from "@/api/common/errors/either.js";

/** 解析的已知失败沿原零件的 `Result` 通道回传（curl 草稿类型随零件转出）。 */
export type { CurlCommandDraft, CurlParseError };

/**
 * 搜索引擎编辑零件服务（无状态纯规则，单例经服务出口转出）。
 */
export interface SearchPartsService {
    /** 保存前模板统一校验（Result 失败直接展示原因，错误码不变）。 */
    validateTemplate(raw: unknown): Result<SearchEngineTemplate, SearchTemplateValidationError>;
}
