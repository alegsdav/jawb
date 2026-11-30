"use client";

import { useEffect } from "react";
import { resetOpenEntry } from "@/lib/tutor/useTutor";

/**
 * Rendered on the login and signup pages. The tutor keeps its loaded thread in a module-level store so it survives
 * navigation; every account switch in a tab passes through one of these pages, so clearing the store here means the
 * next person to sign in never sees the previous person's conversation.
 */
export function ResetTutorStore() {
  useEffect(() => {
    resetOpenEntry();
  }, []);
  return null;
}
