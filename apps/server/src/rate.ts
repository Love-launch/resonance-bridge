/**
 * 滑动窗口限流。
 *
 * 目的是**抑制刷屏**，不是公平排队：窗口内超过 N 次就拒绝，窗口一过自然恢复。
 * `now` 由调用方传入，测试用假时钟即可，不依赖真实计时器。
 */

export interface RateLimitRule {
  /** 窗口内允许的次数。 */
  readonly limit: number;
  /** 窗口长度（毫秒）。 */
  readonly windowMs: number;
}

/** 全局动作上限：连点、脚本重放都会撞到。 */
export const DEFAULT_ACTION_RULE: RateLimitRule = { limit: 30, windowMs: 10_000 };

/**
 * 发言上限：抑制刷屏，但不能卡住正常对局。
 *
 * 一个场景最多 8 张语句卡，整局上限 10~12 回合；实测整局里单侧会连续发 6 张
 * （三条线索 + 三次追问/复述），旧的 3 次/10 秒会把第 4 张卡直接拒掉。
 * 取 6 次/10 秒：覆盖正常连发，同时把脚本刷屏压到 0.6 次/秒。
 * 依据见 `docs/decisions/0004-rate-limit-ttl-calibration.md`。
 */
export const DEFAULT_SPEAK_RULE: RateLimitRule = { limit: 6, windowMs: 10_000 };

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly rule: RateLimitRule) {}

  /** 记一次；返回 `false` 表示本次超限（且不计数）。 */
  take(key: string, now: number): boolean {
    const windowStart = now - this.rule.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= this.rule.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  clear(): void {
    this.hits.clear();
  }
}
