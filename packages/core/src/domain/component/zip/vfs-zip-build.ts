/**
 * Builds a ZIP archive from logical-path file map (entry names without leading `/`).
 *
 * @module domain/component/zip/vfs-zip-build
 */

import { strToU8, zipSync } from "fflate";

export const VfsZipBuild = {
    /**
   * @param files - Map of ZIP entry name → UTF-8 text content
   * @param directoryEntryNames - ZIP directory markers (`name/` → empty payload)
   */
    build(files: ReadonlyMap<string, string>, directoryEntryNames: readonly string[] = []): Uint8Array {
        const payload: Record<string, Uint8Array> = {};
        for (const dirName of directoryEntryNames) {
            const entryName = dirName.endsWith("/") ? dirName : `${dirName}/`;
            payload[entryName] = new Uint8Array(0);
        }
        for (const [entryName, content] of files) {
            payload[entryName] = strToU8(content);
        }
        // level 0 (STORE): UTF-8 markdown rarely shrinks on mobile; DEFLATE blocks RN JS for seconds.
        return zipSync(payload, { level: 0 });
    },
} as const;
