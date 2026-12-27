/**
 * 技能仓储：自带 SQL mapper 直读/直写 `vfs_entry` 与 `vfs_content_blob`，
 * 不引用 VFS 仓储；技能根固定为 `/meta/skills` 与 `/projects/{pid}/meta/skills`。
 *
 * @module domain/repository/skills/impl/skill.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Hash } from "@/api/common/util/hash.js";
import { Path } from "@/api/common/util/path.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-constants.js";
import { Skill, type SkillLocationFilter } from "@/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "@/api/model/skills/skill-front-matter.js";
import { SkillSql } from "@/internal/generated/sql/skills/skill.mapper.generated.js";
import { ZlibCodec, VFS_CONTENT_ENCODING_ZLIB } from "../../../component/common/zlib-codec.js";
import { SkillLocationValidator } from "../../../component/skills/skill-location.validator.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SkillPort, SkillUpdateParams } from "../port/skill.port.js";

/** 一个技能一行：name 由 SQL 截好；缺入口文件 / 正文时 content_* 为 null。 */
type SkillRow = { name: string; content_hash: string | null; head_version: string | number | null; encoding: string | null; bytes: Uint8Array | string | null };

export class SkillRepository extends BaseRepository implements SkillPort {
    async queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        const root = SkillLocationValidator.rootOfDomain(location.domain, location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const dirGlob = location.name != null ? `${root.value}/${location.name}` : `${root.value}/*`;
        const rows = await this.tdbcTemplate.query<SkillRow>(SkillSql.querySkills, { rootPrefix: `${root.value}/`, dirGlob });
        const projectId = location.domain === "project" ? location.projectId ?? null : null;
        const skills: Skill[] = [];
        for (const row of rows) {
            const name = String(row.name);
            const version = row.head_version == null || String(row.head_version).length === 0 ? null : String(row.head_version);
            if (row.encoding == null || row.bytes == null) {
                skills.push(new Skill(name, location.domain, projectId, version));
                continue;
            }
            const compressed = ZlibCodec.decodeCompressedBytes(String(row.encoding), row.bytes, "vfs_content_blob.bytes");
            if (!compressed.ok) {
                return Result.err(compressed.error);
            }
            const plain = ZlibCodec.decompress(compressed.value);
            if (!plain.ok) {
                return Result.err(plain.error);
            }
            const source = new TextDecoder().decode(plain.value);
            skills.push(new Skill(name, location.domain, projectId, version, source, SkillFrontMatterParser.parse(source)));
        }
        return Result.ok(skills);
    }

    async updateByParams(params: SkillUpdateParams): Promise<Result<number, AppError>> {
        const root = SkillLocationValidator.rootOfDomain(params.location.domain, params.location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const entryPath = Path.join(root.value, params.location.name, SKILL_ENTRY_FILE);
        if (!entryPath.ok) {
            return Result.err(entryPath.error);
        }
        const contentHash = Hash.sha256Hex(params.source);
        const compressed = ZlibCodec.tightBytes(ZlibCodec.compress(new TextEncoder().encode(params.source)));
        await this.tdbcTemplate.execute(SkillSql.insertContent, { contentHash, encoding: VFS_CONTENT_ENCODING_ZLIB, bytes: compressed, byteLen: compressed.byteLength });
        const updated = await this.tdbcTemplate.execute(SkillSql.updateEntry, { path: entryPath.value, contentHash, mtimeMs: Date.now() });
        return Result.ok(Number(updated.changes));
    }
}
