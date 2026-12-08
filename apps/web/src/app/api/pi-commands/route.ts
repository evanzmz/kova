import { NextResponse } from "next/server";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { AuthError, authErrorResponse } from "@/server/domains/auth/session";
import {
  executePiSessionCommand,
  type PiCommandExecutionRequest,
} from "@/server/domains/commands/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as Partial<PiCommandExecutionRequest>;
    if (body.command !== "compact" && body.command !== "session") {
      return NextResponse.json({ error: "不支持的命令类型" }, { status: 400 });
    }
    if (
      body.scopeType !== "secretary" &&
      body.scopeType !== "room" &&
      body.scopeType !== "room_thread" &&
      body.scopeType !== "agent_chat" &&
      body.scopeType !== "task_session"
    ) {
      return NextResponse.json({ error: "无效的会话作用域 scopeType" }, { status: 400 });
    }
    if (!body.scopeId?.trim()) {
      return NextResponse.json({ error: "缺少 scopeId" }, { status: 400 });
    }

    const result = await executePiSessionCommand({
      command: body.command,
      scopeType: body.scopeType,
      scopeId: body.scopeId.trim(),
      workspaceId: body.workspaceId?.trim(),
      userId: ctx.user.id,
      customInstructions: body.customInstructions,
      modelOverride: body.modelOverride ?? null,
      thinkingLevel: body.thinkingLevel,
      enabledConnectorIds: body.enabledConnectorIds ?? null,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorResponse(error, "执行会话命令失败");
    }
    if (
      error instanceof Error &&
      (error.message.includes("运行中") || error.message.includes("不存在"))
    ) {
      const status = error.message.includes("运行中") ? 409 : 404;
      return NextResponse.json({ error: error.message }, { status });
    }
    return authErrorResponse(error, "执行会话命令失败");
  }
}
