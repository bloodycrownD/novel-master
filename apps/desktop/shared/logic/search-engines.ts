/**
 * Desktop renderer 对 `@novel-master/core/model/search` 与 `@novel-master/core/service/search` 搜索引擎模板 / 草稿解析能力的
 * 具名薄再导出（X1 门禁：renderer 不得直连 core）。禁止 `export *`。
 *
 * 引擎实例 id 已动态化（六预置 ∪ `duckduckgo` ∪ customEngines 现存 id）：
 * 旧静态清单 `ENGINE_IDS` / `KEY_ENGINE_IDS` 与 `EngineId` / `KeyEngineId`
 * 收窄类型已退役——需要清单 / 顺序 / needsKey 时读配置 DTO（core
 * `readConfig()` 的同构形状），不再从本模块取常量。
 */

export type { CustomEngineDef, SearchEngineTemplate } from "@novel-master/core/model/search";

export { PRESET_ENGINE_TEMPLATES } from "@novel-master/core/model/search";

import { CoreServices } from "@novel-master/core/registry";

// 对象装配：原出口模块级单例 SearchParts 删除（不许模块级导出实例），改经登记表
// 常驻行 searchParts 取（与同目录 chat.ts / smart-sort.ts / vfs.ts / workplace.ts 同款：
// 行体惰性现造、跨 install 换代保留，成员 validateTemplate / parseCurlImport 同名同
// 签名，消费点零改动）。实现类不再转出——两端不直接调零件，只经服务（spec 红线）。
export const SearchParts = CoreServices.get("searchPartsService");
// CurlImportParser 已收回核心内部（service-rules §一表 19）：curl 导入解析改经
// parseCurlImport 服务成员（IPC 端点 nm:search/parseCurlImport）。
