const { spawn } = require("child_process");
const path = require("path");

// 批注 2026-08-10：Railway 默认只执行一个 start command；公开版必须在同一容器同时托管
// Gateway 与 wake-up，才能共享本地/Volume 时间线。这里统一转发退出信号，避免后台子进程悄悄死掉。
if (process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT) {
  const e = process.env;
  const keys = [e.ADMIN_PASSWORD,e.GATEWAY_API_KEY,e.TARGET_API_KEY];
  if (!e.RAILWAY_VOLUME_MOUNT_PATH || (e.DATA_DIR && e.DATA_DIR !== e.RAILWAY_VOLUME_MOUNT_PATH))
    throw Error("请先挂载数据卷并核对 DATA_DIR");
  if (!e.MODEL_NAME || !e.ADMIN_USER || keys.some(k=>!k) || new Set(keys).size !== 3 ||
      keys.slice(0,2).some(k=>k.length<32) || !/^https:\/\//i.test(e.TARGET_API_URL || "") ||
      (e.PUSH_PROVIDER === "ntfy" ? !e.NTFY_TOPIC || e.NTFY_SERVER_URL !== "https://ntfy.sh" : !e.BARK_KEY))
    throw Error("请检查 HTTPS 地址、模型、推送和独立凭据");
}
const processes = [
  ["gateway", "server.js"],
  ["wake-up", "wake_up.js"]
].map(([name, file]) => ({
  name,
  child: spawn(process.execPath, [path.join(__dirname, file)], {
    cwd: __dirname,
    env: process.env,
    stdio: "inherit"
  })
}));

let stopping = false;

function stopAll(signal, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const { child } of processes) {
    if (!child.killed) child.kill(signal);
  }
  setTimeout(() => process.exit(exitCode), 800).unref();
}

for (const { name, child } of processes) {
  child.on("error", error => {
    console.error(`${name} 启动失败:`, error.message || error);
    stopAll("SIGTERM", 1);
  });
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(`${name} 意外退出: code=${code ?? ""} signal=${signal || ""}`);
    stopAll("SIGTERM", code && code > 0 ? code : 1);
  });
}

process.on("SIGTERM", () => stopAll("SIGTERM", 0));
process.on("SIGINT", () => stopAll("SIGINT", 0));
