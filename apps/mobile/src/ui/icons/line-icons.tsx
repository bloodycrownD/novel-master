/**
 * 单线图标：24 网格、描边 1.8、圆头圆角（风格稿 settings.html 的 .ic svg）。
 * 描边色挂在 Svg 根上由子节点继承；实心节点（风格稿的 .f 类）自己 fill={color}。
 */
import React from 'react';
import Svg, {Circle, Ellipse, Path, Rect} from 'react-native-svg';

export type LineIconName = 'back' | 'chevron' | 'dots' | 'cpu' | 'user' | 'folder' | 'chat' | 'plug' | 'sliders' | 'search' | 'sparkles' | 'sort' | 'chart' | 'cloud' | 'database' | 'info' | 'help' | 'bell' | 'bell-off' | 'sun' | 'contrast' | 'palette' | 'zap' | 'branch' | 'thought' | 'doc' | 'shrink' | 'layers' | 'plus' | 'plus-square' | 'panel-left' | 'edit' | 'copy' | 'link' | 'trash' | 'refresh' | 'book' | 'package' | 'code' | 'upload' | 'download' | 'import' | 'export' | 'external' | 'x' | 'globe' | 'broom' | 'restore' | 'cloud-download' | 'check' | 'key-off' | 'lock' | 'shield' | 'ban' | 'eye' | 'eye-off' | 'arrow-up' | 'arrow-down' | 'checklist' | 'checklist-blank' | 'folder-move' | 'folder-plus' | 'file-plus' | 'check-circle' | 'alert-circle' | 'toggle' | 'claude' | 'gemma';

const CLOUD_PATH = 'M7 18a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.6 1.5A3.5 3.5 0 0 1 17 18z';

