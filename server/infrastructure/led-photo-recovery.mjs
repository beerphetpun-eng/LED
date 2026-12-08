import { imageSize } from "image-size";

export function createLedPhotoRecovery() {
  const attempted = new Set(),
    failures = new Map(),
    recovered = [];
  async function repair(page, signal, deadline) {
    const images = await page
      .locator("img")
      .evaluateAll((images) =>
        images
          .filter(
            (image) =>
              (/ภาพทรัพย์|รูปถ่ายทรัพย์/.test(image.alt) ||
                /\/PPKPicture\//i.test(image.currentSrc || image.src)) &&
              image.complete &&
              !image.naturalWidth,
          )
          .map((image) => image.currentSrc || image.getAttribute("src")),
      );
    for (const value of new Set(images)) {
      if (!value || attempted.has(value) || Date.now() >= deadline) continue;
      let url, document;
      try {
        url = new URL(value, page.url());
        document = new URL(page.url());
      } catch {
        continue;
      }
      if (
        url.origin !== document.origin ||
        url.username ||
        url.password ||
        !["https:", "http:"].includes(url.protocol) ||
        !/^\/PPKPicture\//i.test(url.pathname)
      )
        continue;
      attempted.add(value);
      signal.throwIfAborted();
      let response;
      try {
        response = await page.request.get(url.href, {
          timeout: Math.max(1, Math.min(10000, deadline - Date.now())),
          maxRedirects: 0,
          headers: { "Cache-Control": "no-cache", Referer: page.url() },
        });
        signal.throwIfAborted();
        const status = response.status(),
          type =
            response
              .headers()
              ["content-type"]?.split(";")[0]
              ?.trim()
              .toLowerCase() || "";
        if (
          !response.ok() ||
          !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)
        ) {
          const errorPage =
            response.ok() &&
            type.includes("text") &&
            (await response.text()).trim() === "Error Pages";
          failures.set(value, {
            url: url.href,
            status,
            contentType: type,
            kind: errorPage
              ? "error_page"
              : !response.ok()
                ? "http_error"
                : "not_image",
            terminal: true,
          });
          continue;
        }
        const body = await response.body();
        try {
          const size = imageSize(body);
          if (!size.width || !size.height) throw Error("Invalid image");
        } catch {
          failures.set(value, {
            url: url.href,
            status,
            contentType: type,
            kind: "invalid_image",
            terminal: true,
          });
          continue;
        }
        signal.throwIfAborted();
        // Serve only bytes just obtained from this exact source URL. Never infer
        // another asset's filename or replace a missing picture with a different one.
        const matches = (requestUrl) => requestUrl.href === url.href;
        const handler = (route) =>
          route.fulfill({ status: 200, contentType: type, body });
        await page.route(matches, handler, { times: 1 });
        try {
          await page.locator("img").evaluateAll((images, url) => {
            for (const image of images)
              if (
                (image.currentSrc || image.src) === url &&
                !image.naturalWidth
              )
                image.src = url;
          }, url.href);
          await page.waitForFunction(
            (url) => {
              const images = [...document.images].filter(
                (image) => (image.currentSrc || image.src) === url,
              );
              return (
                images.length > 0 &&
                images.every(
                  (image) => image.complete && image.naturalWidth > 0,
                )
              );
            },
            url.href,
            { timeout: Math.max(1, Math.min(5000, deadline - Date.now())) },
          );
          recovered.push(url.href);
          failures.delete(value);
        } finally {
          await page.unroute(matches, handler);
        }
      } catch (error) {
        signal.throwIfAborted();
        failures.set(value, {
          url: url.href,
          kind: "retry_failed",
          terminal: false,
        });
      } finally {
        await response?.dispose().catch(() => {});
      }
    }
    return images.filter((value) => failures.get(value)?.terminal).length;
  }
  const report = () => ({
    attempts: attempted.size,
    recovered,
    failures: [...failures.values()].map(({ terminal, ...failure }) => failure),
  });
  return { repair, report };
}
