export async function ensureProcess(state, { reachable, start, log, label }) {
  if (state.child || (await reachable())) return;
  const child = start();
  state.child = child;
  child.once("error", (error) => log(`${label}: ${error.message}`));
  child.once("close", (code, signal) => {
    if (state.child === child) state.child = null;
    log(`${label} stopped (${signal || code}); retrying on the next check.`);
  });
  log(`${label} started (PID ${child.pid}).`);
}

export function quickTunnelUrl(value) {
  const hostname = value?.hostname;
  return typeof hostname === "string" &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com$/i.test(hostname)
    ? `https://${hostname.toLowerCase()}`
    : null;
}
