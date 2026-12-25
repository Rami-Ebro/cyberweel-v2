import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { partnerContactError, partnerPhoneDigits } from "../src/lib/partner-contact.ts";
import { assessPartnerApplicationIdentity } from "../src/lib/partner-application-identity.ts";

const checkPhone = phone => partnerContactError("QA", "qa@example.org", phone);
test("Partner phones require eight real digits and reject mixed text", () => {
  for (const value of ["", "abc", "abc12345678", "+1234567", "12+345678", "1".repeat(41)]) {
    assert.equal(checkPhone(value), "phone", value);
  }
  assert.equal(checkPhone("+963 (11) 123-4567"), null);
  assert.equal(checkPhone("٠٩٨٧٦٥٤٣٢١"), null);
  assert.equal(partnerPhoneDigits("۰۹۸۷۶۵۴۳۲۱"), "0987654321");
});

test("Contact errors identify the first invalid field", () => {
  assert.equal(partnerContactError(" ", "bad", ""), "name");
  assert.equal(partnerContactError("QA", "bad", ""), "email");
});

test("Ambassador contact may be reused unless ownership or role conflicts", () => {
  const user = { id: "a", role: "AMBASSADOR", partner: null, adminProfile: null };
  assert.equal(assessPartnerApplicationIdentity(user, null).allowed, true);
  assert.equal(assessPartnerApplicationIdentity(user, user).allowed, true);
  assert.equal(assessPartnerApplicationIdentity(user, { ...user, id: "b" }).code, "IDENTITY_CONFLICT");
  assert.equal(assessPartnerApplicationIdentity({ ...user, partner: { id: "p" } }, null).code, "PARTNER_EXISTS");
  assert.equal(assessPartnerApplicationIdentity({ ...user, role: "ADMIN" }, null).code, "ADMIN_ACCOUNT");
});

test("Partner wizard source keeps navigation separate from explicit submission", () => {
  const source = readFileSync(new URL("../src/components/sections/collaboration-application-form.tsx", import.meta.url), "utf8");
  const wizard = source.split("function PartnerWizard(")[1].split("</form>")[0];
  assert.match(wizard, /onSubmit=\{\(event\) => event\.preventDefault\(\)\}/);
  assert.match(wizard, /<button key="next" type="button" onClick=\{next\}/);
  assert.match(wizard, /<button key="send" type="button" onClick=\{submit\}/);
  assert.match(wizard, /if \(step !== 5 \|\| !element \|\| sending\.current\) return/);
  assert.doesNotMatch(wizard, /type="submit"/);
});
