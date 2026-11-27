// A local stand-in for the Anthropic Messages API, for self-tests that have no API key.
//
// It answers a handful of known lines the way the real service is documented to, and writes
// down every request it receives, so a test can check exactly what the app sent — and that it
// sent nothing it should not have. It listens on 127.0.0.1 only.
//
// Lines it knows, besides the translations below:
//   "… rate limit …"   429 with retry-after: 2
//   "… overloaded …"   529 the first time, then an answer
//   "… refuse …"       a safety refusal (HTTP 200, stop_reason "refusal")

import { createServer } from "node:http";

const TRANSLATIONS = {
  "how much are 12 shares of nvidia in pounds": ["12 NVDA in GBP", "12 Nvidia shares in pounds"],
  "tip 18% on $64.50 split 3 ways": ["($64.50 + 18%) / 3", "bill plus 18% tip, split three ways"],
  "monthly payment on 400k at 6.5% over 30 years": [
    "pmt(400k, 6.5%, 30 years)",
    "monthly loan payment",
  ],
  "40 hours at $28 per hour": ["$28/hour * 40 hours", "hours times hourly rate"],
  "what's half of the rent": ["rent / 2", "half of rent"],
  // Answers that break the rules, to prove the app throws them away:
  "what is 3 apples at the usual price": ["3 * $0.79", "apples at 79 cents each"],
  "convert 100 dollars to euros at today's rate": ["100 * 0.92", "dollars to euros"],
  "overloaded then 7 times 6": ["7 * 6", "seven times six"],
};

/**
 * Start the stand-in. `rejectBeta` makes it turn down the optional refusal-fallback feature,
 * as an account without that beta would.
 */
export function startLlmMock({ rejectBeta = false } = {}) {
  const requests = [];
  const seen = new Map();

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        // Recorded as unparseable below.
      }
      const headers = { ...req.headers };
      // Never write a key to disk, not even a test one: note only that it was there.
      if (headers["x-api-key"])
        headers["x-api-key"] = `(${headers["x-api-key"].length} characters)`;
      const user = body?.messages?.[0]?.content ?? "";
      const line = /^Line: (.*)$/m.exec(user)?.[1]?.trim() ?? "";
      const record = { method: req.method, url: req.url, headers, body, line, status: 200 };
      requests.push(record);

      const send = (status, payload, extra = {}) => {
        record.status = status;
        res.writeHead(status, { "content-type": "application/json", ...extra });
        res.end(JSON.stringify(payload));
      };
      const error = (status, type, message, extra) =>
        send(status, { type: "error", error: { type, message } }, extra);

      if (req.method !== "POST" || req.url !== "/v1/messages")
        return error(404, "not_found_error", "Unknown endpoint");
      if (!req.headers["x-api-key"])
        return error(401, "authentication_error", "x-api-key header is required");
      if (!body) return error(400, "invalid_request_error", "The request body is not valid JSON");
      for (const gone of ["temperature", "top_p", "top_k"])
        if (gone in body)
          return error(400, "invalid_request_error", `${gone}: not supported on this model`);
      if (rejectBeta && req.headers["anthropic-beta"])
        return error(
          400,
          "invalid_request_error",
          `Unexpected value(s) \`${req.headers["anthropic-beta"]}\` for the \`anthropic-beta\` header.`,
        );
      if ("fallbacks" in body && !req.headers["anthropic-beta"])
        return error(400, "invalid_request_error", "fallbacks: Extra inputs are not permitted");

      const lower = line.toLowerCase();
      const times = (seen.get(lower) ?? 0) + 1;
      seen.set(lower, times);
      if (lower.includes("rate limit"))
        return error(429, "rate_limit_error", "Too many requests", { "retry-after": "2" });
      if (lower.includes("overloaded") && times === 1)
        return error(529, "overloaded_error", "Overloaded");

      const message = (content, stop = "end_turn", extra = {}) => ({
        id: `msg_mock${String(requests.length).padStart(4, "0")}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content,
        stop_reason: stop,
        stop_sequence: null,
        usage: {
          input_tokens: 40,
          cache_creation_input_tokens: requests.length === 1 ? 1180 : 0,
          cache_read_input_tokens: requests.length === 1 ? 0 : 1180,
          output_tokens: 60,
        },
        ...extra,
      });
      if (lower.includes("refuse"))
        return send(
          200,
          message([], "refusal", {
            stop_details: { type: "refusal", category: "general_harms", explanation: "Declined." },
          }),
        );

      const hit = TRANSLATIONS[lower];
      const answer = hit
        ? { translatable: true, expression: hit[0], note: hit[1] }
        : { translatable: false, expression: "", note: "" };
      // Like the real service: a (hidden) thinking block first, then the JSON answer.
      setTimeout(
        () =>
          send(
            200,
            message([
              { type: "thinking", thinking: "", signature: "mock" },
              { type: "text", text: JSON.stringify(answer) },
            ]),
          ),
        150,
      );
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/v1/messages`,
        requests,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}
