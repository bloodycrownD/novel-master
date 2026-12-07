/**
 * Skills service factory.
 *
 * @module service/skills/create-skills-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { DefaultVfsService } from "@/api/service/vfs/impl/vfs.service.js";
import { RevisionAwareVfsService } from "@/api/service/vfs/impl/revision-aware-vfs.service.js";
import { SkillsService } from "@/api/service/skills/impl/skills.service.js";
import type { SkillService } from "@/api/service/skills/port.js";

/** Skills service 工厂集合。 */
export const SkillsServiceFactory = {
    /**
   * Creates a {@link SkillService} over both skill domains.
   *
   * 统一路径模型：技能读写经单树 VfsService 落绝对前缀
   * `/meta/skills/`（global）与 `/projects/{pid}/meta/skills/`（project），
   * 域归属由路径本身编码。
   *
   * @param conn - Open connection after {@link NovelMasterBootstrap.bootstrap}
   */
    create(conn: TdbcConnection): SkillService {
        return new SkillsService({
            conn,
            vfs: new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn))),
        });
    },
} as const;
