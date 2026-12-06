import { readFileSync } from "node:fs";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const searchResources = vi.fn();
const askAssistant = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    searchResources: (...args: unknown[]) => searchResources(...args),
    askAssistant: (...args: unknown[]) => askAssistant(...args),
  };
});

const openModal = vi.fn();
const auth: { session: { user: { id: string } } | null; openModal: typeof openModal } = { session: null, openModal };
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));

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

const reply = {
  answer: "Kecemasan adalah respons alami tubuh [1].",
  sources: [{ slug: "mengenal-gangguan-kecemasan", title: "Mengenal gangguan kecemasan", similarity: 0.8 }],
  mode: "vector",
};

beforeEach(() => {
  searchResources.mockReset();
  askAssistant.mockReset();
  openModal.mockReset();
  auth.session = null;
});

async function openAndAsk(question: string) {
  const user = userEvent.setup();
  render(<AssistantWidget />);
  await user.click(screen.getByRole("button", { name: "Cari bacaan" }));
  await user.type(screen.getByLabelText("Apa yang sedang kamu rasakan?"), `${question}{Enter}`);
  return user;
}

describe("AssistantWidget for visitors", () => {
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
    expect(askAssistant).not.toHaveBeenCalled();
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

  it("offers sign-in to chat, closing the panel first", async () => {
    const user = userEvent.setup();
    render(<AssistantWidget />);
    await user.click(screen.getByRole("button", { name: "Cari bacaan" }));

    await user.click(screen.getByRole("button", { name: "Masuk untuk mengobrol" }));

    expect(openModal).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("AssistantWidget for signed-in users", () => {
  beforeEach(() => {
    auth.session = { user: { id: "u1" } };
  });

  async function openChat() {
    const user = userEvent.setup();
    const view = render(<AssistantWidget />);
    await user.click(screen.getByRole("button", { name: "Tanya Harmoni" }));
    return { user, view };
  }

  async function send(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.type(screen.getByLabelText("Tulis pertanyaanmu"), `${text}{Enter}`);
  }

  it("opens a chat with the privacy notice and focuses the input", async () => {
    await openChat();

    const dialog = screen.getByRole("dialog", { name: "Harmoni Assistant" });
    expect(within(dialog).getByText(/bukan nasihat medis/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Jangan bagikan data pribadi/)).toBeInTheDocument();
    expect(screen.getByLabelText("Tulis pertanyaanmu")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Masuk untuk mengobrol" })).not.toBeInTheDocument();
  });

  it("shows the question, the answer and numbered source links", async () => {
    askAssistant.mockResolvedValueOnce(reply);
    const { user } = await openChat();

    await send(user, "apa itu cemas");

    expect(await screen.findByText(reply.answer)).toBeInTheDocument();
    expect(screen.getByText("apa itu cemas")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "[1] Mengenal gangguan kecemasan" })).toHaveAttribute(
      "href",
      "/sumber/mengenal-gangguan-kecemasan",
    );
    expect(askAssistant).toHaveBeenCalledWith("apa itu cemas", []);
    expect(screen.getByLabelText("Tulis pertanyaanmu")).toHaveValue("");
    expect(searchResources).not.toHaveBeenCalled();
  });

  it("sends at most the last 6 turns as history", async () => {
    askAssistant.mockImplementation(async (message: string) => ({ ...reply, answer: `jawaban ${message}` }));
    const { user } = await openChat();

    for (const n of [1, 2, 3, 4, 5]) {
      await send(user, `tanya ${n}`);
      await screen.findByText(`jawaban tanya ${n}`);
    }

    const [, history] = askAssistant.mock.calls[4];
    expect(history).toHaveLength(6);
    expect(history[0]).toEqual({ role: "user", content: "tanya 2" });
    expect(history[5]).toEqual({ role: "assistant", content: "jawaban tanya 4" });
  });

  it("renders the answer as plain text", async () => {
    askAssistant.mockResolvedValueOnce({ ...reply, answer: "<img src=x onerror=alert(1)>" });
    const { user, view } = await openChat();

    await send(user, "apa itu cemas");

    expect(await screen.findByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(view.container.ownerDocument.querySelector("img")).toBeNull();
  });

  it("shows the contacts for a crisis message without calling the route", async () => {
    const { user } = await openChat();

    await send(user, "aku ingin bunuh diri");

    expect(screen.getByText(CRISIS.message)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Telepon 112" })).toHaveAttribute("href", "tel:112");
    expect(askAssistant).not.toHaveBeenCalled();
  });

  it("keeps a crisis message in the history it sends next", async () => {
    askAssistant.mockResolvedValueOnce(reply);
    const { user } = await openChat();

    await send(user, "aku ingin bunuh diri");
    await send(user, "ya, malam ini");

    expect(askAssistant).toHaveBeenCalledWith("ya, malam ini", [{ role: "user", content: "aku ingin bunuh diri" }]);
  });

  it("shows the contacts when the route answers in crisis mode", async () => {
    askAssistant.mockResolvedValueOnce({ answer: CRISIS.message, sources: [], mode: "crisis" });
    const { user } = await openChat();

    await send(user, "rasanya berat sekali");

    expect(await screen.findByRole("alert")).toHaveTextContent(CRISIS.message);
  });

  it("shows a warning reply as a marked warning, without the crisis contacts", async () => {
    const warning = "Pertanyaan ini tidak bisa dijawab oleh Harmoni Assistant.";
    askAssistant.mockResolvedValueOnce({ answer: warning, sources: [], mode: "warning" });
    const { user } = await openChat();

    await send(user, "berapa dosis obat tidur");

    const item = (await screen.findByText(warning)).closest("li");
    expect(item).toHaveTextContent(/^Peringatan:/);
    expect(screen.queryByText(CRISIS.message)).not.toBeInTheDocument();
  });

  it("shows a general answer without claiming it is sourced", async () => {
    askAssistant.mockResolvedValueOnce({ answer: "Coba atur jam tidur.", sources: [], mode: "general" });
    const { user } = await openChat();

    await send(user, "cara tidur nyenyak");

    expect(await screen.findByText("Coba atur jam tidur.")).toBeInTheDocument();
    expect(screen.getByText(/^Jawaban otomatis, bukan nasihat medis\./)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Sumber jawaban" })).not.toBeInTheDocument();
  });

  it("shows the route's message when the hourly limit is reached", async () => {
    askAssistant.mockRejectedValueOnce(
      new ApiError("Batas pertanyaan per jam sudah tercapai. Coba lagi nanti.", { kind: "http", status: 429, url: "/api/assistant" }),
    );
    const { user } = await openChat();

    await send(user, "apa itu cemas");

    expect(await screen.findByText(/Batas pertanyaan per jam sudah tercapai/)).toBeInTheDocument();
  });

  it("shows the assistant's 502 message without the HTTP status", async () => {
    const message = "Asisten sedang tidak tersedia. Coba lagi sebentar lagi.";
    askAssistant.mockRejectedValueOnce(
      new ApiError(message, { kind: "http", status: 502, url: "/api/assistant" }),
    );
    const { user } = await openChat();

    await send(user, "apa itu cemas");

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/HTTP 502/)).not.toBeInTheDocument();
  });

  it("shows a fixed message for an unexpected error", async () => {
    askAssistant.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined"));
    const { user } = await openChat();

    await send(user, "apa itu cemas");

    expect(await screen.findByText("Asisten gagal menjawab. Coba lagi.")).toBeInTheDocument();
    expect(screen.queryByText(/Cannot read/)).not.toBeInTheDocument();
  });

  it("ignores a second submit while an answer is pending", async () => {
    askAssistant.mockReturnValue(new Promise(() => {}));
    const { user } = await openChat();

    await send(user, "apa itu cemas");
    await send(user, "lagi");

    expect(askAssistant).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Kirim" })).toHaveAttribute("aria-disabled", "true");
  });

  it("forgets the conversation when closed", async () => {
    askAssistant.mockResolvedValueOnce(reply);
    const { user } = await openChat();
    await send(user, "apa itu cemas");
    await screen.findByText(reply.answer);

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Tanya Harmoni" }));

    expect(screen.queryByText("apa itu cemas")).not.toBeInTheDocument();
    expect(screen.queryByText(reply.answer)).not.toBeInTheDocument();
  });

  it("clamps a long answer to 500 characters in the history", async () => {
    askAssistant.mockResolvedValue({ ...reply, answer: "a".repeat(800) });
    const { user } = await openChat();

    await send(user, "apa itu cemas");
    await screen.findByText("a".repeat(800));
    await send(user, "lalu?");

    const [, history] = askAssistant.mock.calls[1];
    expect(history[1]).toEqual({ role: "assistant", content: "a".repeat(500) });
  });

  it("shows the contacts for a crisis message sent while an answer is pending", async () => {
    askAssistant.mockReturnValue(new Promise(() => {}));
    const { user } = await openChat();

    await send(user, "apa itu cemas");
    await send(user, "aku ingin bunuh diri");

    expect(screen.getByText(CRISIS.message)).toBeInTheDocument();
    expect(screen.getByText("aku ingin bunuh diri")).toBeInTheDocument();
    expect(askAssistant).toHaveBeenCalledTimes(1);
  });

  it("drops an answer that arrives after the panel closes", async () => {
    let resolve: (value: unknown) => void = () => {};
    askAssistant.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const { user } = await openChat();
    await send(user, "apa itu cemas");

    await user.keyboard("{Escape}");
    await act(async () => resolve(reply));
    await user.click(screen.getByRole("button", { name: "Tanya Harmoni" }));

    expect(screen.queryByText(reply.answer)).not.toBeInTheDocument();
  });

  it("clears the chat when the user signs out", async () => {
    askAssistant.mockResolvedValueOnce(reply);
    const { user, view } = await openChat();
    await send(user, "apa itu cemas");
    await screen.findByText(reply.answer);

    auth.session = null;
    view.rerender(<AssistantWidget />);
    auth.session = { user: { id: "u2" } };
    view.rerender(<AssistantWidget />);

    expect(screen.queryByText("apa itu cemas")).not.toBeInTheDocument();
    expect(screen.queryByText(reply.answer)).not.toBeInTheDocument();
  });

  it("never hides the empty live region, so the first answer is announced", () => {
    // jsdom applies no stylesheet, so the CSS source is checked.
    const css = readFileSync("src/components/assistant/AssistantWidget.module.css", "utf8");

    expect(css).not.toMatch(/\.answer:empty/);
  });

  it("sends a crisis message while a visitor search is running", async () => {
    auth.session = null;
    searchResources.mockReturnValue(new Promise(() => {}));
    const user = await openAndAsk("cemas");
    const input = screen.getByLabelText("Apa yang sedang kamu rasakan?");

    await user.clear(input);
    await user.type(input, "aku ingin bunuh diri{Enter}");

    expect(screen.getByText(CRISIS.message)).toBeInTheDocument();
  });
});
