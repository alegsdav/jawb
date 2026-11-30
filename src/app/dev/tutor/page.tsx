import { notFound } from "next/navigation";
import { DevTutor } from "./DevTutor";

/** Dev-only preview of the tutor pane on fixtures, no backend needed. Gone in production builds. */
export default function DevTutorPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevTutor />;
}
