/**
 * 搜索引擎模板校验 / curl 导入零件服务 port（layer-exports-plan §3.1 根出口表
 * H1 §4-08）：模板校验与 curl 命令解析逐字转调
 * `domain/component/tool/search` 本体，返回值与错误码不变。
 *
 * @module api/service/search/port/search-parts.port
 */

import type { SearchTemplateValidationError } from "@/internal/domain/component/tool/search/types.js";

import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { CurlCommandDraft, CurlParseError } from "@/internal/domain/component/tool/search/curl-import.js";
import type { Result } from "@/api/common/errors/either.js";

/** 校验 / 解析的已知失败沿原零件的 `Result` 通道回传。 */
export type { CurlCommandDraft, CurlParseError };

/**
 * 搜索引擎编辑零件服务（无状态纯规则，单例经服务出口转出）。
 */
export interface SearchPartsService {
    /** 保存前模板统一校验（Result 失败直接展示原因，错误码不变）。 */
    validateTemplate(raw: unknown): Result<SearchEngineTemplate, SearchTemplateValidationError>;

    /** curl 命令文本 → 引擎草稿（纯解析，`-X`/`-H`/`-d`/`--data-raw`/`-G`）。 */
    parseCurl(text: string): Result<CurlCommandDraft, CurlParseError>;
}
