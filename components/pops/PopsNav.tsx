"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import ThemeToggle from "@/components/ThemeToggle";

const PRIMARY = [
  { href: "/pops", label: "Your turn" },
  { href: "/pops/agent-queue", label: "Agent queue" },
  { href: "/pops/calendar", label: "Calendar" },
  { href: "/pops/projects", label: "Projects" },
  { href: "/pops/ideas", label: "Ideas" },
];

const SECONDARY = [
  { href: "/pops/quiz", label: "Quiz" },
  { href: "/pops/settings", label: "Settings" },
];

export function PopsNav() {
  const pathname = usePathname() ?? "/pops";
  const current = (href: string) =>
    href === "/pops" ? pathname === "/pops" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav className="pops-nav" aria-label="POps">
      <Link href="/pops" className="pops-brand">POps</Link>
      <ul className="pops-nav-primary">
        {PRIMARY.map((item) => (
          <li key={item.href}>
            <Link href={item.href} aria-current={current(item.href) ? "page" : undefined}>{item.label}</Link>
          </li>
        ))}
      </ul>
      <ul className="pops-nav-secondary">
        {SECONDARY.map((item) => (
          <li key={item.href}>
            <Link href={item.href} aria-current={current(item.href) ? "page" : undefined}>{item.label}</Link>
          </li>
        ))}
        <li>
          <form action="/pops/logout" method="post">
            <button type="submit" className="pops-link-button">Log out</button>
          </form>
        </li>
        <li><ThemeToggle /></li>
      </ul>
    </nav>
  );
}
