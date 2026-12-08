/**
 * @novel-master/core 根出口：启动入口与启动期宿主注册钩子
 * （layer-exports-plan §1——对外按层暴露，本根面只保留启动入口与宿主
 * 装配件：NovelMasterBootstrap / ZlibAccelerator / DebugFetch /
 * LlmProtocolBootstrap，后两件系漏网符号归位自 `driver/llm-protocol` 收回）。
 *
 * 服务端口与业务零件走 `@novel-master/core/service/*`；数据契约走
 * `@novel-master/core/model/*`；装配工厂走 `@novel-master/core/factory`；
 * 驱动契约走 `@novel-master/core/driver/*`；横向工具与错误通道走
 * `@novel-master/core/common`。子路径全表见 package.json 的 exports。
 */

/**
 * 启动与迁移：Novel Master 运行时基础建表。
 */
export { NovelMasterBootstrap } from "../internal/bootstrap/novel-master-bootstrap.js";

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
 * 宿主侧 LLM fetch 调试抓包件：desktop main / mobile bootstrap 的
 * setup-llm-fetch 在调试开关（NM_DEBUG_LLM_FETCH / __DEV__）下以
 * `DebugFetch.createLoggingFetch(...)` 包住宿主 fetch 后经
 * `Registry.configureLlmFetch` 注册——与 ZlibAccelerator 同属启动期宿主
 * 装配件；驱动包零消费，不属驱动契约面，故收回本启动面。
 */
export { DebugFetch } from "../internal/infra/llm-protocol/logic/debug-fetch.js";

/**
 * LLM 协议栈的启动期宿主注册钩子：两端 setup-llm-fetch 在启动装配期把平台
 * fetch（mobile native shim / desktop 调试 logging）经
 * `LlmProtocolBootstrap.configureLlmFetch` 注入协议适配器登记处。登记处本体
 * `Registry` 收归 core 内部（应用侧只拿注入这一个动作，拿不到
 * getProtocolAdapter / clearProtocolAdapters）——驱动包对它零引用，driver
 * 出口不挂宿主注册钩子。未注入（CLI / 测试默认）时适配器按
 * `globalThis.fetch` 惰性装配，现行为零变化。
 */
export { LlmProtocolBootstrap } from "../internal/bootstrap/llm-protocol-bootstrap.js";
