/** RN 文件工具的契约，实现见 ../impl/rn-file-io.repository.ts。 */
import type ReactNativeBlobUtil from 'react-native-blob-util';

export interface FileIoPort {
    /** blob-util on Android mishandles `file://` + encoded paths; use absolute fs path. */
    localUriToFsPath: (localUri: string) => string;
    toFileUri: (path: string) => string;
    bytesToAsciiString: (bytes: Uint8Array) => string;
    blobFs: () => typeof ReactNativeBlobUtil.fs;
}
