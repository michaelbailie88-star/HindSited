// Unlimited accounts get the Owner plan but are not owners: no admin pages.
import test from "node:test";
import assert from "node:assert/strict";
import { effectivePlan } from "../netlify/lib/entitle.mjs";
import { OWNER_EMAILS, UNLIMITED_EMAILS } from "../netlify/lib/store.mjs";
import { isOwner } from "../netlify/lib/events.mjs";
import { PLANS } from "../netlify/lib/plans.mjs";

test("Tatianna gets the unlimited Owner plan", () => {
  const e = effectivePlan({ plan: "free" }, "tatiannamay87@gmail.com");
  assert.equal(e.plan, "owner");
  assert.equal(PLANS[e.plan].businesses, Infinity);
  assert.equal(PLANS[e.plan].scansPerMonth, Infinity);
  assert.equal(PLANS[e.plan].whiteLabel, true);
});
test("but is not an owner: no admin access, funnel still counts her clicks", () => {
  assert.equal(isOwner("tatiannamay87@gmail.com"), false);
  assert.ok(!OWNER_EMAILS.includes("tatiannamay87@gmail.com"));
  assert.ok(UNLIMITED_EMAILS.every((x) => x === x.toLowerCase()));
});
test("everyone else is unchanged", () => {
  assert.equal(effectivePlan({ plan: "free" }, "someone@example.com").plan, "free");
  assert.equal(effectivePlan({}, "thelazycreatorco@gmail.com").plan, "owner");
});
