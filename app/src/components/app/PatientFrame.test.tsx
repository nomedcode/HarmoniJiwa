import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/sumber" }));
// ViewTransition ships only in Next's bundled React canary, not the stable React Vitest loads.
vi.mock("@/components/app/PageTransition", () => ({
  PageTransition: ({ children }: { children: React.ReactNode }) => children,
}));

const openModal = vi.fn();
const auth = {
  ready: true,
  session: null as { user: { id: string; email: string } } | null,
  isStaff: false,
  openModal,
  signOut: vi.fn(),
};
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));

import { PatientFrame } from "@/components/app/PatientFrame";

describe("PatientFrame", () => {
  beforeEach(() => {
    auth.ready = true;
    auth.session = null;
  });

  it("asks visitors to sign in before showing account pages", () => {
    render(<PatientFrame><p>Isi akun</p></PatientFrame>);
    expect(screen.getByRole("heading", { name: "Masuk untuk melanjutkan" })).toBeInTheDocument();
    expect(screen.queryByText("Isi akun")).not.toBeInTheDocument();
  });

  it("shows public pages to visitors and still offers sign-in", () => {
    render(<PatientFrame requireSession={false}><p>Bacaan umum</p></PatientFrame>);
    expect(screen.getByText("Bacaan umum")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Masuk untuk melanjutkan" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Masuk" })).toBeInTheDocument();
  });

  it("shows public pages while the session is still being checked", () => {
    auth.ready = false;
    render(<PatientFrame requireSession={false}><p>Bacaan umum</p></PatientFrame>);
    expect(screen.getByText("Bacaan umum")).toBeInTheDocument();
  });

  it("shows account pages once signed in", () => {
    auth.session = { user: { id: "u1", email: "pasien@harmoni.test" } };
    render(<PatientFrame><p>Isi akun</p></PatientFrame>);
    expect(screen.getByText("Isi akun")).toBeInTheDocument();
    expect(screen.getByText("pasien@harmoni.test")).toBeInTheDocument();
  });
});
