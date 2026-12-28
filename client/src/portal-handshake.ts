export function installPortalHandshake() {
  if (window.parent === window) return;
  let checking = false;
  window.addEventListener("message", async (event) => {
    if (
      checking ||
      event.source !== window.parent ||
      event.data?.type !== "land-radar:portal-check" ||
      typeof event.data.nonce !== "string" ||
      event.data.nonce.length > 64
    )
      return;
    checking = true;
    try {
      const response = await fetch("/api/health", {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return;
      const health = await response.json();
      if (health.status === "ok" && health.source === "LED + LandsMaps")
        window.parent.postMessage(
          { type: "land-radar:portal-ready", nonce: event.data.nonce },
          event.origin,
        );
    } catch {
      /* The entry page keeps waiting and retries; the app exposes its own errors. */
    } finally {
      checking = false;
    }
  });
}
