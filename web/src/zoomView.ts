/** 확대 창의 자리 계산(DiagramViewer.tsx). 그림의 점 p 는 화면의 x + p·k 에 놓인다 */
export interface View {
  x: number;
  y: number;
  k: number;
}

export interface Size {
  w: number;
  h: number;
}

/** 맞춤일 때 둘레에 두는 여백 */
const PAD = 24;
/** 작은 그림을 맞춤으로 키우는 한도 */
const MAX_FIT = 2;
/** 옮겨도 창 안에 남는 그림의 폭·높이 */
const KEEP = 48;

/** 그림 전체가 보이게, 가운데로 */
export function fitView(stage: Size, content: Size, maxFit = MAX_FIT): View {
  const k = Math.max(0.001, Math.min((stage.w - PAD * 2) / content.w, (stage.h - PAD * 2) / content.h, maxFit));
  return { x: (stage.w - content.w * k) / 2, y: (stage.h - content.h * k) / 2, k };
}

/** 배율의 한도. 큰 그림은 맞춤이 1보다 훨씬 작으므로 맞춤과 원래 크기 양쪽에서 여유를 둔다 */
export function zoomLimits(stage: Size, content: Size): [min: number, max: number] {
  const fit = fitView(stage, content).k;
  return [Math.min(fit, 1) / 2, Math.max(fit, 1) * 8];
}

/** p(창 안의 자리)에 있는 그림의 점을 그 자리에 둔 채 확대한다 */
export function zoomAt(v: View, factor: number, p: { x: number; y: number }, [min, max]: [number, number]): View {
  const k = Math.min(max, Math.max(min, v.k * factor));
  const r = k / v.k;
  return { x: p.x - (p.x - v.x) * r, y: p.y - (p.y - v.y) * r, k };
}

/** 그림이 창 밖으로 다 나가지 않게 한다 */
export function keepInside(v: View, stage: Size, content: Size): View {
  const clamp = (at: number, room: number, size: number) => Math.min(room - KEEP, Math.max(KEEP - size, at));
  return { x: clamp(v.x, stage.w, content.w * v.k), y: clamp(v.y, stage.h, content.h * v.k), k: v.k };
}

/** 휠 한 번의 배율. 트랙패드를 벌리면 브라우저가 ctrlKey 를 단 작은 값의 휠로 보낸다 */
export function wheelFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  return Math.exp(-Math.max(-300, Math.min(300, px)) * (e.ctrlKey ? 0.01 : 0.0015));
}
