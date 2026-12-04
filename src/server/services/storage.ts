// File storage adapter.
// - "blob":  Vercel Blob, PRIVATE store. Files are never served from Blob URLs directly; the
//            app fetches them server-side after its own permission check (/api/attachments/[id]).
// - "local": disk outside /public (single-server deployments and local development).
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import path from "path";
import { del, get, put } from "@vercel/blob";
import { getConfig } from "@/server/config";

export interface FileStorage {
  kind: "local" | "blob";
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const KEY = /^[a-zA-Z0-9._-]+$/;
const checkKey = (key: string) => {
  if (!KEY.test(key)) throw new Error("Invalid storage key");
  return key;
};

class LocalDiskStorage implements FileStorage {
  kind = "local" as const;
  constructor(private root: string) {}
  async put(key: string, data: Buffer) {
    await mkdir(this.root, { recursive: true });
    await writeFile(path.join(this.root, checkKey(key)), data, { flag: "wx" });
  }
  async get(key: string) {
    return readFile(path.join(this.root, checkKey(key)));
  }
  async remove(key: string) {
    await unlink(path.join(this.root, checkKey(key))).catch(() => undefined);
  }
}

class VercelBlobStorage implements FileStorage {
  kind = "blob" as const;
  private path = (key: string) => `attachments/${checkKey(key)}`;
  async put(key: string, data: Buffer, contentType: string) {
    await put(this.path(key), data, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: false });
  }
  async get(key: string) {
    const res = await get(this.path(key), { access: "private" });
    if (!res || res.statusCode !== 200 || !res.stream) throw new Error("File not found in storage");
    return Buffer.from(await new Response(res.stream).arrayBuffer());
  }
  async remove(key: string) {
    await del(this.path(key)).catch(() => undefined);
  }
}

let instance: FileStorage | null = null;
export function storage(): FileStorage {
  if (!instance) {
    const cfg = getConfig();
    instance = cfg.fileStorage === "blob" ? new VercelBlobStorage() : new LocalDiskStorage(path.resolve(cfg.UPLOAD_DIR));
  }
  return instance;
}
