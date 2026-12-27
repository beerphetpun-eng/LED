export function publicTunnelUrl(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\/?$/i.test(
    text,
  )
    ? text.replace(/\/$/, "").toLowerCase()
    : null;
}
