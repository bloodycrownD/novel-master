/**
 * Provider service 端口：契约本体在 `domain/manager/provider/provider.port`，
 * 本文件只保留 service 侧既有导入路径（public barrel 与消费方不变）。
 *
 * @module service/provider/provider.port
 */

export type { CreateProviderInput, EditProviderPatch, ProviderListItem, ProviderService } from "@/domain/manager/provider/provider.port.js";
