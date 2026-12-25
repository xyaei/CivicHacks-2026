// Judge accounts. The session is an httpOnly cookie the browser sends by itself;
// nothing secret is kept in JavaScript or local storage.
import type { JudgeCasesPage, JudgeStats } from "./api";

const API_BASE = (import.meta as any).env?.VITE_API_URL || "/api";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const detail = data?.detail;
    const message = typeof detail === "string" ? detail : res.status === 422 ? "Check the fields and try again." : `Something went wrong (${res.status}).`;
    throw new ApiError(res.status, message);
  }
  return data as T;
}

export interface AuthConfig {
  email_domains: string[];
  state_domains?: Record<string, string[]>;
  min_password_length: number;
  requires_approval: boolean;
}
export interface Me {
  email: string;
  judge_name: string;
  state: string;
  backup_codes_left: number;
}
export type LoginNext = { next: "mfa_setup" | "mfa_verify"; pending: string };

export const auth = {
  config: () => call<AuthConfig>("/auth/config"),
  passwordCheck: (password: string, email: string, judge_name: string) =>
    call<{ ok: boolean; problems: string[] }>("/auth/password-check", { password, email, judge_name }),
  signup: (email: string, password: string, judge_name: string, state: string) =>
    call<{ status: string; message: string }>("/auth/signup", { email, password, judge_name, state }),
  verifyEmail: (token: string) => call<{ verified: boolean; needs_approval: boolean }>("/auth/verify-email", { token }),
  login: (email: string, password: string) => call<LoginNext>("/auth/login", { email, password }),
  mfaSetup: (pending: string) => call<{ otpauth_uri: string; secret: string }>("/auth/mfa/setup", { pending }),
  mfaConfirm: (pending: string, code: string) =>
    call<{ ok: boolean; backup_codes: string[]; judge_name: string }>("/auth/mfa/confirm", { pending, code }),
  mfaVerify: (pending: string, code: string) =>
    call<{ ok: boolean; judge_name: string; backup_codes_left: number }>("/auth/mfa/verify", { pending, code }),
  me: () => call<Me>("/auth/me"),
  logout: () => call<{ ok: boolean }>("/auth/logout", {}),
  myStats: (dateRange = "all") => call<JudgeStats & { state: string }>(`/judge/me/stats?date_range=${encodeURIComponent(dateRange)}`),
  myCases: (page = 1) => call<JudgeCasesPage>(`/judge/me/cases?page=${page}`),
};
