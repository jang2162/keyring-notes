/** 운영자가 고칠 수 있는 까닭으로 시작하지 못한다. 글만 보이고 스택은 보이지 않는다 */
export class StartError extends Error {
  override name = "StartError";
}
