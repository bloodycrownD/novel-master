/**
 * 界面层日志入口：一行委托核心 LogFactory（AppLog.create 与 LogFactory.create 同形，
 * 返回同一个 Logger）。keep 理由=隔离依赖方向：界面四目录不直接 import 核心包的
 * 日志原语，sink 装配（setDefaultSink / addSink）仍住 bootstrap 与 infra 层。
 */
import {LogFactory} from '@novel-master/core/common';

/** 建一个绑定 scope 的 logger；`child` 拼 scope 链（核心 LogFactory 同语义）。 */
export const AppLog = {create: (scope: string) => LogFactory.create(scope)} as const;
