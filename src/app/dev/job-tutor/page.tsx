import { notFound } from "next/navigation";
import { DevJobTutor } from "./DevJobTutor";

export default function DevJobTutorPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevJobTutor />;
}
