import type {BadgeTone, BadgeVariant} from '@/ui/badge/Badge';

/** 会话行尾菜单的动作。 */
export type SessionMenuAction = 'stop' | 'rename' | 'copy' | 'delete';

/** 会话行徽标：文案与色面由调用方判定，行内只负责渲染。 */
export type SessionBadge = {
    key: string;
    label: string;
    tone: BadgeTone;
    variant: BadgeVariant;
};
