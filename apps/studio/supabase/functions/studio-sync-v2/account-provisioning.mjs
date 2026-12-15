/**
 * Provisions a verified Google identity without an invitation allowlist.
 * Existing accounts keep their role and active state; a disabled account is
 * never silently reactivated, and an existing Google subject cannot be stolen.
 */
export async function provisionGoogleAccount(db, email, googleSub) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const subject = String(googleSub || "");
  if (!normalizedEmail || !subject) return { error: "invalid_google_identity" };

  const { error: provisionError } = await db
    .from("studio_users")
    .upsert(
      { email: normalizedEmail, role: "user", is_active: true },
      { onConflict: "email", ignoreDuplicates: true }
    );
  if (provisionError) throw provisionError;

  const loadAccount = async () => {
    const { data, error } = await db
      .from("studio_users")
      .select("email,google_sub,role,is_active")
      .eq("email", normalizedEmail)
      .maybeSingle();
    if (error) throw error;
    return data;
  };

  let account = await loadAccount();
  if (!account || account.is_active !== true) return { error: "account_not_authorized" };
  if (account.google_sub && account.google_sub !== subject) return { error: "google_account_mismatch" };

  if (!account.google_sub) {
    const { error } = await db
      .from("studio_users")
      .update({ google_sub: subject })
      .eq("email", normalizedEmail)
      .is("google_sub", null);
    if (error) throw error;
    account = await loadAccount();
    if (!account || account.is_active !== true || account.google_sub !== subject) {
      return { error: "google_account_mismatch" };
    }
  }

  return { account };
}
