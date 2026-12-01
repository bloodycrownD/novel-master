/**
 * VFS 文件管理器的工具栏 SVG 图标（自 components/icons/TabIcons.tsx 迁入，
 * 只此一处消费）；列表行的目录/文件图标走 paper 的 Material 字体图标，不经这里。
 */
import React from 'react';
import Svg, {Path} from 'react-native-svg';

type IconProps = {
    color: string;
    size?: number;
};

/** VFS toolbar: go to parent directory. */
export function ParentDirIcon({color, size = 24}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
                d="M12 19V5M5 12l7-7 7 7"
                stroke={color}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

/** Pull template from parent scope into current worktree. */
export function SyncPullIcon({color, size = 22}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
                d="M12 3v12M8 11l4 4 4-4M5 21h14"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

/** Push current worktree up to parent scope（拉取图标的向上镜像）。
 * 箭体足迹与 SyncPullIcon 完全同尺寸（y∈[3,15]，尾端距基线 6 格），
 * 避免镜像后视觉长度不一（2026-09-08 真机反馈）。 */
export function SyncPushIcon({color, size = 22}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
                d="M12 15V3M8 7l4-4 4 4M5 21h14"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}
