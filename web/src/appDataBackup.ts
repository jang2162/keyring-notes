/**
 * 이 기기에 저장한 값의 꼴을 바꾸기 전에 남기는 복사본. 새 버전이 바꾼 값을 옛 버전이 읽지 못해도 되돌아갈 수 있게 한다.
 * 꼴을 바꾸는 단계를 더하면 바꾸기 전에 keepCopy 를 부르고, false 면 바꾸지 않는다.
 * 노트 폴더(노트, 이력, 동기화 상태)는 대상이 아니다.
 */
const PREFIX = "keyring:backup:";
/** 이 기기에서 마지막으로 돈 앱의 버전. 복사본의 이름이 된다 */
const VERSION_KEY = "keyring:last-version";
const KEEP = 3;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** 있는 값만 한 벌로 복사한다. 이름은 `keyring:backup:<시각>:<바꾸기 전 버전>`. 복사할 것이 없거나 남겼으면 true */
export function keepCopy(store: Store, keys: string[], now = Date.now()): boolean {
  try {
    const values = Object.fromEntries(keys.flatMap((k) => (store.getItem(k) === null ? [] : [[k, store.getItem(k)!]])));
    if (Object.keys(values).length === 0) return true;
    store.setItem(`${PREFIX}${now}:${store.getItem(VERSION_KEY) ?? "unknown"}`, JSON.stringify(values));
  } catch (e) {
    console.warn("could not keep a copy of the stored values, leaving them unchanged", e);
    return false;
  }
  const at = (k: string) => Number(k.slice(PREFIX.length).split(":")[0]);
  const copies = Array.from({ length: store.length }, (_, i) => store.key(i)!).filter((k) => k.startsWith(PREFIX));
  for (const k of copies.sort((a, b) => at(b) - at(a)).slice(KEEP)) store.removeItem(k);
  return true;
}

/** 꼴을 바꾸는 단계가 모두 끝난 뒤에 부른다 */
export function rememberVersion(store: Store, version: string): void {
  try {
    store.setItem(VERSION_KEY, version);
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
}
