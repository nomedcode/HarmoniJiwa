import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { method: string; args: unknown[] };

/** A thenable query builder that records every chained call and resolves to `result`. */
function fakeQuery(result: unknown) {
  const calls: Call[] = [];
  const builder: object = new Proxy({}, {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
          Promise.resolve(result).then(resolve, reject);
      }
      return (...args: unknown[]) => {
        calls.push({ method: String(prop), args });
        return builder;
      };
    },
  });
  return { builder, calls };
}

const from = vi.fn();
vi.mock("@/lib/backend", () => ({ backend: () => ({ from }) }));

import { createJournal, deleteJournal, getJournal, listJournal, updateJournal } from "@/lib/api";

function respond(result: unknown) {
  const query = fakeQuery(result);
  from.mockReturnValueOnce(query.builder);
  return query.calls;
}

const entry = { id: 3, title: "Hari ini", body: "Isi", created_at: "2026-12-05T02:00:00+00:00", updated_at: "2026-12-05T02:00:00+00:00" };

describe("journal wrappers", () => {
  beforeEach(() => {
    from.mockReset();
  });

  it("lists entries newest first without the body or owner", async () => {
    const calls = respond({ data: [entry], error: null, status: 200, count: 21 });

    const result = await listJournal(2);

    expect(from).toHaveBeenCalledWith("journal_entries");
    expect(calls).toEqual([
      { method: "select", args: ["id, title, created_at, updated_at", { count: "exact" }] },
      { method: "order", args: ["created_at", { ascending: false }] },
      { method: "range", args: [20, 39] },
    ]);
    expect(result).toEqual({ data: [entry], total: 21, current_page: 2, last_page: 2 });
  });

  it("creates an entry with only the trimmed title and body", async () => {
    const calls = respond({ data: entry, error: null, status: 201 });

    await expect(createJournal({ title: "  Hari ini ", body: " Isi \n" })).resolves.toEqual(entry);

    expect(calls[0]).toEqual({ method: "insert", args: [{ title: "Hari ini", body: "Isi" }] });
  });

  it("accepts the longest title and body the table allows, counted in characters", async () => {
    respond({ data: entry, error: null, status: 201 });
    respond({ data: entry, error: null, status: 201 });

    await expect(createJournal({ title: "x".repeat(120), body: "x".repeat(10000) })).resolves.toEqual(entry);
    // Postgres length() counts code points; an emoji is 2 UTF-16 units but 1 character.
    await expect(createJournal({ title: "🙂".repeat(120), body: "🙂".repeat(10000) })).resolves.toEqual(entry);
  });

  it.each([
    [{ title: "   ", body: "Isi" }, "Judul wajib diisi (maksimal 120 karakter)."],
    [{ title: "🙂".repeat(121), body: "Isi" }, "Judul wajib diisi (maksimal 120 karakter)."],
    [{ title: "x".repeat(121), body: "Isi" }, "Judul wajib diisi (maksimal 120 karakter)."],
    [{ title: "Judul", body: "" }, "Isi catatan wajib diisi (maksimal 10.000 karakter)."],
    [{ title: "Judul", body: "x".repeat(10001) }, "Isi catatan wajib diisi (maksimal 10.000 karakter)."],
  ])("rejects invalid input without calling the backend (%#)", async (input, message) => {
    await expect(createJournal(input)).rejects.toMatchObject({ name: "ApiError", kind: "validation", message });
    await expect(updateJournal(1, input)).rejects.toMatchObject({ kind: "validation", message });
    expect(from).not.toHaveBeenCalled();
  });

  it("reads one entry by id", async () => {
    const calls = respond({ data: entry, error: null, status: 200 });

    await expect(getJournal(3)).resolves.toEqual(entry);

    expect(calls).toEqual([
      { method: "select", args: ["id, title, body, created_at, updated_at"] },
      { method: "eq", args: ["id", 3] },
      { method: "maybeSingle", args: [] },
    ]);
  });

  it("reports a hidden or missing entry as not found", async () => {
    respond({ data: null, error: null, status: 200 });
    respond({ data: [], error: null, status: 200 });
    respond({ data: [], error: null, status: 200 });

    const notFound = { kind: "http", status: 404, message: "Catatan tidak ditemukan." };
    await expect(getJournal(3)).rejects.toMatchObject(notFound);
    await expect(updateJournal(3, { title: "a", body: "b" })).rejects.toMatchObject(notFound);
    await expect(deleteJournal(3)).rejects.toMatchObject(notFound);
  });

  it("treats an invalid id as not found without calling the backend", async () => {
    for (const id of [0, -1, 1.5, Number.NaN]) {
      await expect(getJournal(id)).rejects.toMatchObject({ status: 404 });
      await expect(updateJournal(id, { title: "a", body: "b" })).rejects.toMatchObject({ status: 404 });
      await expect(deleteJournal(id)).rejects.toMatchObject({ status: 404 });
    }
    expect(from).not.toHaveBeenCalled();
  });

  it("falls back to the first page for an invalid page number", async () => {
    const calls = respond({ data: [], error: null, status: 200, count: 0 });
    await listJournal(0);
    expect(calls).toContainEqual({ method: "range", args: [0, 19] });
  });

  it("updates and deletes only the addressed entry", async () => {
    const updateCalls = respond({ data: [entry], error: null, status: 200 });
    const deleteCalls = respond({ data: [{ id: 3 }], error: null, status: 200 });

    await expect(updateJournal(3, { title: "Baru", body: "Isi baru" })).resolves.toEqual(entry);
    await expect(deleteJournal(3)).resolves.toBeUndefined();

    expect(updateCalls).toEqual([
      { method: "update", args: [{ title: "Baru", body: "Isi baru" }] },
      { method: "eq", args: ["id", 3] },
      { method: "select", args: ["id, title, body, created_at, updated_at"] },
    ]);
    expect(deleteCalls.slice(0, 2)).toEqual([
      { method: "delete", args: [] },
      { method: "eq", args: ["id", 3] },
    ]);
  });

  it("maps a backend denial through toApiError", async () => {
    respond({ data: null, error: { code: "42501", message: "permission denied" }, status: 401 });

    await expect(listJournal()).rejects.toMatchObject({ status: 401, message: "Akses ke data ini ditolak." });
  });
});
