import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ session: { user: { id: "patient-1" } } }),
}));

const getJournal = vi.fn();
const updateJournal = vi.fn();
const deleteJournal = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getJournal: (...args: unknown[]) => getJournal(...args),
    updateJournal: (...args: unknown[]) => updateJournal(...args),
    deleteJournal: (...args: unknown[]) => deleteJournal(...args),
  };
});

import { ApiError } from "@/lib/api";
import { JournalEntryView } from "@/components/journal/JournalEntry";

const entry = {
  id: 3,
  title: "Hari ini",
  body: "Baris pertama\nBaris kedua",
  created_at: "2026-12-05T02:00:00+00:00",
  updated_at: "2026-12-05T02:00:00+00:00",
};

describe("JournalEntryView", () => {
  beforeEach(() => {
    for (const mock of [getJournal, updateJournal, deleteJournal, router.push]) mock.mockReset();
  });

  it("shows the entry with its title, date and body", async () => {
    getJournal.mockResolvedValue(entry);
    render(<JournalEntryView id="3" />);

    expect(await screen.findByRole("heading", { level: 1, name: "Hari ini" })).toBeInTheDocument();
    expect(screen.getByText("Sabtu, 5 Desember 2026 pukul 09.00")).toBeInTheDocument();
    expect(screen.getByText(/Baris pertama/)).toHaveTextContent("Baris pertama Baris kedua");
    expect(getJournal).toHaveBeenCalledWith(3);
  });

  it("treats an id that is not a number as not found without loading", async () => {
    render(<JournalEntryView id="abc" />);

    expect(await screen.findByRole("heading", { name: "Catatan tidak ditemukan" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Kembali ke jurnal" })).toHaveAttribute("href", "/jurnal");
    expect(getJournal).not.toHaveBeenCalled();
  });

  it("shows not found when the entry is missing or belongs to someone else", async () => {
    getJournal.mockRejectedValue(new ApiError("Catatan tidak ditemukan.", { kind: "http", status: 404, url: "journal_entries" }));
    render(<JournalEntryView id="9" />);
    expect(await screen.findByRole("heading", { name: "Catatan tidak ditemukan" })).toBeInTheDocument();
  });

  it("explains other load failures and retries on request", async () => {
    getJournal
      .mockRejectedValueOnce(new ApiError("Gagal terhubung ke server.", { kind: "network", url: "journal_entries" }))
      .mockResolvedValueOnce(entry);
    const user = userEvent.setup();
    render(<JournalEntryView id="3" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Catatan belum bisa dimuat. Gagal terhubung ke server.");
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Hari ini" })).toBeInTheDocument();
  });

  it("edits the entry in place and saves the change", async () => {
    getJournal.mockResolvedValue(entry);
    updateJournal.mockResolvedValue({ ...entry, title: "Pagi tadi", updated_at: "2026-12-05T03:00:00+00:00" });
    const user = userEvent.setup();
    render(<JournalEntryView id="3" />);

    await user.click(await screen.findByRole("button", { name: "Ubah catatan" }));
    const title = screen.getByLabelText("Judul");
    expect(title).toHaveValue("Hari ini");
    expect(screen.getByLabelText("Isi catatan")).toHaveValue(entry.body);
    await user.clear(title);
    await user.type(title, "Pagi tadi");
    await user.click(screen.getByRole("button", { name: "Simpan perubahan" }));

    expect(updateJournal).toHaveBeenCalledWith(3, { title: "Pagi tadi", body: entry.body });
    expect(await screen.findByRole("heading", { level: 1, name: "Pagi tadi" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Perubahan tersimpan.");
  });

  it("drops an open edit when the route moves to another entry", async () => {
    getJournal.mockImplementation(async (id: number) => ({ ...entry, id, title: id === 3 ? "Hari ini" : "Entri lain" }));
    const user = userEvent.setup();
    const { rerender } = render(<JournalEntryView id="3" />);

    await user.click(await screen.findByRole("button", { name: "Ubah catatan" }));
    await user.type(screen.getByLabelText("Judul"), " draf A");
    rerender(<JournalEntryView id="4" />);

    expect(await screen.findByRole("heading", { level: 1, name: "Entri lain" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Judul")).not.toBeInTheDocument();
    expect(updateJournal).not.toHaveBeenCalled();
  });

  it("discards an edit without saving", async () => {
    getJournal.mockResolvedValue(entry);
    const user = userEvent.setup();
    render(<JournalEntryView id="3" />);

    await user.click(await screen.findByRole("button", { name: "Ubah catatan" }));
    await user.type(screen.getByLabelText("Judul"), " ekstra");
    await user.click(screen.getByRole("button", { name: "Batalkan perubahan" }));

    expect(screen.getByRole("heading", { level: 1, name: "Hari ini" })).toBeInTheDocument();
    expect(updateJournal).not.toHaveBeenCalled();
  });

  it("asks before deleting and keeps the entry when the patient backs out", async () => {
    getJournal.mockResolvedValue(entry);
    const user = userEvent.setup();
    render(<JournalEntryView id="3" />);

    const deleteButton = await screen.findByRole("button", { name: "Hapus catatan" });
    await user.click(deleteButton);
    const dialog = screen.getByRole("alertdialog", { name: "Hapus catatan ini?" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.click(screen.getByRole("button", { name: "Jangan hapus" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(deleteButton).toHaveFocus();
    expect(deleteJournal).not.toHaveBeenCalled();
  });

  it("deletes after confirmation and returns to the journal", async () => {
    getJournal.mockResolvedValue(entry);
    deleteJournal.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<JournalEntryView id="3" />);

    await user.click(await screen.findByRole("button", { name: "Hapus catatan" }));
    await user.click(screen.getByRole("button", { name: "Hapus permanen" }));

    expect(deleteJournal).toHaveBeenCalledWith(3);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/jurnal"));
  });
});
