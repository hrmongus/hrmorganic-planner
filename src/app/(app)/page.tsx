import { requireUser } from "@/lib/auth/user";

export default async function Home() {
  const user = await requireUser();
  return <p className="text-sm text-neutral-600">Signed in as {user.email}. Calendar comes in step 5.</p>;
}
