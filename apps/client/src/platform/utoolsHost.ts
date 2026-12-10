interface UtoolsHost {
  shellOpenExternal?: (url: string) => void;
  copyText?: (text: string) => void;
  readText?: () => string;
}

export function getUtoolsHost(): UtoolsHost | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window as Window & { utools?: UtoolsHost }).utools;
}

type HostShareFetch = (
  url: string,
  method: string,
  headers: Record<string, string>,
  body: Uint8Array,
  signal: AbortSignal,
) => Promise<{ status: number; headers: string[]; body: Uint8Array }>;

export const fetchShare: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const bridge = (window as Window & { datamorphShareFetch?: HostShareFetch })
    .datamorphShareFetch;
  if (!bridge) return fetch(request);
  const headers = Object.fromEntries(request.headers);
  const data = await bridge(
    request.url,
    request.method,
    headers,
    new Uint8Array(await request.arrayBuffer()),
    request.signal,
  );
  const responseHeaders = new Headers();
  for (let index = 0; index < data.headers.length; index += 2) {
    responseHeaders.append(data.headers[index], data.headers[index + 1]);
  }
  const body = [204, 205, 304].includes(data.status) ? null : data.body;
  return new Response(body, { status: data.status, headers: responseHeaders });
};
