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
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-entry-file.js";
import { Skill, type SkillQueryParams } from "@/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "@/api/model/skills/skill-front-matter.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import { SKILLS_ROOT, VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { SkillSql } from "@/internal/generated/sql/skills/skill.mapper.generated.js";
import { ZlibCodec, VFS_CONTENT_ENCODING_ZLIB } from "../../../component/common/zlib-codec.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SkillPort, SkillUpdateParams } from "../port/skill.port.js";

/** 技能根绝对路径；project 域缺 projectId 返回错误。 */
function skillBaseRoot(domain: SkillDomain, projectId?: string): Result<string, AppError> {
    if (domain === "global") {
        return Result.ok(SKILLS_ROOT);
    }
    if (projectId == null || projectId.length === 0) {
        return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: "" } }, skillName: "" }));
    }
    return Result.ok(VfsRoots.skillRoot("project", projectId));
}

type EntryRow = { path: string; entry_kind: string; content_hash: string | null; head_version: number; mtime_ms: number };
type ContentRow = { content_hash: string; encoding: string; bytes: Uint8Array | string | null };

export class SkillRepository extends BaseRepository implements SkillPort {
    async queryByParams(params: SkillQueryParams): Promise<Result<Skill[], AppError>> {
        const baseRoot = skillBaseRoot(params.domain, params.projectId);
        if (!baseRoot.ok) {
            return Result.err(baseRoot.error);
        }
        const queryRoot = params.name != null ? `${baseRoot.value}/${params.name}` : baseRoot.value;
        const rows = await this.tdbcTemplate.query<EntryRow>(SkillSql.queryEntries, { rootPath: queryRoot, rangeEnd: Path.subtreeRangeEnd(queryRoot) });
        const prefix = `${baseRoot.value}/`;
        const buckets = new Map<string, { files: string[]; entryHash: string | null; entryVersion: number }>();
        for (const row of rows) {
            if (row.entry_kind !== "file") {
                continue;
            }
            const path = String(row.path);
            if (!path.startsWith(prefix)) {
                continue;
            }
            const rel = path.slice(prefix.length);
            const slash = rel.indexOf("/");
            if (slash <= 0) {
                continue;
            }
            const skillName = rel.slice(0, slash);
            if (params.name != null && skillName !== params.name) {
                continue;
            }
            const fileRel = rel.slice(slash + 1);
            let bucket = buckets.get(skillName);
            if (bucket == null) {
                bucket = { files: [], entryHash: null, entryVersion: 0 };
                buckets.set(skillName, bucket);
            }
            bucket.files.push(fileRel);
            if (fileRel === SKILL_ENTRY_FILE) {
                bucket.entryHash = row.content_hash == null ? null : String(row.content_hash);
                bucket.entryVersion = Number(row.head_version);
            }
        }
        const hashes = [...new Set([...buckets.values()].map((bucket) => bucket.entryHash).filter((hash): hash is string => hash != null && hash.length !== 0))];
        const contents = new Map<string, string>();
        if (hashes.length !== 0) {
            const contentRows = await this.tdbcTemplate.query<ContentRow>(SkillSql.queryContents, { hashes });
            for (const row of contentRows) {
                const compressed = ZlibCodec.decodeCompressedBytes(String(row.encoding), row.bytes, "vfs_content_blob.bytes");
                if (!compressed.ok) {
                    return Result.err(compressed.error);
                }
                const plain = ZlibCodec.decompress(compressed.value);
                if (!plain.ok) {
                    return Result.err(plain.error);
                }
                contents.set(String(row.content_hash), new TextDecoder().decode(plain.value));
            }
        }
        const skills: Skill[] = [...buckets.entries()]
            .map(([name, bucket]) => {
                const source = bucket.entryHash == null ? null : contents.get(bucket.entryHash) ?? null;
                let description: string | null = null;
                let displayName: string | null = null;
                let disabled = false;
                let valid = false;
                let invalidReason: Skill["invalidReason"];
                if (source == null) {
                    invalidReason = { key: "error.skill.entry_file_missing" };
                } else {
                    const parsed = SkillFrontMatterParser.parse(source);
                    description = parsed.description;
                    displayName = parsed.displayName;
                    disabled = parsed.disabled;
                    if (parsed.valid && parsed.name != null && parsed.name !== name) {
                        invalidReason = { key: "error.skill.name_dir_mismatch", params: { fm_name: parsed.name, dir: name } };
                    } else {
                        valid = parsed.valid;
                        invalidReason = parsed.invalidReason;
                    }
                }
                return new Skill({
                    name,
                    domain: params.domain,
                    projectId: params.domain === "project" ? params.projectId ?? null : null,
                    files: [...bucket.files].sort(),
                    source,
                    version: bucket.entryVersion,
                    description,
                    displayName,
                    disabled,
                    valid,
                    ...(invalidReason != null ? { invalidReason } : {}),
                });
            })
            .sort((a, b) => a.name.localeCompare(b.name));
        return Result.ok(skills);
    }

    async updateByParams(params: SkillUpdateParams): Promise<Result<number, AppError>> {
        const root = skillBaseRoot(params.location.domain, params.location.projectId);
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
