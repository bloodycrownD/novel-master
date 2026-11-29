/**
 * Jest 全局 stub for react-native-image-crop-picker。
 *
 * 真实包的入口是 ESM（`import ... from "./src/...`），Jest 的 CJS 环境直接解析会报
 * 「Cannot use import statement outside a module」；而 ProjectsService 被聊天页 hook 引用，
 * 任何加载 useChatTabScope / ChatTabScreen 的套件都会经过它。本 stub 只保证「不 mock
 * 也能 import」；需要具体行为的测试（选图、取消）应自行 `jest.mock` 覆盖
 * （moduleNameMapper 之下，测试文件内的 jest.mock 依然优先生效）。
 */

export type PickedImage = {
    path: string;
    size: number;
    width: number;
    height: number;
    mime: string;
};

export const openPicker: () => Promise<PickedImage> = jest.fn(async () => ({
    path: '/cache/picked.jpg',
    size: 1,
    width: 240,
    height: 240,
    mime: 'image/jpeg',
}));
export const openCamera: () => Promise<PickedImage> = jest.fn();

export default {openPicker, openCamera};
