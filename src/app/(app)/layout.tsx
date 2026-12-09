import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { signOut } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  async function logout() {
    "use server";
    await signOut();
    redirect("/login");
  }
  return (
    <div className="min-h-screen">
      <header className="flex items-center gap-6 border-b bg-white px-6 py-3">
        <span className="font-semibold">hrmorganic</span>
        <nav className="flex gap-4 text-sm">
          <Link href="/">Calendar</Link>
          <Link href="/dashboard">Dashboard</Link>
          <Link href="/settings">Settings</Link>
        </nav>
        <form action={logout} className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-neutral-500">
            {user.name}
            {user.isOwner && " · owner"}
          </span>
          <button className="underline">Sign out</button>
        </form>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}
