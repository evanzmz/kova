import { NextResponse } from "next/server";
import {
  renderWindowsInstallScript,
  resolvePublicOrigin,
} from "@/server/domains/runtimes/cli-bundle";

export async function GET(request: Request): Promise<NextResponse> {
  const origin = resolvePublicOrigin(request);
  const script = renderWindowsInstallScript(origin);
  return new NextResponse(script, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
