import test from "node:test";
import assert from "node:assert/strict";
import { lifecycleDecision, ObjectRequest } from "./lifecycle_service.ts";

test("a 31-day campaign report expires while a recent receipt stays", () => {
  const now = new Date("2026-01-31T00:00:00.000Z");
  const oldReport = ObjectRequest.parse({ kind: "campaign_report", key: "reports/january.json", created_at: "2025-12-31T00:00:00.000Z" });
  const freshReceipt = ObjectRequest.parse({ kind: "donor_receipt", key: "receipts/today.json", created_at: "2026-01-30T00:00:00.000Z" });
  assert.equal(lifecycleDecision(oldReport, now), "expire");
  assert.equal(lifecycleDecision(freshReceipt, now), "retain");
});
