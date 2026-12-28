import { mkdir, copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function buildPortal(directory, { owner, repo }) {
  if (!/^[a-z0-9-]+$/i.test(owner) || !/^[a-z0-9_-]+$/i.test(repo))
    throw Error("Invalid portal repository");
  const source = fileURLToPath(new URL("../portal/", import.meta.url));
  await mkdir(directory, { recursive: true });
  for (const filename of ["index.html", "portal.mjs", "portal.css"])
    await copyFile(path.join(source, filename), path.join(directory, filename));
  await copyFile(
    new URL("../shared/public-url.mjs", import.meta.url),
    path.join(directory, "public-url.mjs"),
  );
  await writeFile(
    path.join(directory, "config.json"),
    JSON.stringify({ owner, repo }) + "\n",
  );
  await writeFile(path.join(directory, ".nojekyll"), "");
}
