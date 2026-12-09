import { NextResponse } from "next/server";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import {
  type InternalFileScope,
  InternalToolError,
  listInternalStorageFiles,
  readInternalStorageFile,
  writeInternalStorageFile,
} from "@/server/domains/tools/service";
import { StoragePathEscapeError } from "@kova/storage";

const VALID_SCOPES = new Set<InternalFileScope>([
  "personal",
  "workspace",
  "room",
  "uploads",
  "artifacts",
]);

function resolveVerifiedRoomId(auth: {
  roomId?: string;
  scopeType?: string;
  scopeId?: string;
}): string | undefined {
  return auth.roomId?.trim() || (auth.scopeType === "room" ? auth.scopeId?.trim() : undefined);
}

function parseScope(raw: string | null | undefined): InternalFileScope {
  if (raw && VALID_SCOPES.has(raw as InternalFileScope)) {
    return raw as InternalFileScope;
  }
  return "workspace";
}

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, {
    connectorId: "workspace-files",
    permission: "file:read",
  });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const url = new URL(request.url);
    const scope = parseScope(url.searchParams.get("scope"));
    const relPath = url.searchParams.get("path") ?? "";
    const action = url.searchParams.get("action") === "read" ? "read" : "list";

    const roomId = resolveVerifiedRoomId(auth);

    if (action === "read") {
      if (!relPath.trim()) {
        return NextResponse.json({ error: "缺少 path 参数" }, { status: 400 });
      }
      const file = await readInternalStorageFile({
        workspaceId: auth.workspaceId,
        userId: auth.userId,
        roomId,
        scope,
        path: relPath,
      });
      return NextResponse.json(file);
    }

    const listing = await listInternalStorageFiles({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      roomId,
      scope,
      path: relPath,
    });
    return NextResponse.json(listing);
  } catch (error) {
    const status =
      error instanceof InternalToolError
        ? error.statusCode
        : error instanceof StoragePathEscapeError
          ? 400
          : 500;
    const message = error instanceof Error ? error.message : "访问租户存储文件失败";
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, {
    connectorId: "workspace-files",
    permission: "file:upload",
  });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const body = (await request.json()) as {
      scope?: string;
      path?: string;
      content?: string;
    };
    const scope = parseScope(body.scope);
    if (scope === "uploads") {
      return NextResponse.json(
        { error: "uploads 目录仅用于用户上传，请写入 workspace 或 artifacts" },
        { status: 400 }
      );
    }
    if (!body.path?.trim()) {
      return NextResponse.json({ error: "缺少 path 参数" }, { status: 400 });
    }
    if (typeof body.content !== "string") {
      return NextResponse.json({ error: "缺少文本 content 参数" }, { status: 400 });
    }

    const saved = await writeInternalStorageFile({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      roomId: resolveVerifiedRoomId(auth),
      scope,
      path: body.path,
      content: body.content,
    });
    return NextResponse.json(saved, { status: 201 });
  } catch (error) {
    const status =
      error instanceof InternalToolError
        ? error.statusCode
        : error instanceof StoragePathEscapeError
          ? 400
          : 500;
    const message = error instanceof Error ? error.message : "写入租户存储文件失败";
    return NextResponse.json({ error: message }, { status });
  }
}
