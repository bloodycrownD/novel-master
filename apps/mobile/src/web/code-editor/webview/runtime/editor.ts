/**
 * code-editor 编辑器核心（CodeMirror 6；webview 单实例）。
 *
 * 文件名 editor.ts 按内容主体起名 CodeEditor：与 composer-input 的同名
 * editor.ts（ComposerEditor）区分，域前缀自解释。
 */
import {defaultKeymap, history, historyKeymap} from '@codemirror/commands';
import {EditorView, drawSelection, keymap} from '@codemirror/view';
import {Compartment, EditorState, type Extension} from '@codemirror/state';
import {LanguageForPath} from './language-for-path';
import {ComposerTokens, composerTokenHighlight} from './composer-tokens';
import {editorSyntaxHighlighting, editorTheme} from './theme';
import {post} from './post';
import {ClampIndex} from '@web/shared/clamp-index';

/** 外部受控选区（程序化写入一次落位；坐标为 plain 文本偏移）。 */
type EditorSelectionRange = {
    readonly start: number;
    readonly end: number;
};

export class CodeEditor {
    /** 编辑器运行时状态（模块内 holder，对象管理；webview 单实例）。 */
    private static readonly editorRuntime = {
        /** CM6 EditorView 实例（null = 未挂载）。 */
        cm: null as EditorView | null,
        /** 当前打开的文件路径。 */
        path: '',
        /** IME 组合期抑制 change 上行（组合中不镜像半成品）。 */
        suppress: false,
    };

    /**
     * change 上行的 rAF 合帧（长按连删卡顿修，transcript-converge 后续轮）：
     * 长按删除键的 key repeat 约 25~30 次/秒，每键全文 toString + stringify
     * 跨桥会把 web/RN 两侧都刷爆。合帧后每渲染帧至多一条全文快照——last-wins
     * 天然无序可乱；IME 组合期 CM 不派发 docChanged，组合提交是一次正常 change，
     * 延后一帧无损。**不做定时 debounce**：定时延迟会让 RN 侧镜像欠账。
     *
     * 收口（flush）只有两处，都是同步的：
     * ① web 侧 blur handler（`EditorView.domEventHandlers` 的 blur）——失焦即
     *    flushPendingChange + post('blur')，RN 侧镜像不欠账；
     * ② RN 侧保存前主动 `codeEditorRef.current?.blur()`（FileEditorScreen
     *    handleSave / dismissEditor）——它跨桥落到同一个 blur handler，
     *    于是「工具栏按压」与「contenteditable 失焦」无论谁先到，
     *    vfs.write 读到的都是已收口的最新全文。
     * 另有两条作废路径：setDocument（丢弃挂起快照）与 destroy（作废）。
     * 上述四条语义由 `__tests__/code-editor-webview-runtime.test.ts` 钉住。
     */
    /** change 上行的 rAF 合帧状态（模块内 holder，对象管理；语义见上）。 */
    private static readonly changeFrame = {
        pending: false,
        raf: 0,
    };

    private static readonly languageCompartment = new Compartment();
    /** composer-token 胶囊扩展按 path 启停（与语言同拍 reconfigure）。 */
    private static readonly tokenCompartment = new Compartment();

    /** caret 随视口 reveal 的解绑钩子槽（模块内 holder，对象管理）。 */
    private static readonly caretSlot = {
        unbind: null as (() => void) | null,
    };

    private static flushPendingChange(): void {
        if (!CodeEditor.changeFrame.pending) {
            return;
        }
        CodeEditor.changeFrame.pending = false;
        if (CodeEditor.changeFrame.raf !== 0) {
            cancelAnimationFrame(CodeEditor.changeFrame.raf);
            CodeEditor.changeFrame.raf = 0;
        }
        if (CodeEditor.editorRuntime.cm == null) {
            return;
        }
        post('change', {text: CodeEditor.editorRuntime.cm.state.doc.toString()});
    }

