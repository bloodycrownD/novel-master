/**
 * Bottom tab icons (SVG paths from examples/mobile/index.html).
 */
import React from 'react';
import Svg, {Circle, Line, Path} from 'react-native-svg';

type IconProps = {
    color: string;
    size?: number;
};

export function ChatTabIcon({color, size = 24}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
                d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

export function ProfileTabIcon({color, size = 24}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
                d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <Circle
                cx={12}
                cy={7}
                r={4}
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

/** Header menu icon. */
export function MenuIcon({color, size = 22}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Line x1={3} y1={6} x2={21} y2={6} stroke={color} strokeWidth={2} />
            <Line x1={3} y1={12} x2={21} y2={12} stroke={color} strokeWidth={2} />
            <Line x1={3} y1={18} x2={21} y2={18} stroke={color} strokeWidth={2} />
        </Svg>
    );
}

/** 帮助（问号圆圈）：标题栏帮助入口，区别于菜单汉堡。 */
export function HelpIcon({color, size = 22}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Circle
                cx={12}
                cy={12}
                r={10}
                fill="none"
                stroke={color}
                strokeWidth={2}
            />
            <Path
                d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <Line
                x1={12}
                y1={17}
                x2={12.01}
                y2={17}
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
            />
        </Svg>
    );
}

/** Header back icon. */
export function BackIcon({color, size = 22}: IconProps) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
                d="M19 12H5M12 19l-7-7 7-7"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}
