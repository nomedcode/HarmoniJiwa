import { randomUUID } from "node:crypto";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set to run the integration tests.`);
  return value;
}

export const backendUrl = required("AMPLIFY_BACKEND_URL");
const publishableKey = required("AMPLIFY_BACKEND_PUBLISHABLE_KEY");
const runId = randomUUID().slice(0, 8);

export type Client = ReturnType<typeof createClient>;
export type TestUser = { client: Client; id: string; email: string; password: string };

const createdUserIds: string[] = [];

/** A visitor: publishable key only, runs as `anon`. */
export function anonClient(): Client {
  return createClient(backendUrl, publishableKey);
}

/** service_role (bypasses RLS): test setup and verification only, never app code. */
export function serviceClient(): Client {
  return createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() });
}

/** Signs up a fresh user; in Node each client keeps its own session. */
export async function newUser(tag: string): Promise<TestUser> {
  const client = anonClient();
  const email = `it-${tag}-${runId}@example.com`;
  const password = `It-${randomUUID()}`;
  const signUp = await client.auth.signUp.email({ email, password, name: `Test ${tag}` });
  if (signUp.error) throw new Error(`sign-up ${tag}: ${signUp.error.code} ${signUp.error.message}`);
  const { data } = await client.auth.getSession();
  const id = data?.session?.user.id;
  if (!id) throw new Error(`sign-up ${tag}: no session`);
  createdUserIds.push(id);
  return { client, id, email, password };
}

export async function signInAgain(user: TestUser): Promise<Client> {
  const client = anonClient();
  const result = await client.auth.signIn.email({ email: user.email, password: user.password });
  if (result.error) throw new Error(`sign-in: ${result.error.code}`);
  return client;
}

export async function makeStaff(user: TestUser): Promise<void> {
  const { error } = await serviceClient().from("staff_members").insert({ user_id: user.id, role: "karyawan" });
  if (error) throw new Error(`make staff: ${error.code} ${error.message}`);
}

/** Deletes every user this run created; owner foreign keys cascade their rows. */
export async function deleteCreatedUsers(): Promise<void> {
  const admin = createServerAdmin({ baseUrl: `${backendUrl}/auth` });
  for (const userId of createdUserIds.splice(0)) {
    const { error } = await admin.deleteUser({ userId });
    if (error) console.warn(`could not delete test user ${userId}: ${error.message}`);
  }
}

/** A clinic-time slot far in the future, unique to this run, `YYYY-MM-DD HH:mm`. */
const runDayOffset = Math.floor(Math.random() * 1500);
export function futureSlot(dayOffset: number, hour: number): string {
  const date = new Date(Date.UTC(2031, 0, 1) + (runDayOffset + dayOffset) * 86_400_000);
  return `${date.toISOString().slice(0, 10)} ${String(hour).padStart(2, "0")}:00`;
}

export function bookingArgs(schedule: string, employeeId: number) {
  return {
    p_full_name: "Pasien Fiktif",
    p_gender: "F",
    p_phone_number: "081200000000",
    p_service_type: "Konsultasi awal",
    p_schedule: schedule,
    p_employee_id: employeeId,
  };
}
