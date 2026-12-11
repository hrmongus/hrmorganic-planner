import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { signOut } from "@/app/login/actions";
import { NavLinks } from "@/components/nav-links";
import { UploadDock } from "@/components/upload-dock";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  async function logout() {
    "use server";
    await signOut();
    redirect("/login");
  }
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 flex h-14 items-center gap-3 bg-ink pr-4 text-paper md:pr-6">
        <NavLinks />
        <form action={logout} className="ml-auto flex items-center gap-4">
          <button className="text-[10px] font-bold uppercase tracking-[.2em] text-paper underline">Sign out</button>
        </form>
      </header>
      <main className="px-4 py-5 md:px-6 md:py-6">{children}</main>
      <UploadDock />
    </div>
  );
}
