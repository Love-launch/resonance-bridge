/**
 * 付费档的**适配层占位**：只有开关，没有实现。
 *
 * 本仓库不内置任何模型客户端、不读取任何密钥、不发任何外部请求。
 * 需要接入付费能力时，必须先按团队铁律取得用户确认，再在此处注入实现。
 */

import type { RoleView } from "@rb/protocol";
import type { AiCompanion, AiEngine, CompanionReply } from "./types.js";

export interface HostedCompanionOptions {
  /** 部署方自备的模型服务地址；本仓库不提供默认值。 */
  readonly endpoint?: string;
}

export class HostedCompanion implements AiCompanion {
  readonly engine: AiEngine = "hosted";
  private readonly endpoint: string | undefined;

  constructor(options: HostedCompanionOptions = {}) {
    this.endpoint = options.endpoint;
  }

  choose(_view: RoleView): CompanionReply | null {
    const where = this.endpoint ? `已配置 endpoint：${this.endpoint}` : "未配置 endpoint";
    throw new Error(
      `hosted 引擎尚未接入（${where}）：本仓库不含模型客户端，也不读取任何密钥；` +
        "接入前须先取得用户对费用与密钥的明确确认。",
    );
  }
}
