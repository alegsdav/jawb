import { notFound } from "next/navigation";
import { DevTutor } from "./DevTutor";

export default function DevTutorPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevTutor />;
}
