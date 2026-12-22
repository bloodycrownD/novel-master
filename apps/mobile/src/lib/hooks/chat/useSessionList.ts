/**
 * 会话列表状态的唯一持有者：列表数据、活跃 / 中断集合，useChatTabScope 经它
 * 取 sessions 与 currentSession 派生。刷新时机三处——聚焦重拉；activity 订阅里
 * 活跃集合成员有增减才重拉（流式期间通知约 64ms 一次，成员变化只发生在 run
 * 受理与收尾边界，天然低频）；会话清单事件订阅（SESSION:CREATE / COPY /
 * DELETE / RENAME，经事件服务转成 subscribeSessionChanges）。徽标与禁用态随同一订阅
 * 逐事件更新，不等重拉。
 */
import {useCallback, useEffect, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import type { Session } from '@novel-master/core/model/session';
import {Result, type AppError} from '@novel-master/core/common';
import type {SessionService} from '@/api/session/session.service';
import {Container} from '@/lib/container';

/** 成员有任何增减才算变（集合内容相等即不变）。 */
function setsDiffer(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
    if (a.size !== b.size) {
        return true;
    }
    for (const id of a) {
        if (!b.has(id)) {
            return true;
        }
    }
    return false;
}

export type UseSessionListParams = {
    service: SessionService;
    projectId: string | undefined;
};

export type SessionListState = {
    sessions: Session[];
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    reload: () => Promise<Result<void, AppError>>;
};

// nm-style: keep-public — 会话列表状态的唯一持有者（useChatTabScope 经它派生），单屏消费是形态不是冗余
export function useSessionList({service, projectId}: UseSessionListParams): SessionListState {
    const [sessions, setSessions] = useState<Session[]>([]);
    const [activeIds, setActiveIds] = useState<ReadonlySet<string>>(() => new Set<string>());
    const [interruptedIds, setInterruptedIds] = useState<ReadonlySet<string>>(() => new Set<string>());

    const reload = useCallback(async (): Promise<Result<void, AppError>> => {
        if (projectId == null) {
            setSessions([]);
            return Result.ok(undefined);
        }
        const listed = await service.queryByParams({projectId, parentSessionId: null});
        if (listed.ok) {
            setSessions(listed.value);
            return Result.ok(undefined);
        }
        return Result.err(listed.error);
    }, [service, projectId]);

    // 回到页面即刷新（相对时间的显示源 updatedAtMs 可能已被发消息推进）。
    useFocusEffect(
        useCallback(() => {
            reload();
        }, [reload]),
    );

    useEffect(() => {
        const activity = service.activity();
        setActiveIds(activity.activeIds);
        setInterruptedIds(activity.interruptedIds);
        let lastActiveIds = activity.activeIds;
        return activity.subscribe(() => {
            // 徽标与禁用态随通知更新（Set 只在内容变化时换引用：流式期间通知约
            // 64ms 一次，引用不变 React 即 bail out，不为同一集合整表重渲染）；
            // 列表重拉只在活跃集合成员有增减时做。
            const snapshot = service.activity();
            setActiveIds(prev => (setsDiffer(prev, snapshot.activeIds) ? snapshot.activeIds : prev));
            setInterruptedIds(prev => (setsDiffer(prev, snapshot.interruptedIds) ? snapshot.interruptedIds : prev));
            if (setsDiffer(lastActiveIds, snapshot.activeIds)) {
                lastActiveIds = snapshot.activeIds;
                reload();
            }
        });
    }, [service, reload]);

    // 新建、复制、删除、改名：core 发事件，经事件服务转成「清单变了」，重拉一次。
    useEffect(() => Container.get('eventService').subscribeSessionChanges(reload), [reload]);

    return {sessions, activeIds, interruptedIds, reload};
}
