import { redirect } from "next/navigation";

// The menu says Appointments; the page lives at /app/schedule.
export default function AppointmentsPage() {
  redirect("/app/schedule");
}
