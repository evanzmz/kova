"use client";

import {
  AlertCircleIcon,
  ArrowRightIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  MailIcon,
  SparklesIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import type { AuthUser, InvitePreviewInfo } from "@kova/protocol";

export interface AuthScreenProps {
  initialMode?: "login" | "register";
  hasAnyRegisteredUser?: boolean;
  inviteCode?: string;
  invitePreview?: InvitePreviewInfo | null;
  onAuthenticated?: (result: { user: AuthUser; joinedWorkspaceId?: string }) => void;
}

const RESERVED_OAUTH_PROVIDERS = [
  { id: "github", label: "GitHub", hint: "github" },
  { id: "dingtalk", label: "钉钉", hint: null },
  { id: "feishu", label: "飞书", hint: null },
] as const;

export function AuthScreen({
  initialMode,
  hasAnyRegisteredUser = true,
  inviteCode,
  invitePreview,
  onAuthenticated,
}: AuthScreenProps): ReactElement {
  const defaultMode: "login" | "register" =
    initialMode ?? (!hasAnyRegisteredUser || inviteCode ? "register" : "login");

  const [mode, setMode] = useState<"login" | "register">(defaultMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      const endpoint = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const payload =
        mode === "register"
          ? {
              email: email.trim(),
              password,
              name: name.trim(),
              workspaceName: !inviteCode ? workspaceName.trim() || undefined : undefined,
              inviteCode: inviteCode?.trim() || undefined,
            }
          : {
              email: email.trim(),
              password,
              inviteCode: inviteCode?.trim() || undefined,
            };

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json().catch(() => ({}))) as {
        user?: AuthUser;
        joinedWorkspaceId?: string;
        error?: string;
      };

      if (!response.ok || !data.user) {
        setError(data.error ?? (mode === "register" ? "注册失败，请检查输入" : "邮箱或密码错误"));
        return;
      }

      onAuthenticated?.({
        user: data.user,
        joinedWorkspaceId: data.joinedWorkspaceId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "网络请求失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-muted/25 px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-foreground text-background shadow-xs">
            <SparklesIcon aria-hidden="true" className="size-5" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">kova</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            多成员 AI 协作工作台 · 云端隔离 Harness 沙箱
          </p>
        </div>

        {/* Invite Banner */}
        {invitePreview && (
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-3 text-xs">
            <UsersIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-300"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                <span>受邀加入工作区「{invitePreview.workspaceName}」</span>
                <Badge variant="outline" size="sm">
                  {invitePreview.role === "admin" ? "管理员" : "成员"}
                </Badge>
              </div>
              <p className="text-muted-foreground">
                由 {invitePreview.inviterName} 邀请 · 完成登录或注册后将自动加入团队
              </p>
            </div>
          </div>
        )}

        {/* First-run Bootstrap Notice */}
        {!hasAnyRegisteredUser && !invitePreview && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <KeyRoundIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <p className="leading-relaxed">
              首次启用账号体系：注册的第一个账号将自动成为管理员并接管本地已有工作区数据。
            </p>
          </div>
        )}

        <Card className="shadow-sm">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  {mode === "login" ? "登录工作台" : "创建账号"}
                </CardTitle>
                <CardDescription className="mt-1 text-xs">
                  {mode === "login"
                    ? "使用邮箱与密码登录你的工作区"
                    : invitePreview
                      ? `注册后立即加入「${invitePreview.workspaceName}」`
                      : "每位成员拥有独立私有 kova 秘书与专属云端沙箱"}
                </CardDescription>
              </div>
            </div>

            <div className="pt-3">
              <Tabs
                value={mode}
                onValueChange={(next) => {
                  setMode(next as "login" | "register");
                  setError(null);
                }}
              >
                <TabsList className="w-full">
                  <TabsTab value="login" className="flex-1 text-xs">
                    邮箱登录
                  </TabsTab>
                  <TabsTab value="register" className="flex-1 text-xs">
                    注册新账号
                  </TabsTab>
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>

          <CardPanel className="space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <Form className="space-y-3.5" onSubmit={handleSubmit}>
              {mode === "register" && (
                <Field>
                  <FieldLabel>显示名称</FieldLabel>
                  <div className="relative">
                    <UserIcon
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：张三 / Alex"
                      autoComplete="name"
                      required
                      className="ps-8"
                    />
                  </div>
                </Field>
              )}

              <Field>
                <FieldLabel>邮箱</FieldLabel>
                <div className="relative">
                  <MailIcon
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    autoComplete="email"
                    required
                    className="ps-8"
                  />
                </div>
              </Field>

              <Field>
                <FieldLabel>密码</FieldLabel>
                <div className="relative">
                  <LockIcon
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === "register" ? "至少 6 位密码" : "输入账号密码"}
                    autoComplete={mode === "register" ? "new-password" : "current-password"}
                    minLength={mode === "register" ? 6 : 1}
                    required
                    className="ps-8"
                  />
                </div>
              </Field>

              {mode === "register" && !inviteCode && hasAnyRegisteredUser && (
                <Field>
                  <FieldLabel>初始工作区名称（可选）</FieldLabel>
                  <Input
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    placeholder="留空将默认创建个人工作区"
                  />
                  <FieldDescription className="text-[11px]">
                    也可以稍后通过团队管理员发送的邀请链接加入已有工作区。
                  </FieldDescription>
                </Field>
              )}

              <Button type="submit" disabled={submitting} className="w-full gap-1.5">
                {submitting ? (
                  <>
                    <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                    <span>{mode === "register" ? "正在创建账号…" : "正在登录…"}</span>
                  </>
                ) : (
                  <>
                    <span>
                      {mode === "register"
                        ? invitePreview
                          ? "注册并加入工作区"
                          : "注册并进入工作台"
                        : invitePreview
                          ? "登录并加入工作区"
                          : "登录工作台"}
                    </span>
                    <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                  </>
                )}
              </Button>
            </Form>

            {/* Reserved Enterprise SSO / OAuth Extension Slot */}
            <div className="pt-1">
              <div className="relative flex items-center gap-2 py-1">
                <Separator className="flex-1" />
                <span className="shrink-0 text-[10.5px] text-muted-foreground">
                  第三方 OAuth / SSO（即将支持）
                </span>
                <Separator className="flex-1" />
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2">
                {RESERVED_OAUTH_PROVIDERS.map((provider) => (
                  <Button
                    key={provider.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled
                    title={`${provider.label} OAuth 登录已在架构中预留，即将开放`}
                    className="gap-1.5 text-xs opacity-60"
                  >
                    {provider.hint && (
                      <ProductBrandIcon hint={provider.hint} className="size-3.5" />
                    )}
                    <span>{provider.label}</span>
                  </Button>
                ))}
              </div>
            </div>
          </CardPanel>
        </Card>
      </div>
    </div>
  );
}
