import { backend } from "@/lib/backend";

export type ApiErrorKind = "network" | "http" | "configuration";

export type ApiErrorPayload = {
  message?: string;
  code?: string;
  [key: string]: unknown;
};

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly url: string;
  readonly payload: ApiErrorPayload | null;

  constructor(
    message: string,
    options: {
      kind: ApiErrorKind;
      status?: number;
      url: string;
      payload?: ApiErrorPayload | null;
    },
  ) {
    super(message);
    this.name = "ApiError";
    this.kind = options.kind;
    this.status = options.status ?? 0;
    this.url = options.url;
    this.payload = options.payload ?? null;
  }
}

/** Error codes raised by the database functions (migrations/*_booking_functions.sql). */
const functionErrors: Record<string, { status: number; message: string }> = {
  AUTH_REQUIRED: { status: 401, message: "Sesi login sudah berakhir. Silakan masuk lagi." },
  SLOT_TAKEN: { status: 409, message: "Jadwal tersebut sudah tidak tersedia." },
  RATE_LIMITED: { status: 429, message: "Terlalu banyak permintaan janji temu. Coba lagi nanti." },
  SCHEDULE_IN_PAST: { status: 422, message: "Jadwal yang dipilih sudah lewat. Pilih jam lain." },
  EMPLOYEE_NOT_FOUND: { status: 422, message: "Psikiater yang dipilih tidak tersedia." },
  INVALID_FULL_NAME: { status: 422, message: "Nama lengkap wajib diisi (maksimal 100 karakter)." },
  INVALID_GENDER: { status: 422, message: "Pilih jenis kelamin." },
  INVALID_PHONE_NUMBER: { status: 422, message: "Nomor WhatsApp wajib diisi (maksimal 13 karakter)." },
  INVALID_SERVICE_TYPE: { status: 422, message: "Pilih layanan konsultasi." },
  INVALID_SCHEDULE: { status: 422, message: "Format jadwal tidak valid." },
  INVALID_STATUS: { status: 422, message: "Status janji tidak valid." },
  INVALID_NOTES: { status: 422, message: "Catatan maksimal 1000 karakter." },
  STAFF_ONLY: { status: 403, message: "Akses ini khusus karyawan klinik." },
  NOT_FOUND: { status: 404, message: "Janji tidak ditemukan." },
};

type BackendError = { code?: string; message?: string; details?: string | null; hint?: string | null } | null;

/** Turns a Data API `{ error, status }` result into an ApiError with a readable message. */
export function toApiError(error: BackendError, status: number | undefined, url: string): ApiError {
  const code = error?.code ?? "";
  const known = functionErrors[error?.message ?? ""];
  if (known) return new ApiError(known.message, { kind: "http", status: known.status, url, payload: { code: error?.message } });

  const httpStatus = status ?? 0;
  if (!httpStatus) {
    return new ApiError("Gagal terhubung ke server. Periksa koneksi lalu coba lagi.", { kind: "network", url, payload: { code } });
  }
  if (httpStatus === 503) {
    return new ApiError(
      "Server sedang bersiap (database mungkin baru bangun dari jeda). Coba lagi dalam beberapa detik.",
      { kind: "http", status: httpStatus, url, payload: { code } },
    );
  }
  const message =
    code === "42501" || httpStatus === 401 || httpStatus === 403
      ? "Akses ke data ini ditolak."
      : httpStatus === 409
        ? "Data bentrok dengan data lain. Muat ulang lalu coba lagi."
        : httpStatus === 400 || httpStatus === 422
          ? "Data yang dikirim tidak valid."
          : `Server mengembalikan HTTP ${httpStatus}.`;
  return new ApiError(message, { kind: "http", status: httpStatus, url, payload: { code } });
}

type Result<T> = { data: T | null; error: BackendError; status?: number; count?: number | null };

function unwrap<T>(result: Result<T>, url: string): T {
  if (result.error) throw toApiError(result.error, result.status, url);
  return result.data as T;
}

export function formatApiError(error: unknown): string {
  if (error instanceof ApiError) {
    const suffix = error.status ? ` (HTTP ${error.status})` : "";
    return `${error.message}${suffix}`;
  }
  return error instanceof Error ? error.message : "Terjadi kesalahan yang tidak diketahui.";
}

export type AuthRole = "patient" | "karyawan" | "admin";

export type AppointmentPayload = {
  full_name: string;
  gender: "M" | "F";
  phone_number: string;
  service_type: string;
  /** `YYYY-MM-DD HH:mm`, clinic wall-clock time (Asia/Jakarta). */
  schedule: string;
  employee_id: number;
};

export type ApiAppointment = Record<string, unknown>;
export type PaginatedResponse<T> = { data: T[]; total: number; current_page: number; last_page: number };

export type ApiEmployee = {
  id: number;
  full_name: string;
  role: string;
};

