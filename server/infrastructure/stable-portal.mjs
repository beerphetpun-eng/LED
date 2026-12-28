import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import path from "node:path";
import { publicTunnelUrl, stablePortalUrl } from "../../shared/public-url.mjs";

export function createGitPortalPublisher({
  directory,
  owner,
  env = process.env,
}) {
  const git = (args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        "git",
        args,
        {
          cwd: directory,
          env,
          windowsHide: true,
          timeout: 30000,
          maxBuffer: 1024 * 1024,
        },
        (error, stdout) => {
          if (error)
            reject(
              Error(
                `ส่งลิงก์ไป GitHub ไม่สำเร็จ (${args[0]} / ${error.code || "network"})`,
              ),
            );
          else resolve(stdout);
        },
      );
      child.stdin?.end(input);
    });
  return {
    async publish(url) {
      if (publicTunnelUrl(url) !== url) throw Error("ไม่อนุญาตปลายทางลิงก์นี้");
      const head = (
        await git(["ls-remote", "--exit-code", "origin", "refs/heads/main"])
      ).split(/\s/)[0];
      if (!/^[a-f0-9]{40,64}$/.test(head))
        throw Error("อ่านเวอร์ชันคลังลิงก์ไม่สำเร็จ");
      await git([
        "fetch",
        "--no-write-fetch-head",
        "--refmap=",
        "origin",
        head,
      ]);
      const previous = JSON.parse(await git(["show", `${head}:current.json`]));
      if (previous.url === url) return previous;
      const next = { version: 1, url, updatedAt: new Date().toISOString() };
      const blob = (
        await git(["hash-object", "-w", "--stdin"], JSON.stringify(next) + "\n")
      ).trim();
      const entries = (await git(["ls-tree", "-z", head]))
        .split("\0")
        .filter(Boolean);
      let replaced = false;
      const tree =
        entries
          .map((entry) => {
            if (entry.slice(entry.indexOf("\t") + 1) !== "current.json")
              return entry;
            if (!entry.startsWith("100644 blob "))
              throw Error("รูปแบบไฟล์ปลายทางในคลังไม่ถูกต้อง");
            replaced = true;
            return `100644 blob ${blob}\tcurrent.json`;
          })
          .join("\0") + "\0";
      if (!replaced) throw Error("ไม่พบไฟล์ปลายทางในคลังลิงก์");
      const root = (await git(["mktree", "-z"], tree)).trim();
      const commit = (
        await git(
          [
            "-c",
            "user.name=Land Radar",
            "-c",
            `user.email=${owner}@users.noreply.github.com`,
            "commit-tree",
            root,
            "-p",
            head,
          ],
          "chore(link): update current server destination\n",
        )
      ).trim();
      await git(["push", "origin", `${commit}:refs/heads/main`]);
      return next;
    },
  };
}

export async function loadStablePortal(dataDirectory) {
  let settings;
  try {
    settings = JSON.parse(
      await readFile(path.join(dataDirectory, "portal-settings.json"), "utf8"),
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw Error("อ่านการตั้งค่าลิงก์ทางเข้าคงที่ไม่สำเร็จ");
  }
  const entryUrl = stablePortalUrl(settings);
  if (!entryUrl) throw Error("การตั้งค่าบัญชี/คลังลิงก์ทางเข้าคงที่ไม่ถูกต้อง");
  const directory = path.join(dataDirectory, "stable-portal"),
    checkout = path.join(directory, "repo");
  return {
    entryUrl,
    destination: {
      async current() {
        try {
          const [saved, response] = await Promise.all([
            readFile(path.join(dataDirectory, "public-url.txt"), "utf8"),
            fetch("http://127.0.0.1:20241/quicktunnel", {
              signal: AbortSignal.timeout(3000),
            }),
          ]);
          if (!response.ok) return null;
          const value = await response.json(),
            live = publicTunnelUrl(`https://${value.hostname}`);
          return live && live === publicTunnelUrl(saved) ? live : null;
        } catch {
          return null;
        }
      },
      async verify(url) {
        if (publicTunnelUrl(url) !== url) throw Error("ปลายทางลิงก์ไม่ถูกต้อง");
        const response = await fetch(url + "/api/health", {
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw Error("รอให้เว็บปลายทางพร้อมก่อนอัปเดตลิงก์");
        const health = await response.json();
        if (health.status !== "ok" || health.source !== "LED + LandsMaps")
          throw Error("ปลายทางไม่ใช่ Land Radar ที่พร้อมใช้งาน");
      },
    },
    publisher: createGitPortalPublisher({
      directory: checkout,
      owner: settings.owner,
      env: {
        ...process.env,
        GIT_SSH: path.join(directory, "ssh.cmd"),
        GIT_SSH_VARIANT: "ssh",
        GIT_TERMINAL_PROMPT: "0",
      },
    }),
  };
}
