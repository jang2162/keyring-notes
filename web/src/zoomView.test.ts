import { describe, expect, it } from "vitest";
import { fitView, keepInside, wheelFactor, zoomAt, zoomLimits } from "./zoomView";

const stage = { w: 800, h: 600 };

describe("zoomView", () => {
  it("맞춤은 그림 전체를 가운데에 담고, 작은 그림은 두 배까지만 키운다", () => {
    const wide = { w: 4000, h: 500 };
    const v = fitView(stage, wide);
    expect(wide.w * v.k).toBeCloseTo(752);
    expect(v.x).toBeCloseTo(24);
    expect(v.y + (wide.h * v.k) / 2).toBeCloseTo(300);
    expect(fitView(stage, { w: 50, h: 50 }).k).toBe(2);
  });

  it("확대해도 가리킨 자리의 그림이 움직이지 않는다", () => {
    const v = { x: 30, y: -20, k: 0.7 };
    const p = { x: 210, y: 95 };
    const under = (u: typeof v) => [(p.x - u.x) / u.k, (p.y - u.y) / u.k];
    const z = zoomAt(v, 1.8, p, [0.1, 8]);
    expect(z.k).toBeCloseTo(1.26);
    expect(under(z)[0]).toBeCloseTo(under(v)[0]!);
    expect(under(z)[1]).toBeCloseTo(under(v)[1]!);
  });

  it("한도에 닿으면 배율도 자리도 더 바뀌지 않는다", () => {
    const content = { w: 4000, h: 500 };
    const limits = zoomLimits(stage, content);
    const top = zoomAt({ x: 0, y: 0, k: limits[1] }, 2, { x: 100, y: 100 }, limits);
    expect(top).toEqual({ x: 0, y: 0, k: limits[1] });
    expect(limits[0]).toBeLessThan(fitView(stage, content).k);
  });

  it("창 밖으로 다 끌어낼 수 없다", () => {
    const content = { w: 100, h: 100 };
    expect(keepInside({ x: -9999, y: 9999, k: 2 }, stage, content)).toEqual({ x: -152, y: 552, k: 2 });
  });

  it("휠을 위로 굴리면 커지고, 줄 단위 휠과 트랙패드 벌리기도 같은 방향이다", () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1);
    expect(wheelFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false })).toBeLessThan(1);
    expect(wheelFactor({ deltaY: -5, deltaMode: 0, ctrlKey: true })).toBeGreaterThan(1.04);
  });
});
