/**
 * SKSP driver registry (mirrors TDBC registry semantics).
 *
 * @module domain/component/sksp/registry
 */

import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import { createDriverRegistry } from "../../../infra/create-driver-registry.js";

/** Factory for platform-specific {@link SecretStore} instances. */
// nm-style: keep-public — @novel-master/core/sksp 子入口再导出的公共类型契约（无生产直引）
export interface SkspDriver {
    readonly name: string;
    createStore(connection: unknown): SecretStore;
}

/** SKSP driver registry. */
export const SkspRegistry = createDriverRegistry<SkspDriver>({ label: "SKSP" });
