import { createHash, createHmac } from "node:crypto";
import path from "node:path";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type {
  PresignedDownloadUrlOptions,
  PresignedUploadUrlOptions,
  StorageAdapter,
  StorageEntryStat,
} from "../types";
import { normalizeStorageKey } from "./local-fs";

export interface S3StorageConfig {
  endpoint: string;
  /** Optional public browser-facing endpoint for presigned URLs (defaults to `endpoint`). */
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
  keyPrefix?: string;
}

export function resolveS3StorageConfigFromEnv(): S3StorageConfig {
  const endpoint = process.env.KOVA_S3_ENDPOINT?.trim() || "http://localhost:9000";
  return {
    endpoint,
    publicEndpoint: process.env.KOVA_S3_PUBLIC_ENDPOINT?.trim() || endpoint,
    region: process.env.KOVA_S3_REGION?.trim() || "us-east-1",
    bucket: process.env.KOVA_S3_BUCKET?.trim() || "kova",
    accessKeyId: process.env.KOVA_S3_ACCESS_KEY?.trim() || "rustfsadmin",
    secretAccessKey: process.env.KOVA_S3_SECRET_KEY?.trim() || "rustfsadmin",
    forcePathStyle: process.env.KOVA_S3_FORCE_PATH_STYLE !== "false",
    keyPrefix: process.env.KOVA_S3_PREFIX?.trim() || "",
  };
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function buildContentDisposition(filename: string, inline: boolean): string {
  const dispositionType = inline ? "inline" : "attachment";
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "file";
  return `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodeRfc3986(filename)}`;
}

function isNotFoundS3Error(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  if (err.$metadata?.httpStatusCode === 404) return true;
  const code = err.name || err.Code || "";
  return code === "NoSuchKey" || code === "NotFound" || code === "NoSuchBucket";
}

function isBucketAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  const code = err.name || err.Code || "";
  return (
    code === "BucketAlreadyOwnedByYou" ||
    code === "BucketAlreadyExists" ||
    err.$metadata?.httpStatusCode === 409
  );
}

/**
 * S3-compatible `StorageAdapter` tailored for **RustFS** (`https://github.com/rustfs/rustfs`),
 * also compatible with MinIO, AWS S3, Cloudflare R2, and Tencent Cloud COS.
 */
export class S3Storage implements StorageAdapter {
  readonly driver = "s3" as const;
  readonly bucket: string;
  private readonly config: S3StorageConfig;
  private readonly client: S3Client;
  private readonly basePrefix: string;
  private bucketReadyPromise: Promise<void> | null = null;

