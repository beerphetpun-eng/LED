export function publicTunnelUrl(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\/?$/i.test(
    text,
  )
    ? text.replace(/\/$/, "").toLowerCase()
    : null;
}

export function stablePortalUrl(settings) {
  if (
    !settings ||
    !/^[a-z0-9-]+$/i.test(settings.owner) ||
    !/^[a-z0-9_-]+$/i.test(settings.repo)
  )
    return null;
  return `https://${settings.owner.toLowerCase()}.github.io/${settings.repo}/`;
}
