/**
 * 会话列表状态的唯一持有者：列表数据、活跃 / 中断集合，useChatTabScope 经它
 * 取 sessions 与 currentSession 派生。刷新时机三处——聚焦重拉；activity 订阅里
 * 活跃集合成员有增减才重拉（流式期间通知约 64ms 一次，成员变化只发生在 run
 * 受理与收尾边界，天然低频）；session-renamed 广播。徽标与禁用态随同一订阅
 * 逐事件更新，不等重拉。
 */
import {useCallback, useEffect, useState} from 'react';
import {DeviceEventEmitter} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import type {ChatSession} from '@novel-master/core/model/chat';
import {Result, type AppError} from '@novel-master/core/common';
import type {SessionsService} from '@/lib/service/chat/port/sessions.port';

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
    service: SessionsService;
    projectId: string | undefined;
};

export type SessionListState = {
    sessions: ChatSession[];
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    reload: () => Promise<Result<void, AppError>>;
};

// nm-style: keep-public — 会话列表状态的唯一持有者（useChatTabScope 经它派生），单屏消费是形态不是冗余
export function useSessionList({service, projectId}: UseSessionListParams): SessionListState {
    const [sessions, setSessions] = useState<ChatSession[]>([]);
    const [activeIds, setActiveIds] = useState<ReadonlySet<string>>(() => new Set<string>());
    const [interruptedIds, setInterruptedIds] = useState<ReadonlySet<string>>(() => new Set<string>());

    const reload = useCallback(async (): Promise<Result<void, AppError>> => {
        if (projectId == null) {
            setSessions([]);
            return Result.ok(undefined);
        }
        const listed = await service.list(projectId);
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

    // 详情页改名成功后会广播 session-renamed；无条件重拉（幂等，跨项目改名时
    // 当前项目列表本就无需变化，拉一次无害）。
    useEffect(() => {
        const sub = DeviceEventEmitter.addListener('session-renamed', () => {
            reload();
        });
        return () => sub.remove();
    }, [reload]);

    return {sessions, activeIds, interruptedIds, reload};
}
