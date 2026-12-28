// This file belongs ONLY to the non-deploying AMEL-029 branch.
const allowed =
  process.env.VERCEL === "0" &&
  process.env.VERCEL_ENV === "preview" &&
  process.env.VERCEL_GIT_COMMIT_REF === "qa-ci";
if (!allowed) {
  console.error("AMEL-029: install/build blocked outside synthetic CI environment.");
  process.exit(1);
}
