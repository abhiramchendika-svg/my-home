// File storage adapter. Local disk outside /public for the MVP; swap for an
// object store (S3-compatible, with private buckets) by implementing FileStorage.
import { getConfig } from "@/server/config";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import path from "path";

export interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

class LocalDiskStorage implements FileStorage {
  constructor(private root: string) {}
  private resolve(key: string) {
    if (!/^[a-zA-Z0-9._-]+$/.test(key)) throw new Error("Invalid storage key");
    return path.join(this.root, key);
  }
  async put(key: string, data: Buffer) {
    await mkdir(this.root, { recursive: true });
    await writeFile(this.resolve(key), data, { flag: "wx" });
  }
  async get(key: string) {
    return readFile(this.resolve(key));
  }
  async remove(key: string) {
    await unlink(this.resolve(key)).catch(() => undefined);
  }
}

let instance: FileStorage | null = null;
export function storage(): FileStorage {
  if (!instance) instance = new LocalDiskStorage(path.resolve(getConfig().UPLOAD_DIR));
  return instance;
}
