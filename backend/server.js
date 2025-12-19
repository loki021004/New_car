// server.js - improved ESP32 proxy (case-tolerant, retries, optional key from header/query/env)
import express from "express";
import cors from "cors";
import axios from "axios";
import dotenv from "dotenv";
import morgan from "morgan";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(morgan("dev"));

const PORT = process.env.PORT || 5000;
const ESP32_BASE = process.env.ESP32_BASE_URL;
const TIMEOUT = parseInt(process.env.REQUEST_TIMEOUT_MS || "5000", 10);
const FORWARD_API_KEY = process.env.ESP32_API_KEY || ""; // optional env key
const MAX_RETRIES = parseInt(process.env.MAX_RETRIES || "2", 10);
const RETRY_BASE_MS = parseInt(process.env.RETRY_BASE_MS || "300", 10);

if (!ESP32_BASE) {
  console.error("ERROR: set ESP32_BASE_URL in .env (e.g. http://192.168.15.200)");
  process.exit(1);
}

// canonical allowed directions (lowercase). You can extend this map if your ESP uses different names.
const ALLOWED = new Set(["forward", "backward", "left", "right", "stop"]);

/**
 * Build candidate paths to try on the ESP.
 * This helps when firmware expects capitalized endpoints (e.g. "/Forward") or slightly different forms.
 */
function buildCandidates(dir) {
  const lower = String(dir || "").trim();
  const candidates = [];

  // exact lowercase
  candidates.push(lower);

  // capitalized first letter (Forward)
  if (lower.length) {
    candidates.push(lower[0].toUpperCase() + lower.slice(1));
  }

  // uppercase (FORWARD)
  candidates.push(lower.toUpperCase());

  // some firmwares use .html or .htm endpoints - try common suffixes
  candidates.push(`${lower}.html`);
  candidates.push(`${lower}.htm`);
  candidates.push(`${lower}/`);
  candidates.push(`${lower}?`); // sometimes query required; this won't change the GET but covers odd cases

  // remove duplicates while preserving order
  return [...new Set(candidates)];
}

/**
 * Make a GET with retries.
 * Tries the provided fullUrl and returns {success, response, error, status}
 * Stops retrying on a successful 2xx response.
 */
async function getWithRetries(fullUrl, opts = {}) {
  let attempt = 0;
  let lastErr = null;
  let lastResp = null;

  while (attempt <= MAX_RETRIES) {
    try {
      const resp = await axios.get(fullUrl, { timeout: TIMEOUT, headers: opts.headers });
      lastResp = resp;
      // axios treats non-2xx as rejection, but we still check status to be safe
      if (resp.status >= 200 && resp.status < 300) {
        return { success: true, response: resp };
      } else {
        lastErr = new Error(`non-2xx status ${resp.status}`);
      }
    } catch (err) {
      lastErr = err;
    }

    // backoff then retry (if not last attempt)
    attempt += 1;
    if (attempt <= MAX_RETRIES) {
      const waitMs = RETRY_BASE_MS * Math.pow(2, attempt - 1);
      console.log(`[PROXY] attempt ${attempt} failed for ${fullUrl}. retrying after ${waitMs}ms`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  return { success: false, error: lastErr, response: lastResp };
}

app.get("/api/health", async (req, res) => {
  // try a simple root request to ESP to show reachability
  try {
    const resp = await axios.get(ESP32_BASE, { timeout: 1500 });
    res.json({ status: "ok", esp32: ESP32_BASE, espStatus: resp.status });
  } catch (err) {
    res.status(502).json({
      status: "error",
      message: "ESP32 not reachable from this host",
      details: err.message,
    });
  }
});

app.get("/api/move/:dir", async (req, res) => {
  const dir = req.params.dir;
  if (!dir) {
    return res.status(400).json({ status: "error", message: "missing direction" });
  }

  const norm = String(dir).toLowerCase();
  if (!ALLOWED.has(norm)) {
    return res.status(400).json({ status: "error", message: "invalid direction", allowed: Array.from(ALLOWED) });
  }

  // build candidates and try them in order
  const candidates = buildCandidates(norm);

  // build headers: priority -> client header x-api-key, query param 'key', env key
  const headers = {};
  const clientKey = req.get("x-api-key") || req.query.key;
  if (clientKey) {
    headers["x-api-key"] = clientKey;
    console.log("[PROXY] using x-api-key from client (header or query)");
  } else if (FORWARD_API_KEY) {
    headers["x-api-key"] = FORWARD_API_KEY;
    console.log("[PROXY] using x-api-key from env");
  }

  let lastError = null;
  let lastResponse = null;
  for (const candidate of candidates) {
    // sanitize candidate: remove trailing '?' used earlier for uniqueness
    const path = candidate.replace(/\?$/, "");
    const target = `${ESP32_BASE.replace(/\/$/, "")}/${path}`;
    console.log(`[PROXY] trying -> ${target}`);

    const { success, response, error } = await getWithRetries(target, { headers });

    if (success && response) {
      // successful 2xx
      console.log("[PROXY] esp replied:", response.status, typeof response.data === "string" ? response.data.slice(0, 300) : response.data);
      return res.json({ status: "ok", tried: candidate, espStatus: response.status, esp: response.data });
    }

    // record last attempt info for debugging response
    lastError = error;
    lastResponse = response;
  }

  // nothing succeeded
  console.error("[PROXY] All candidates failed. Last error:", lastError?.message || "unknown");
  if (lastResponse) {
    const status = lastResponse.status;
    const bodyPreview = (() => {
      try {
        if (typeof lastResponse.data === "string") return lastResponse.data.slice(0, 800);
        return JSON.stringify(lastResponse.data).slice(0, 800);
      } catch (e) {
        return String(lastResponse.data).slice(0, 800);
      }
    })();
    return res.status(502).json({
      status: "error",
      message: "ESP32 not reachable or returned non-2xx",
      lastStatus: status,
      lastBodyPreview: bodyPreview,
      details: lastError?.message || null,
    });
  }

  return res.status(502).json({ status: "error", message: "ESP32 not reachable (no response)", details: lastError?.message || null });
});

app.get("/", (req, res) => {
  res.type("text").send(`ESP32 proxy backend running. ESP32_BASE=${ESP32_BASE}`);
});

const server = app.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT} -> ESP32: ${ESP32_BASE}`);
});

process.on("SIGINT", () => {
  console.log("Shutting down...");
  server.close(() => process.exit(0));
});

