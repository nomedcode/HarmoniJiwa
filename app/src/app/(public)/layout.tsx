import type { ReactNode } from "react";
import { PatientFrame } from "@/components/app/PatientFrame";
import { AuthModal } from "@/components/auth/AuthModal";
import { AuthProvider } from "@/components/auth/AuthProvider";

/** Same shell as (app), but visitors without a session still see the page. */
export default function PublicAppLayout({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <PatientFrame requireSession={false}>{children}</PatientFrame>
      <AuthModal />
    </AuthProvider>
  );
}
