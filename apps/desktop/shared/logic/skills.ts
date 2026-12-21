/**
 * Desktop renderer 对 `@novel-master/core/model/skills` 与 `@novel-master/core/service/skills` 的具名薄再导出。
 * 禁止 `export *`；只放纯函数/类型，工厂与服务须走 IPC。
 *
 * core 侧 `SkillName.validate` 返回 Result（Err 带可翻译 descriptor）：本层经
 * `ErrorMessage.userOf` + `coreT` 翻译成 string 再导出，renderer 消费点零改动。
 */

import { ErrorMessage } from "@novel-master/core/common";
import { SkillName } from "@novel-master/core/model/skills";
import { coreT } from "./core-i18n.js";

export { SKILL_NAME_PATTERN } from "@novel-master/core/model/skills";
export { BUILTIN_SKILL_NAMES } from "@novel-master/core/model/skills";

// nm-style: keep-public — shared/logic 是 core-descriptor→string 的翻译边界，且 skill-zip-import.test 以源码正则锁死 SkillInfoEditModal `import { …, validateSkillName } from "@shared/logic/skills"` 的消费契约；内联会破坏测试锁名。
export function validateSkillName(name: string): string | null {
    const validated = SkillName.validate(name);
    return validated.ok ? null : coreT(ErrorMessage.userOf(validated.error) ?? validated.error.message);
}
