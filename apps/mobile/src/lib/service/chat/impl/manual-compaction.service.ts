/**
 * 手动压缩编排（实现）：同层依赖整改②后是 ManualCompactionManager（登记行
 * manualCompactionManager，逻辑本体在该管理器）的逐方法转调壳——hooks→Outcome
 * 四态映射与尾巴兜底收口随编排体搬进管理器，本类保留服务行（manualCompaction）
 * 供既有取用通道，行为与返回值逐字不变。端口见 `../port/manual-compaction.port.ts`。
 *
 * @module lib/service/chat/impl/manual-compaction.service
 */

import type {SessionScope} from '../../../model/scope/session-scope';
import type {Outcome} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {ManualCompactionHooks, ManualCompactionService as ManualCompactionServicePort} from '../port/manual-compaction.port';

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：聊天页/详情页两个压缩入口
// 经登记行 manualCompaction 触达的唯一通道（逻辑本体住 manualCompactionManager）。
export class ManualCompactionService implements ManualCompactionServicePort {
    // 手动压缩编排管理器（登记行 manualCompactionManager，hooks→Outcome 映射单源）：取值属性，run 调用时才查登记表。
    private get manualCompactionManager() {
        return Container.get('manualCompactionManager');
    }

    async run(scope: SessionScope, hooks: ManualCompactionHooks = {}): Promise<Outcome<void>> {
        return this.manualCompactionManager.run(scope, hooks);
    }
}
