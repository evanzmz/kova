import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { createPresignedWorkspaceUpload, WorkspaceFileError } from "@/server/domains/files/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      filename?: string;
      mimeType?: string;
      size?: number;
    };

    const workspaceId = body.workspaceId?.trim() ?? "";
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const plan = await createPresignedWorkspaceUpload({
      workspaceId,
      userId: user.id,
      filename: body.filename ?? "",
      mimeType: body.mimeType,
      size: typeof body.size === "number" ? body.size : undefined,
    });

    return NextResponse.json({ ok: true, plan });
  } catch (error) {
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "生成预签名上传地址失败");
  }
}
