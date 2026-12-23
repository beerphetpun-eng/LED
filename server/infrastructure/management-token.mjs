import { randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir, link, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function loadManagementToken(file) {
  if (file instanceof URL) file = fileURLToPath(file);
  const read = async () => {
    const token = (await readFile(file, "utf8")).trim();
    if (!/^[a-f0-9]{64}$/.test(token))
      throw Error("Invalid local management token file");
    return token;
  };
  try {
    return await read();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(
    path.dirname(file),
    `.management-${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
    try {
      await link(temporary, file);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    return await read();
  } finally {
    await rm(temporary, { force: true });
  }
}
