"use client";

import {
  CheckCircle2Icon,
  CheckIcon,
  DicesIcon,
  Loader2Icon,
  RefreshCwIcon,
  SparklesIcon,
  TypeIcon,
  UserRoundIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useState } from "react";
import type { AuthUser, UpdateUserProfileInput, UserAvatarTone } from "@kova/protocol";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  AVATAR_TONE_OPTIONS,
  buildPixelArtAvatarValue,
  CURATED_PIXEL_ART_SEEDS,
  generateRandomPixelArtSeeds,
  parsePixelArtSeed,
} from "@/lib/avatar";
import { cn } from "@/lib/utils";

interface ProfileSectionProps {
  currentUser: AuthUser | null;
  onUpdateProfile: (
    input: UpdateUserProfileInput
  ) => Promise<{ ok: boolean; user?: AuthUser; error?: string }>;
}

type AvatarMode = "pixel-art" | "initials";
type PixelGalleryTab = "curated" | "random";

export function ProfileSection({
  currentUser,
  onUpdateProfile,
}: ProfileSectionProps): ReactElement {
  const initialSeed = parsePixelArtSeed(currentUser?.avatar);
  const [name, setName] = useState(currentUser?.name ?? "");
  const [avatarMode, setAvatarMode] = useState<AvatarMode>(initialSeed ? "pixel-art" : "initials");
  const [pixelSeed, setPixelSeed] = useState(initialSeed ?? "Felix");
  const [avatarTone, setAvatarTone] = useState<UserAvatarTone>(
    currentUser?.avatarTone ?? "neutral"
  );
  const [galleryTab, setGalleryTab] = useState<PixelGalleryTab>("curated");
  const [randomSeeds, setRandomSeeds] = useState<string[]>(() =>
    generateRandomPixelArtSeeds(24, new Set(CURATED_PIXEL_ART_SEEDS))
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  if (!currentUser) {
    return (
      <div className="rounded-2xl border border-dashed bg-card/50 px-6 py-12 text-center text-xs text-muted-foreground">
        请先登录后再编辑个人资料。
      </div>
    );
  }

  const trimmedName = name.trim();
  const normalizedSeed = pixelSeed.trim();
  const draftAvatar =
    avatarMode === "pixel-art"
      ? buildPixelArtAvatarValue(normalizedSeed || currentUser.handle || "Felix")
      : null;
  const previewAvatarText = (trimmedName || currentUser.name).slice(0, 1).toUpperCase() || "U";

  const isDirty =
    trimmedName !== currentUser.name ||
    avatarTone !== currentUser.avatarTone ||
    (draftAvatar ?? null) !== (currentUser.avatar ?? null);

  const visibleSeeds = galleryTab === "curated" ? CURATED_PIXEL_ART_SEEDS : randomSeeds;
  const activeSeed = avatarMode === "pixel-art" ? parsePixelArtSeed(draftAvatar) : null;

  const handleSelectPixelSeed = (seed: string): void => {
    setAvatarMode("pixel-art");
    setPixelSeed(seed);
    setSavedNotice(false);
    setErrorMsg(null);
  };

  const handleSwitchMode = (mode: AvatarMode): void => {
    setAvatarMode(mode);
    if (mode === "pixel-art" && !pixelSeed.trim()) {
      setPixelSeed("Felix");
    }
    setSavedNotice(false);
    setErrorMsg(null);
  };

  const handleShuffleGallery = (): void => {
    const exclude = new Set<string>([...CURATED_PIXEL_ART_SEEDS, ...randomSeeds]);
    const nextBatch = generateRandomPixelArtSeeds(24, exclude);
    setRandomSeeds(nextBatch);
    setGalleryTab("random");
  };

  const handlePickRandomAvatar = (): void => {
    const exclude = new Set<string>(activeSeed ? [activeSeed] : []);
    const [picked] = generateRandomPixelArtSeeds(1, exclude);
    if (picked) {
      handleSelectPixelSeed(picked);
    }
  };

  const handleReset = (): void => {
    const savedSeed = parsePixelArtSeed(currentUser.avatar);
    setName(currentUser.name);
    setAvatarMode(savedSeed ? "pixel-art" : "initials");
    setPixelSeed(savedSeed ?? "Felix");
    setAvatarTone(currentUser.avatarTone);
    setErrorMsg(null);
    setSavedNotice(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (saving) return;

    if (!trimmedName || trimmedName.length > 48) {
      setErrorMsg("请输入 1~48 个字符的昵称");
      return;
    }
    if (avatarMode === "pixel-art" && normalizedSeed.length > 64) {
      setErrorMsg("头像种子长度不能超过 64 个字符");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(false);

    const result = await onUpdateProfile({
      name: trimmedName,
      avatar: draftAvatar,
      avatarTone,
    });

    setSaving(false);
    if (!result.ok) {
      setErrorMsg(result.error ?? "保存个人资料失败");
      return;
    }

    if (result.user) {
      setName(result.user.name);
      const persistedSeed = parsePixelArtSeed(result.user.avatar);
      setAvatarMode(persistedSeed ? "pixel-art" : "initials");
      if (persistedSeed) {
        setPixelSeed(persistedSeed);
      }
      setAvatarTone(result.user.avatarTone);
    }
    setSavedNotice(true);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">个人资料</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            编辑你的个人昵称与头像风格，保存后将实时同步至工作区侧边栏、群聊消息与成员列表。
          </p>
        </div>
        {isDirty && (
          <Badge variant="warning" size="sm">
            有未保存的更改
          </Badge>
        )}
      </div>

      <Form className="space-y-5" onSubmit={(e) => void handleSubmit(e)}>
        {/* Live Identity Preview Card */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-5">
          <div className="flex min-w-0 items-center gap-4">
            <UserAvatar
              name={trimmedName || currentUser.name}
              avatar={draftAvatar}
              avatarText={previewAvatarText}
              avatarTone={avatarTone}
              className="size-16 shrink-0 ring-2 ring-border/70"
              fallbackClassName="text-xl"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-base font-semibold text-foreground">
                  {trimmedName || currentUser.name}
                </span>
                <Badge variant="outline" size="sm">
                  {avatarMode === "pixel-art" ? (
                    <>
                      <SparklesIcon aria-hidden="true" className="size-3" />
                      Pixel Art 像素头像
                    </>
                  ) : (
                    <>
                      <TypeIcon aria-hidden="true" className="size-3" />
                      首字母头像
                    </>
                  )}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">@{currentUser.handle}</span>
                {currentUser.email && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{currentUser.email}</span>
                  </>
                )}
              </div>
              {activeSeed && (
                <p className="font-mono text-[11px] text-muted-foreground/85">Seed: {activeSeed}</p>
              )}
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePickRandomAvatar}
            className="gap-1.5"
          >
            <DicesIcon aria-hidden="true" className="size-3.5" />
            <span>随机像素头像</span>
          </Button>
        </div>

        {/* Avatar Picker Card */}
        <div className="space-y-4 rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">选择头像</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                基于 DiceBear Pixel Art 风格生成，选择喜欢的像素角色或输入自定义种子
              </p>
            </div>

            <div
              role="group"
              aria-label="头像显示方式"
              className="inline-flex rounded-lg border bg-muted/40 p-0.5"
            >
              <button
                type="button"
                aria-pressed={avatarMode === "pixel-art"}
                onClick={() => handleSwitchMode("pixel-art")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  avatarMode === "pixel-art"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <SparklesIcon aria-hidden="true" className="size-3" />
                像素风头像
              </button>
              <button
                type="button"
                aria-pressed={avatarMode === "initials"}
                onClick={() => handleSwitchMode("initials")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  avatarMode === "initials"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <TypeIcon aria-hidden="true" className="size-3" />
                文字首字母
              </button>
            </div>
          </div>

          {avatarMode === "pixel-art" && (
            <div className="space-y-4">
              {/* Gallery Filter & Shuffle Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={galleryTab === "curated" ? "secondary" : "ghost"}
                    onClick={() => setGalleryTab("curated")}
                  >
                    精选推荐 ({CURATED_PIXEL_ART_SEEDS.length})
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={galleryTab === "random" ? "secondary" : "ghost"}
                    onClick={() => setGalleryTab("random")}
                  >
                    随机探索 ({randomSeeds.length})
                  </Button>
                </div>

                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={handleShuffleGallery}
                  className="gap-1.5"
                >
                  <RefreshCwIcon aria-hidden="true" className="size-3" />
                  <span>换一批</span>
                </Button>
              </div>

              {/* Selectable Pixel Art Grid */}
              <div
                role="group"
                aria-label="Pixel Art 像素风可选头像"
                className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8"
              >
                {visibleSeeds.map((seed) => {
                  const selected = activeSeed === seed;
                  return (
                    <button
                      key={seed}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`选择像素头像 ${seed}`}
                      title={seed}
                      onClick={() => handleSelectPixelSeed(seed)}
                      className={cn(
                        "group relative flex flex-col items-center gap-1.5 rounded-xl border p-2 transition-all",
                        selected
                          ? "border-foreground bg-accent/70 ring-2 ring-foreground/15"
                          : "border-border/70 bg-background/70 hover:border-foreground/40 hover:bg-accent/40"
                      )}
                    >
                      <UserAvatar
                        name={seed}
                        avatar={buildPixelArtAvatarValue(seed)}
                        avatarTone={avatarTone}
                        decorative
                        className="size-11 transition-transform duration-150 group-hover:scale-105"
                      />
                      <span
                        className={cn(
                          "w-full truncate text-center text-[10.5px]",
                          selected ? "font-medium text-foreground" : "text-muted-foreground"
                        )}
                      >
                        {seed}
                      </span>
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-foreground text-background shadow-xs"
                        >
                          <CheckIcon className="size-2.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Custom Seed Generator */}
              <div className="rounded-xl border bg-muted/25 p-3.5">
                <Field>
                  <FieldLabel>自定义像素种子（Seed）</FieldLabel>
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <div className="min-w-[180px] flex-1">
                      <Input
                        name="avatarSeed"
                        value={pixelSeed}
                        onChange={(e) => {
                          setPixelSeed(e.target.value);
                          setSavedNotice(false);
                          setErrorMsg(null);
                        }}
                        placeholder="输入任意文字生成专属像素头像，例如 Felix"
                        maxLength={64}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        handleSelectPixelSeed(trimmedName || currentUser.handle || "Felix")
                      }
                    >
                      用我的昵称生成
                    </Button>
                  </div>
                  <FieldDescription>
                    相同种子始终生成一致的 Pixel Art 头像，支持英文、数字或中文。
                  </FieldDescription>
                </Field>
              </div>
            </div>
          )}

          <Separator />

          {/* Backdrop Color Tone Picker */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-foreground">头像背景色</div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                为像素角色或文字首字母搭配柔和背景色调
              </p>
            </div>
            <div role="group" aria-label="选择头像背景色" className="flex items-center gap-2">
              {AVATAR_TONE_OPTIONS.map((option) => {
                const selected = avatarTone === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`背景色：${option.label}`}
                    title={option.label}
                    onClick={() => {
                      setAvatarTone(option.value);
                      setSavedNotice(false);
                      setErrorMsg(null);
                    }}
                    className={cn(
                      "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                      selected
                        ? "border-foreground bg-accent font-medium text-foreground"
                        : "border-border/80 bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-3.5 items-center justify-center rounded-full border border-black/10 dark:border-white/15",
                        option.swatchClass
                      )}
                    >
                      {selected && <CheckIcon className="size-2.5 text-foreground" />}
                    </span>
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Basic Account Profile Fields */}
        <div className="space-y-4 rounded-2xl border bg-card p-5">
          <div className="flex items-center gap-2">
            <UserRoundIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold text-foreground">基本信息</h3>
          </div>

          <Field invalid={Boolean(errorMsg && (!trimmedName || trimmedName.length > 48))}>
            <FieldLabel>显示昵称</FieldLabel>
            <Input
              name="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setSavedNotice(false);
                setErrorMsg(null);
              }}
              placeholder="输入你的昵称"
              maxLength={48}
              required
            />
            <FieldDescription>在群聊、任务指派与成员列表中展示的名称（1~48 字）。</FieldDescription>
            {!trimmedName && <FieldError>昵称不能为空</FieldError>}
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>账号标识（Handle）</FieldLabel>
              <Input name="handle" value={`@${currentUser.handle}`} disabled readOnly />
              <FieldDescription>用于群聊中 @ 提及你的唯一标识。</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>登录邮箱</FieldLabel>
              <Input name="email" value={currentUser.email ?? "未绑定邮箱"} disabled readOnly />
              <FieldDescription>当前账号绑定的登录邮箱。</FieldDescription>
            </Field>
          </div>
        </div>

        {/* Status & Save Footer */}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
          >
            {errorMsg}
          </div>
        )}

        {savedNotice && !isDirty && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2Icon aria-hidden="true" className="size-4 shrink-0" />
            <span>个人资料与头像已保存，并已同步到所有群聊与成员列表。</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!isDirty || saving}
            onClick={handleReset}
          >
            重置更改
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={!isDirty || !trimmedName || saving}
            className="min-w-24 gap-1.5"
          >
            {saving && <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />}
            <span>{saving ? "保存中…" : "保存资料"}</span>
          </Button>
        </div>
      </Form>
    </div>
  );
}
