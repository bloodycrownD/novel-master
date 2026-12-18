/**
 * Default search parts service（layer-exports-plan §3.1 根出口表 H1 §4-08）：
 * 模板校验与 curl 导入解析的服务，方法体一行转调
 * `domain/component/tool/search` 零件本体——参数原样、返回原对象、错误码不变
 * （对象字面量改类 + parseCurlImport 扩员，service-rules §一表 19 / §5.1；
 * 对象装配：模块级单例 SearchParts 删除，实例经登记表 searchParts 行取）。
 *
 * @module api/service/search/impl/search-parts.service
 */

import { SearchEngineValidator } from "@/internal/domain/component/tool/search/search-engine.validator.js";
import { CurlImportParser } from "@/internal/domain/component/tool/search/curl-import.parser.js";
import type { SearchPartsService } from "../port/search-parts.port.js";

/** 无状态纯规则服务（编辑界面直连，无 conn 依赖）。 */
export class DefaultSearchPartsService implements SearchPartsService {
    validateTemplate(raw: unknown) {
        return SearchEngineValidator.validateTemplate(raw);
    }

    // nm-style: keep-public — R4 跨层唯一入口：CurlImportParser 住 core internal，生产调用方在 desktop IPC（search.ts 经登记表 searchParts 行消费），薄门面保留。
    parseCurlImport(text: string) {
        return CurlImportParser.parseCommand(text);
    }
}

