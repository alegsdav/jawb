export function jobLabel({ company, title }: { company: string; title: string }): string {
  const co = company.trim();
  const role = title.trim();
  if (!co && !role) return "Untitled role";
  if (!co) return role;
  return `${co} – ${role || "Untitled role"}`;
}
