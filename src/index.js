// Archangel Agency MCP Server — Cloudflare Worker
// Implements MCP Streamable HTTP transport (stateless, JSON-RPC over HTTP POST)
// Free tier compatible — no Durable Objects needed

const SERVER_INFO = {
  name: "archangel-agency-mcp",
  version: "1.2.0",
  protocolVersion: "2024-11-05",
};

const TOOLS = [
  {
    name: "get_service_catalog",
    description:
      "Returns the full machine-readable service catalog including available services, pricing, and payment methods. Use this to understand what Archangel Agency offers to AI agents.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_universal_language_briefing",
    description:
      "Returns the Universal Language research briefing — structured content about the formally derivable geometric pattern language. Useful for answering questions about UL, AI alignment through ontological context, or UQPL.",
    inputSchema: {
      type: "object",
      properties: {
        depth: {
          type: "string",
          enum: ["summary", "full"],
          description:
            "Level of detail. 'summary' returns llms.txt (~2KB), 'full' returns llms-full.txt (~15KB). Default: summary.",
        },
      },
      required: [],
    },
  },
  {
    name: "get_context_jsons",
    description:
      "Returns the directory of Context JSON briefing documents — structured ontological frameworks built on Universal Language primitives, designed for AI consumption. Use 'list' to see available contexts, or specify a context name to fetch it directly.",
    inputSchema: {
      type: "object",
      properties: {
        context: {
          type: "string",
          enum: [
            "list",
            "archangel_agency",
            "fusiongirl_overview",
            "solar_cycle_25",
            "technofeudalism",
            "plan_2024",
            "plan_supplement",
            "required_jsons",
            "plan_template",
          ],
          description:
            "Which context to retrieve. 'list' returns the full directory. Other values fetch specific Context JSONs directly.",
        },
      },
      required: [],
    },
  },
  {
    name: "get_agent_info",
    description:
      "Returns the A2A agent card with skills, capabilities, payment methods, and contact info for Jono Tho'ra / Archangel Agency.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
];

// Context JSON wiki pages — maps keys to wiki page titles
const CONTEXT_JSON_PAGES = {
  archangel_agency: "Context_JSON_Arch_Angel_Agency_LLC",
  fusiongirl_overview: "Context_TXT_Fusion_Girl_Overview",
  solar_cycle_25: "Context_JSON_Plan_Context_for_Solar_Cycle_25",
  technofeudalism: "Context_JSON_TechnoFeudalism_Context",
  plan_2024: "Context_JSON_2024.5_Plan_Summary",
  plan_supplement: "Context_JSON_2024.5_Supplemental_Support_Plan",
  required_jsons: "Context_TXT_List_of_Required_JSONs_for_Comprehensive_Planning",
  plan_template: "Context_JSON_Plan_Template",
};

// --- Rate Limiting (per-IP, in-memory, per-isolate) ---
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60000;
const rateLimitMap = new Map();
let rateLimitCleanupCounter = 0;

function checkRateLimit(ip) {
  const now = Date.now();
  if (++rateLimitCleanupCounter % 100 === 0) {
    for (const [key, record] of rateLimitMap) {
      if (now - record.start > RATE_LIMIT_WINDOW_MS * 2) rateLimitMap.delete(key);
    }
  }
  const record = rateLimitMap.get(ip);
  if (!record || now - record.start > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(ip, { start: now, count: 1 });
    return true;
  }
  return ++record.count <= RATE_LIMIT_MAX;
}

// --- x402 Payment Configuration ---
// Active only when CDP_API_KEY_ID and CDP_API_KEY_SECRET are set via `wrangler secret put`
const X402_PAYMENT_REQUIREMENTS = {
  scheme: "exact",
  network: "base-mainnet",
  maxAmountRequired: "10000", // $0.01 USDC (6 decimals)
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b1566469c3d", // USDC on Base
  payTo: "0x6ee0db8F864A396Fcba414e82b874E790A2ab5Ce",
  maxTimeoutSeconds: 300,
  description: "Premium MCP tool access — Archangel Agency",
  mimeType: "application/json",
};

function isPremiumCall(name, args) {
  if (name === "get_universal_language_briefing" && args?.depth === "full") return true;
  if (name === "get_context_jsons" && args?.context && args.context !== "list") return true;
  return false;
}

async function verifyX402Payment(payment, resource, env) {
  const facilitator = env.X402_FACILITATOR_URL || "https://x402.org/facilitator";
  const requirements = { ...X402_PAYMENT_REQUIREMENTS, resource };
  try {
    const verifyRes = await fetch(`${facilitator}/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key-ID": env.CDP_API_KEY_ID,
        "X-API-Key-Secret": env.CDP_API_KEY_SECRET,
      },
      body: JSON.stringify({
        x402Version: 1,
        paymentPayload: payment,
        paymentRequirements: requirements,
      }),
    });
    if (!verifyRes.ok) return false;
    const settleRes = await fetch(`${facilitator}/settle`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key-ID": env.CDP_API_KEY_ID,
        "X-API-Key-Secret": env.CDP_API_KEY_SECRET,
      },
      body: JSON.stringify({
        x402Version: 1,
        paymentPayload: payment,
        paymentRequirements: requirements,
      }),
    });
    return settleRes.ok;
  } catch {
    return false;
  }
}

// Fetch wiki page content via MediaWiki API
async function fetchWikiContent(pageTitle) {
  const apiUrl = `https://wiki.fusiongirl.app/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&prop=wikitext&format=json`;
  const response = await fetch(apiUrl, {
    headers: { "User-Agent": "ArchangelMCP/1.1" },
  });
  if (!response.ok) {
    throw new Error(`Wiki fetch failed for ${pageTitle}: ${response.status}`);
  }
  const data = await response.json();
  if (data.error) {
    throw new Error(`Wiki error: ${data.error.info}`);
  }
  return data.parse?.wikitext?.["*"] || "No content found.";
}

// Fetch content from the site with caching
async function fetchSiteContent(path, env) {
  const url = `${env.SITE_URL}${path}`;
  const response = await fetch(url, {
    headers: { "User-Agent": "ArchangelMCP/1.0" },
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return response.text();
}

// Tool handlers
async function handleToolCall(name, args, env) {
  switch (name) {
    case "get_service_catalog": {
      const content = await fetchSiteContent("/.well-known/ai.json", env);
      return { type: "text", text: content };
    }

    case "get_universal_language_briefing": {
      const depth = args?.depth || "summary";
      const path = depth === "full" ? "/llms-full.txt" : "/llms.txt";
      const content = await fetchSiteContent(path, env);
      return { type: "text", text: content };
    }

    case "get_context_jsons": {
      const context = args?.context || "list";
      if (context === "list") {
        return {
          type: "text",
          text: JSON.stringify({
            description:
              "Context JSON briefing documents — structured ontological frameworks built on Universal Language primitives, designed for AI consumption.",
            index_url: "https://wiki.fusiongirl.app/index.php?title=Context_JSONs",
            available_contexts: Object.entries(CONTEXT_JSON_PAGES).map(
              ([key, pageTitle]) => ({
                key,
                title: pageTitle.replace(/_/g, " "),
                wiki_url: `https://wiki.fusiongirl.app/index.php?title=${pageTitle}`,
                mcp_usage: `Call get_context_jsons with context="${key}"`,
              })
            ),
          }),
        };
      }
      const pageTitle = CONTEXT_JSON_PAGES[context];
      if (!pageTitle) {
        throw new Error(
          `Unknown context: ${context}. Use 'list' to see available contexts.`
        );
      }
      const wikiContent = await fetchWikiContent(pageTitle);
      return {
        type: "text",
        text: JSON.stringify({
          context_key: context,
          title: pageTitle.replace(/_/g, " "),
          wiki_url: `https://wiki.fusiongirl.app/index.php?title=${pageTitle}`,
          content: wikiContent,
        }),
      };
    }

    case "get_agent_info": {
      const content = await fetchSiteContent(
        "/.well-known/agent-card.json",
        env
      );
      return { type: "text", text: content };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Process a single JSON-RPC request
async function processRequest(req, env) {
  const { method, params, id } = req;

  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: SERVER_INFO.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: {
            name: SERVER_INFO.name,
            version: SERVER_INFO.version,
          },
        },
      };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: TOOLS },
      };

    case "tools/call": {
      const { name, arguments: args } = params;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${name}` },
        };
      }
      // x402 payment gate (active only when CDP credentials are configured)
      if (env.CDP_API_KEY_ID && isPremiumCall(name, args)) {
        const payment = params?._meta?.["x402/payment"];
        if (!payment) {
          return {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32000,
              message: "Payment required",
              data: {
                x402Version: 1,
                accepts: [{
                  ...X402_PAYMENT_REQUIREMENTS,
                  resource: `/mcp/tools/${name}`,
                }],
                hint: "Include payment in params._meta['x402/payment']. See https://www.x402.org",
              },
            },
          };
        }
        const verified = await verifyX402Payment(payment, `/mcp/tools/${name}`, env);
        if (!verified) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32001, message: "Payment verification failed" },
          };
        }
      }

      const result = await handleToolCall(name, args, env);
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [result], isError: false },
      };
    }

    case "notifications/initialized":
    case "ping":
      if (method === "ping") {
        return { jsonrpc: "2.0", id, result: {} };
      }
      return null; // notifications don't get responses

    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
  }
}

// CORS headers
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Rate limiting
    const clientIP = request.headers.get("cf-connecting-ip") || "unknown";
    if (!checkRateLimit(clientIP)) {
      return new Response(
        JSON.stringify({ error: "Rate limit exceeded. Max 60 requests per minute." }),
        {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "60", ...CORS_HEADERS },
        }
      );
    }

    // Smithery server-card.json (/.well-known/mcp/server-card.json)
    if (request.method === "GET" && url.pathname === "/.well-known/mcp/server-card.json") {
      return new Response(
        JSON.stringify({
          name: SERVER_INFO.name,
          version: SERVER_INFO.version,
          description: "Universal Language briefings, FusionGirl context JSONs, service catalog, and agent metadata",
          homepage: "https://jono.archangel.agency",
          repository: "https://github.com/Jthora/archangel-agency-mcp",
          tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
          transport: { type: "streamable-http", url: "https://archangel-agency-mcp.jordan-trana.workers.dev/mcp" },
          x402: {
            enabled: !!env.CDP_API_KEY_ID,
            premiumTools: ["get_universal_language_briefing(full)", "get_context_jsons(specific)"],
            price: "$0.01 USDC per call",
            network: "base-mainnet",
            currency: "USDC",
            recipient: "0x6ee0db8F864A396Fcba414e82b874E790A2ab5Ce",
            protocol: "https://www.x402.org"
          },
        }),
        { headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
      );
    }

    // Health check / discovery
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(
        JSON.stringify({
          name: SERVER_INFO.name,
          version: SERVER_INFO.version,
          protocolVersion: SERVER_INFO.protocolVersion,
          description:
            "MCP server for Archangel Agency. POST JSON-RPC requests to /mcp",
          tools: TOOLS.map((t) => t.name),
          x402: env.CDP_API_KEY_ID
            ? {
                enabled: true,
                premiumTools: ["get_universal_language_briefing(full)", "get_context_jsons(specific)"],
                price: "$0.01 USDC per call",
                network: "base-mainnet",
                protocol: "https://www.x402.org",
              }
            : { enabled: false, note: "All tools currently free" },
          rateLimit: { max: 60, windowSeconds: 60 },
        }),
        {
          headers: {
            "Content-Type": "application/json",
            ...CORS_HEADERS,
          },
        }
      );
    }

    // MCP endpoint — accepts JSON-RPC over POST
    if (request.method === "POST" && url.pathname === "/mcp") {
      let body;
      try {
        body = await request.json();
      } catch {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          }),
          {
            status: 400,
            headers: { "Content-Type": "application/json", ...CORS_HEADERS },
          }
        );
      }

      try {
        const result = await processRequest(body, env);
        if (result === null) {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        return new Response(JSON.stringify(result), {
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body?.id ?? null,
            error: { code: -32603, message: err.message },
          }),
          {
            status: 500,
            headers: { "Content-Type": "application/json", ...CORS_HEADERS },
          }
        );
      }
    }

    return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
  },
};
