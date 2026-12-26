import { createAuctionReportRetrieval } from "../server/application/auction-report-retrieval.mjs";
import { createAuctionReportSource } from "../server/infrastructure/auction-report-source.mjs";
import * as repository from "../server/infrastructure/postgres-repository.mjs";
import { fileURLToPath } from "node:url";

// Explicit property IDs and ISO dates keep this maintenance command scoped.
// It writes only independently verified report evidence, never prices or notes.
const args = process.argv.slice(2);
const ids = args
  .filter((arg) => arg.startsWith("--property="))
  .map((arg) => arg.slice(11));
const dates = args
  .filter((arg) => arg.startsWith("--date="))
  .map((arg) => arg.slice(7));
try {
  if (
    !ids.length ||
    args.some(
      (arg) =>
        !/^(--property=[a-f0-9]{32}|--date=\d{4}-\d{2}-\d{2})$/.test(arg),
    )
  )
    throw Error(
      "Usage: node scripts/retrieve-auction-reports.mjs --property=<id> --date=YYYY-MM-DD [--date=...]",
    );
  const retrieve = createAuctionReportRetrieval({
    repository,
    source: createAuctionReportSource({
      evidencePath: fileURLToPath(
        new URL("../server/data/evidence/", import.meta.url),
      ),
    }),
  });
  console.log(JSON.stringify(await retrieve({ ids, dates }), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await repository.close();
}
