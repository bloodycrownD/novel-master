/**
 * 聊天 markdown 文件链接的目标识别（纯函数，mobile RN / desktop renderer 双端单源）。
 *
 * 职责：把 `<a href>` 的原始字符串识别为「工作区逻辑路径」或「非工作区目标」。
 * 只做识别与归一化，不做存在性探测（探测由宿主侧按 VFS list/read 原语完成）。
 *
 * 识别顺序（依 chat-link-file-nav spec）：
 * 1. URL 解码：markdown 渲染产物里中文路径通常被编码（真机样本实测），
 *    非法百分号序列（如裸 `%ZZ`）解码抛错 → 返回 null；
 * 2. scheme 检测：`scheme:` 形态（含 `HTTP://` 大写、`mailto:`、`C:` 盘符）
 *    一律不是工作区路径 → null；
 * 3. 协议相对地址：`//host/path` → null；
 * 4. 剥 `#fragment`：剥完为空说明是纯锚点（webview 侧本就放行，不进本函数）；
 * 5. Path.normalize 归一化（消解 `.`/`..` 段），
 *    `INVALID_PATH`（如 `..` 越根、空串）→ null。
 *
 * @module domain/component/chat/resolve-chat-link-target
 */

import { Path } from "@/api/common/path.js";
import type {CoreMessageDescriptor} from "@/api/common/i18n/keys.js";

/** scheme 起始形态：字母开头 + 字母/数字/`+`/`.`/`-` + `:`（大小写不敏感）。 */
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

/** http(s) 外跳判定单源（mobile RN / desktop renderer / desktop main 三端共用）。 */
const HTTPS_PATTERN = /^https?:\/\//i;

/** 省略显示长度门槛（字符数）：路径超过该长度且层数 >2 才做中间省略。 */
const ELIDE_PATH_MIN_LENGTH = 20;

export const ChatLinkResolver = {

    /**
     * 判定 href 是否为 http(s) 外部链接。
     * nm-style: keep-public — 三端共用的 http(s) 外跳判定单源（HTTPS_PATTERN 常量在本模块，mobile RN / desktop renderer / desktop main 共享同一口径）；唯一生产调用方 api/service/chat 的 chat-parts.service（跨端转出口）只透传结果。
     */
    isHttp(href: string): boolean {
        return HTTPS_PATTERN.test(href);
    },


    /**
     * 识别聊天链接 href 是否指向工作区文件。
     *
     * @param href - `<a>` 元素的原始 href（未解码）
     * @returns 归一化后的工作区逻辑路径（如 `/笔记/大纲.md`）；非工作区目标返回 null
     */
    resolve(href: string): string | null {
        const trimmed = href.trim();
        if (trimmed.length === 0) {
            return null;
        }

        // markdown 渲染器会把中文等非 ASCII 字符编码进 href，先解码再识别；
        // 裸 `%` 或非法序列 decodeURIComponent 会抛 URIError，按不可识别处理
        let decoded: string;
        try {
            decoded = decodeURIComponent(trimmed);
        } catch {
            return null;
        }

        // http(s)/mailto/大写 scheme/C: 盘符等 scheme 形态都不是工作区路径
        if (SCHEME_PATTERN.test(decoded)) {
            return null;
        }
        // `//host/path` 协议相对地址交给外跳链路，不是工作区路径
        if (decoded.startsWith("//")) {
            return null;
        }

        // 剥 `#fragment`（锚点不影响文件目标）；剥完为空 = 纯锚点
        const hashIndex = decoded.indexOf("#");
        const pathPart = hashIndex >= 0 ? decoded.slice(0, hashIndex) : decoded;
        if (pathPart.trim().length === 0) {
            return null;
        }

        // 链接目标按 markdown 语义天然相对工作区根（真机样本「notes/a.md」无前导
        // `/`）：先补前导 `/` 再 normalize（与文件工具入口的「相对路径宽容」退役
        // 是两回事——那条删的是工具入参坐标系，这里恢复的是链接识别语义）。
        const normalizedInput = pathPart.trim().startsWith("/") ? pathPart.trim() : `/${pathPart.trim()}`;
        const resolved = Path.normalize(normalizedInput);
        if (!resolved.ok) {
            // INVALID_PATH：空段越权、`..` 越根等形态
            return null;
        }
        return resolved.value;
    },


    /**
     * 超长路径省略显示：保留首段目录 + `...` + 文件名（对齐工作区路径中省
     * 略的视觉口径），如 `/测试/1/1/.../不存在的文件.md` → `/测试.../不存在的文件.md`。
     * 入参应为归一化绝对路径（/ 开头、无空段无尾斜杠，即
     * resolveChatLinkTarget/Path.normalize 的产出形态）；短路径（两段内或
     * 未超过 ELIDE_PATH_MIN_LENGTH）原样返回；文件名/首段本身超长不截断。
     * nm-style: keep-local — ChatLinkResolver.notFoundMessage 复用；测试直接锁省略规则。
     */
    /** nm-style: keep-public — ChatLinkResolver.notFoundMessage 复用；测试直接锁省略规则。 */
    elidePath(path: string): string {
        const parts = path.split("/").filter((part) => part.length > 0);
        if (parts.length <= 2 || path.length <= ELIDE_PATH_MIN_LENGTH) {
            return path;
        }
        return `/${parts[0]!}.../${parts[parts.length - 1]!}`;
    },


    /**
     * 聊天路径链接未命中的提示文案（descriptor，宿主 translator 渲染）。
     * nm-style: keep-public — 未命中文案的 descriptor 形态（key + elidePath 省略参数）是宿主 translator 渲染契约；唯一生产调用方 api/service/chat 的 chat-parts.service（跨端转出口）只透传结果。
     */
    notFoundMessage(path: string): CoreMessageDescriptor {
        return { key: "label.chat.link_not_found", params: { path: ChatLinkResolver.elidePath(path) } };
    },
} as const;

