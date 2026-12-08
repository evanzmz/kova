import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import {
  deleteWorkspaceFile,
  getWorkspaceFileById,
  readWorkspaceFileBinary,
  resolveWorkspaceFileDownloadUrl,
  WorkspaceFileError,
} from "@/server/domains/files/service";
import { getRoomRecord } from "@/server/domains/rooms/repo";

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
    const user = await requireAuthUser();
    const { fileId } = await context.params;
    const meta = await getWorkspaceFileById(fileId);
    if (!meta) {
      return NextResponse.json({ error: "文件不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, meta.workspaceId);
    if (meta.roomId) {
      const room = await getRoomRecord(meta.roomId);
      if (room) {
        requireRoomMember(room, user.id);
      }
    }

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
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "读取文件失败");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ fileId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { fileId } = await context.params;
    const meta = await getWorkspaceFileById(fileId);
    if (!meta) {
      return NextResponse.json({ error: "文件不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, meta.workspaceId);
    if (meta.roomId) {
      const room = await getRoomRecord(meta.roomId);
      if (room) {
        requireRoomMember(room, user.id);
      }
    }

    const deleted = await deleteWorkspaceFile(fileId);
    return NextResponse.json({ ok: true, file: deleted });
  } catch (error) {
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "删除文件失败");
  }
}
