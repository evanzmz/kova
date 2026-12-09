import { NextResponse } from "next/server";
import { readCliBundleManifest, resolvePublicOrigin } from "@/server/domains/runtimes/cli-bundle";

export async function GET(request: Request): Promise<NextResponse> {
  const manifest = readCliBundleManifest();
  if (!manifest) {
    return NextResponse.json(
      { error: "CLI 安装包尚未构建，请在服务端先执行 pnpm run cli:build" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const origin = resolvePublicOrigin(request);
  return NextResponse.json(
    {
      ...manifest,
      bundleUrl: `${origin}/api/cli/bundle`,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Kova-Cli-Version": manifest.version,
        "X-Kova-Build-Hash": manifest.buildHash,
      },
    }
  );
}
