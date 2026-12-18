/**
 * 仓储与服务目录的散文件守卫（负责人 2026-12-13 指出 provider-table-snapshot.ts 这类东西放错位置后补）。
 *
 * 规则：repo/<功能>/ 与 service/<功能>/ 的根目录下不许放散文件，也不许有 port、impl 之外的一级子目录
 * （仓库里出现过 repo/chat/usage-stats/ 这种在仓储下再套一层功能目录的写法，等于绕开「只有 port 与 impl」）。仓储的根目录只许有 port/ 与 impl/
 * 两个子目录，例外只有仓储基类 BaseRepository（负责人定：仓储里只留这一个基类，各仓储直接继承它，
 * 不用「配置对象 + 基类」）；服务的根目录除 port/ 与 impl/ 外只许有出口文件 index.ts。一级子目录的形状由
 * service-layer-boundary 与 domain-layer-direction 管，本守卫只管根目录下的文件——此前根目录是漏网的口子，
 * 不是仓储的仓储（无状态对象、协议适配器、带状态的缓存）都从这里进了仓储树。
 *
 * 按账本模式落地（service-layer-boundary.test.ts ③ 同款）：存量逐条记账、新增即红、条目修好不删键也红。
 * 账本里的条目是待归位的欠账，归位（搬进 impl/、升成管理器或服务）时必须同时删键。
 *
 * 夹具用例往临时目录写文件树跑同一套收集器，证明守卫有牙。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, it } from "node:test";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

interface ScanRoot {
    /** 相对 src 的位置，例如 internal/domain/repo。 */
    dir: string;
    /** 这个树下每个功能目录的根目录里，除 index.ts 以外还许有的文件名。 */
    allowedRootFiles: ReadonlySet<string>;
    /** 这个树下每个功能目录的根目录里许有的一级子目录。 */
    allowedRootDirs: ReadonlySet<string>;
    /** 按功能目录名写明的例外：该功能目录根下另外许有的文件（不是欠账，是负责人定下的落位）。 */
    allowedByFeature: Readonly<Record<string, ReadonlySet<string>>>;
}

const SCAN_ROOTS: readonly ScanRoot[] = [
    { dir: "internal/domain/repository", allowedRootFiles: new Set(), allowedRootDirs: new Set(["port", "impl"]), allowedByFeature: { common: new Set(["base.repository.ts"]) } },
    { dir: "api/service", allowedRootFiles: new Set(["index.ts"]), allowedRootDirs: new Set(["port", "impl"]), allowedByFeature: {} },
];

/** 存量欠账：每个键是一个放错位置的根目录文件或一级子目录（相对 src 的路径）。 */
/** 2026-12-14 对账：11 条存量欠账已逐键核实归位（usage-stats 升独立功能域、mcp-oauth-provider 归 infra、provider-table-snapshot 重构成 db-backup、sqlite-session-kkv/resolve-stored-content 进 impl、两个 token 缓存升 manager、seed-once-kkv 与 session-api-prompt-token 两件进 impl、tool/search 升 manager+component），账本清零；此后根目录新增即红。 */
const LEDGER = new Set<string>([]);

/** 收集根目录下放错位置的文件与一级子目录，键是相对 src 根的路径。 */
function collectStrayRootFiles(srcRoot: string, roots: readonly ScanRoot[] = SCAN_ROOTS): string[] {
    const found: string[] = [];
    for (const root of roots) {
        const rootDir = join(srcRoot, root.dir);
        for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const featureDir = join(rootDir, entry.name);
            for (const child of readdirSync(featureDir, { withFileTypes: true })) {
                const featureAllowed = root.allowedByFeature[entry.name] ?? new Set<string>();
                const allowed = child.isDirectory() ? root.allowedRootDirs.has(child.name) : root.allowedRootFiles.has(child.name) || featureAllowed.has(child.name);
                if (!allowed) found.push(relative(srcRoot, join(featureDir, child.name)).replace(/\\/g, "/"));
            }
        }
    }
    return found.sort();
}

describe("仓储与服务目录的散文件", () => {
    it("repo 与 service 的功能目录根下没有账外的散文件", () => {
        const stray = collectStrayRootFiles(SRC_ROOT);
        const added = stray.filter((key) => !LEDGER.has(key));
        assert.deepEqual(added, [], "repo 或 service 的功能目录根下新增了散文件：仓储进 impl/，服务进 impl/，要对外转出只写 index.ts");
    });

    it("账本里的条目都还在欠账，没有已归位却忘了删键的", () => {
        const stray = collectStrayRootFiles(SRC_ROOT);
        const stale = [...LEDGER].filter((key) => !stray.includes(key));
        assert.deepEqual(stale, [], "这些散文件已经归位或删除，请从账本里删键");
    });

    it("守卫有牙：根目录下的散文件被抓到，port、impl 与 index.ts 放行", () => {
        const tmp = mkdtempSync(join(tmpdir(), "nm-root-files-"));
        try {
            const write = (rel: string) => {
                const full = join(tmp, rel);
                mkdirSync(join(full, ".."), { recursive: true });
                writeFileSync(full, "export const x = 1;\n");
            };
            write("internal/domain/repository/alpha/stray.ts");
            mkdirSync(join(tmp, "internal/domain/repository/alpha/nested/impl"), { recursive: true });
            write("internal/domain/repository/alpha/nested/impl/nested.repository.ts");
            write("internal/domain/repository/alpha/port/alpha.port.ts");
            write("internal/domain/repository/alpha/impl/alpha.repository.ts");
            write("api/service/beta/index.ts");
            write("api/service/beta/port/beta.port.ts");
            write("api/service/beta/impl/beta.service.ts");
            write("api/service/beta/helper.ts");
            assert.deepEqual(collectStrayRootFiles(tmp), ["api/service/beta/helper.ts", "internal/domain/repository/alpha/nested", "internal/domain/repository/alpha/stray.ts"]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});
