import type { TLAssetStore } from "tldraw";
import { ASSETS_URL_PREFIX } from "@sidecanvas/shared/constants";
import { boardBase } from "./hosted";
import { uploadAsset } from "./server-api";

/**
 * Files go to POST /api/assets (same origin, session cookie). The stored `src` is the
 * stable `/assets/<file>` so a pulled snapshot works locally without rewriting any records.
 */
export const assetStore: TLAssetStore = {
  async upload(_asset, file, abortSignal) {
    const { src } = await uploadAsset(file, abortSignal);
    return { src };
  },
  resolve(asset) {
    const src = asset.props.src;
    return src?.startsWith(ASSETS_URL_PREFIX) ? boardBase + src : src;
  },
};
