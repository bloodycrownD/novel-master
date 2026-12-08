/**
 * 技能文档编写服务（`@novel-master/core/service/skills`）：impl 逐字转调
 * component/skills 三零件本体（layer-exports-plan §4-82~84）——编写规则不进
 * 出口面，服务承载协议边界。
 *
 * @module service/skills/impl/skill-doc.service
 */

import { SkillFrontMatterValues } from "@/internal/domain/component/skills/with-skill-front-matter-values.js";
import { NewSkillDoc } from "@/internal/domain/component/skills/build-new-skill-doc.js";
import { SkillZip } from "@/internal/domain/component/skills/preview-skill-zip.js";
import type { SkillDocService } from "../port/skill-doc.port.js";

export const DefaultSkillDocService: SkillDocService = {
    readFrontMatterValues: (source, values) => SkillFrontMatterValues.rewrite(source, values),
    buildNewDoc: (name, description, variant) => NewSkillDoc.build(name, description, variant),
    previewZip: (zipBytes) => SkillZip.preview(zipBytes),
};
