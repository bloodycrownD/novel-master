/**
 * Default search parts service（layer-exports-plan §3.1 根出口表 H1 §4-08）：
 * 模板校验与 curl 导入的服务单例，方法体一行转调
 * `domain/component/tool/search` 零件本体——参数原样、返回原对象、错误码不变。
 *
 * @module api/service/search/impl/search-parts.service
 */

import { SearchEngine } from "@/internal/domain/component/tool/search/types.js";
import { CurlImport } from "@/internal/domain/component/tool/search/curl-import.js";
import type { SearchPartsService } from "../port/search-parts.port.js";

/** 无状态纯规则单例（编辑界面直连，无 conn 依赖）。 */
export const SearchParts: SearchPartsService = {
    validateTemplate(raw) {
        return SearchEngine.validateTemplate(raw);
    },
    parseCurl(text) {
        return CurlImport.parseCommand(text);
    },
};
