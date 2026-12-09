"use client";

import { usePathname } from "next/navigation";
import { ViewTransition, type ReactNode } from "react";

function Transition({ id, children }: { id: string; children: ReactNode }) {
  return (
    <ViewTransition key={id} enter="page-enter" exit="page-exit" default="none">
      {children}
    </ViewTransition>
  );
}

/**
 * Fades page content out and in on route changes (styles in globals.css).
 * Keyed by pathname so persistent layouts still get an exit/enter pair;
 * in-page state changes (loading, sign-in gate) do not animate.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  return <Transition id={usePathname()}>{children}</Transition>;
}

/** Which layout a path renders in; React only animates a layout swap from the root. */
function sectionOf(pathname: string) {
  if (pathname === "/") return "landing";
  if (pathname.startsWith("/sumber")) return "public";
  if (pathname.startsWith("/karyawan")) return "staff";
  return "patient";
}

/** Root-layout counterpart of PageTransition, for moves between landing, patient, public and staff layouts. */
export function SectionTransition({ children }: { children: ReactNode }) {
  return <Transition id={sectionOf(usePathname())}>{children}</Transition>;
}
