/**
 * @novel-master/core 根出口（api/internal 重组后的对外保留面）。
 *
 * 只保留有外部消费方的 42 个符号（docs/Iterations/core-api-internal plan §3 根出口表
 * 「保留」列）；只被核心包自己用的 75 个符号不再导出，源文件留在 src/internal/ 原处，
 * 需要时从源模块直接导入。KkvService / AppError / Result 三个名字不经根面提供
 * （mobile jest 经 core-shim 从深路径转出，见 plan §3 末注）。
 *
 * 子路径出口（@novel-master/core/chat、/skills、/errors 等）见 src/api/ 下各桶；
 * package.json 的 exports 只指向 dist/api/*。
 */

/**
 * MyBatis 风格动态 SQL 模板解析（`#{...}` 与 `${...}`）。
 *
 * @remarks
 * `${name}` 会以原始字符串内联到 SQL，调用方必须自行做白名单或校验，避免注入风险。
 */
export { SqlTemplateParser } from "../internal/infra/sql-template/index.js";

/**
 * TDBC：异步 SQLite 连接协议（驱动由调用方独立注册）。
 */
export { TdbcError, TdbcOpen, TdbcRegistry } from "../internal/infra/tdbc/index.js";
export type {
    TdbcConnection,
    TdbcDriver,
    SqlValue,
    Row,
    ExecuteResult,
    BatchResult,
    OpenOptions,
} from "../internal/infra/tdbc/index.js";

/**
 * 启动与迁移：Novel Master 运行时基础建表。
 */
export { NovelMasterBootstrap } from "./factory/index.js";

/**
 * 宿主注册的 zlib 加速器（Node 侧 `node:zlib`）：desktop main / CLI 启动
 * 装配期注册；未注册（RN / 测试默认）时全部热路径走 fflate，现行为零变化。
 *
 * 注：`ZlibAccelerator.clear` 不进主入口——注销是测试与宿主卸载用的
 * 生命周期动作，导出它等于给应用侧一条生产可达的「关掉加速器」入口。
 * 需要它的测试直接经源文件相对路径导入（`test/vfs/zlib-accelerator.test.ts`）。
 */
export { ZlibAccelerator } from "../internal/domain/component/common/zlib-accelerator.js";

/**
 * 后台维护任务收敛域（§3.5）：任务注册表 + 调度器（同名去重 / after-commit
 * 触发 / 分批 / 进度回调）与六个内置任务（version-cleanup / blob-gc /
 * file-cache-gc / checkpoint-record-gc / checkpoint-backfill / purge-deleted）。
 * 内置任务清单由 bootstrap 启动段就地显式装配（重复启动幂等）；
 * 两端「删除动作后安排 purge-deleted」走 `Maintenance.schedule(conn, "purge-deleted")`。
 */
export { Maintenance } from "../internal/domain/manager/maintenance/index.js";

/**
 * 数据备份：导出时清除、导入时保留 provider 三表。
 */
export type { ProviderTableSnapshot } from "../internal/domain/repo/provider/provider-tables.js";
export { ProviderTableSnapshotIo } from "../internal/domain/repo/provider/provider-table-snapshot.js";
export { DatabaseBackupExport } from "../internal/domain/manager/provider/export-database-backup.manager.js";
export { SqliteBackupHeader } from "../internal/infra/db-backup/index.js";

/**
 * 数据库维护（数据清理）：存储统计 + 缓存 GC/checkpoint/VACUUM 维护链路
 * （VACUUM 须事务外调用，事务中调用由 SQLite 原生报错兜底）。
 *
 * 四个谓词驱动的后台搬运任务均已退役：消息正文解压/引用化回迁（v1.5.40
 * 第六轮）、存量 blob 形态归一与 VFS 非 head 历史版本打包（v1.5.41 第七轮
 * ——真实库前置确认门均已过）。pack 读路径已随统一路径重做退役（content
 * store 收敛为纯 blob），pack 历史格式解码只剩迁移体 `vfs-unified-path-v1`
 * 的 `legacy-pack-codec`（存量库升级抽回用）。
 */
export { DbMaintenance } from "../internal/domain/manager/maintenance/db-maintenance.manager.js";

/**
 * 跨端云同步：协调器、租约锁、status schema 与导入换代哨兵。
 */
export { CloudSyncCoordinator, CloudSyncStatusParser, CloudSyncPaths } from "../internal/infra/cloud-sync/index.js";
export type {
    ObjectStorageHeadResult,
    ObjectStoragePort,
    CloudSyncConfigInput,
} from "../internal/infra/cloud-sync/index.js";

/**
 * 偏好与持久状态：对 KKV 的稳定封装（非 UI 模块直连 KKV）。
 */
export { PersistentStateFactory, createPersistentPreferences } from "./factory/index.js";
export type { PersistentState } from "../internal/domain/repo/persistent-state/port/persistent-state.port.js";
export type { PersistentPreferences } from "./service/persistent-preferences/port/persistent-preferences.port.js";

/**
 * Tool 运行时：注册表、执行器与内置 `vfs.*` 工具。
 */
export { ToolRegistry } from "../internal/domain/component/tool/tool-registry.js";
export { ToolResultBlock } from "../internal/domain/manager/tool/build-tool-result-block.manager.js";
export { BuiltinTools } from "../internal/domain/manager/tool/register-builtin-tools.manager.js";

/**
 * `search` 工具与搜索引擎配置（SKSP ref + KKV `nm-search` 模块）。
 *
 * desktop / mobile runtime 用 `SearchConfig.createStore` 工厂包
 * `kkv + secretStore` 装配到 `AgentTurnRuntimePort.searchConfig`。
 *
 * 引擎实例 id 已动态化（六预置 ∪ `duckduckgo` ∪ customEngines 现存 id）：
 * 静态清单 `ENGINE_IDS` / `KEY_ENGINE_IDS` 与 `EngineId` / `KeyEngineId`
 * 收窄类型已退役，id 与顺序一律读 `readConfig()`。模板校验走
 * `SearchEngine.validateTemplate`，curl 导入走 `CurlImport.parseCommand`（双端共用），
 * 出厂模板常量 `PRESET_ENGINE_TEMPLATES` 供预置模板编辑表单预填与恢复默认。
 * v2 透传改造：响应映射类型（SearchEngineFieldMap / SearchEngineEnvelope）
 * 与模板映射字段一并废除，模板引擎结果以 JSON 文本回流。
 *
 * 只放行双端生产代码真正具名引用的两个 store 类型；其入参类型
 * （SearchConfigDeps、Create/UpdateCustomEngineInput）主入口零消费者，
 * 需要时直接从源模块导入，不占公开面。v3 拍板：测试搜索按钮退役，
 * `testEngine` store 方法与 TestEngine* 载荷类型整链随撤。
 */
export type { SearchEngineTemplate, CustomEngineDef } from "../internal/domain/component/tool/search/types.js";
export { SearchEngine } from "../internal/domain/component/tool/search/types.js";
export type { SearchConfigPublic, SearchConfigStore } from "../internal/domain/manager/tool/search/search-config.manager.js";
export { SearchConfig } from "../internal/domain/manager/tool/search/search-config.manager.js";
export { PRESET_ENGINE_TEMPLATES } from "../internal/domain/component/tool/search/preset-templates.js";
export { CurlImport } from "../internal/domain/component/tool/search/curl-import.js";

/**
 * 基础序列化能力：供跨端配置读写共用。
 */
export { SerializationParseText } from "../internal/common/serialization/parse-text.js";
export { SerializationStringifyText } from "../internal/common/serialization/stringify-text.js";
