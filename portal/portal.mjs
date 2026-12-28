import { publicTunnelUrl } from "./public-url.mjs";

const frame = document.getElementById("app"),
  message = document.getElementById("status"),
  direct = document.getElementById("direct");
let current = null,
  updatedAt = "",
  nonce = "",
  reading = false,
  ready = false,
  loaded = false,
  lastReload = 0,
  metadata;
async function json(url) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("metadata unavailable");
  return response.json();
}
function ping() {
  if (current && loaded && !ready)
    frame.contentWindow?.postMessage(
      { type: "land-radar:portal-check", nonce },
      current,
    );
}
function connect(url) {
  current = url;
  ready = false;
  loaded = false;
  nonce = crypto.randomUUID();
  lastReload = Date.now();
  document.body.classList.remove("ready");
  message.textContent = "กำลังเชื่อมต่อกับเครื่องเซิร์ฟเวอร์…";
  direct.href = url;
  direct.hidden = false;
  frame.src = url;
}
async function refresh(force = false) {
  if (reading) return;
  reading = true;
  try {
    if (!metadata) {
      const config = await json("./config.json");
      if (
        !/^[a-z0-9-]+$/i.test(config.owner) ||
        !/^[a-z0-9_-]+$/i.test(config.repo)
      )
        throw Error("invalid configuration");
      metadata = `https://raw.githubusercontent.com/${config.owner}/${config.repo}/main/current.json`;
    }
    let data;
    try {
      data = await json(`${metadata}?v=${Date.now()}`);
    } catch {
      data = await json(`./current.json?v=${Date.now()}`);
    }
    const url = publicTunnelUrl(data.url);
    if (!url || !Number.isFinite(Date.parse(data.updatedAt)))
      throw Error("invalid destination");
    if (data.updatedAt < updatedAt) return;
    updatedAt = data.updatedAt;
    if (
      url !== current ||
      force ||
      (!ready && Date.now() - lastReload > 120000)
    )
      connect(url);
    ping();
  } catch {
    if (!ready)
      message.textContent =
        "กำลังรอลิงก์ล่าสุดหรือเครื่องเซิร์ฟเวอร์พร้อม ระบบจะลองใหม่อัตโนมัติ";
  } finally {
    reading = false;
  }
}
window.addEventListener("message", (event) => {
  if (
    !current ||
    event.source !== frame.contentWindow ||
    event.origin !== current ||
    event.data?.type !== "land-radar:portal-ready" ||
    event.data.nonce !== nonce
  )
    return;
  ready = true;
  document.body.classList.add("ready");
});
frame.addEventListener("load", () => {
  loaded = true;
  ping();
});
document
  .getElementById("retry")
  .addEventListener("click", () => void refresh(true));
setInterval(ping, 2000);
setInterval(() => void refresh(), 30000);
void refresh();
