/**
 * Workspace project/session scope synced with {@link PersistentState}.
 */
import {useNovelMaster} from '@/components/app/novel-master-context';
import type {MobileScopeSnapshot} from '@/lib/model/scope/mobile-scope-snapshot';

export function useMobileScope(): MobileScopeSnapshot & {
    setCurrentProject: (projectId: string) => Promise<void>;
    setCurrentSession: (sessionId: string) => Promise<void>;
    refreshScope: () => Promise<void>;
} {
    const {scope, setCurrentProject, setCurrentSession, refreshScope} = useNovelMaster();
    return {
        ...scope,
        setCurrentProject,
        setCurrentSession,
        refreshScope,
    };
}
