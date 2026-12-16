/**
 * Desktop renderer 对 `@novel-master/core/model/workplace` 与 `@novel-master/core/service/workplace` 的具名薄再导出。
 * 禁止 `export *`；禁止 WorkplaceServiceFactory 等工厂。
 *
 * core 侧 label 函数已返回 descriptor（G3.2）：本层经 `coreT` 翻译成 string
 * 再导出，renderer 消费点零改动。
 */

import { type CoreSet, CoreServices } from "@novel-master/core/registry";
import { coreT } from "./core-i18n.js";

// 原出口单例 WorkplaceOpsService 随对象装配撤除（方案「带业务的零件」表），改经登记表
// 常驻行 workplaceOps 取（跨 install 换代保留，成员同名同签名）。显式注解（TS2883）：
// 端口类型不经核心包出口转出，推断类型声明 emit 具不了名。
const workplaceOps: CoreSet["workplaceOpsService"] = CoreServices.get("workplaceOpsService");

// nm-style: keep-public — desktop shared/logic 是唯一的 core-descriptor→string 翻译边界（apps/desktop/renderer 零 `@novel-master/core` import）；与同文件 inclusionModeLabel / displayStateLabel 三件套同构，唯一调用点 vfs-tree-utils 同时消费这三者。
export function ruleStateLabel(state: Parameters<typeof workplaceOps.ruleStateLabel>[0]): string {
    return coreT(workplaceOps.ruleStateLabel(state));
}

// nm-style: keep-public — 与同文件 ruleStateLabel 同构的翻译边界三件套（core-descriptor→string），唯一调用点 vfs-tree-utils 同时消费三者；拆掉一件会拆散同构组。
export function inclusionModeLabel(mode: Parameters<typeof workplaceOps.inclusionModeLabel>[0]): string {
    return coreT(workplaceOps.inclusionModeLabel(mode));
}

// nm-style: keep-public — 与同文件 ruleStateLabel 同构的翻译边界三件套（core-descriptor→string），唯一调用点 vfs-tree-utils 同时消费三者；拆掉一件会拆散同构组。
export function displayStateLabel(state: Parameters<typeof workplaceOps.displayStateLabel>[0]): string {
    return coreT(workplaceOps.displayStateLabel(state));
}

export { DEFAULT_WORKPLACE_DIR_RULE } from "@novel-master/core/model/workplace";
