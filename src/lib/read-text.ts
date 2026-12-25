/**
 * The body of `response` as text, giving up as soon as it passes `maxBytes`.
 * `Content-Length` alone can't enforce a limit: it is missing for streamed
 * responses and counts compressed bytes for gzip.
 */
export async function readTextLimited(response: Response, maxBytes: number, what: string): Promise<string> {
  const tooLarge = () => new Error(`${what} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
  if (Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel().catch(() => {});
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
}
