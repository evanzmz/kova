import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "katex/dist/katex.min.css";
import "streamdown/styles.css";
import "./globals.css";
import { cn } from "@/lib/utils";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
});

const interHeading = Inter({
  subsets: ["latin"],
  variable: "--font-heading",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "kova — 多人多 Agent 协作工作台",
  description: "基于 Pi Coding SDK 的群聊与任务看板协作工作台（本地单机版）",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-CN"
      className={cn(
        "h-full font-sans antialiased",
        inter.variable,
        interHeading.variable,
        geistMono.variable
      )}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
