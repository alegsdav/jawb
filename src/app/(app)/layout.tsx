export const dynamic = "force-dynamic";

import { cookies } from "next/headers";
import { AppShell } from "@/components/AppShell";
import { SIDEBAR_COOKIE, SIDEBAR_WIDTH_COOKIE, parseSidebarWidth } from "@/lib/sidebar";
import { createClient } from "@/lib/supabase/server";
import { accountFromUser } from "@/lib/account";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const collapsed = jar.get(SIDEBAR_COOKIE)?.value === "1";
  const width = parseSidebarWidth(jar.get(SIDEBAR_WIDTH_COOKIE)?.value);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return (
    <AppShell initialCollapsed={collapsed} initialWidth={width} account={accountFromUser(data.user)}>
      {children}
    </AppShell>
  );
}
