import test from "node:test";
import assert from "node:assert/strict";
import { provisionGoogleAccount } from "../supabase/functions/studio-sync-v2/account-provisioning.mjs";

function makeDb(initialAccount = null) {
  let account = initialAccount ? { ...initialAccount } : null;
  const db = {
    from(table) {
      assert.equal(table, "studio_users");
      return {
        async upsert(values) {
          if (!account) account = { ...values, google_sub: null };
          return { error: null };
        },
        select() {
          return {
            eq(_column, value) {
              return {
                async maybeSingle() {
                  return { data: account?.email === value ? { ...account } : null, error: null };
                }
              };
            }
          };
        },
        update(values) {
          return {
            eq(_column, value) {
              return {
                is(_column2, expected) {
                  if (account?.email === value && account.google_sub === expected) Object.assign(account, values);
                  return Promise.resolve({ error: null });
                }
              };
            }
          };
        }
      };
    }
  };
  return { db, getAccount: () => account && { ...account } };
}

test("creates a new public user with a verified Google subject", async () => {
  const { db, getAccount } = makeDb();
  const result = await provisionGoogleAccount(db, "New.User@example.com", "google-sub-1");
  assert.equal(result.account.email, "new.user@example.com");
  assert.equal(result.account.role, "user");
  assert.equal(result.account.is_active, true);
  assert.equal(result.account.google_sub, "google-sub-1");
  assert.equal(getAccount().role, "user");
});

test("preserves the existing owner role and binds the same Google identity", async () => {
  const { db } = makeDb({ email: "owner@example.com", google_sub: null, role: "owner", is_active: true });
  const result = await provisionGoogleAccount(db, "owner@example.com", "owner-sub");
  assert.equal(result.account.role, "owner");
  assert.equal(result.account.google_sub, "owner-sub");
});

test("does not reactivate a disabled account", async () => {
  const { db } = makeDb({ email: "disabled@example.com", google_sub: null, role: "user", is_active: false });
  const result = await provisionGoogleAccount(db, "disabled@example.com", "disabled-sub");
  assert.equal(result.error, "account_not_authorized");
});

test("does not allow a different Google subject to take over an account", async () => {
  const { db } = makeDb({ email: "existing@example.com", google_sub: "original-sub", role: "user", is_active: true });
  const result = await provisionGoogleAccount(db, "existing@example.com", "other-sub");
  assert.equal(result.error, "google_account_mismatch");
});

test("rejects missing verified identity fields before touching the database", async () => {
  const db = { from() { throw new Error("database must not be called"); } };
  const result = await provisionGoogleAccount(db, "", "");
  assert.equal(result.error, "invalid_google_identity");
});
