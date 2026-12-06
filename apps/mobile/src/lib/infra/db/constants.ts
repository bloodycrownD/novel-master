/**
 * 手机端 SQLite 库的标识（库名、连接地址；VFS 与密钥存储共用这一个库，与 CLI 的 `.novel-master/novel.db` 无关）。
 */

/** quick-sqlite logical database name in app private storage. */
export const MOBILE_VFS_DB_NAME = 'novel_master_vfs';

/** TDBC URL passed to {@link open} with the mobile SQLite driver. */
export const MOBILE_TDBC_URL = `tdbc:sqlite:file:${MOBILE_VFS_DB_NAME}`;
