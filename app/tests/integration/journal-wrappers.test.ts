import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { anonClient, deleteCreatedUsers, newUser, serviceClient, type Client, type TestUser } from "./helpers";

// Runs the real app wrappers in src/lib/api.ts against the Data API, switching
// the browser client for each test user.
const current = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock("@/lib/backend", () => ({ backend: () => current.client }));

import { createJournal, deleteJournal, getJournal, listJournal, updateJournal } from "@/lib/api";

function as(client: Client) {
  current.client = client;
}

let patientA: TestUser;
let patientB: TestUser;

beforeAll(async () => {
  [patientA, patientB] = await Promise.all([newUser("ja"), newUser("jb")]);
});

afterAll(async () => {
  await deleteCreatedUsers();
});

describe("journal wrappers against the Data API", () => {
  it("lets the owner create, list, read, edit and delete an entry", async () => {
    as(patientA.client);
    const created = await createJournal({ title: "  Pagi ini ", body: "Catatan fiktif" });
    expect(created).toMatchObject({ title: "Pagi ini", body: "Catatan fiktif" });
    expect(created).not.toHaveProperty("owner_id");

    const list = await listJournal();
    const listed = list.data.find((entry) => entry.id === created.id);
    expect(listed).toMatchObject({ title: "Pagi ini" });
    expect(listed).not.toHaveProperty("body");

    await expect(getJournal(created.id)).resolves.toMatchObject({ body: "Catatan fiktif" });
    await expect(updateJournal(created.id, { title: "Sore", body: "Diubah" })).resolves.toMatchObject({ title: "Sore", body: "Diubah" });

    await deleteJournal(created.id);
    await expect(getJournal(created.id)).rejects.toMatchObject({ status: 404 });
  });

  it("hides another patient's entry as not found and leaves it untouched", async () => {
    as(patientA.client);
    const entry = await createJournal({ title: "Rahasia A", body: "Hanya untuk A" });

    as(patientB.client);
    await expect(getJournal(entry.id)).rejects.toMatchObject({ status: 404, message: "Catatan tidak ditemukan." });
    await expect(updateJournal(entry.id, { title: "Diambil B", body: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(deleteJournal(entry.id)).rejects.toMatchObject({ status: 404 });
    expect((await listJournal()).data.map((row) => row.id)).not.toContain(entry.id);

    const { data } = await serviceClient().from("journal_entries").select("title, body").eq("id", entry.id).single();
    expect(data).toEqual({ title: "Rahasia A", body: "Hanya untuk A" });
  });

  it("refuses visitors who are not signed in", async () => {
    as(anonClient());
    await expect(listJournal()).rejects.toMatchObject({ status: 401, message: "Akses ke data ini ditolak." });
  });
});
