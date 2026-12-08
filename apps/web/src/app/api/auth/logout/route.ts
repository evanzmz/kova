import { NextResponse } from "next/server";
import { logoutCurrentUser } from "@/server/domains/auth/service";

export async function POST(): Promise<NextResponse> {
  await logoutCurrentUser();
  return NextResponse.json({ ok: true });
}
