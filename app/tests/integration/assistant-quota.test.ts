import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonClient, deleteCreatedUsers, newUser, serviceClient, type TestUser } from "./helpers";

// consume_assistant_quota() guards /api/assistant before it calls Amazon Bedrock.
// assistant_requests holds only who and when; nobody but the function reads it.

let heavy: TestUser;
let other: TestUser;
let crowd: TestUser;

beforeAll(async () => {
  [heavy, other, crowd] = await Promise.all([newUser("quota"), newUser("quota-other"), newUser("quota-crowd")]);
});

afterAll(async () => {
  await deleteCreatedUsers();
});

describe("consume_assistant_quota", () => {
  it("allows 20 requests per user per hour, then refuses with RATE_LIMITED", async () => {
    for (let i = 0; i < 20; i += 1) {
      const ok = await heavy.client.rpc("consume_assistant_quota");
      expect(ok.error).toBeNull();
      expect(ok.data).toBe(19 - i);
    }
    const blocked = await heavy.client.rpc("consume_assistant_quota");
    expect(blocked.error?.message).toBe("RATE_LIMITED");
  });

  it("counts each user separately", async () => {
    const ok = await other.client.rpc("consume_assistant_quota");
    expect(ok.error).toBeNull();
    expect(ok.data).toBe(19);
  });

  it("is refused to visitors", async () => {
    const { error } = await anonClient().rpc("consume_assistant_quota");
    expect(error).not.toBeNull();
  });

  it("hides assistant_requests from users and stores no message content", async () => {
    const read = await heavy.client.from("assistant_requests").select("*");
    expect(read.data ?? []).toEqual([]);
    const write = await heavy.client.from("assistant_requests").insert({ user_id: heavy.id });
    expect(write.error).not.toBeNull();

    const { data, error } = await serviceClient().from("assistant_requests").select("*").eq("user_id", heavy.id).limit(1);
    expect(error).toBeNull();
    expect(Object.keys((data as object[])[0]).sort()).toEqual(["created_at", "id", "user_id"]);
  });

  it("refuses everyone once all users together reach 300 requests in an hour", async () => {
    const service = serviceClient();
    const seeded = await service.from("assistant_requests").insert(Array.from({ length: 300 }, () => ({ user_id: crowd.id })));
    expect(seeded.error).toBeNull();
    try {
      const blocked = await other.client.rpc("consume_assistant_quota");
      expect(blocked.error?.message).toBe("RATE_LIMITED");
    } finally {
      await service.from("assistant_requests").delete().eq("user_id", crowd.id);
    }
    const ok = await other.client.rpc("consume_assistant_quota");
    expect(ok.error).toBeNull();
  });

  it("prunes every user's rows older than a day", async () => {
    const service = serviceClient();
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const seeded = await service.from("assistant_requests").insert({ user_id: crowd.id, created_at: old });
    expect(seeded.error).toBeNull();
    const ok = await other.client.rpc("consume_assistant_quota");
    expect(ok.error).toBeNull();
    const { data, error } = await service.from("assistant_requests").select("id").eq("user_id", crowd.id);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });
});
