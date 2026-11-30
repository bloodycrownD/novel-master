import type {ChatSessionCopyStatus} from '@novel-master/core/chat';
import type {BadgeTone, BadgeVariant} from '@/ui/badge/Badge';

/** 会话复制态（由 core `copyStatus` 派生）：`copying` = 复制进行中，`failed` = 复制失败。 */
export type SessionCopyState = ChatSessionCopyStatus;

/** 会话行尾菜单的动作。 */
export type SessionMenuAction = 'stop' | 'rename' | 'copy' | 'delete';

/** 会话行徽标：文案与色面由调用方判定，行内只负责渲染。 */
export type SessionBadge = {
    key: string;
    label: string;
    tone: BadgeTone;
    variant: BadgeVariant;
};
