import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const auctionReportSearchUrl =
  "https://asset.led.go.th/report/reports.asp";

export function createAuctionReportSource({
  evidencePath,
  launch = () => chromium.launch(),
  url = auctionReportSearchUrl,
}) {
  return {
    async open() {
      const browser = await launch();
      const context = await browser.newContext({
        locale: "th-TH",
        timezoneId: "Asia/Bangkok",
        viewport: { width: 1600, height: 1100 },
      });
      return {
        async search({ serial, year }) {
          const page = await context.newPage();
          page.setDefaultTimeout(30000);
          const response = await page.goto(url, {
            waitUntil: "domcontentloaded",
          });
          if (!response?.ok()) throw Error("เว็บรายงานกรมบังคับคดีเปิดไม่ได้");
          const form = page.locator('form:has([name="ALAW_SUIT_NO"])');
          await form.locator('[name="ALAW_SUIT_NO"]').fill(serial);
          const yearField = form.locator('[name="ALAW_SUIT_YEAR"]');
          if (
            (await yearField.evaluate((element) => element.tagName)) ===
            "SELECT"
          )
            await yearField.selectOption({ label: year });
          else await yearField.fill(year);
          const [result] = await Promise.all([
            page.waitForNavigation({ waitUntil: "domcontentloaded" }),
            form.locator('[type="submit"][name="Action"]').click(),
          ]);
          if (
            !result?.ok() ||
            new URL(page.url()).origin !== new URL(url).origin
          )
            throw Error("เว็บรายงานกรมบังคับคดีตอบกลับผิดปกติ");
          const text = await page.locator("body").innerText();
          if (
            /Error Pages|Access Denied/i.test(text) ||
            !text.includes("เลขคดีแดง")
          )
            throw Error("เว็บรายงานกรมบังคับคดีส่งหน้าข้อผิดพลาด");
          const table = page
            .locator("table")
            .filter({ has: page.locator("tr", { hasText: "ราคาประเมิน" }) })
            .last();
          const allRows = table.locator("tr");
          const rows = await allRows.evaluateAll((elements) =>
            elements.map((row) =>
              [...row.children]
                .filter((cell) => cell.matches("td,th"))
                .map((cell) => cell.innerText.trim()),
            ),
          );
          const header = rows.find(
            (cells) =>
              cells.length === 9 &&
              /วันที่/.test(cells[0]) &&
              cells[1] === "ศาล" &&
              cells[2] === "เลขคดีแดง" &&
              cells[3] === "ที่ดินโฉนด" &&
              cells[4] === "โจทก์" &&
              cells[6] === "ราคาประเมิน" &&
              cells[7] === "ผลการขาย",
          );
          if (!header) throw Error("รูปแบบตารางรายงานกรมบังคับคดีเปลี่ยนไป");
          await page.evaluate(() => document.fonts.ready);
          return {
            url: page.url(),
            rows,
            async capture(index) {
              const bytes = await allRows
                .nth(index)
                .screenshot({ type: "png" });
              const sha256 = createHash("sha256").update(bytes).digest("hex");
              const filename = `auction-report-${sha256}.png`;
              await mkdir(evidencePath, { recursive: true });
              const target = path.join(evidencePath, filename);
              await writeFile(target, bytes, { flag: "wx" }).catch(
                async (error) => {
                  if (error.code !== "EEXIST") throw error;
                  if (
                    createHash("sha256")
                      .update(await readFile(target))
                      .digest("hex") !== sha256
                  )
                    throw Error(
                      "ภาพหลักฐานเดิมไม่ตรงกับแฮช ต้องตรวจไฟล์ก่อนใช้งาน",
                    );
                },
              );
              return { screenshotUrl: `/evidence/${filename}`, sha256 };
            },
          };
        },
        close: () => browser.close(),
      };
    },
  };
}
