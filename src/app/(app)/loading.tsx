"use client";

import { usePathname } from "next/navigation";
import { EditorSkeleton } from "@/components/EditorSkeleton";

export default function Loading() {
  const pathname = usePathname();
  if (/^\/jobs\/[^/]+/.test(pathname)) return <EditorSkeleton kind="job" />;
  if (pathname === "/resume" || pathname.startsWith("/resume/")) return <EditorSkeleton kind="master" />;
  return null;
}
