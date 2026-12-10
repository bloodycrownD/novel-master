/**
 * Skills service factory.
 *
 * @module service/skills/create-skills-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import { SkillsService } from "@/api/service/skills/impl/skills.service.js";
import type { SkillService } from "@/api/service/skills/port/skill.port.js";

/** Skills service 工厂集合。 */
export const SkillsServiceFactory = {
    /**
   * Creates a {@link SkillService} over both skill domains.
   *
   * 统一路径模型：技能读写经单树 VfsManager 落绝对前缀
   * `/meta/skills/`（global）与 `/projects/{pid}/meta/skills/`（project），
   * 域归属由路径本身编码；外层 RevisionAware 包装提供版本行记账。
   *
   * @param conn - Open connection after {@link NovelMasterBootstrap.init}
   */
    create({ conn }: { readonly conn: TdbcConnection }): SkillService {
        return new SkillsService(new SkillsManager({
            conn,
            vfs: new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn))),
        }));
    },
} as const;
