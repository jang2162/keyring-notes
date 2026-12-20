/**
 * 같은 것을 거듭 물을 때 늦게 온 옛 답을 가린다. 물을 때마다 부르고, 받은 함수를 답이 왔을 때 부르면 그 답을 써도 되는지(true) 답한다.
 * 새로 물었다는 것만으로 앞의 답을 버리지는 않는다 — 새 답이 실패하거나 오지 않으면 앞의 답이라도 쓴다
 */
export function newestAnswer(): () => () => boolean {
  let asked = 0;
  let used = 0;
  return () => {
    const mine = ++asked;
    return () => {
      if (mine < used) return false;
      used = mine;
      return true;
    };
  };
}
