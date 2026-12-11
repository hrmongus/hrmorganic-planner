"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Calendar", match: (p: string) => p === "/" || p.startsWith("/posts") },
  { href: "/ideas", label: "Content", match: (p: string) => p.startsWith("/ideas") },
  { href: "/voice", label: "Voice", match: (p: string) => p.startsWith("/voice") },
  { href: "/dashboard", label: "Dashboard", match: (p: string) => p.startsWith("/dashboard") },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="flex items-stretch self-stretch">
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
