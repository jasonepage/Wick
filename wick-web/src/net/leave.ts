// SPDX-License-Identifier: MPL-2.0
//
//  leave.ts: Leave a Word calls (wick-api/src/leftwords.ts). The word itself
//  only comes back once this player has finished, or is the one who left it.
//

export interface LeftPlay { name: string; g: number; q: number; gu: boolean; path: { w: string; s: number }[] }
export interface LeftView {
  code: string; lang: string; from: string; hook: string; mine: boolean; done: boolean;
  word?: string;
  /** The latest results; `total` counts everyone who finished. */
  plays?: LeftPlay[]; total?: number;
}
export interface MyLeftWord { code: string; word: string; plays: number }
/** `reason` is the server's, or "offline" when it could not be reached. */
export type Answer<T> = ({ ok: true } & T) | { ok: false; reason: string };

async function post<T>(url: string, body: unknown): Promise<Answer<T>> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return (await res.json()) as Answer<T>;
  } catch {
    return { ok: false, reason: "offline" };
  }
}

export const leaveWord = (base: string, body: { word: string; lang: string; from: string; hook: string; kid: string; re?: string }) =>
  post<{ code: string }>(`${base}/leave`, body);
export const openLeft = (base: string, code: string, kid: string) =>
  post<{ view: LeftView }>(`${base}/leave/${encodeURIComponent(code)}/open`, { kid });
export const finishLeft = (base: string, code: string, body: { kid: string; name: string; guesses: { w: string; s: number }[]; q: number; gu: boolean }) =>
  post<{ view: LeftView }>(`${base}/leave/${encodeURIComponent(code)}/done`, body);
export const myLeftWords = (base: string, kid: string) => post<{ words: MyLeftWord[] }>(`${base}/leave/mine`, { kid });
