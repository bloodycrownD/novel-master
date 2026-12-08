/**
 * 技能文档编写端口（`@novel-master/core/service/skills`）：front matter 重写、
 * 新建模板与 zip 预检的应用消费面（layer-exports-plan §4-82~84）。实现逐字
 * 转调 component/skills 三零件——front matter 合并规则、模板、zip 清单不变。
 * SkillZipPreview 描述符类型随本端口转出。
 *
 * @module service/skills/port/skill-doc
 */

import type { Result } from "@/api/common/errors/either.js";
import type { SkillFrontMatterValues } from "@/internal/domain/component/skills/with-skill-front-matter-values.js";
import type { SkillDocBodyVariant } from "@/internal/domain/component/skills/build-new-skill-doc.js";
import type { SkillZipPreview, SkillZipPreviewError } from "@/internal/domain/component/skills/preview-skill-zip.js";

export type { SkillFrontMatterValues, SkillDocBodyVariant, SkillZipPreview, SkillZipPreviewError };

/** 技能文档编写服务（与三零件本体同签名）。 */
export type SkillDocService = {
    /** 以提交值重写 SKILL.md front matter（保留其余键与正文）。 */
    readFrontMatterValues(source: string, values: SkillFrontMatterValues): string;
    /** 新建技能的 SKILL.md 模板；`variant` 缺省取 `desktop`。 */
    buildNewDoc(name: string, description: string, variant?: SkillDocBodyVariant): string;
    /** 解析技能 zip 字节，产出新建弹窗预填元数据（不落盘、不抛）。 */
    previewZip(zipBytes: Uint8Array): Result<SkillZipPreview, SkillZipPreviewError>;
};