export type AppointmentStatus =
  | "requested"
  | "confirmed"
  | "in_consultation"
  | "completed"
  | "cancelled"
  | "rejected";

const PATIENT_PAGE_SIZE = 20;
const STAFF_PAGE_SIZE = 50;

function paginate<T>(rows: T[] | null, count: number | null | undefined, page: number, size: number): PaginatedResponse<T> {
  const total = count ?? rows?.length ?? 0;
  return { data: rows ?? [], total, current_page: page, last_page: Math.max(1, Math.ceil(total / size)) };
}

/** Role of the signed-in user, read from their own staff_members row (RLS shows no other). */
export async function getRole(): Promise<AuthRole> {
  const result = await backend().from("staff_members").select("role").maybeSingle();
  const row = unwrap(result as Result<{ role: AuthRole } | null>, "staff_members");
  return row?.role === "admin" || row?.role === "karyawan" ? row.role : "patient";
}

export async function listEmployees(): Promise<{ data: ApiEmployee[] }> {
  const result = await backend()
    .from("employees")
    .select("id, full_name, role")
    .eq("is_active", true)
    .order("full_name");
  return { data: unwrap(result as Result<ApiEmployee[]>, "employees") ?? [] };
}

export async function createAppointment(payload: AppointmentPayload): Promise<{ message: string; data: ApiAppointment }> {
  const result = await backend().rpc("book_appointment", {
    p_full_name: payload.full_name,
    p_gender: payload.gender,
    p_phone_number: payload.phone_number,
    p_service_type: payload.service_type,
    p_schedule: payload.schedule,
    p_employee_id: payload.employee_id,
  });
  const data = unwrap(result as Result<ApiAppointment>, "rpc/book_appointment");
  return { message: "Janji temu berhasil dibuat", data };
}

export async function listAppointments(page = 1): Promise<PaginatedResponse<ApiAppointment>> {
  const from = (page - 1) * PATIENT_PAGE_SIZE;
  const result = await backend()
    .from("appointments")
    .select(
      "id, service_type, scheduled_at, ends_at, status, notes, created_at, employee:employees(id, full_name, role), patient:patients(id, full_name)",
      { count: "exact" },
    )
    .order("scheduled_at", { ascending: false })
    .range(from, from + PATIENT_PAGE_SIZE - 1);
  const rows = unwrap(result as Result<ApiAppointment[]>, "appointments");
  return paginate(rows, (result as Result<unknown>).count, page, PATIENT_PAGE_SIZE);
}

export async function listQueues(): Promise<{ data: ApiAppointment[] }> {
  const result = await backend()
    .from("patient_queues")
    .select(
      "id, status, created_at, appointment:appointments(id, scheduled_at, service_type, status, patient:patients(full_name), employee:employees(full_name))",
    )
    .in("status", ["waiting", "in_consultation"])
    .order("created_at", { ascending: false })
    .limit(STAFF_PAGE_SIZE);
  return { data: unwrap(result as Result<ApiAppointment[]>, "patient_queues") ?? [] };
}

export async function listStaffAppointments(page = 1): Promise<PaginatedResponse<ApiAppointment>> {
  const from = (page - 1) * STAFF_PAGE_SIZE;
  const result = await backend()
    .from("appointments")
    .select(
      "id, service_type, scheduled_at, ends_at, status, notes, created_at, employee:employees(id, full_name, role), patient:patients(id, full_name, gender, phone_number), queue:patient_queues(id, status)",
      { count: "exact" },
    )
    .order("scheduled_at", { ascending: false })
    .range(from, from + STAFF_PAGE_SIZE - 1);
  const rows = unwrap(result as Result<ApiAppointment[]>, "appointments");
  return paginate(rows, (result as Result<unknown>).count, page, STAFF_PAGE_SIZE);
}

export async function updateAppointmentStatus(
  appointmentId: number,
  payload: { status: AppointmentStatus; notes?: string },
): Promise<{ message: string; data: ApiAppointment }> {
  const result = await backend().rpc("staff_update_appointment", {
    p_id: appointmentId,
    p_status: payload.status,
    p_notes: payload.notes ?? null,
  });
  const data = unwrap(result as Result<ApiAppointment>, "rpc/staff_update_appointment");
  return { message: "Status appointment diperbarui", data };
}

export async function deleteAppointment(appointmentId: number): Promise<{ message: string }> {
  const result = await backend().from("appointments").delete().eq("id", appointmentId).select("id");
  const rows = unwrap(result as Result<{ id: number }[]>, "appointments");
  // RLS turns a forbidden or missing row into "0 rows deleted", not an error.
  if (!rows || rows.length === 0) {
    throw new ApiError("Janji tidak ditemukan atau akses ditolak.", { kind: "http", status: 404, url: "appointments" });
  }
  return { message: "Appointment dihapus" };
}
