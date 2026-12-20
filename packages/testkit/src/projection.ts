/**
 * 投影检查：产出 → 协议校验 → 隔离断言，三步一起做。
 *
 * 服务端与端到端测试都用它，避免「投影函数改了但没人再断言隔离」。
 */

import { parseRoleView, type RoleView } from "@rb/protocol";
import { projectRoleView, type EngineContent, type GameState, type ProjectOptions } from "@rb/engine";
import { assertProjectionIsolation } from "./isolation.js";

export interface ProjectionCheck {
  a: RoleView;
  b: RoleView;
}

export function projectAndCheck(
  state: GameState,
  content: EngineContent,
  options: ProjectOptions,
): ProjectionCheck {
  const views = {} as ProjectionCheck;

  for (const role of ["a", "b"] as const) {
    const view = projectRoleView(state, role, content, options);
    const parsed = parseRoleView(view);
    if (!parsed.ok) {
      throw new Error(`投影不符合协议（role=${role}）：${parsed.message}`);
    }
    assertProjectionIsolation({ view, content, role });
    views[role] = view;
  }

  return views;
}
