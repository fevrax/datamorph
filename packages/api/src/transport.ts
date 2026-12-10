import { createConnectTransport } from "@connectrpc/connect-web";

export function createApiTransport({
  baseUrl,
  fetch,
  debug = false,
}: {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  debug?: boolean;
}) {
  return createConnectTransport({
    baseUrl: `${baseUrl.replace(/\/+$/, "")}/api`,
    fetch,
    useBinaryFormat: !debug,
    useHttpGet: true,
  });
}
