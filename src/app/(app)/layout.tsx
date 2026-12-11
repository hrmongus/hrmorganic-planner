import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { signOut } from "@/app/login/actions";
import { NavLinks } from "@/components/nav-links";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  async function logout() {
    "use server";
    await signOut();
    redirect("/login");
  }
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 flex h-14 items-center gap-6 bg-ink px-4 text-paper md:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="pg-disc" />
          <span className="font-slogan text-xl uppercase leading-none tracking-wide">hrmorganic</span>
          <span className="hidden text-[9px] font-bold uppercase tracking-[.2em] text-paper/55 sm:inline">Propagandistan · Planner</span>
        </Link>
        <NavLinks />
        <form action={logout} className="ml-auto flex items-center gap-4">
          <span className="hidden text-[10px] font-bold uppercase tracking-[.2em] text-paper/60 sm:inline">{user.name}</span>
          <button className="text-[10px] font-bold uppercase tracking-[.2em] text-paper underline">Sign out</button>
        </form>
      </header>
      <main className="px-4 py-5 pb-24 md:px-6 md:py-6 md:pb-6">{children}</main>
      <NavLinks bottom />
    </div>
  );
}
