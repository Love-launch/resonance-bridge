import type { RoleView } from "@rb/protocol";
import { bridgeCaption, bridgeVisualState, type BridgeVisualState, type CardSignal } from "./bridgeVisual.js";
import type { Settlement, SpokenEntry } from "./roomState.js";

/**
 * 桥梁视觉层：全部由内联 SVG + CSS 动画构成，不引入图片、字体或第三方素材。
 *
 * - 语义：`role="img"` + `<title>/<desc>` 给出整桥摘要；逐段进度仍由旁边的
 *   `.segments` 文本列表承载，读屏不会只听到装饰。
 * - 状态：`data-state` 由 `bridgeVisualState` 决定，CSS 只在
 *   `prefers-reduced-motion: no-preference` 下播放动画；关掉动效后仍靠
 *   实心/虚线、裂纹、对勾、错位接缝等静态形状表达同一信息。
 * - 不泄露判定：错位状态不会标出具体哪一段错，只表达「接缝没有对齐」。
 */

const PLANK_X = [119, 201, 283, 365, 447, 529] as const;
const PLANK_Y = [156, 148, 142, 142, 148, 156] as const;
const PLANK_W = 72;
const PLANK_H = 20;
const TOTAL_SEGMENTS = 6;

interface PlankPlacement {
  x: number;
  y: number;
  rotate: number;
}

function placementOf(index: number, state: BridgeVisualState): PlankPlacement {
  const x = PLANK_X[index] ?? 119;
  const y = PLANK_Y[index] ?? 156;
  if (state === "mismatch") {
    // 交错起伏：表达「接缝对不齐」，不指向任何具体段落
    return { x, y: y + (index % 2 === 0 ? -7 : 7), rotate: index % 2 === 0 ? -1.5 : 1.5 };
  }
  if (state === "broken" && (index === 2 || index === 3)) {
    // 中段断开：向两侧错开并下沉，留出可见缺口
    return index === 2 ? { x: x - 5, y: y + 12, rotate: -9 } : { x: x + 11, y: y + 16, rotate: 8 };
  }
  return { x, y, rotate: 0 };
}

