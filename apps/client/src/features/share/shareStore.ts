import localforage from "localforage";
import type { CreateShareRequest } from "@datamorph/api";

type ShareRecordBase = {
  id: string;
  title: string;
  site: string;
  link: string;
  createdAt: number;
  expiresAt: number;
  revokeToken: Uint8Array;
};

export type ShareRecord = ShareRecordBase &
  (
    | {
        state: "pending";
        request: Omit<CreateShareRequest, "$typeName" | "$unknown">;
      }
    | { state: "active" }
  );

const records = localforage.createInstance({
  name: "datamorph-shares",
  storeName: "shares",
  driver: localforage.INDEXEDDB,
});

export async function saveShare(record: ShareRecord) {
  await records.setItem(record.id, record);
}

export async function listShares(): Promise<ShareRecord[]> {
  const result: ShareRecord[] = [];
  await records.iterate<ShareRecord, void>((record) => {
    result.push(record);
  });
  return result.sort((a, b) => b.createdAt - a.createdAt);
}

export function removeShare(id: string) {
  return records.removeItem(id);
}
export function clearShares() {
  return records.clear();
}
