import { NextResponse } from "next/server";
import { hasAnyRegisteredUser } from "@/server/domains/auth/service";
import { getCurrentAuthUser } from "@/server/domains/auth/session";

export async function GET(): Promise<NextResponse> {
  const [user, hasRegistered] = await Promise.all([getCurrentAuthUser(), hasAnyRegisteredUser()]);
  return NextResponse.json(
    { user, hasAnyRegisteredUser: hasRegistered },
    { headers: { "Cache-Control": "no-store" } }
  );
}
