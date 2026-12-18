import { prepareAsset, type StoredAsset } from "@sidecanvas/server/image-info";
import { ASSET_FILE_PATTERN } from "@sidecanvas/shared/constants";
import { missing } from "./http";

export class Images {
  constructor(
    private readonly bucket: Pick<R2Bucket, "put" | "get" | "head">,
    private readonly boardId: string,
  ) {}
  async store(bytes: Buffer<ArrayBuffer>): Promise<StoredAsset> {
    const asset = await prepareAsset(bytes);
    await this.bucket.put(`${this.boardId}/${asset.file}`, bytes, {
      httpMetadata: { contentType: asset.mimeType },
    });
    return asset;
  }

  async serve(file: string, head: boolean) {
    if (!ASSET_FILE_PATTERN.test(file)) missing();
    const key = `${this.boardId}/${file}`;
    const image = head ? null : await this.bucket.get(key);
    const object = head ? await this.bucket.head(key) : image;
    if (!object) missing();
    const headers = new Headers({
      "content-length": String(object.size),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    object.writeHttpMetadata(headers);
    return new Response(image?.body ?? null, { headers });
  }
}
