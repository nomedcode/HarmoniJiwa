import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ session: { user: { id: "patient-1" } } }),
}));

const listJournal = vi.fn();
const createJournal = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    listJournal: (...args: unknown[]) => listJournal(...args),
    createJournal: (...args: unknown[]) => createJournal(...args),
  };
});

import { ApiError } from "@/lib/api";
import { JournalList } from "@/components/journal/JournalList";

// 02:00Z is 09:00 WIB.
const older = { id: 2, title: "Kemarin", created_at: "2026-12-04T02:00:00+00:00", updated_at: "2026-12-04T02:00:00+00:00" };
const newer = { id: 3, title: "Hari ini", created_at: "2026-12-05T02:00:00+00:00", updated_at: "2026-12-05T02:00:00+00:00" };

describe("JournalList", () => {
  beforeEach(() => {
    listJournal.mockReset();
    createJournal.mockReset();
  });

  it("lists entries as links with their clinic-time date", async () => {
    listJournal.mockResolvedValue({ data: [newer, older], total: 2, current_page: 1, last_page: 1 });
    render(<JournalList />);

    const list = await screen.findByRole("list", { name: "Catatan jurnal" });
    const links = within(list).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/jurnal/3", "/jurnal/2"]);
    expect(links[0]).toHaveTextContent("Hari ini");
    expect(links[0]).toHaveTextContent("Sabtu, 5 Desember 2026 pukul 09.00");
    expect(listJournal).toHaveBeenCalledWith(1);
  });

  it("tells the patient the journal is private", () => {
    listJournal.mockReturnValue(new Promise(() => {}));
    render(<JournalList />);
    expect(screen.getByText(/Hanya kamu yang bisa membaca catatan ini/)).toBeInTheDocument();
  });

  it("invites the first note when the journal is empty", async () => {
    listJournal.mockResolvedValue({ data: [], total: 0, current_page: 1, last_page: 1 });
    render(<JournalList />);
    expect(await screen.findByRole("heading", { name: "Belum ada catatan" })).toBeInTheDocument();
  });

  it("explains a failed load and retries on request", async () => {
    listJournal
      .mockRejectedValueOnce(new ApiError("Gagal terhubung ke server.", { kind: "network", url: "journal_entries" }))
      .mockResolvedValueOnce({ data: [newer], total: 1, current_page: 1, last_page: 1 });
    const user = userEvent.setup();
    render(<JournalList />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Jurnal belum bisa dimuat. Gagal terhubung ke server.");
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(await screen.findByRole("link", { name: /Hari ini/ })).toBeInTheDocument();
    expect(listJournal).toHaveBeenCalledTimes(2);
  });

  it("saves a new entry, shows it first and clears the form", async () => {
    listJournal.mockResolvedValue({ data: [older], total: 1, current_page: 1, last_page: 1 });
    createJournal.mockResolvedValue({ ...newer, body: "Tidur lebih awal." });
    const user = userEvent.setup();
    render(<JournalList />);
    await screen.findByRole("link", { name: /Kemarin/ });

    await user.type(screen.getByLabelText("Judul"), "Hari ini");
    await user.type(screen.getByLabelText("Isi catatan"), "Tidur lebih awal.");
    await user.click(screen.getByRole("button", { name: "Simpan catatan" }));

    expect(createJournal).toHaveBeenCalledWith({ title: "Hari ini", body: "Tidur lebih awal." });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Catatan tersimpan."));
    const links = within(screen.getByRole("list", { name: "Catatan jurnal" })).getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", "/jurnal/3");
    expect(screen.getByLabelText("Judul")).toHaveValue("");
    expect(screen.getByLabelText("Isi catatan")).toHaveValue("");
  });

  it("keeps the draft and explains why saving failed", async () => {
    listJournal.mockResolvedValue({ data: [], total: 0, current_page: 1, last_page: 1 });
    createJournal.mockRejectedValue(new ApiError("Judul wajib diisi (maksimal 120 karakter).", { kind: "validation", url: "journal_entries" }));
    const user = userEvent.setup();
    render(<JournalList />);
    await screen.findByRole("heading", { name: "Belum ada catatan" });

    await user.type(screen.getByLabelText("Isi catatan"), "Draf penting");
    await user.click(screen.getByRole("button", { name: "Simpan catatan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Judul wajib diisi (maksimal 120 karakter).");
    expect(screen.getByLabelText("Isi catatan")).toHaveValue("Draf penting");
  });
});
