import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const searchResources = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, searchResources: (...args: unknown[]) => searchResources(...args) };
});

import { ApiError } from "@/lib/api";
import { CRISIS } from "@/lib/assistant/crisis";
import { AssistantWidget } from "@/components/assistant/AssistantWidget";

const hit = {
  id: 2,
  slug: "mengenal-gangguan-kecemasan",
  title: "Mengenal gangguan kecemasan",
  summary: "Gangguan kecemasan adalah gangguan mental yang paling umum.",
  category: "Kecemasan",
  source_name: "WHO",
  source_url: "https://www.who.int/news-room/fact-sheets/detail/anxiety-disorders",
  rank: 1,
};

async function openAndAsk(question: string) {
  const user = userEvent.setup();
  render(<AssistantWidget />);
  await user.click(screen.getByRole("button", { name: "Cari bacaan" }));
  await user.type(screen.getByLabelText("Apa yang sedang kamu rasakan?"), `${question}{Enter}`);
  return user;
}

describe("AssistantWidget", () => {
  beforeEach(() => {
    searchResources.mockReset();
  });

  it("opens a labelled dialog with the medical-advice notice and focuses the question", async () => {
    const user = userEvent.setup();
    render(<AssistantWidget />);

    await user.click(screen.getByRole("button", { name: "Cari bacaan" }));

    const dialog = screen.getByRole("dialog", { name: "Harmoni Assistant" });
    expect(within(dialog).getByText(/Jawaban otomatis, bukan nasihat medis/)).toBeInTheDocument();
    expect(screen.getByLabelText("Apa yang sedang kamu rasakan?")).toHaveFocus();
  });

  it("lists matching readings as links to their Sumber page", async () => {
    searchResources.mockResolvedValueOnce([hit]);

    await openAndAsk("cemas");

    const link = await screen.findByRole("link", { name: /Mengenal gangguan kecemasan/ });
    expect(link).toHaveAttribute("href", "/sumber/mengenal-gangguan-kecemasan");
    expect(searchResources).toHaveBeenCalledWith("cemas");
    expect(screen.queryByText(CRISIS.message)).not.toBeInTheDocument();
  });

  it("shows the emergency contacts for a crisis message, even when the search fails", async () => {
    searchResources.mockRejectedValueOnce(
      new ApiError("Gagal terhubung ke server. Periksa koneksi lalu coba lagi.", { kind: "network", url: "search_resources" }),
    );

    await openAndAsk("aku ingin bunuh diri");

    expect(screen.getByText(CRISIS.message)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Telepon 112" })).toHaveAttribute("href", "tel:112");
    expect(screen.getByRole("link", { name: /healing119\.id/ })).toHaveAttribute("href", "https://healing119.id");
    expect(await screen.findByText(/Gagal terhubung ke server/)).toBeInTheDocument();
  });

  it("offers the whole library when nothing matches", async () => {
    searchResources.mockResolvedValueOnce([]);

    await openAndAsk("zzqxv");

    expect(await screen.findByText(/Belum ada bacaan yang cocok/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lihat semua bacaan" })).toHaveAttribute("href", "/sumber");
  });

  it("does not search a blank question", async () => {
    await openAndAsk("   ");

    expect(searchResources).not.toHaveBeenCalled();
  });

  it("keeps the emergency contacts after a later, ordinary question", async () => {
    searchResources.mockResolvedValue([]);

    const user = await openAndAsk("aku ingin bunuh diri");
    const input = screen.getByLabelText("Apa yang sedang kamu rasakan?");
    await user.clear(input);
    await user.type(input, "susah tidur{Enter}");

    expect(searchResources).toHaveBeenLastCalledWith("susah tidur");
    expect(screen.getByText(CRISIS.message)).toBeInTheDocument();
  });

  it("ignores a second submit while a search is running", async () => {
    searchResources.mockReturnValue(new Promise(() => {}));

    const user = await openAndAsk("cemas");
    await user.keyboard("{Enter}");

    expect(searchResources).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cari" })).not.toBeDisabled();
  });

  it("shows a fixed message for an unexpected error", async () => {
    searchResources.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined"));

    await openAndAsk("cemas");

    expect(await screen.findByText("Pencarian gagal. Coba lagi.")).toBeInTheDocument();
    expect(screen.queryByText(/Cannot read/)).not.toBeInTheDocument();
  });

  it("forgets the question, results and contacts when closed", async () => {
    searchResources.mockResolvedValueOnce([hit]);

    const user = await openAndAsk("aku ingin bunuh diri");
    await screen.findByRole("link", { name: /Mengenal gangguan kecemasan/ });
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Cari bacaan" }));

    expect(screen.getByLabelText("Apa yang sedang kamu rasakan?")).toHaveValue("");
    expect(screen.queryByText(CRISIS.message)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Mengenal gangguan kecemasan/ })).not.toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the button", async () => {
    const user = userEvent.setup();
    render(<AssistantWidget />);
    const trigger = screen.getByRole("button", { name: "Cari bacaan" });

    await user.click(trigger);
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
