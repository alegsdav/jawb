"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { signupWithInvite, type InviteAdmin } from "@/lib/invites";

export type SignupState = { message: string; field?: "email" | "password" | "code"; email?: string; code?: string };

export async function signUp(_: SignupState, form: FormData): Promise<SignupState> {
  const h = await headers();
  const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const email = String(form.get("email") ?? "");
  const code = String(form.get("code") ?? "");
  const res = await signupWithInvite(
    {
      admin: createAdminClient() as unknown as InviteAdmin | null,
      signIn: async (email, password) => {
        const supabase = await createClient();
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) console.error("signup: sign-in after create failed:", error.message);
        return { error };
      },
    },
    {
      email,
      password: String(form.get("password") ?? ""),
      code,
      ip,
    },
  );
  if (!res.ok) return { message: res.message, field: res.field, email, code };
  redirect("/");
}
