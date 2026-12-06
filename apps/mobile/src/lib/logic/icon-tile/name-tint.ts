import {Hct, argbFromHex, hexFromArgb} from '@material/material-color-utilities';

/** 色相偏移（度）：0 是主题色本身，其余绕色环取邻色。 */
const HUE_OFFSETS = [0, 40, -40, 105, -105, 180, 70, -70] as const;

/** 种子色太灰时邻色糊成一片灰，抬到这个最低色度才分得开。 */
const MIN_CHROMA = 40;

const cache = new Map<string, string>();

export const NameTint = {
    // nm-style: keep-public — 独立承载模块级共享状态：`cache`（主题色|偏移 → 色）与 256 条清空策略属于取色算法本身，
    // 不属于 IconTile 的渲染；内联要把模块缓存搬进组件渲染文件。
    /** 按名称稳定取色：同一个名字在同一个主题色下永远返回同一个 `#RRGGBB`。 */
    accent: (primary: string, name: string): string => {
        // FNV-1a 哈希到色相偏移表，以主题色为 0° 绕色环取邻色；色板不写死，换主题色整列跟着变、深浅随明暗模式走。
        let hash = 0x811c9dc5;
        for (let i = 0; i < name.length; i++) {
            hash ^= name.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        const offset = HUE_OFFSETS[hash % HUE_OFFSETS.length];
        const key = `${primary}|${offset}`;
        const hit = cache.get(key);
        if (hit) {
            return hit;
        }
        const base = Hct.fromInt(argbFromHex(primary));
        const accent = hexFromArgb(Hct.from((base.hue + offset + 360) % 360, Math.max(base.chroma, MIN_CHROMA), base.tone).toInt());
        if (cache.size > 256) {
            cache.clear();
        }
        cache.set(key, accent);
        return accent;
    },
} as const;
