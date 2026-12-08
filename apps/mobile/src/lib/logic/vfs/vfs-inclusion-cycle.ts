/**
 * 文件纳入方式（auto / show / hide）的切换顺序：菜单项文案取「下一步」的状态名，
 * manager 写规则时也按它算，两处同一个来源。
 */
import type {InclusionMode} from '@novel-master/core/model/workplace';

const ORDER: readonly InclusionMode[] = ['auto', 'show', 'hide'];

export namespace VfsInclusionCycle {
    export function cycledFrom(current: InclusionMode): InclusionMode {
        return ORDER[(ORDER.indexOf(current) + 1) % ORDER.length];
    }
}
