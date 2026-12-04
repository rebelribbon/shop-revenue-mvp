import { redirect } from "next/navigation";

// People type /signup; the page is /sign-up.
export default function Signup() {
  redirect("/sign-up");
}
