"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Calendar", match: (p: string) => p === "/" || p.startsWith("/posts") },
  { href: "/ideas", label: "Content", match: (p: string) => p.startsWith("/ideas") },
  { href: "/voice", label: "Voice", match: (p: string) => p.startsWith("/voice") },
  { href: "/dashboard", label: "Dashboard", match: (p: string) => p.startsWith("/dashboard") },
];

export function NavLinks({ bottom = false }: { bottom?: boolean }) {
  const path = usePathname();
  if (bottom)
    return (
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t-[3px] border-brand bg-ink pb-[env(safe-area-inset-bottom)] md:hidden">
        {LINKS.map((l) => {
          const active = l.match(path);
          return (
            <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}
              className={`flex h-14 items-center justify-center font-slogan text-base uppercase tracking-wide ${active ? "bg-brand text-paper" : "text-paper/75"}`}>
              {l.label}
            </Link>
          );
        })}
      </nav>
    );
  return (
    <nav className="hidden items-stretch self-stretch md:flex">
      {LINKS.map((l) => {
        const active = l.match(path);
        return (
          <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}
            className={`flex items-center px-4 font-slogan text-lg uppercase tracking-wide ${active ? "bg-brand text-paper" : "text-paper/75 hover:text-paper"}`}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
