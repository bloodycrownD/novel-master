/**
 * 文件纳入方式（auto / show / hide）的切换顺序：菜单项文案取「下一步」的状态名，
 * 规则写规则时也按它算，两处同一个来源（mobile 同名逻辑件随 R4 收进核心）。
 *
 * @module internal/domain/component/workplace/vfs-inclusion-cycle
 */

import type { InclusionMode } from "@/api/model/workplace/workplace-types.js";

const ORDER: readonly InclusionMode[] = ["auto", "show", "hide"];

export const VfsInclusionCycle = {
    cycledFrom(current: InclusionMode): InclusionMode {
        return ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!;
    },
} as const;
