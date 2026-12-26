import { openNovelMasterTestConnection } from "../helpers/novel-master.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";

const unwrap = <T, E>(r: { ok: boolean; value?: T; error?: E }): T => {
    if (!r.ok) throw new Error(`err: ${String((r as { error?: unknown }).error)}`);
    return r.value as T;
};

const ctx = await openNovelMasterTestConnection();
const project = unwrap(await ctx.projects.create("P-probe-1"));
const session = unwrap(await ctx.sessions.create(project.id));
const svfs = ctx.sessionVfs(project.id, session.id);
const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
await svfs.write(`${wp}/docs/a.md`, "alpha");
await svfs.write(`${wp}/docs/b.md`, "beta");
await svfs.write(`${wp}/docs/sub/c.md`, "gamma");
unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));

const rmRes = await svfs.rm(`${wp}/docs`, { recursive: true });
console.log("RM result:", rmRes.ok, rmRes.ok ? "" : AppErrorOps.is((rmRes as { error: unknown }).error, "VFS_NOT_FOUND"));

const readRes = await svfs.read(`${wp}/docs/a.md`);
if (readRes.ok) {
    console.log("READ ok, content:", (readRes.value as { content?: string }).content);
} else {
    const e = readRes.error as unknown as { key?: string; name?: string; constructor?: { name?: string } };
    console.log("READ err key:", e?.key, "name:", e?.name, "ctor:", e?.constructor?.name);
    console.log("isVFS_NOT_FOUND (src AppErrorOps):", AppErrorOps.is(readRes.error as never, "VFS_NOT_FOUND"));
    const { AppErrorOps: DistOps } = await import("@novel-master/core/common");
    console.log("isVFS_NOT_FOUND (dist AppErrorOps):", DistOps.is(readRes.error as never, "VFS_NOT_FOUND"));
    const { AppError: SrcAppError } = await import("../../src/api/common/errors/app-error.js");
    console.log("instanceof src AppError:", readRes.error instanceof SrcAppError);
}
await ctx.conn.close();