  constructor(config: S3StorageConfig = resolveS3StorageConfigFromEnv()) {
    this.config = config;
    this.bucket = config.bucket;
    this.basePrefix = config.keyPrefix ? normalizeStorageKey(config.keyPrefix, true) : "";
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  private toObjectKey(rawKey: string, allowEmpty = false): string {
    const normalized = normalizeStorageKey(rawKey, allowEmpty);
    if (!this.basePrefix) return normalized;
    return normalized ? `${this.basePrefix}/${normalized}` : this.basePrefix;
  }

  private fromObjectKey(objectKey: string): string {
    if (!this.basePrefix) return objectKey.replace(/\/+$/, "");
    const prefixWithSlash = `${this.basePrefix}/`;
    const stripped = objectKey.startsWith(prefixWithSlash)
      ? objectKey.slice(prefixWithSlash.length)
      : objectKey;
    return stripped.replace(/\/+$/, "");
  }

  private async ensureBucket(): Promise<void> {
    if (!this.bucketReadyPromise) {
      this.bucketReadyPromise = (async () => {
        try {
          await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
        } catch (error) {
          if (!isNotFoundS3Error(error)) {
            this.bucketReadyPromise = null;
            throw error;
          }
          try {
            await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
          } catch (createErr) {
            if (!isBucketAlreadyExistsError(createErr)) {
              this.bucketReadyPromise = null;
              throw createErr;
            }
          }
        }
      })();
    }
    return this.bucketReadyPromise;
  }

  async ensureDir(prefix: string): Promise<void> {
    normalizeStorageKey(prefix, true);
    await this.ensureBucket();
  }

  async readBuffer(key: string): Promise<Buffer | null> {
    const objectKey = this.toObjectKey(key, false);
    await this.ensureBucket();
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        })
      );
      if (!response.Body) return null;
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (error) {
      if (isNotFoundS3Error(error)) return null;
      throw error;
    }
  }

  async readText(key: string): Promise<string | null> {
    const buf = await this.readBuffer(key);
    return buf === null ? null : buf.toString("utf8");
  }

  async writeFile(key: string, data: string | Buffer): Promise<void> {
    const objectKey = this.toObjectKey(key, false);
    await this.ensureBucket();
    const body = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Body: body,
      })
    );
  }

  async appendFile(key: string, data: string | Buffer): Promise<void> {
    const existing = await this.readBuffer(key);
    const chunk = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    const merged = existing ? Buffer.concat([existing, chunk]) : chunk;
    await this.writeFile(key, merged);
  }

  async deleteFile(key: string): Promise<void> {
    const objectKey = this.toObjectKey(key, false);
    await this.ensureBucket();
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        })
      );
    } catch (error) {
      if (!isNotFoundS3Error(error)) throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    const normalized = normalizeStorageKey(key, true);
    if (!normalized) {
      await this.ensureBucket();
      return true;
    }
    const statResult = await this.stat(normalized);
    return statResult !== null;
  }

  async stat(key: string): Promise<StorageEntryStat | null> {
    const normalized = normalizeStorageKey(key, true);
    await this.ensureBucket();

    if (!normalized) {
      return {
        key: "",
        name: "",
        kind: "directory",
        size: 0,
        updatedAt: new Date().toISOString(),
      };
    }

    const objectKey = this.toObjectKey(normalized, false);
    try {
      const head = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        })
      );
      return {
        key: normalized,
        name: path.posix.basename(normalized),
        kind: "file",
        size: head.ContentLength ?? 0,
        updatedAt: (head.LastModified ?? new Date()).toISOString(),
      };
    } catch (error) {
      if (!isNotFoundS3Error(error)) throw error;
    }

    const listed = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: `${objectKey}/`,
        MaxKeys: 1,
      })
    );
    if ((listed.KeyCount ?? 0) > 0) {
      return {
        key: normalized,
        name: path.posix.basename(normalized),
        kind: "directory",
        size: 0,
        updatedAt: new Date().toISOString(),
      };
    }

    return null;
  }

  async listDir(prefix: string): Promise<StorageEntryStat[]> {
    const normalized = normalizeStorageKey(prefix, true);
    await this.ensureBucket();

    const objectPrefix = this.toObjectKey(normalized, true);
    const listPrefix = objectPrefix ? `${objectPrefix}/` : "";
    const entries: StorageEntryStat[] = [];
    const seenDirs = new Set<string>();
    let continuationToken: string | undefined;

    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: listPrefix,
          Delimiter: "/",
          ContinuationToken: continuationToken,
        })
      );

      for (const common of response.CommonPrefixes ?? []) {
        if (!common.Prefix) continue;
        const cleanKey = this.fromObjectKey(common.Prefix);
        if (!cleanKey || seenDirs.has(cleanKey)) continue;
        seenDirs.add(cleanKey);
        entries.push({
          key: cleanKey,
          name: path.posix.basename(cleanKey),
          kind: "directory",
          size: 0,
          updatedAt: new Date().toISOString(),
        });
      }

      for (const obj of response.Contents ?? []) {
        if (!obj.Key || obj.Key === listPrefix || obj.Key.endsWith("/")) continue;
        const cleanKey = this.fromObjectKey(obj.Key);
        if (!cleanKey) continue;
        entries.push({
          key: cleanKey,
          name: path.posix.basename(cleanKey),
          kind: "file",
          size: obj.Size ?? 0,
          updatedAt: (obj.LastModified ?? new Date()).toISOString(),
        });
      }

      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (continuationToken);

    return entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  private signPresignedUrl(params: {
    method: "GET" | "PUT";
    objectKey: string;
    expiresInSeconds: number;
    extraQuery?: Record<string, string>;
  }): string {
    const baseUrl = new URL(this.config.publicEndpoint || this.config.endpoint);
    const forcePathStyle = this.config.forcePathStyle ?? true;
    const encodedObjectPath = params.objectKey
      .split("/")
      .map((seg) => encodeRfc3986(seg))
      .join("/");

    const basePath = baseUrl.pathname.replace(/\/+$/, "");
    let hostHeader = baseUrl.host;
    let canonicalUri: string;
    let origin: string;

    if (forcePathStyle) {
      canonicalUri = `${basePath}/${encodeRfc3986(this.bucket)}/${encodedObjectPath}`;
      origin = baseUrl.origin;
    } else {
      hostHeader = `${this.bucket}.${baseUrl.host}`;
      canonicalUri = `${basePath}/${encodedObjectPath}`;
      origin = `${baseUrl.protocol}//${hostHeader}`;
    }

    const { amzDate, dateStamp } = formatAmzDate(new Date());
    const credentialScope = `${dateStamp}/${this.config.region}/s3/aws4_request`;
    const clampedExpiry = Math.max(
      60,
      Math.min(7 * 24 * 3600, Math.floor(params.expiresInSeconds))
    );

    const queryPairs: Array<[string, string]> = [
      ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
      ["X-Amz-Credential", `${this.config.accessKeyId}/${credentialScope}`],
      ["X-Amz-Date", amzDate],
      ["X-Amz-Expires", String(clampedExpiry)],
      ["X-Amz-SignedHeaders", "host"],
    ];

    if (params.extraQuery) {
      for (const [k, v] of Object.entries(params.extraQuery)) {
        queryPairs.push([k, v]);
      }
    }

    queryPairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const canonicalQuery = queryPairs
      .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
      .join("&");

    const canonicalRequest = [
      params.method,
      canonicalUri,
      canonicalQuery,
      `host:${hostHeader}\n`,
      "host",
      "UNSIGNED-PAYLOAD",
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${this.config.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.config.region);
    const kService = hmacSha256(kRegion, "s3");
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = hmacSha256(kSigning, stringToSign).toString("hex");

    return `${origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }

  async getPresignedUploadUrl(key: string, options?: PresignedUploadUrlOptions): Promise<string> {
    const objectKey = this.toObjectKey(key, false);
    await this.ensureBucket();
    return this.signPresignedUrl({
      method: "PUT",
      objectKey,
      expiresInSeconds: options?.expiresInSeconds ?? 900,
    });
  }

  async getPresignedDownloadUrl(
    key: string,
    options?: PresignedDownloadUrlOptions
  ): Promise<string> {
    const objectKey = this.toObjectKey(key, false);
    await this.ensureBucket();
    const extraQuery: Record<string, string> = {};
    if (options?.filename) {
      extraQuery["response-content-disposition"] = buildContentDisposition(
        options.filename,
        Boolean(options.inline)
      );
    }
    return this.signPresignedUrl({
      method: "GET",
      objectKey,
      expiresInSeconds: options?.expiresInSeconds ?? 900,
      extraQuery: Object.keys(extraQuery).length > 0 ? extraQuery : undefined,
    });
  }
}
