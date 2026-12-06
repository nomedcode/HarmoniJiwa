import { describe, expect, it } from "vitest";
import { ApiError, formatApiError, toApiError } from "@/lib/api";

describe("formatApiError", () => {
  it("appends the HTTP status when present", () => {
    const error = new ApiError("Data tidak valid.", { kind: "http", status: 422, url: "/x" });
    expect(formatApiError(error)).toBe("Data tidak valid. (HTTP 422)");
  });

  it("keeps plain messages for configuration errors without status", () => {
    const error = new ApiError("Belum dikonfigurasi.", { kind: "configuration", url: "/x" });
    expect(formatApiError(error)).toBe("Belum dikonfigurasi.");
  });

  it("falls back to the Error message for unknown errors", () => {
    expect(formatApiError(new Error("boom"))).toBe("boom");
    expect(formatApiError("teks")).toBe("Terjadi kesalahan yang tidak diketahui.");
  });
});

describe("toApiError", () => {
  it("maps a database function code to its message and status", () => {
    const error = toApiError({ code: "P0001", message: "SLOT_TAKEN" }, 400, "rpc/book_appointment");
    expect(error).toMatchObject({
      name: "ApiError",
      kind: "http",
      status: 409,
      message: "Jadwal tersebut sudah tidak tersedia.",
      payload: { code: "SLOT_TAKEN" },
    });
  });

  it("reports a network error when there is no HTTP status", () => {
    expect(toApiError({ message: "Failed to fetch" }, undefined, "employees")).toMatchObject({ kind: "network", status: 0 });
  });

  it("explains a 503 as the database waking up", () => {
    expect(toApiError({ message: "unavailable" }, 503, "employees").message).toMatch(/baru bangun dari jeda/);
  });

  it("treats an RLS denial as access denied", () => {
    expect(toApiError({ code: "42501", message: "permission denied" }, 403, "journal_entries").message)
      .toBe("Akses ke data ini ditolak.");
  });

  it.each([
    [401, "Akses ke data ini ditolak."],
    [403, "Akses ke data ini ditolak."],
    [409, "Data bentrok dengan data lain. Muat ulang lalu coba lagi."],
  ])("maps HTTP %i without a known code to a readable message", (status, message) => {
    expect(toApiError({ code: "", message: "x" }, status, "appointments")).toMatchObject({ kind: "http", status, message });
  });

  it("treats a 422 as invalid data", () => {
    expect(toApiError({ code: "22P02", message: "bad input" }, 422, "appointments").message)
      .toBe("Data yang dikirim tidak valid.");
  });

  it("falls back to the HTTP status for anything else", () => {
    expect(toApiError({ code: "XX000", message: "boom" }, 500, "appointments").message)
      .toBe("Server mengembalikan HTTP 500.");
  });
});
