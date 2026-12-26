-- Add server-side sessions. Existing signed cookies are deliberately not imported.
CREATE TABLE "AuthSession" (
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "passwordBinding" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("tokenHash")
);
CREATE INDEX "AuthSession_userId_expiresAt_idx" ON "AuthSession"("userId", "expiresAt");
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Revoke on changes to credentials or account/capability status, including direct
-- administrative updates. Reactivation must not revive a pre-suspension cookie.
CREATE FUNCTION "revoke_auth_sessions_on_user_change"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF OLD."passwordHash" IS DISTINCT FROM NEW."passwordHash"
       OR OLD."isActive" IS DISTINCT FROM NEW."isActive"
       OR OLD."role" IS DISTINCT FROM NEW."role"
       OR OLD."clientEnabled" IS DISTINCT FROM NEW."clientEnabled"
    THEN
        DELETE FROM "AuthSession" WHERE "userId" = NEW."id";
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "AuthSession_revoke_on_user_change"
AFTER UPDATE OF "passwordHash", "isActive", "role", "clientEnabled" ON "User"
FOR EACH ROW EXECUTE FUNCTION "revoke_auth_sessions_on_user_change"();

CREATE FUNCTION "revoke_auth_sessions_on_admin_status"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF OLD."isActive" IS DISTINCT FROM NEW."isActive" THEN
        DELETE FROM "AuthSession" WHERE "userId" = NEW."userId";
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "AuthSession_revoke_on_admin_status"
AFTER UPDATE OF "isActive" ON "AdminProfile"
FOR EACH ROW EXECUTE FUNCTION "revoke_auth_sessions_on_admin_status"();

CREATE FUNCTION "revoke_auth_sessions_on_collaboration_status"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF OLD."status" IS DISTINCT FROM NEW."status" THEN
        DELETE FROM "AuthSession" WHERE "userId" = NEW."userId";
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "AuthSession_revoke_on_partner_status"
AFTER UPDATE OF "status" ON "Partner"
FOR EACH ROW EXECUTE FUNCTION "revoke_auth_sessions_on_collaboration_status"();

CREATE TRIGGER "AuthSession_revoke_on_ambassador_status"
AFTER UPDATE OF "status" ON "Ambassador"
FOR EACH ROW EXECUTE FUNCTION "revoke_auth_sessions_on_collaboration_status"();
