"use client";

import { useState } from "react";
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
  const [open, setOpen] = useState(false);
  const current = LINKS.find((l) => l.match(path));
  return (
    <>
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
      {/* Phones: one menu button in the top bar, nothing fixed at the bottom. */}
      <div className="self-stretch md:hidden">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="flex h-full items-center gap-1.5 bg-brand px-3 font-slogan text-lg uppercase tracking-wide text-paper">
          {current?.label ?? "Menu"} <span className="text-xs">{open ? "▲" : "▼"}</span>
        </button>
        {open && (
          <>
            <div className="fixed inset-0 top-14 z-40 bg-ink/40" onClick={() => setOpen(false)} />
            <nav className="fixed inset-x-0 top-14 z-50 flex flex-col border-b-[3px] border-brand bg-ink">
              {LINKS.map((l) => {
                const active = l.match(path);
                return (
                  <Link key={l.href} href={l.href} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined}
                    className={`border-t border-paper/10 px-4 py-3.5 font-slogan text-2xl uppercase tracking-wide ${active ? "bg-brand text-paper" : "text-paper/80"}`}>
                    {l.label}
                  </Link>
                );
              })}
            </nav>
          </>
        )}
      </div>
    </>
  );
}
