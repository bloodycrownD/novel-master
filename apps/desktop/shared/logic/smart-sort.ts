/**
 * 智能排序的 renderer 安全再导出薄层（照 vfs.ts 惯例）：
 * renderer 不得直接 import core（X1 gate），纯函数经 shared 再导出共享。
 * PatternInput / SmartSortHighlight 是撤出核心包的展示件（service-rules §一表
 * 24-25/边界①），本端持 smart-sort/ 目录下的本地拷贝，经本薄层转出；
 * SmartSortPatternScanner 已收回核心内部，经服务成员（matchPattern）触达，不再转出。
 */
import { CoreServices } from "@novel-master/core/registry";

// 规则服务经登记表常驻行转出（smartSortRuleService，跨 install 换代保留）：草稿校验是它的成员。
export const SmartSortParts = CoreServices.get("smartSortRuleService");
export { PatternInput } from "./smart-sort/parse-pattern-input.js";
export { SmartSortHighlight } from "./smart-sort/split-smart-sort-highlight-segments.js";
