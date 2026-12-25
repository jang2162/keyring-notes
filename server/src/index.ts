import { loadEnv } from "./env.js";
import { serverText } from "./lang.js";
import { serve } from "./serve.js";
import { StartError } from "./startError.js";

try {
  await serve(loadEnv(process.env, (message) => console.warn(serverText("server.config.warning", { message }))));
} catch (e) {
  // 고칠 것을 적은 오류는 글만 보인다
  console.error(e instanceof StartError ? e.message : e);
  process.exit(1);
}