export function BridgeScene({
  view,
  settlement,
  spoken,
  signal,
}: {
  view: RoleView;
  settlement: Settlement | null;
  spoken: SpokenEntry[];
  signal: CardSignal;
}) {
  const state = bridgeVisualState(view.phase, settlement);
  // 「已铺设」按公开的 choice 算：assign 之后桥板就生长，不必等到结算
  const placed = view.publicSegments.filter((segment) => segment.choice !== null).length;
  const caption = bridgeCaption(state, placed, TOTAL_SEGMENTS);
  const totalTurns = Math.max(6, Math.min(12, view.turn + view.turnsLeft));
  const turnStep = totalTurns > 1 ? 360 / (totalTurns - 1) : 0;

  return (
    <figure className="bridge-figure" data-testid="bridge-scene" data-state={state}>
      <svg
        className="bridge-canvas"
        viewBox="0 0 720 300"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-labelledby="bridge-scene-title bridge-scene-desc"
        data-signal={signal ?? "none"}
      >
        <title id="bridge-scene-title">桥梁进度示意</title>
        <desc id="bridge-scene-desc">
          {caption}
          {view.peerStatus.ai ? "；对方为 AI 模拟，非真人" : ""}
        </desc>

        <defs>
          <linearGradient id="rb-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f8fdfb" />
            <stop offset="100%" stopColor="#e3f3fa" />
          </linearGradient>
          <linearGradient id="rb-water" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c9ebf3" />
            <stop offset="100%" stopColor="#9ed7e5" />
          </linearGradient>
          <linearGradient id="rb-glow" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffd98a" stopOpacity="0" />
            <stop offset="45%" stopColor="#ffd98a" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#7fe3d4" stopOpacity="0" />
          </linearGradient>
        </defs>

        <rect className="scene-sky" x="0" y="0" width="720" height="300" fill="url(#rb-sky)" />
        <circle className="scene-sun" cx="628" cy="58" r="30" />
        <g className="scene-rays" aria-hidden="true">
          <line x1="628" y1="12" x2="628" y2="2" />
          <line x1="672" y1="28" x2="684" y2="20" />
          <line x1="676" y1="58" x2="692" y2="58" />
          <line x1="584" y1="28" x2="572" y2="20" />
          <line x1="580" y1="58" x2="566" y2="58" />
        </g>

        <g className="scene-clouds" aria-hidden="true">
          <ellipse className="cloud cloud-a" cx="180" cy="64" rx="46" ry="12" />
          <ellipse className="cloud cloud-b" cx="380" cy="44" rx="34" ry="9" />
        </g>

        <path className="scene-hill scene-hill-back" d="M0 150 Q120 96 250 150 T520 150 T720 132 V190 H0 Z" />
        <path className="scene-hill scene-hill-front" d="M0 158 Q90 120 210 158 T430 156 T720 146 V200 H0 Z" />

        <rect className="scene-water" x="0" y="176" width="720" height="124" fill="url(#rb-water)" />
        <g className="scene-waves" aria-hidden="true">
          <path className="wave wave-a" d="M-40 208 q30 -8 60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0" />
          <path className="wave wave-b" d="M-40 234 q30 8 60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0" />
          <path className="wave wave-c" d="M-40 262 q30 -6 60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0" />
        </g>

        <path className="scene-bank" d="M0 148 H118 V300 H0 Z" />
        <path className="scene-bank" d="M602 148 H720 V300 H602 Z" />
        <path className="scene-grass" d="M0 148 H118" />
        <path className="scene-grass" d="M602 148 H720" />
        <rect className="scene-pier" x="281" y="164" width="6" height="34" rx="3" />
        <rect className="scene-pier" x="445" y="164" width="6" height="34" rx="3" />

        {/* 错位/断裂时出现的基准线：提示「对齐检查」本身，而不是具体段落 */}
        <g className="scene-align" aria-hidden="true">
          <line x1="108" y1="132" x2="612" y2="132" />
          <line x1="108" y1="174" x2="612" y2="174" />
        </g>

        <path className="bridge-glow" d="M104 160 Q360 92 616 160" fill="none" stroke="url(#rb-glow)" strokeWidth="10" strokeLinecap="round" />

        <g className="scene-bridge">
          {view.publicSegments.map((segment, index) => {
            const isPlaced = segment.choice !== null || segment.status === "confirmed";
            const place = placementOf(index, state);
            return (
              <g
                key={segment.index}
                className={isPlaced ? "plank placed" : "plank pending"}
                data-index={segment.index}
                transform={`translate(${place.x} ${place.y}) rotate(${place.rotate} ${PLANK_W / 2} ${PLANK_H / 2})`}
              >
                <g className="plank-bob">
                  <rect className="plank-face" width={PLANK_W} height={PLANK_H} rx="5" />
                  <rect className="plank-sheen" width={PLANK_W} height="5" rx="2.5" x="0" y="2" />
                  {isPlaced && (
                    <>
                      <circle className="plank-nail" cx="10" cy="10" r="1.8" />
                      <circle className="plank-nail" cx={PLANK_W - 10} cy="10" r="1.8" />
                    </>
                  )}
                  <path className="plank-seam" d={`M${PLANK_W - 4} 1 l-8 9 l8 9`} />
                  <path className="plank-crack" d="M18 2 l9 6 l-5 4 l11 6" />
                </g>
              </g>
            );
          })}
        </g>

        <g className="bridge-check" aria-hidden="true">
          <circle cx="360" cy="104" r="17" />
          <path d="M351 104 l7 7 l13 -15" />
        </g>

        <g className="scene-particles" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <circle
              key={index}
              className="particle"
              cx="112"
              cy={128 + (index % 4) * 9}
              r={index % 3 === 0 ? 3 : 2.2}
              style={{ animationDelay: `${index * 110}ms` }}
            />
          ))}
        </g>

        <g className="scene-chips" aria-hidden="true">
          <rect x="330" y="182" width="9" height="5" rx="1.5" />
          <rect x="352" y="196" width="7" height="4" rx="1.5" />
          <rect x="378" y="186" width="6" height="4" rx="1.5" />
        </g>

        {signal === "ack" && (
          <g className="scene-echo" key={`echo-${spoken.length}`} aria-hidden="true">
            <circle cx="360" cy="150" r="18" />
            <circle cx="360" cy="150" r="30" />
          </g>
        )}

        {signal === "question" && (
          <g className="scene-mist" key={`mist-${spoken.length}`} aria-hidden="true">
            <ellipse cx="150" cy="246" rx="58" ry="12" />
            <ellipse cx="250" cy="262" rx="44" ry="9" />
            <ellipse cx="420" cy="254" rx="52" ry="10" />
          </g>
        )}

        {view.peerStatus.ai && (
          <g className="scene-ai" aria-hidden="true">
            <circle className="ai-ring" cx="654" cy="122" r="14" />
            <circle className="ai-core" cx="654" cy="122" r="5" />
          </g>
        )}

        <g className="scene-turn" aria-hidden="true">
          <line x1="180" y1="288" x2="540" y2="288" />
          {Array.from({ length: totalTurns }, (_, index) => (
            <circle
              key={index}
              className={index < view.turn ? "turn-dot filled" : "turn-dot"}
              cx={180 + index * turnStep}
              cy="288"
              r="3.5"
            />
          ))}
          {view.turn > 0 && (
            <circle
              key={`current-${view.turn}`}
              className="turn-current"
              cx={180 + Math.min(Math.max(view.turn - 1, 0), totalTurns - 1) * turnStep}
              cy="288"
              r="6"
            />
          )}
        </g>
      </svg>

      <figcaption className="bridge-caption">
        <span className="bridge-state-dot" aria-hidden="true" />
        <span data-testid="bridge-state">{caption}</span>
        {view.peerStatus.ai && <span className="bridge-ai-chip">AI 陪练</span>}
      </figcaption>
    </figure>
  );
}
