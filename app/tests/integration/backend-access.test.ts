import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  anonClient,
  bookingArgs,
  deleteCreatedUsers,
  futureSlot,
  makeStaff,
  newUser,
  serviceClient,
  signInAgain,
  type TestUser,
} from "./helpers";

// These tests exercise the real Data API and Postgres policies. A denied read
// or write usually comes back as zero rows, not an error, so every denial is
// confirmed against the database with a service_role read.

let patientA: TestUser;
let patientB: TestUser;
let staff: TestUser;
let employeeId: number;

beforeAll(async () => {
  [patientA, patientB, staff] = await Promise.all([newUser("a"), newUser("b"), newUser("staff")]);
  await makeStaff(staff);
  const { data, error } = await patientA.client.from("employees").select("id").eq("is_active", true).limit(1).single();
  if (error || !data) throw new Error(`no active employee: ${error?.message}`);
  employeeId = (data as { id: number }).id;
});

afterAll(async () => {
  await deleteCreatedUsers();
});

describe("private journal (owner-only RLS)", () => {
  let entryA: number;

  it("patient A can create, read, edit and delete their own entry", async () => {
    const created = await patientA.client
      .from("journal_entries").insert({ title: "Hari ini", body: "Catatan fiktif A" }).select().single();
    expect(created.error).toBeNull();
    const row = created.data as { id: number; owner_id: string };
    expect(row.owner_id).toBe(patientA.id);
    entryA = row.id;

    const read = await patientA.client.from("journal_entries").select("id, title").eq("id", entryA);
    expect(read.data).toHaveLength(1);

    const edited = await patientA.client
      .from("journal_entries").update({ title: "Hari ini (edit)" }).eq("id", entryA).select("title");
    expect(edited.data).toEqual([{ title: "Hari ini (edit)" }]);

    const temp = await patientA.client
      .from("journal_entries").insert({ title: "Sementara", body: "Akan dihapus" }).select("id").single();
    const deleted = await patientA.client
      .from("journal_entries").delete().eq("id", (temp.data as { id: number }).id).select("id");
    expect(deleted.data).toHaveLength(1);
  });

  it("patient B manages only their own entries", async () => {
    const created = await patientB.client
      .from("journal_entries").insert({ title: "Milik B", body: "Catatan fiktif B" }).select("id, owner_id").single();
    expect(created.error).toBeNull();
    expect((created.data as { owner_id: string }).owner_id).toBe(patientB.id);

    const list = await patientB.client.from("journal_entries").select("owner_id");
    expect(list.data?.every((row) => (row as { owner_id: string }).owner_id === patientB.id)).toBe(true);
  });

  it("patient B cannot read A's entry by guessing its id", async () => {
    const read = await patientB.client.from("journal_entries").select("*").eq("id", entryA);
    expect(read.error).toBeNull();
    expect(read.data).toEqual([]);
  });

  it("patient B cannot modify or delete A's entry", async () => {
    const update = await patientB.client
      .from("journal_entries").update({ title: "diretas" }).eq("id", entryA).select("id");
    expect(update.data ?? []).toEqual([]);

    const removal = await patientB.client.from("journal_entries").delete().eq("id", entryA).select("id");
    expect(removal.data ?? []).toEqual([]);

    const truth = await serviceClient().from("journal_entries").select("title").eq("id", entryA).single();
    expect((truth.data as { title: string }).title).toBe("Hari ini (edit)");
  });

  it("patient B cannot create an entry owned by A", async () => {
    const forged = await patientB.client
      .from("journal_entries").insert({ title: "palsu", body: "palsu", owner_id: patientA.id }).select();
    expect(forged.error).not.toBeNull();

    const truth = await serviceClient().from("journal_entries").select("id").eq("owner_id", patientA.id).eq("title", "palsu");
    expect(truth.data).toEqual([]);
  });

  it("patient B cannot hand their entry to A", async () => {
    const own = await patientB.client.from("journal_entries").select("id").limit(1).single();
    const moved = await patientB.client
      .from("journal_entries").update({ owner_id: patientA.id }).eq("id", (own.data as { id: number }).id).select();
    expect(moved.error).not.toBeNull();

    const truth = await serviceClient().from("journal_entries").select("owner_id").eq("id", (own.data as { id: number }).id).single();
    expect((truth.data as { owner_id: string }).owner_id).toBe(patientB.id);
  });

  it("a visitor cannot read any journal", async () => {
    const read = await anonClient().from("journal_entries").select("id");
    expect(read.data ?? []).toEqual([]);
  });

  it("staff cannot read patients' journals", async () => {
    const read = await staff.client.from("journal_entries").select("id");
    expect(read.data ?? []).toEqual([]);
  });

  it("rejects an empty title", async () => {
    const created = await patientA.client.from("journal_entries").insert({ title: "  ", body: "isi" }).select();
    expect(created.error).not.toBeNull();
  });
});

