import { projectId, publicAnonKey } from "../utils/supabase/info";
export const apiBase = `https://${projectId}.supabase.co/functions/v1/make-server-0510dbc7`;
export async function apiRequest<Result>(path: string, options: RequestInit = {}, token?: string, timeoutMilliseconds = 25000): Promise<Result> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMilliseconds);
  try {
    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      signal: options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal,
      headers: { "Content-Type": "application/json", apikey: publicAnonKey, Authorization: `Bearer ${token ?? publicAnonKey}`, ...options.headers },
    });
    const text = await response.text();
    let body: Record<string, unknown> | null = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!response.ok) throw new Error((typeof body?.error === "string" && body.error) || `The backend is not available yet (${response.status})`);
    return body as Result;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw new Error("The service took too long to respond. Please retry.");
    throw error;
  } finally { window.clearTimeout(timeout); }
}
export async function signInAdmin(email: string, password: string): Promise<string> {
  const response = await fetch(`https://${projectId}.supabase.co/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: publicAnonKey },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let body: Record<string, unknown> | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    const message = (typeof body?.msg === "string" && body.msg) || (typeof body?.error_description === "string" && body.error_description) || `Sign-in failed (${response.status})`;
    throw new Error(message);
  }
  return String(body?.access_token ?? "");
}
export async function updateAdminPassword(accessToken: string, password: string): Promise<void> {
  const response = await fetch(`https://${projectId}.supabase.co/auth/v1/user`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", apikey: publicAnonKey, Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ password }),
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let body: Record<string, unknown> | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    const message = (typeof body?.msg === "string" && body.msg) || (typeof body?.error_description === "string" && body.error_description) || `Password update failed (${response.status})`;
    throw new Error(message);
  }
}
