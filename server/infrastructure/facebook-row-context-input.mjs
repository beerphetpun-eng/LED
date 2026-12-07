import { chromium } from "playwright";
import { createFacebookOcrInput } from "./facebook-ocr-input.mjs";

export async function createFacebookRowContextInput() {
  const crop = await createFacebookOcrInput();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  return {
    column: crop.column,
    async cells(bytes, row) {
      return page.evaluate(
        async ({ encoded, row }) => {
          const image = new Image();
          image.src = "data:image/jpeg;base64," + encoded;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(image.width * 0.65);
          canvas.height = row.height;
          const context = canvas.getContext("2d");
          context.drawImage(
            image,
            0,
            row.top,
            canvas.width,
            canvas.height,
            0,
            0,
            canvas.width,
            canvas.height,
          );
          const { data } = context.getImageData(
            0,
            0,
            canvas.width,
            canvas.height,
          );
          const thresholds = [];
          for (let y = 0; y < canvas.height; y++) {
            const values = [];
            for (let x = 0; x < canvas.width; x += 2)
              values.push(data[(y * canvas.width + x) * 4 + 1]);
            values.sort((a, b) => a - b);
            thresholds.push(
              Math.min(145, values[Math.floor(values.length * 0.75)] * 0.65),
            );
          }
          const borders = [];
          for (let x = 1; x < canvas.width - 1; x++) {
            let dark = 0;
            for (let y = 0; y < canvas.height; y++)
              if (
                [-1, 0, 1].some(
                  (dx) =>
                    data[(y * canvas.width + x + dx) * 4 + 1] < thresholds[y],
                )
              )
                dark++;
            if (dark < canvas.height * 0.8) continue;
            const prior = borders.at(-1);
            if (prior && x - prior.end <= 3) prior.end = x;
            else borders.push({ start: x, end: x });
          }
          const cells = borders
            .slice(1)
            .map((next, i) => ({
              left: borders[i].end + 2,
              width: next.start - borders[i].end - 3,
              top: Math.max(0, row.top - 1),
              height: row.height + 2,
            }))
            .filter((cell) => cell.width > 5);
          const index = cells.findIndex(
            (cell) =>
              row.left + row.width / 2 >= cell.left &&
              row.left + row.width / 2 < cell.left + cell.width,
          );
          if (index !== 2 || !cells[3] || cells[3].width > image.width * 0.4)
            return null;
          return {
            sequence: cells[0],
            plaintiff: cells[3],
            imageWidth: image.width,
            imageHeight: image.height,
          };
        },
        { encoded: bytes.toString("base64"), row },
      );
    },
    async close() {
      await Promise.all([crop.close(), browser.close()]);
    },
  };
}