describe("appointments", () => {
  let appointmentId: number;
  const slot = futureSlot(0, 9);

  it("patient A books a future slot; it starts as requested with a waiting queue row", async () => {
    const booked = await patientA.client.rpc("book_appointment", bookingArgs(slot, employeeId));
    expect(booked.error).toBeNull();
    const row = booked.data as { id: number; status: string; owner_id: string; scheduled_at: string };
    expect(row.status).toBe("requested");
    expect(row.owner_id).toBe(patientA.id);
    // Clinic wall-clock 09:00 WIB is 02:00 UTC.
    expect(new Date(row.scheduled_at).toISOString().slice(11, 16)).toBe("02:00");
    appointmentId = row.id;

    const queue = await serviceClient().from("patient_queues").select("status").eq("appointment_id", appointmentId).single();
    expect((queue.data as { status: string }).status).toBe("waiting");
  });

  it("the booking persists across sign-out and sign-in", async () => {
    await patientA.client.auth.signOut();
    patientA.client = await signInAgain(patientA);
    const mine = await patientA.client.from("appointments").select("id").eq("id", appointmentId);
    expect(mine.data).toHaveLength(1);
  });

  it("patient B cannot see A's appointment or patient row", async () => {
    const appointments = await patientB.client.from("appointments").select("id").eq("id", appointmentId);
    expect(appointments.data).toEqual([]);
    const patients = await patientB.client.from("patients").select("id").eq("owner_id", patientA.id);
    expect(patients.data).toEqual([]);
  });

  it("refuses a slot that overlaps an active booking", async () => {
    const clash = await patientB.client.rpc("book_appointment", bookingArgs(slot, employeeId));
    expect(clash.error?.message).toBe("SLOT_TAKEN");
  });

  it("refuses a slot in the past", async () => {
    const past = await patientB.client.rpc("book_appointment", bookingArgs("2020-01-01 09:00", employeeId));
    expect(past.error?.message).toBe("SCHEDULE_IN_PAST");
  });

  it("refuses invalid input", async () => {
    const bad = await patientB.client.rpc("book_appointment", { ...bookingArgs(futureSlot(1, 9), employeeId), p_gender: "X" });
    expect(bad.error?.message).toBe("INVALID_GENDER");
    const badDate = await patientB.client.rpc("book_appointment", bookingArgs("besok jam 9", employeeId));
    expect(badDate.error?.message).toBe("INVALID_SCHEDULE");
  });

  it("only one of two concurrent bookings for the same slot succeeds", async () => {
    const contested = futureSlot(2, 10);
    const results = await Promise.all([
      patientA.client.rpc("book_appointment", bookingArgs(contested, employeeId)),
      patientB.client.rpc("book_appointment", bookingArgs(contested, employeeId)),
    ]);
    expect(results.filter((result) => !result.error)).toHaveLength(1);
    expect(results.filter((result) => result.error?.message === "SLOT_TAKEN")).toHaveLength(1);
  });

  it("patients cannot write appointments or queues directly", async () => {
    const direct = await patientB.client.from("appointments").insert({
      owner_id: patientB.id, patient_id: 1, employee_id: employeeId, service_type: "x",
      scheduled_at: "2035-01-01T02:00:00Z", ends_at: "2035-01-01T03:00:00Z", status: "confirmed",
    }).select();
    expect(direct.error).not.toBeNull();

    const promote = await patientA.client.from("appointments").update({ status: "confirmed" }).eq("id", appointmentId).select();
    expect(promote.data ?? []).toEqual([]);

    const queue = await patientA.client.from("patient_queues").select("id");
    expect(queue.data ?? []).toEqual([]);
  });

  it("patients cannot use staff operations or promote themselves", async () => {
    const update = await patientA.client.rpc("staff_update_appointment", { p_id: appointmentId, p_status: "confirmed" });
    expect(update.error?.message).toBe("STAFF_ONLY");

    const removal = await patientB.client.from("appointments").delete().eq("id", appointmentId).select("id");
    expect(removal.data ?? []).toEqual([]);

    const promote = await patientA.client.from("staff_members").insert({ user_id: patientA.id, role: "admin" }).select();
    expect(promote.error).not.toBeNull();

    const truth = await serviceClient().from("appointments").select("status").eq("id", appointmentId).single();
    expect((truth.data as { status: string }).status).toBe("requested");
  });

  it("a visitor cannot read appointments or call booking", async () => {
    const read = await anonClient().from("appointments").select("id");
    expect(read.data ?? []).toEqual([]);
    const book = await anonClient().rpc("book_appointment", bookingArgs(futureSlot(3, 9), employeeId));
    expect(book.error).not.toBeNull();
  });

  it("staff see the booking, change its status (queue mirrors it) and delete it", async () => {
    const list = await staff.client
      .from("appointments").select("id, patient:patients(full_name), queue:patient_queues(status)").eq("id", appointmentId);
    expect(list.data).toHaveLength(1);

    const confirmed = await staff.client.rpc("staff_update_appointment", { p_id: appointmentId, p_status: "in_consultation" });
    expect(confirmed.error).toBeNull();
    const queue = await staff.client.from("patient_queues").select("status").eq("appointment_id", appointmentId).single();
    expect((queue.data as { status: string }).status).toBe("in_consultation");

    const removed = await staff.client.from("appointments").delete().eq("id", appointmentId).select("id");
    expect(removed.data).toHaveLength(1);
  });

  it("limits a patient to 10 bookings per hour", async () => {
    const heavy = await newUser("rate");
    for (let i = 0; i < 10; i += 1) {
      const ok = await heavy.client.rpc("book_appointment", bookingArgs(futureSlot(10 + i, 13), employeeId));
      expect(ok.error).toBeNull();
    }
    const blocked = await heavy.client.rpc("book_appointment", bookingArgs(futureSlot(30, 13), employeeId));
    expect(blocked.error?.message).toBe("RATE_LIMITED");
  });
});
