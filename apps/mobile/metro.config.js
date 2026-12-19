/**
 * Monorepo Metro: watch workspace root and resolve hoisted node_modules.
 */
const fs = require('fs');
const path = require('path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
// react-native-unistyles v3 的 Metro 集成（3.9 起 babel 插件已废弃，官方要求二者不可并用）。
const {withUnistylesConfig} = require('react-native-unistyles/metro');

const monorepoRoot = path.resolve(__dirname, '../..');
const coreDistRoot = path.resolve(monorepoRoot, 'packages/core/dist');
const coreSrcRoot = path.resolve(monorepoRoot, 'packages/core/src');
/** Metro resolves `@novel-master/core` to dist; stale dist misses new domain modules. */
const coreDistSmokeFiles = [
  'api/index.js',
  // core 出口按层重整（layer-exports）：chat 域出口住 service/chat/index.js；
  // di 登记表轮起核心装配面住 registry/index.js（@novel-master/core/registry，
  // 原 api/factory 随工厂目录退役——同 apps/desktop/test/smoke.test.js 口径）。
  'api/service/chat/index.js',
  'api/service/project/index.js',
  'api/model/project/index.js',
  'api/registry/index.js',
  'internal/domain/model/compaction-conditions/compaction-conditions.schema.js',
  'api/model/workplace/default-dir-rule.js',
  'internal/domain/component/tokenizer/context-window-resolver.js',
  'internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js',
  'api/common/tokenizer/count-openai-style-message.js',
  'internal/domain/manager/tokenizer/prompt-whole-cache.manager.js',
  'internal/domain/manager/tokenizer/token-chunk-cache.manager.js',
  // driver-system A.3：EncodingRegistry 出驱动出口、进 api/common/tokenizer（原
  // internal/infra/tokenizer/encoding-registry.js 随之消失）。
  'api/common/tokenizer/encoding-registry.js',
  // core-common-merge：log 并入 api/common（api/common/log/index.js）。
  'api/common/log/index.js',
  // driver-system A.3：family-registry.manager（FamilyRegistryContainer）已删除，由
  // TokenizerRegistry 取代；登记表直接住在 api/driver/nmtp.ts。
  'api/driver/nmtp.js',
];
for (const rel of coreDistSmokeFiles) {
  const abs = path.join(coreDistRoot, rel);
  if (!fs.existsSync(abs)) {
    throw new Error(
      `[metro] Incomplete @novel-master/core build (missing ${rel}). ` +
        'Run: npm run build -w @novel-master/core',
    );
  }
}
const coreChatJs = path.join(coreDistRoot, 'api/model/chat/message.d.ts');
const coreChatSource = fs.readFileSync(coreChatJs, 'utf8');
if (!coreChatSource.includes('ChatMessageData')) {
  throw new Error(
    '[metro] Stale @novel-master/core chat data contracts (missing ChatMessageData). ' +
      'Run: npm run rebuild -w @novel-master/core',
  );
}
const zodRoot = path.resolve(monorepoRoot, 'node_modules/zod');
const awsXmlParserShim = path.resolve(__dirname, 'shims/aws-xml-parser.js');
const nodeFsShim = path.resolve(__dirname, 'shims/node-fs.js');
const readableStream = require.resolve('readable-stream', {paths: [__dirname]});
const bufferModule = require.resolve('buffer/', {paths: [__dirname]});
/** AWS SDK browser/native builds still import Node built-ins (e.g. node:stream). */
const nodeBuiltinAliases = {
  stream: readableStream,
  buffer: bufferModule,
  fs: nodeFsShim,
  'fs/promises': nodeFsShim,
};
const zodCjs = path.resolve(zodRoot, 'index.cjs');
/** markdown-it@10 pins entities@2; hoisted entities@4 lacks lib/maps/entities.json */
const entitiesDecode = path.resolve(
  monorepoRoot,
  'node_modules/entities/lib/decode.js',
);
const entitiesDecodeCodepoint = path.resolve(
  monorepoRoot,
  'node_modules/entities/lib/decode_codepoint.js',
);
const markdownEntitiesJson = path.resolve(
  monorepoRoot,
  'node_modules/markdown-it/node_modules/entities/lib/maps/entities.json',
);

const defaultConfig = getDefaultConfig(__dirname);
const defaultResolveRequest = defaultConfig.resolver.resolveRequest;

/** Prefer zod's precompiled CJS build (Metro cannot parse zod v4 ESM). */
function resolveZodModule(moduleName) {
  if (moduleName === 'zod') {
    return zodCjs;
  }
  if (!moduleName.startsWith('zod/')) {
    return null;
  }

  const rel = moduleName.slice('zod/'.length);
  const withoutExt = rel.replace(/\.(js|mjs|cjs)$/, '');
  const candidates = [
    path.resolve(zodRoot, `${withoutExt}.cjs`),
    // `zod/v4` 这类目录子入口（@modelcontextprotocol/core 的 auth/schemas chunk 引用）
    // 的 require 条件是 <子目录>/index.cjs；existsSync 会命中目录本身，Metro
    // 随后把目录当文件求 SHA-1 直接炸，所以与 isFile 同口径只认文件。
    path.resolve(zodRoot, withoutExt, 'index.cjs'),
    path.resolve(zodRoot, `${rel}.cjs`),
    path.resolve(zodRoot, rel),
  ];

  for (const candidate of candidates) {
    if (isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

const mobileSrcRoot = path.resolve(__dirname, 'src');

/**
 * 只认文件，不认目录。别名候选的第一个是 `src/<rel>` 原样路径，`@/lib/hooks/agents`
 * 这类**目录别名**（内含 index.ts）会让 existsSync 命中目录本身——Metro 随后把目录
 * 当文件求 SHA-1，抛 `Failed to get the SHA-1 for: ...\agents\index`。
 */
function isFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** 核心包自带 picomatch@4（纯 JS、不依赖 Node 内置模块）；根 node_modules 里被提升的是别的依赖带进来的
 * picomatch@2，它会 require('path')，打进 RN 包就炸。固定指向核心包的那一份。 */
function resolveCorePicomatch(moduleName) {
  if (moduleName !== 'picomatch') {
    return null;
  }
  const picomatchMain = path.join(
    monorepoRoot,
    'packages/core/node_modules/picomatch/index.js',
  );
  if (fs.existsSync(picomatchMain)) {
    return picomatchMain;
  }
  return null;
}

/** Mobile `@/` → apps/mobile/src（优先于 core fallback）。 */
function resolveMobilePathAlias(moduleName) {
  if (!moduleName.startsWith('@/')) {
    return null;
  }
  const rel = moduleName.slice(2);
  const withoutExt = rel.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '');
  const candidates = [
    path.join(mobileSrcRoot, rel),
    path.join(mobileSrcRoot, `${withoutExt}.tsx`),
    path.join(mobileSrcRoot, `${withoutExt}.ts`),
    path.join(mobileSrcRoot, `${withoutExt}.jsx`),
    path.join(mobileSrcRoot, `${withoutExt}.js`),
    path.join(mobileSrcRoot, withoutExt, 'index.tsx'),
    path.join(mobileSrcRoot, withoutExt, 'index.ts'),
    path.join(mobileSrcRoot, withoutExt, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Core dist keeps TS `@/*` path aliases; Metro must map them to dist (or src) files. */
function resolveCorePathAlias(moduleName) {
  if (!moduleName.startsWith('@/')) {
    return null;
  }
  const rel = moduleName.slice(2);
  const withoutJs = rel.replace(/\.js$/, '');
  const candidates = [
    path.join(coreDistRoot, rel),
    path.join(coreDistRoot, `${withoutJs}.js`),
    path.join(coreDistRoot, withoutJs, 'index.js'),
    path.join(coreSrcRoot, rel),
    path.join(coreSrcRoot, `${withoutJs}.ts`),
    path.join(coreSrcRoot, withoutJs, 'index.ts'),
  ];
  for (const candidate of candidates) {
    if (isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveNodeBuiltin(moduleName) {
  const bare = moduleName.startsWith('node:')
    ? moduleName.slice(5)
    : moduleName;
  const mapped = nodeBuiltinAliases[bare];
  if (mapped != null && fs.existsSync(mapped)) {
    return mapped;
  }
  return null;
}

/** @aws-sdk/client-* dist-cjs defaults to Node runtimeConfig; RN needs .native. */
function resolveAwsSdkRuntimeConfig(context, moduleName) {
  if (moduleName !== './runtimeConfig' && moduleName !== './runtimeConfig.js') {
    return null;
  }
  const origin = context.originModulePath ?? '';
  if (!origin.includes(`${path.sep}@aws-sdk${path.sep}`)) {
    return null;
  }
  const nativePath = path.join(path.dirname(origin), 'runtimeConfig.native.js');
  if (fs.existsSync(nativePath)) {
    return nativePath;
  }
  return null;
}

/**
 * RN 强制使用 fast-xml-parser shim，避免 browser 版 DOMParser 在 Hermes 上反序列化失败。
 */
function resolveAwsXmlParser(context, moduleName) {
  const origin = context.originModulePath ?? '';

  if (moduleName.includes('xml-parser.browser')) {
    return awsXmlParserShim;
  }

  const relNames = new Set([
    './xml-parser',
    './xml-parser.js',
    './xml-parser.browser',
    './xml-parser.browser.js',
  ]);
  if (
    relNames.has(moduleName) &&
    origin.includes(`${path.sep}@aws-sdk${path.sep}xml-builder${path.sep}`)
  ) {
    return awsXmlParserShim;
  }
  return null;
}

/** @smithy/core/serde 在 RN 下应使用 index.native.js */
function resolveSmithySerdeNative(moduleName) {
  if (moduleName !== '@smithy/core/serde') {
    return null;
  }
  const nativePath = path.join(
    monorepoRoot,
    'node_modules/@smithy/core/dist-cjs/submodules/serde/index.native.js',
  );
  if (fs.existsSync(nativePath)) {
    return nativePath;
  }
  return null;
}

/**
 * op-sqlite 的 exports 里 browser（web 构建）排在 react-native 之前，
 * 而 unstable_conditionNames 含 browser（aws-sdk 需要），exports 匹配会先
 * 命中 browser 拿到 index.web.js（SQL.js 后端，同步 open() 直接抛错）。
 * 强制定向到 RN 原生构建。
 */
function resolveOpSqliteNative(moduleName) {
  if (moduleName !== '@op-engineering/op-sqlite') {
    return null;
  }
  const nativePath = path.join(
    monorepoRoot,
    'node_modules/@op-engineering/op-sqlite/lib/module/index.js',
  );
  if (fs.existsSync(nativePath)) {
    return nativePath;
  }
  return null;
}

/** Block Node-only tokenizer-driver-node from RN bundles. */
const metroBlockList = [
  /[\\/]packages[\\/]tokenizer-driver-node[\\/]/,
  /[\\/]node_modules[\\/]@agnai[\\/]sentencepiece-js[\\/]/,
  /[\\/]node_modules[\\/]@agnai[\\/]web-tokenizers[\\/]/,
];

/**
 * metro 关闭 hierarchical lookup 后只查 nodeModulesPaths，嵌套 node_modules
 * 里的依赖（hoisting 版本冲突下沉的包）会解析不到：如 sanitize-html 需要
 * htmlparser2@12，但根位置被 cheerio/linkedom 的 ^10 占位，npm 把 12 下沉到
 * sanitize-html/node_modules，CI 的 npm ci 干净安装后 metro 解析失败。
 * 常规解析失败时用 Node 的 require.resolve 从引用方目录逐级向上兑底。
 */
function resolveNestedFromOrigin(context, moduleName) {
  const origin = context.originModulePath;
  if (
    typeof origin !== 'string' ||
    !origin.includes(`${path.sep}node_modules${path.sep}`)
  ) {
    return null;
  }
  try {
    return {
      type: 'sourceFile',
      filePath: require.resolve(moduleName, {
        paths: [path.dirname(origin)],
      }),
    };
  } catch {
    return null;
  }
}

/** @type {import('@react-native/metro-config').MetroConfig} */
const config = {
  watchFolders: [monorepoRoot],
  resolver: {
    blockList: metroBlockList,
    assetExts: [...(defaultConfig.resolver.assetExts ?? []), 'model'],
    nodeModulesPaths: [
      path.resolve(__dirname, 'node_modules'),
      path.resolve(monorepoRoot, 'node_modules'),
    ],
    disableHierarchicalLookup: true,
    resolverMainFields: ['react-native', 'browser', 'main'],
    unstable_conditionNames: ['require', 'react-native', 'browser'],
    resolveRequest(context, moduleName, platform) {
      const nodeBuiltinPath = resolveNodeBuiltin(moduleName);
      if (nodeBuiltinPath != null) {
        return {type: 'sourceFile', filePath: nodeBuiltinPath};
      }

      const awsRuntimePath = resolveAwsSdkRuntimeConfig(context, moduleName);
      if (awsRuntimePath != null) {
        return {type: 'sourceFile', filePath: awsRuntimePath};
      }

      const awsXmlParserPath = resolveAwsXmlParser(context, moduleName);
      if (awsXmlParserPath != null) {
        return {type: 'sourceFile', filePath: awsXmlParserPath};
      }

      const smithySerdeNative = resolveSmithySerdeNative(moduleName);
      if (smithySerdeNative != null) {
        return {type: 'sourceFile', filePath: smithySerdeNative};
      }

      const opSqliteNative = resolveOpSqliteNative(moduleName);
      if (opSqliteNative != null) {
        return {type: 'sourceFile', filePath: opSqliteNative};
      }

      const picomatchPath = resolveCorePicomatch(moduleName);
      if (picomatchPath != null) {
        return {type: 'sourceFile', filePath: picomatchPath};
      }

      const zodPath = resolveZodModule(moduleName);
      if (zodPath != null) {
        return {type: 'sourceFile', filePath: zodPath};
      }

      if (
        moduleName === 'entities/lib/maps/entities.json' &&
        fs.existsSync(markdownEntitiesJson)
      ) {
        return {type: 'sourceFile', filePath: markdownEntitiesJson};
      }

      if (
        moduleName === 'entities/lib/decode' &&
        fs.existsSync(entitiesDecode)
      ) {
        return {type: 'sourceFile', filePath: entitiesDecode};
      }
      if (
        moduleName === 'entities/lib/decode_codepoint' &&
        fs.existsSync(entitiesDecodeCodepoint)
      ) {
        return {type: 'sourceFile', filePath: entitiesDecodeCodepoint};
      }

      const mobileAliasPath = resolveMobilePathAlias(moduleName);
      if (mobileAliasPath != null) {
        return {type: 'sourceFile', filePath: mobileAliasPath};
      }

      const coreAliasPath = resolveCorePathAlias(moduleName);
      if (coreAliasPath != null) {
        return {type: 'sourceFile', filePath: coreAliasPath};
      }

      try {
        if (defaultResolveRequest != null) {
          return defaultResolveRequest(context, moduleName, platform);
        }
        return context.resolveRequest(context, moduleName, platform);
      } catch (err) {
        const nested = resolveNestedFromOrigin(context, moduleName);
        if (nested != null) {
          return nested;
        }
        throw err;
      }
    },
  },
};

// unistyles 的集成层把这里的 resolveRequest 当 upstream 先跑，再在结果上做两件事：
// 把 RN 核心组件换成可挂 ref 的 unistyles 替身（主题变化时原生侧重算样式）、追踪
// StyleSheet 依赖。本仓库的 zod CJS / @ 别名 / AWS native 等自定义解析不受影响。
module.exports = withUnistylesConfig(mergeConfig(defaultConfig, config));
