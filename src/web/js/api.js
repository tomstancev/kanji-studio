// Client for the local Kanji Studio server API.

async function request(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error("Cannot reach the Kanji Studio server. Is it still running?");
  }
  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    let suggestions = [];
    try {
      const body = await res.json();
      message = body.error ?? message;
      suggestions = body.suggestions ?? [];
    } catch {
      /* not JSON */
    }
    throw Object.assign(new Error(message), { suggestions });
  }
  return res;
}

const json = (url, options) => request(url, options).then((r) => r.json());
const query = (params) => new URLSearchParams(params).toString();

export const api = {
  lookup: (q) => json(`/api/lookup?${query({ q })}`),
  word: (text) => json(`/api/word?${query({ text })}`),
  speechText: (text, suffix, reading) => json(`/api/speech-text?${query({ text, suffix, reading })}`).then((r) => r.speech),
  strokes: (chars) => json(`/api/strokes?${query({ chars })}`),
  tts: (text, voice) => request(`/api/tts?${query({ text, voice })}`).then((r) => r.arrayBuffer()),
  description: (params) => json(`/api/description?${query(params)}`),
  startExport: (spec, speech) =>
    json("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec, speech }),
    }),
  exportStatus: (id) => json(`/api/export/${encodeURIComponent(id)}`),
  downloadUrl: (id) => `/api/export/${encodeURIComponent(id)}/download`,
};