    private static scheduleChangePost(): void {
        CodeEditor.changeFrame.pending = true;
        if (CodeEditor.changeFrame.raf !== 0) {
            return;
        }
        CodeEditor.changeFrame.raf = requestAnimationFrame(() => {
            CodeEditor.changeFrame.raf = 0;
            CodeEditor.flushPendingChange();
        });
    }

    private static buildExtensions(path: string): Extension[] {
        return [
            editorTheme,
            editorSyntaxHighlighting,
            EditorView.lineWrapping,
            drawSelection(),
            history(),
            CodeEditor.languageCompartment.of(LanguageForPath.extension(path)),
            CodeEditor.tokenCompartment.of(ComposerTokens.enabled(path) ? composerTokenHighlight : []),
            keymap.of([...defaultKeymap, ...historyKeymap]),
            EditorView.updateListener.of(update => {
                // 选区上报（typeahead 的活跃查询判定在 RN 侧，需要光标位置）。
                // 程序化 setSelection 的回声也走这里：宿主侧同值去重，无回环风险。
                // 仅 composer 伪路径上报（capsule/B-1）：胶囊扩展本就只挂该路径，选区上报
                // 与它同源同门。文件编辑不消费 selectionChange（无 onSelectionChange 消费方），
                // 无条件上报等于每步打字都白跨一次桥。
                if (update.selectionSet && ComposerTokens.enabled(CodeEditor.editorRuntime.path)) {
                    const sel = update.state.selection.main;
                    post('selectionChange', {start: sel.from, end: sel.to});
                }
                if (CodeEditor.editorRuntime.suppress || !update.docChanged) return;
                // 合帧上行（见 scheduleChangePost 注释）：同帧多次按键合并为一条全文快照。
                CodeEditor.scheduleChangePost();
            }),
            EditorView.domEventHandlers({
                focus: () => {
                    post('focus', {});
                    requestAnimationFrame(() => {
                        CodeEditor.scrollCaretIntoView();
                    });
                    return false;
                },
                blur: () => {
                    // 失焦即收口：挂起的合帧同步发出，RN 侧镜像不欠账。
                    CodeEditor.flushPendingChange();
                    post('blur', {});
                    return false;
                },
            }),
        ];
    }

    private static scrollCaretIntoView(): void {
        if (!CodeEditor.editorRuntime.cm?.hasFocus) return;
        CodeEditor.editorRuntime.cm.dispatch({
            effects: EditorView.scrollIntoView(CodeEditor.editorRuntime.cm.state.selection.main.head, {
                y: 'nearest',
            }),
        });
    }

    /** 只负责键盘/尺寸变化后滚光标；底部避让交给 RN 侧抬升/KAV，避免双重垫高。 */
    private static bindCaretRevealOnResize(): () => void {
        const apply = () => {
            requestAnimationFrame(() => {
                CodeEditor.scrollCaretIntoView();
            });
        };
        apply();
        window.addEventListener('resize', apply);
        const vv = window.visualViewport;
        if (vv != null) {
            vv.addEventListener('resize', apply);
            vv.addEventListener('scroll', apply);
        }
        return () => {
            window.removeEventListener('resize', apply);
            if (vv != null) {
                vv.removeEventListener('resize', apply);
                vv.removeEventListener('scroll', apply);
            }
        };
    }

    /** 转成 CM 选区 spec；无选区期望时返回 undefined（事务里等价于不设）。 */
    private static selectionSpec(text: string, selection?: EditorSelectionRange): {anchor: number; head: number} | undefined {
        if (selection == null) {
            return undefined;
        }
        return {
            anchor: ClampIndex.clamp(selection.start, text.length),
            head: ClampIndex.clamp(selection.end, text.length),
        };
    }

