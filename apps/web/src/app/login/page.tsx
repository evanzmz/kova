"use client";

import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactElement, useEffect, useState } from "react";
import { AuthScreen } from "@/features/auth/auth-screen";
import type { AuthUser } from "@kova/protocol";

export default function LoginPage(): ReactElement {
  const router = useRouter();
  const [status, setStatus] = useState<{
    checked: boolean;
    hasAnyRegisteredUser: boolean;
  }>({ checked: false, hasAnyRegisteredUser: true });

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { user?: AuthUser | null; hasAnyRegisteredUser?: boolean }) => {
        if (cancelled) return;
        if (data.user) {
          router.replace("/");
          return;
        }
        setStatus({
          checked: true,
          hasAnyRegisteredUser: data.hasAnyRegisteredUser ?? true,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ checked: true, hasAnyRegisteredUser: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!status.checked) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-muted/25">
        <Loader2Icon aria-hidden="true" className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <AuthScreen
      hasAnyRegisteredUser={status.hasAnyRegisteredUser}
      onAuthenticated={() => {
        router.replace("/");
      }}
    />
  );
}
