/**
 * 搜索域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里，取服务走 Services.get('search')
 * （@/lib/service/registry）。
 */
export type {CreateCustomEngineInput, SearchService, SearchServiceDeps, UpdateCustomEngineInput} from './port/search.port';
