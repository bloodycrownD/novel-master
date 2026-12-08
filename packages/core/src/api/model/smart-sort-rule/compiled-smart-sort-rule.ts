/**
 * 归属例外（check-public-ownership）：CompiledSmartSortRule 是
 * SmartSortRuleCompiler.compile 的返回类型，本域出口不可拆——类型本体随
 * workplace 类型契约住 api/model/workplace/workplace-types，此处按域内同树
 * 转出（api/model 内部转发，不再跨回 internal）。
 */
export type { CompiledSmartSortRule } from "../workplace/workplace-types.js";
