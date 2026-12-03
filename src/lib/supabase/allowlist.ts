export function allowedEmails(raw = process.env.ALLOWED_EMAILS): string[] {
  return (raw ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export function isAllowedEmail(email: string | null | undefined, raw = process.env.ALLOWED_EMAILS): boolean {
  const list = allowedEmails(raw);
  if (!list.length) return true;
  return isListedEmail(email, raw);
}

export function isListedEmail(email: string | null | undefined, raw = process.env.ALLOWED_EMAILS): boolean {
  return !!email && allowedEmails(raw).includes(email.trim().toLowerCase());
}

type UserLike = { email?: string | null; app_metadata?: Record<string, unknown> | null } | null | undefined;

export function isAllowedUser(user: UserLike, raw = process.env.ALLOWED_EMAILS): boolean {
  if (!user) return false;
  return user.app_metadata?.invited === true || isListedEmail(user.email, raw);
}

export const NOT_ALLOWED_ERROR = "not-allowed";
export const NOT_ALLOWED_MESSAGE = "That account isn't allowed to use this app, so it was signed out.";
