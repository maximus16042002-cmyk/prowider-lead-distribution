import { NextResponse } from "next/server";
import { z } from "zod";
import { hasTestSession } from "./test-session";

export const errorResponse = (status: number, error: string, extra: object = {}) =>
  NextResponse.json({ error, ...extra }, { status });

/** Runs a handler and turns unexpected errors into a plain 500 without leaking details. */
export async function handle(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    console.error(error);
    return errorResponse(500, "Something went wrong on our side. Please try again.");
  }
}

/** Reads and checks a JSON body. Returns either the data or the error response to send. */
export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<{ data: z.output<T>; response?: never } | { data?: never; response: Response }> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { response: errorResponse(400, "The request body must be JSON.") };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { data: parsed.data };
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) fields[issue.path.join(".")] ??= issue.message;
  return { response: errorResponse(400, "Please check the highlighted fields.", { fields }) };
}

/** Same as handle(), but only for someone signed in to the testing panel. */
export async function handleTest(work: () => Promise<Response>): Promise<Response> {
  return handle(async () => ((await hasTestSession()) ? work() : errorResponse(401, "Sign in to the testing panel first.")));
}