const LINE_ICON_PATHS: Record<LineIconName, (color: string) => React.ReactNode> = {
    back: () => <Path d="M15 6l-6 6 6 6" />,
    chevron: () => <Path d="M9 6l6 6-6 6" />,
    dots: color => (
        <>
            <Circle cx={12} cy={6} r={1.6} fill={color} stroke="none" />
            <Circle cx={12} cy={12} r={1.6} fill={color} stroke="none" />
            <Circle cx={12} cy={18} r={1.6} fill={color} stroke="none" />
        </>
    ),
    cpu: () => (
        <>
            <Rect x={7} y={7} width={10} height={10} rx={2} />
            <Path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" />
        </>
    ),
    user: () => (
        <>
            <Circle cx={12} cy={8} r={3.5} />
            <Path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7" />
        </>
    ),
    folder: () => <Path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
    chat: () => <Path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4z" />,
    plug: () => <Path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5" />,
    sliders: () => (
        <>
            <Path d="M4 7h9M19 7h1M4 17h3M13 17h7" />
            <Circle cx={16} cy={7} r={2.5} />
            <Circle cx={10} cy={17} r={2.5} />
        </>
    ),
    search: () => (
        <>
            <Circle cx={11} cy={11} r={6} />
            <Path d="M20 20l-4-4" />
        </>
    ),
    sparkles: () => <Path d="M11 4l1.6 3.9L16.5 9.5l-3.9 1.6L11 15l-1.6-3.9L5.5 9.5l3.9-1.6zM18.5 14.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z" />,
    sort: () => <Path d="M8 19V6M8 6L5 9M8 6l3 3M16 5v13M16 18l-3-3M16 18l3-3" />,
    chart: () => <Path d="M4 20h16M7 16v-5M12 16V7M17 16V10" />,
    cloud: () => <Path d={CLOUD_PATH} />,
    database: () => (
        <>
            <Ellipse cx={12} cy={6} rx={7} ry={3} />
            <Path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />
        </>
    ),
    info: () => (
        <>
            <Circle cx={12} cy={12} r={9} />
            <Path d="M12 11v5M12 8h.01" />
        </>
    ),
    // 帮助：圆圈 + 问号（问号钩子一段弧线带尾、点用零长线段，与 info / alert-circle 同款点法）。
    help: () => (
        <>
            <Circle cx={12} cy={12} r={9} />
            <Path d="M9.3 9.3a2.7 2.7 0 1 1 3.9 2.5c-.8.4-1.2 1-1.2 1.8M12 16.4v.2" />
        </>
    ),
    bell: () => <Path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" />,
    'bell-off': () => <Path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0M4 4l16 16" />,
    sun: () => (
        <>
            <Circle cx={12} cy={12} r={4} />
            <Path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" />
        </>
    ),
    contrast: color => (
        <>
            <Circle cx={12} cy={12} r={9} />
            <Path d="M12 4a8 8 0 0 1 0 16z" fill={color} stroke="none" />
        </>
    ),
    palette: color => (
        <>
            <Path d="M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3 3h-2a2 2 0 0 0-1.5 3.3c.6.8.2 2.7-2.5 2.7z" />
            <Circle cx={8} cy={10} r={1.1} fill={color} stroke="none" />
            <Circle cx={12} cy={7.5} r={1.1} fill={color} stroke="none" />
            <Circle cx={16} cy={10} r={1.1} fill={color} stroke="none" />
        </>
    ),
    zap: () => <Path d="M13 2L4 14h6l-1 8 9-12h-6z" />,
    branch: () => (
        <>
            <Circle cx={6} cy={6} r={2.5} />
            <Circle cx={18} cy={12} r={2.5} />
            <Circle cx={6} cy={18} r={2.5} />
            <Path d="M8.5 7l7 4M8.5 17l7-4" />
        </>
    ),
    thought: () => <Path d="M9 18h6M10 21h4M12 3a6 6 0 0 1 2 11.7L13 17h-2l-1-2.3A6 6 0 0 1 12 3z" />,
    doc: () => <Path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h4M10 16h4" />,
    shrink: () => <Path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4M9 12h6" />,
    layers: () => <Path d="M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4" />,
    plus: () => <Path d="M12 5v14M5 12h14" />,
    'plus-square': () => (
        <>
            <Rect x={4} y={4} width={16} height={16} rx={4} />
            <Path d="M12 8.5v7M8.5 12h7" />
        </>
    ),
    'panel-left': () => (
        <>
            <Rect x={3.5} y={4.5} width={17} height={15} rx={3} />
            <Path d="M9.5 4.5v15" />
        </>
    ),
    edit: () => <Path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />,
    copy: () => (
        <>
            <Rect x={9} y={9} width={11} height={11} rx={2} />
            <Path d="M5 15V5h10" />
        </>
    ),
    link: () => <Path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />,
    trash: () => <Path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
    refresh: () => <Path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" />,
    book: () => <Path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />,
    package: () => <Path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v9M7.5 5.5l9 5" />,
    code: () => <Path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />,
    upload: () => <Path d="M12 16V4M7 9l5-5 5 5M4 20h16" />,
    download: () => <Path d="M12 4v12M7 11l5 5 5-5M4 20h16" />,
    import: () => <Path d="M12 3v11M8 10l4 4 4-4M4 17v4h16v-4" />,
    export: () => <Path d="M12 15V4M8 8l4-4 4 4M4 17v4h16v-4" />,
    // 缺角方框 + 外指箭头：跳转到该条目的专属页（技能编辑页顶栏跳文件页）。
    external: () => (
        <>
            <Path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
            <Path d="m21 3-9 9" />
            <Path d="M15 3h6v6" />
        </>
    ),
    x: () => <Path d="M6 6l12 12M18 6L6 18" />,
    globe: () => (
        <>
            <Circle cx={12} cy={12} r={9} />
            <Path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </>
    ),
    broom: () => <Path d="M15 4l5 5M12 7l5 5-7 8a3 3 0 0 1-4.2 0L3 17.2a3 3 0 0 1 0-4.2z" />,
    restore: () => <Path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5" />,
    'cloud-download': () => (
        <>
            <Path d={CLOUD_PATH} />
            <Path d="M12 11v6M9.5 14.5L12 17l2.5-2.5" />
        </>
    ),
    check: () => <Path d="M5 12.5l4.5 4.5L19 7.5" />,
    // 开关：胶囊轨道 + 靠右的圆钮（纳入状态的「开启 / 关闭 / 跟随」切换）。
    toggle: () => (
        <>
            <Rect x={2.5} y={7} width={19} height={10} rx={5} />
            <Circle cx={16} cy={12} r={2.75} />
        </>
    ),
    'check-circle': () => (
        <>
            <Circle cx={12} cy={12} r={9} />
            <Path d="M8 12.3l2.7 2.7 5.5-5.5" />
        </>
    ),
    'alert-circle': () => (
        <>
            <Circle cx={12} cy={12} r={9} />
            <Path d="M12 7.5v5.4M12 16.2v.2" />
        </>
    ),
    'key-off': () => (
        <>
            <Circle cx={8} cy={15} r="4" />
            <Path d="M11 12l2 2M4 4l16 16" />
        </>
    ),
    lock: () => (
        <>
            <Rect x={5} y={10.5} width={14} height={10} rx={2.5} />
            <Path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5" />
        </>
    ),
    shield: () => <Path d="M12 3l7.5 3v5.5c0 4.6-3.1 8-7.5 9.5-4.4-1.5-7.5-4.9-7.5-9.5V6zM12 8v4.5M12 15.6v.2" />,
    // Anthropic 标志：长短交错的放射星芒（中心留空）。
    claude: () => <Path d="M12 8.8V3M10.1 9.4L7.9 6.3M9 11l-5.1-1.6M9 13l-3.7 1.2M10.1 14.6l-3.4 4.7M12 15.2V19M13.9 14.6l3.1 4.3M15 13l3.7 1.2M15 11l5.6-1.8M13.9 9.4l2.2-3.1" />,
    // Gemma 标志：四瓣圆角花瓣（单瓣上下各留中轴，绕中心旋转三次）。
    gemma: () => (
        <>
            <Ellipse cx={12} cy={6.8} rx={3} ry={4.3} />
            <Ellipse cx={12} cy={6.8} rx={3} ry={4.3} transform="rotate(90 12 12)" />
            <Ellipse cx={12} cy={6.8} rx={3} ry={4.3} transform="rotate(180 12 12)" />
            <Ellipse cx={12} cy={6.8} rx={3} ry={4.3} transform="rotate(270 12 12)" />
        </>
    ),
    ban: () => (
        <>
            <Circle cx={12} cy={12} r="8.5" />
            <Path d="M6 6l12 12" />
        </>
    ),
    eye: () => (
        <>
            <Path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
            <Circle cx={12} cy={12} r={3} />
        </>
    ),
    'eye-off': () => (
        <>
            <Path d="M2 12s3.5-7 10-7c2 0 3.7.6 5.2 1.5M22 12s-3.5 7-10 7c-2 0-3.7-.6-5.2-1.5" />
            <Path d="M4 4l16 16" />
        </>
    ),
    'arrow-up': () => <Path d="M12 19V5M6 11l6-6 6 6" />,
    'arrow-down': () => <Path d="M12 5v14M6 13l6 6 6-6" />,
    checklist: () => (
        <>
            <Path d="M3.5 6l1.3 1.3L7 5M3.5 12l1.3 1.3L7 11M3.5 18l1.3 1.3L7 17M10 6h11M10 12h11M10 18h11" />
        </>
    ),
    'checklist-blank': () => (
        <>
            <Rect x={3.5} y={4} width={3.5} height={3.5} rx={0.7} />
            <Rect x={3.5} y={10.25} width={3.5} height={3.5} rx={0.7} />
            <Rect x={3.5} y={16.5} width={3.5} height={3.5} rx={0.7} />
            <Path d="M10 6h11M10 12h11M10 18h11" />
        </>
    ),
    'folder-move': () => <Path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3M3 7v9a2 2 0 0 0 2 2h7M14 17h7M18 14l3 3-3 3" />,
    'folder-plus': () => (
        <>
            <Path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            <Path d="M12 11v5M9.5 13.5h5" />
        </>
    ),
    'file-plus': () => (
        <>
            <Path d="M7 3h7l4 4v14H7zM14 3v4h4" />
            <Path d="M12 11v6M9 14h6" />
        </>
    ),
};

export function LineIcon({name, color, size = 20}: {name: LineIconName; color: string; size?: number}) {
    return (
        <Svg testID={`line-icon-${name}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
            {LINE_ICON_PATHS[name](color)}
        </Svg>
    );
}
