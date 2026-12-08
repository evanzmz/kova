"use client";

import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  Loader2Icon,
  LogOutIcon,
  SparklesIcon,
  UsersIcon,
} from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { type ReactElement, Suspense, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";
import { AuthScreen } from "@/features/auth/auth-screen";
import type { AuthUser, InvitePreviewInfo } from "@kova/protocol";

interface InvitePageState {
  loaded: boolean;
  user: AuthUser | null;
  hasAnyRegisteredUser: boolean;
  invite: InvitePreviewInfo | null;
  error: string | null;
}

function InviteAcceptContent(): ReactElement {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = typeof params.code === "string" ? params.code : "";

  const [state, setState] = useState<InvitePageState>({
    loaded: false,
    user: null,
    hasAnyRegisteredUser: true,
    invite: null,
    error: null,
  });
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [joinedWorkspaceName, setJoinedWorkspaceName] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    let cancelled = false;

    void Promise.all([
      fetch(`/api/invites/${encodeURIComponent(code)}`, { cache: "no-store" }).then(
        async (res) => ({
          ok: res.ok,
          data: (await res.json().catch(() => ({}))) as {
            invite?: InvitePreviewInfo;
            error?: string;
          },
        })
      ),
      fetch("/api/auth/me", { cache: "no-store" }).then(
        async (res) =>
          (await res.json().catch(() => ({}))) as {
            user?: AuthUser | null;
            hasAnyRegisteredUser?: boolean;
          }
      ),
    ])
      .then(([inviteRes, meRes]) => {
        if (cancelled) return;
        setState({
          loaded: true,
          user: meRes.user ?? null,
          hasAnyRegisteredUser: meRes.hasAnyRegisteredUser ?? true,
          invite: inviteRes.ok ? (inviteRes.data.invite ?? null) : null,
          error: inviteRes.ok ? null : (inviteRes.data.error ?? "邀请链接无效或已过期"),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            loaded: true,
            user: null,
            hasAnyRegisteredUser: true,
            invite: null,
            error: "加载邀请信息失败，请稍后重试",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [code]);

  const handleAccept = async (): Promise<void> => {
    if (!code || accepting) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const response = await fetch(`/api/invites/${encodeURIComponent(code)}/accept`, {
        method: "POST",
      });
      const data = (await response.json().catch(() => ({}))) as {
        workspaceId?: string;
        workspaceName?: string;
        error?: string;
      };
      if (!response.ok) {
        setAcceptError(data.error ?? "加入工作区失败");
        return;
      }
      setJoinedWorkspaceName(data.workspaceName ?? state.invite?.workspaceName ?? "工作区");
      setTimeout(() => {
        router.replace("/");
      }, 600);
    } catch (err) {
      setAcceptError(err instanceof Error ? err.message : "网络异常，请重试");
    } finally {
      setAccepting(false);
    }
  };

  const handleSwitchAccount = async (): Promise<void> => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setState((prev) => ({ ...prev, user: null }));
  };

  if (!state.loaded) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-muted/25">
        <Loader2Icon aria-hidden="true" className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (state.error || !state.invite) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-muted/25 px-4">
        <Card className="w-full max-w-md shadow-sm">
          <CardHeader>
            <div className="mb-2 flex size-9 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <AlertCircleIcon aria-hidden="true" className="size-5" />
            </div>
            <CardTitle className="text-base">无法使用此邀请链接</CardTitle>
            <CardDescription className="text-xs">
              {state.error ?? "该邀请链接不存在、已过期或已被管理员吊销。"}
            </CardDescription>
          </CardHeader>
          <CardPanel>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => router.replace("/")}
            >
              返回工作台
            </Button>
          </CardPanel>
        </Card>
      </div>
    );
  }

  // Not signed in -> show AuthScreen pre-bound with inviteCode
  if (!state.user) {
    return (
      <AuthScreen
        initialMode="register"
        hasAnyRegisteredUser={state.hasAnyRegisteredUser}
        inviteCode={code}
        invitePreview={state.invite}
        onAuthenticated={() => {
          router.replace("/");
        }}
      />
    );
  }

  // Already signed in -> one-click join card
  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-muted/25 px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-foreground text-background shadow-xs">
            <SparklesIcon aria-hidden="true" className="size-5" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">kova</h1>
        </div>

        <Card className="shadow-sm">
          <CardHeader>
            <div className="mb-1 flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                <UsersIcon aria-hidden="true" className="size-4" />
              </span>
              <Badge variant="outline" size="sm">
                {state.invite.role === "admin" ? "管理员邀请" : "成员邀请"}
              </Badge>
            </div>
            <CardTitle className="text-base">加入工作区「{state.invite.workspaceName}」</CardTitle>
            <CardDescription className="text-xs">
              由 {state.invite.inviterName} 发起邀请 ·
              加入后可共享工作区群聊、任务与文件，并获得你的专属私有 kova 秘书与云端沙箱。
            </CardDescription>
          </CardHeader>

          <CardPanel className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border bg-muted/30 px-3 py-2.5 text-xs">
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{state.user.name}</p>
                <p className="truncate text-muted-foreground">{state.user.email}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="shrink-0 gap-1 text-muted-foreground"
                onClick={() => void handleSwitchAccount()}
              >
                <LogOutIcon aria-hidden="true" className="size-3" />
                <span>切换账号</span>
              </Button>
            </div>

            {acceptError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span>{acceptError}</span>
              </div>
            )}

            {joinedWorkspaceName ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2Icon aria-hidden="true" className="size-4" />
                <span>已加入「{joinedWorkspaceName}」，正在进入工作台…</span>
              </div>
            ) : (
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => router.replace("/")}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  disabled={accepting}
                  className="flex-1 gap-1.5"
                  onClick={() => void handleAccept()}
                >
                  {accepting ? (
                    <>
                      <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                      <span>正在加入…</span>
                    </>
                  ) : (
                    <>
                      <span>接受邀请并加入</span>
                      <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                    </>
                  )}
                </Button>
              </div>
            )}
          </CardPanel>
        </Card>
      </div>
    </div>
  );
}

export default function InviteAcceptPage(): ReactElement {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh w-full items-center justify-center bg-muted/25">
          <Loader2Icon aria-hidden="true" className="size-5 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <InviteAcceptContent />
    </Suspense>
  );
}
