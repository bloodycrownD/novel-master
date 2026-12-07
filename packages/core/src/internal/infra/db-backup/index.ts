/**
 * SQLite 备份头校验（备份文件 magic/版本识别，机制件）。
 * 业务三表 dump/scrub/restore 与备份编排分别在
 * `domain/repo/provider` 与 `domain/manager/provider`。
 *
 * @module infra/db-backup
 */

export { SqliteBackupHeader } from "./sqlite-backup-header.js";
