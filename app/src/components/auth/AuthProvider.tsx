"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { backend } from "@/lib/backend";
import {
  formatApiError,
  getRole,
  listEmployees,
  type ApiEmployee,
  type AuthRole,
} from "@/lib/api";

export type AuthMode = "login" | "register";

/** The part of the Amplify session the UI needs; the JWT stays inside the SDK. */
export type AuthSession = { user: { id: string; email?: string; name?: string } };

type AuthContextValue = {
  session: AuthSession | null;
  /** False until the stored session has been restored or confirmed absent. */
  ready: boolean;
  role: AuthRole;
  isStaff: boolean;
  /** Psychiatrists available for booking. Empty until the patient signs in. */
  employees: ApiEmployee[];
  modalOpen: boolean;
  mode: AuthMode;
  error: string;
  notice: string;
  openModal: (message?: string) => void;
  closeModal: () => void;
  setMode: (mode: AuthMode) => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (fullName: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type AuthFailure = { code?: string; status?: number; message?: string } | null | undefined;

/** Maps Amplify auth error codes to the copy patients read. */
export function authErrorMessage(error: AuthFailure): string {
  switch (error?.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Email atau password salah.";
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "Email ini sudah terdaftar. Silakan masuk.";
    case "PASSWORD_TOO_SHORT":
      return "Password minimal 8 karakter.";
    case "PASSWORD_TOO_LONG":
      return "Password terlalu panjang.";
    case "INVALID_EMAIL":
      return "Format email tidak valid.";
    default:
      if (error?.status === 0) return "Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.";
      if (error?.status === 429) return "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.";
      return "Permintaan tidak berhasil. Coba lagi.";
  }
}

function toAuthSession(user: { id: string; email?: string; name?: string } | undefined | null): AuthSession | null {
  return user ? { user: { id: user.id, email: user.email, name: user.name } } : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(false);
  const [role, setRole] = useState<AuthRole>("patient");
  const [employees, setEmployees] = useState<ApiEmployee[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [mode, setMode] = useState<AuthMode>("login");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadRole = useCallback(async (redirectToDashboard: boolean) => {
    try {
      const nextRole = await getRole();
      setRole(nextRole);
      // Only a fresh sign-in jumps staff straight to the dashboard; restoring
      // an existing session must never bounce the user off the public pages.
      if (redirectToDashboard && nextRole !== "patient") router.push("/karyawan/dashboard");
    } catch (roleError) {
      setRole("patient");
      setError(formatApiError(roleError));
    }
  }, [router]);

  // Restore the session kept by the SDK (localStorage in token mode).
  useEffect(() => {
    let cancelled = false;
    backend().auth.getSession()
      .then(({ data }) => {
        if (cancelled) return;
        const restored = toAuthSession(data?.session?.user);
        setSession(restored);
        if (restored) void loadRole(false);
      })
      .catch(() => {
        if (!cancelled) setSession(null);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [loadRole]);

  // The booking form must use live psychiatrist ids from the database.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    listEmployees()
      .then((response) => {
        if (!cancelled) setEmployees(response.data);
      })
      .catch(() => {
        if (!cancelled) setEmployees([]);
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const openModal = useCallback((message?: string) => {
    setModalOpen(true);
    setError(message ?? "");
    setNotice("");
  }, []);

  const closeModal = useCallback(() => {
    setModalOpen(false);
    setError("");
    setNotice("");
  }, []);

  /** Switching between login and register must not keep the previous feedback. */
  const changeMode = useCallback((nextMode: AuthMode) => {
    setMode(nextMode);
    setError("");
    setNotice("");
  }, []);

  const finishSignIn = useCallback(async () => {
    const { data } = await backend().auth.getSession();
    const next = toAuthSession(data?.session?.user);
    setSession(next);
    setModalOpen(false);
    if (next) await loadRole(true);
  }, [loadRole]);

  const signIn = useCallback(async (email: string, password: string) => {
    setError("");
    setNotice("");
    const result = await backend().auth.signIn.email({ email, password });
    if (result.error) { setError(authErrorMessage(result.error)); return; }
    await finishSignIn();
  }, [finishSignIn]);

  const signUp = useCallback(async (fullName: string, email: string, password: string) => {
    setError("");
    setNotice("");
    const name = fullName.trim();
    if (!name) { setError("Nama lengkap wajib diisi."); return; }
    const result = await backend().auth.signUp.email({ email, password, name });
    if (result.error) { setError(authErrorMessage(result.error)); return; }
    // Email verification is off (amplify.jsonc): sign-up returns a session.
    if (result.data?.session) await finishSignIn();
    else setNotice("Akun dibuat. Silakan masuk.");
  }, [finishSignIn]);

  const signOut = useCallback(async () => {
    await backend().auth.signOut();
    setSession(null);
    setRole("patient");
    router.push("/");
  }, [router]);

  const value = useMemo<AuthContextValue>(() => ({
    session,
    ready,
    role,
    isStaff: Boolean(session) && (role === "karyawan" || role === "admin"),
    employees: session ? employees : [],
    modalOpen,
    mode,
    error,
    notice,
    openModal,
    closeModal,
    setMode: changeMode,
    signIn,
    signUp,
    signOut,
  }), [
    session, ready, role, employees, modalOpen, mode, error, notice,
    openModal, closeModal, changeMode, signIn, signUp, signOut,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
