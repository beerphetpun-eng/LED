import test from "node:test";
import assert from "node:assert/strict";
import {
  facebookPropertyMatch,
  qualifyFacebookRows,
  normalizePlaintiff,
  similarFacebookCase,
} from "../server/domain/facebook-property-match.mjs";
const box = { x: 0.1, y: 0.2, width: 0.2, height: 0.03 };
const property = {
  id: "target",
  caseNumber: "ผบE.6586 / 2566",
  assetSequence: "43 - 1",
  plaintiff: "บริษัท สหพานิช เชียงใหม่ จำกัด",
};
const row = {
  caseNumber: "ผบ.E586/66",
  sequence: "43",
  plaintiff: "บ.สหพานิชเชียงใหม่",
  verified: true,
  box,
};
function index(rows, properties = [property]) {
  return {
    column: {},
    rowContext: { verified: true, rows: qualifyFacebookRows(rows, properties) },
  };
}
test("a one-digit printed typo requires independently verified same sequence and plaintiff and retains proof", () => {
  assert.equal(
    normalizePlaintiff(row.plaintiff),
    normalizePlaintiff(property.plaintiff),
  );
  const proof = facebookPropertyMatch(index([row]), property);
  assert.equal(proof.method, "sequence_plaintiff");
  assert.equal(proof.observedCaseNumber, row.caseNumber);
  assert.deepEqual(proof.boxes, [box]);
  assert.equal(
    facebookPropertyMatch(
      {
        column: { "ผบE6586/66": [box] },
        rowContext: { verified: false, rows: [] },
      },
      property,
    ).method,
    "exact",
  );
  for (const patch of [
    { verified: false },
    { sequence: "44" },
    { plaintiff: "บ.สหพานิชลำปาง" },
    { caseNumber: "ผบ586/66" },
    { caseNumber: "พE586/66" },
    { caseNumber: "ผบE586/67" },
    { caseNumber: "ผบE86/66" },
    { box: { ...box, x: 0.99 } },
  ])
    assert.equal(
      facebookPropertyMatch(index([{ ...row, ...patch }]), property),
      null,
      JSON.stringify(patch),
    );
  assert.equal(
    facebookPropertyMatch(
      { ...index([row]), rowContext: { verified: false, rows: [row] } },
      property,
    ),
    null,
  );
});
test("a competing exact or similar case with same sequence and plaintiff blocks the exception", () => {
  for (const caseNumber of ["ผบE586/66", "ผบE7586/66"]) {
    const competing = { ...property, id: "other", caseNumber };
    const qualified = qualifyFacebookRows([row], [property, competing])[0];
    assert.equal(qualified.ambiguous, true);
    assert.deepEqual(qualified.propertyIds, []);
    assert.equal(
      facebookPropertyMatch(index([row], [property, competing]), property),
      null,
    );
  }
  assert.equal(similarFacebookCase("ผบE6586/66", "ผบE586/66"), true);
  assert.equal(similarFacebookCase("ผบ6586/66", "ผบE6586/66"), false);
  assert.equal(similarFacebookCase("ผบE6586/66", "ผบE6586/66"), false);
});
