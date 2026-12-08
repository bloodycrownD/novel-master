/**
 * AbortRegistry 的类型形态（api/model 出口的数据契约面）。
 *
 * 本体是带私有状态的进程内注册表具体类，留 internal/domain/component/abort/abort-registry
 * （api/model 不放带逻辑的实现）；本文件只持有它的实例类型，值构造走
 * `@novel-master/core/factory` 的 AbortRegistryFactory。
 */
export type AbortRegistry = import("@/internal/domain/component/abort/abort-registry.js").AbortRegistry;
