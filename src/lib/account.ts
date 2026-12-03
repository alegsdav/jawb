export type Account = { name: string; firstName: string; avatarUrl: string | null; profileName: string };

type UserLike = { email?: string | null; user_metadata?: Record<string, unknown> | null } | null | undefined;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export function profileNameFromMetadata(meta: Record<string, unknown> | null | undefined): string {
  const m = meta ?? {};
  return str(m.full_name) || str(m.name) || str(m.user_name) || str(m.preferred_username) || str(m.username);
}

export function hasProfileName(meta: Record<string, unknown> | null | undefined): boolean {
  return profileNameFromMetadata(meta) !== "";
}

export const ACCOUNT_NAME_MAX = 60;

export function checkAccountName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = raw.trim();
  if (!name) return { ok: false, error: "Enter a name." };
  if (name.length > ACCOUNT_NAME_MAX) return { ok: false, error: `Keep it to ${ACCOUNT_NAME_MAX} characters or fewer.` };
  return { ok: true, name };
}

export function accountFromUser(user: UserLike): Account | null {
  if (!user) return null;
  const meta = user.user_metadata ?? {};
  const profile = profileNameFromMetadata(meta);
  const name = profile || (user.email ?? "").split("@")[0] || "You";
  return {
    name,
    firstName: profile ? profile.split(/\s+/)[0] : name,
    avatarUrl: str(meta.avatar_url) || str(meta.picture) || null,
    profileName: profile,
  };
}
