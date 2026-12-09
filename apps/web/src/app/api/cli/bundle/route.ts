import { NextResponse } from "next/server";
import { readCliBundleArchive } from "@/server/domains/runtimes/cli-bundle";

export async function GET(request: Request): Promise<NextResponse> {
  // Read request.url so Next.js 16 cacheComponents treats this route as dynamic
  void request.url;
  const loaded = readCliBundleArchive();
  if (!loaded) {
    return NextResponse.json(
      { error: "CLI 安装包尚未构建，请在服务端先执行 pnpm run cli:build" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return new NextResponse(new Uint8Array(loaded.archive), {
    status: 200,
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": 'attachment; filename="kova-runtime.tar.gz"',
      "Content-Length": String(loaded.archive.byteLength),
      "Cache-Control": "no-store",
      "X-Kova-Cli-Version": loaded.manifest.version,
      "X-Kova-Build-Hash": loaded.manifest.buildHash,
      "X-Kova-Sha256": loaded.manifest.sha256,
    },
  });
}
