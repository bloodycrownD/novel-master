/**
 * 底部主导航胶囊在屏幕上占掉的高度：胶囊本体悬在页面内容之上（内容从它两侧和下方透出），
 * 各页的滚动区要自己给末尾留出这段距离，否则最后一项会被胶囊盖住。
 * 新增 tab 页必须在其根滚动容器调用 bottomClearance，否则末项被胶囊盖住。
 */
const DOCK_HEIGHT = 48;
/** 滚动区末项与胶囊上沿之间再留的一段，让末项能完整滚到胶囊上方。 */
const CONTENT_GAP = 12;

export const MainTabBarMetrics = {
    /** 胶囊上方的留白。 */
    TOP_PADDING: 10,
    /** 底栏容器自身的高度：绝对定位且不设 top 时，Yoga 不会按内容撑高，必须显式给。 */
    barHeight(insetsBottom: number): number {
        return MainTabBarMetrics.TOP_PADDING + DOCK_HEIGHT + Math.max(MainTabBarMetrics.MIN_BOTTOM_PADDING, insetsBottom);
    },
    /** 胶囊上方到屏幕底边的总高度（含系统手势条安全区）。 */
    bottomClearance(insetsBottom: number): number {
        return MainTabBarMetrics.barHeight(insetsBottom) + CONTENT_GAP;
    },
    /** 胶囊下沿到系统手势条的最小留白。 */
    MIN_BOTTOM_PADDING: 8,
};
