import { redirect } from "next/navigation";

// People type /login; the page is /sign-in.
export default function Login() {
  redirect("/sign-in");
}
