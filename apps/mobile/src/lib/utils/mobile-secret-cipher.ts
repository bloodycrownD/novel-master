/**
 * 手机端的密钥加密零件：只有安卓有，第一次取的时候登记。
 * 数据库连接打开时要把它交给启动流程（密钥表的数据迁移要用），运行时装配时再装进登记表。
 */
import {Platform} from 'react-native';
import type {AppError} from '@novel-master/core/common';
import {Result} from '@novel-master/core/common';
import type {SecretCipher} from '@novel-master/core/driver/secret-cipher';
import {SecretCipherStartup} from '@novel-master/core/registry';
import {AndroidCipherRegister} from '@novel-master/sksp-android';

let cipher: SecretCipher | undefined;

export const MobileSecretCipher = {
    /** 取本平台的密钥加密零件；之后返回同一个。 */
    get: (): Result<SecretCipher, AppError> => {
        if (!cipher) {
            AndroidCipherRegister.register();
            const created = SecretCipherStartup.create(Platform.OS);
            if (!created.ok) {
                return created;
            }
            cipher = created.value;
            return created;
        }
        return Result.ok(cipher);
    },
} as const;