    /** path 变化时的两仓重配（语言 + 胶囊扩展）；无变化返回 undefined。 */
    private static reconfigureEffects(path: string) {
        return [CodeEditor.languageCompartment.reconfigure(LanguageForPath.extension(path)), CodeEditor.tokenCompartment.reconfigure(ComposerTokens.enabled(path) ? composerTokenHighlight : [])];
    }

    static mount(parent: HTMLElement, text: string, path: string, selection?: EditorSelectionRange): void {
        if (CodeEditor.editorRuntime.cm) {
            CodeEditor.destroy();
        }
        CodeEditor.editorRuntime.path = path;
        CodeEditor.editorRuntime.cm = new EditorView({
            state: EditorState.create({
                doc: text,
                extensions: CodeEditor.buildExtensions(path),
                // 缺省选区按路径分流（capsule/B-3）：composer 伪路径默认落文末——全屏进屏
                // 不点编辑器直接按 @/$ 时，token 要插在草稿末尾而不是整篇开头（RN 侧
                // cursor 初值同步落文末，见 PromptEditorScreen）。
                // 文件编辑保持现状（不传 selection → CM 落 0），「文件编辑也落文末」待拍板。
                selection: CodeEditor.selectionSpec(text, selection) ?? (ComposerTokens.enabled(path) ? {anchor: text.length} : undefined),
            }),
            parent,
        });
        CodeEditor.caretSlot.unbind = CodeEditor.bindCaretRevealOnResize();
    }

    static destroy(): void {
        // 挂起的合帧作废：editorRuntime.cm 即将销毁，旧快照发出去只会污染 RN 镜像。
        CodeEditor.changeFrame.pending = false;
        if (CodeEditor.changeFrame.raf !== 0) {
            cancelAnimationFrame(CodeEditor.changeFrame.raf);
            CodeEditor.changeFrame.raf = 0;
        }
        if (CodeEditor.caretSlot.unbind != null) {
            CodeEditor.caretSlot.unbind();
            CodeEditor.caretSlot.unbind = null;
        }
        if (CodeEditor.editorRuntime.cm) {
            CodeEditor.editorRuntime.cm.destroy();
            CodeEditor.editorRuntime.cm = null;
        }
        CodeEditor.editorRuntime.path = '';
    }

    static setDocument(text: string, path: string, selection?: EditorSelectionRange): void {
        if (!CodeEditor.editorRuntime.cm) return;

        // 外部替换前丢掉挂起的上行快照：它描述的是被替换前的旧文档，
        // 若放行会在替换后迟到、经 RN 镜像回环把旧内容吃回来。
        CodeEditor.changeFrame.pending = false;
        if (CodeEditor.changeFrame.raf !== 0) {
            cancelAnimationFrame(CodeEditor.changeFrame.raf);
            CodeEditor.changeFrame.raf = 0;
        }

        const current = CodeEditor.editorRuntime.cm.state.doc.toString();
        const pathChanged = CodeEditor.editorRuntime.path !== path;
        CodeEditor.editorRuntime.path = path;

        if (current === text && !pathChanged && selection == null) {
            return;
        }

        if (current === text) {
            if (pathChanged) {
                CodeEditor.editorRuntime.cm.dispatch({effects: CodeEditor.reconfigureEffects(path)});
            }
            const sel = CodeEditor.selectionSpec(text, selection);
            if (sel != null) {
                CodeEditor.editorRuntime.cm.dispatch({selection: sel});
            }
            return;
        }

        CodeEditor.editorRuntime.suppress = true;
        try {
            CodeEditor.editorRuntime.cm.dispatch({
                changes: {from: 0, to: current.length, insert: text},
                selection: CodeEditor.selectionSpec(text, selection),
                effects: pathChanged ? CodeEditor.reconfigureEffects(path) : undefined,
            });
        } finally {
            CodeEditor.editorRuntime.suppress = false;
        }
    }

    static blur(): void {
        CodeEditor.editorRuntime.cm?.contentDOM.blur();
    }
}
