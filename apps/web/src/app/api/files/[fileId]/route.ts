import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  assertWorkspaceFileVisible,
  deleteWorkspaceFile,
  getWorkspaceFileById,
  readWorkspaceFileBinary,
  resolveWorkspaceFileDownloadUrl,
} from "@/server/domains/files/service";

function encodeContentDisposition(filename: string, inline: boolean): string {
  const type = inline ? "inline" : "attachment";
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "file";
  return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ fileId: string }> }
): Promise<Response> {
  try {
    const ctx = await requireAuthContext(request);
    const { fileId } = await context.params;
    const meta = await getWorkspaceFileById(fileId);
    if (!meta) {
      return NextResponse.json({ error: "文件不存在" }, { status: 404 });
    }
    requireWorkspacePermission(ctx, meta.workspaceId, "file:read");
    await assertWorkspaceFileVisible(meta, ctx.user.id);

    const { searchParams } = new URL(request.url);
    const forceDownload = searchParams.get("download") === "1";
    const wantPresign = searchParams.get("presign") === "1";

    if (wantPresign) {
      const result = await resolveWorkspaceFileDownloadUrl(fileId, {
        inline: !forceDownload,
      });
      return NextResponse.json({
        ok: true,
        url: result.url,
        mode: result.mode,
        expiresInSeconds: result.expiresInSeconds,
        file: result.file,
      });
    }

    const { file, data } = await readWorkspaceFileBinary(fileId);
    const body = new Uint8Array(data);

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": file.mimeType || "application/octet-stream",
        "Content-Length": String(data.byteLength),
        "Content-Disposition": encodeContentDisposition(file.filename, !forceDownload),
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return authErrorResponse(error, "读取文件失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ fileId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { fileId } = await context.params;
    const meta = await getWorkspaceFileById(fileId);
    if (!meta) {
      return NextResponse.json({ error: "文件不存在" }, { status: 404 });
    }
    await assertWorkspaceFileVisible(meta, ctx.user.id);
    requireWorkspaceResourcePermission(ctx, {
      workspaceId: meta.workspaceId,
      ownPermission: "file:delete_own",
      anyPermission: "file:delete_any",
      ownerUserId: meta.userId,
      forbiddenMessage: "仅文件上传者或工作区管理员可删除此文件",
    });

    const deleted = await deleteWorkspaceFile(fileId);
    return NextResponse.json({ ok: true, file: deleted });
  } catch (error) {
    return authErrorResponse(error, "删除文件失败");
  }
}
