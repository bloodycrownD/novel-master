/**
 * XML / HTML 文本与结构工具的唯一实现：转义、实体解码、HTML 结构解析与
 * DOM 查询（按标签 / class / 属性找元素、取后代文本）。
 *
 * XML 转义与实体解码只处理字符串片段；结构解析与查询走 parse5（HTML5 容错规则），
 * action DSL 的 XML 结构解析在 `domain/vfs/logic/user-vfs-action-xml.ts`。
 *
 * @module api/common/util/xml
 */

import { parse, type DefaultTreeAdapterTypes } from "parse5";

/** 解析出的文档节点。 */
export type XmlDocument = DefaultTreeAdapterTypes.Document;
/** 解析出的元素节点。 */
export type XmlElement = DefaultTreeAdapterTypes.Element;
/** 解析出的任意节点（文档 / 元素 / 文本 / 注释）。 */
export type XmlNode = DefaultTreeAdapterTypes.Node;

// 用 Map 而不是对象字面量：`&constructor;` / `&toString;` 会命中 Object.prototype
// 上的同名属性，对象索引查表会把这些未知 entity 解成原生函数源码。
const XML_ENTITY_MAP = new Map<string, string>([
    ["lt", "<"],
    ["gt", ">"],
    ["quot", '"'],
    ["apos", "'"],
    ["amp", "&"],
    ["nbsp", "\u00a0"],
    ["ldquo", "“"],
    ["rdquo", "”"],
    ["lsquo", "‘"],
    ["rsquo", "’"],
    ["hellip", "…"],
    ["mdash", "—"],
    ["ndash", "–"],
]);

const XML_ENTITY_RE = /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g;

export const Xml = {
    /** XML 文本节点转义；属性值在此基础上再转双引号。 */
    escapeText: (value: string): string =>
        value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),

    /** 双引号包裹的 XML 属性值转义。 */
    escapeAttr: (value: string): string => Xml.escapeText(value).replace(/"/g, "&quot;"),

    /** 解码 XML / 常见 HTML entity；未知 entity 原样保留。 */
    unescapeText: (text: string): string =>
        text.replace(XML_ENTITY_RE, (match, body: string) => {
            if (!body.startsWith("#")) {
                return XML_ENTITY_MAP.get(body) ?? match;
            }
            const codePoint = body.startsWith("#x") ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
            return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
        }),

    /** 把 HTML / XML 文本解析成文档节点（HTML5 容错，标签名与属性名归小写，实体已解码）。 */
    parse: (markup: string): XmlDocument => parse(markup),

    /** 按文档顺序列出根节点下满足条件的元素。 */
    findAll: (root: XmlNode, accept: (element: XmlElement) => boolean): XmlElement[] => {
        const matched: XmlElement[] = [];
        const pending: XmlNode[] = [root];
        while (pending.length > 0) {
            const node = pending.pop()!;
            if ("tagName" in node && accept(node)) {
                matched.push(node);
            }
            if ("childNodes" in node) {
                for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
                    pending.push(node.childNodes[index]!);
                }
            }
        }
        return matched;
    },

    /** 按文档顺序取第一个满足条件的元素；没有返回 undefined。 */
    findFirst: (root: XmlNode, accept: (element: XmlElement) => boolean): XmlElement | undefined =>
        Xml.findAll(root, accept)[0],

    /** 取元素的属性值（属性名按解析器归小写后精确匹配）；没有该属性返回 undefined。 */
    attr: (element: XmlElement, name: string): string | undefined =>
        element.attrs.find((attr) => attr.name === name)?.value,

    /** 元素的 class 属性里是否有这个 token。 */
    hasClass: (element: XmlElement, className: string): boolean => {
        const classAttr = Xml.attr(element, "class");
        return classAttr != null && classAttr.split(/\s+/).includes(className);
    },

    /** 节点的全部后代文本（实体已在解析时解码），空白折叠为单个空格并去首尾空白。 */
    text: (node: XmlNode): string => {
        const parts: string[] = [];
        const pending: XmlNode[] = [node];
        while (pending.length > 0) {
            const current = pending.pop()!;
            if (current.nodeName === "#text") {
                parts.push((current as DefaultTreeAdapterTypes.TextNode).value);
            }
            if ("childNodes" in current) {
                for (let index = current.childNodes.length - 1; index >= 0; index -= 1) {
                    pending.push(current.childNodes[index]!);
                }
            }
        }
        return parts.join("").replace(/\s+/g, " ").trim();
    },
} as const;
