import { NextResponse } from "next/server";
import type { UpdateUserProfileInput } from "@kova/protocol";
import { hasAnyRegisteredUser, updateUserProfile } from "@/server/domains/auth/service";
import {
  authErrorResponse,
  getCurrentAuthUser,
  requireAuthUser,
} from "@/server/domains/auth/session";

export async function GET(request: Request): Promise<NextResponse> {
  const [user, hasRegistered] = await Promise.all([
    getCurrentAuthUser(request),
    hasAnyRegisteredUser(),
  ]);
  return NextResponse.json(
    { user, hasAnyRegisteredUser: hasRegistered },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    const current = await requireAuthUser(request);
    const body = (await request.json().catch(() => ({}))) as UpdateUserProfileInput;
    const updated = await updateUserProfile(current.id, {
      name: typeof body.name === "string" ? body.name : undefined,
      avatar: body.avatar === null || typeof body.avatar === "string" ? body.avatar : undefined,
      avatarTone: body.avatarTone,
    });
    return NextResponse.json({ user: updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "更新个人资料失败");
  }
}
