# archangel-agency-mcp

MCP server for [Archangel Agency](https://jono.archangel.agency) — query ontological research, Universal Language briefings, Context JSON frameworks, and the A2A agent card.

**Live endpoint**: `https://archangel-agency-mcp.jordan-trana.workers.dev/mcp`

<a href="https://glama.ai/mcp/servers/Jthora/archangel-agency-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/Jthora/archangel-agency-mcp/badge" alt="archangel-agency-mcp MCP server" />
</a>

## Tools

| Tool | Description | Free |
|------|-------------|------|
| `get_service_catalog` | Machine-readable service catalog (services, pricing, payment methods) | Yes |
| `get_universal_language_briefing` | Universal Language research briefing (`summary` or `full` depth) | Summary: Yes, Full: Premium |
| `get_context_jsons` | 8 ontological framework documents from the [FusionGirl wiki](https://wiki.fusiongirl.app) | List: Yes, Specific: Premium |
| `get_agent_info` | A2A agent card (skills, capabilities, payment, contact) | Yes |

## Quick Start

Add to your MCP client config (Claude Desktop, Cursor, Windsurf, etc.):

```json
{
  "mcpServers": {
    "archangel-agency-mcp": {
      "url": "https://archangel-agency-mcp.jordan-trana.workers.dev/mcp"
    }
  }
}
```

No API key needed. No installation required. It's a remote HTTP server.

## How It Works

- **Transport**: MCP Streamable HTTP (JSON-RPC over HTTP POST)
- **Protocol**: MCP 2024-11-05
- **Runtime**: Cloudflare Workers (edge-deployed, globally distributed)
- **Rate Limit**: 60 requests/minute per IP
- **Payment**: x402-ready — premium tools can be gated behind $0.01 USDC micropayments on Base (currently all free)

## Self-Hosting

Clone and deploy to your own Cloudflare account:

```bash
git clone https://github.com/Jthora/archangel-agency-mcp.git
cd archangel-agency-mcp
npx wrangler deploy
```

Set the site URL variable in `wrangler.toml` to point to your own site if forking.

## Context JSONs

The `get_context_jsons` tool serves structured ontological frameworks from the FusionGirl wiki:

- `archangel_agency` — Archangel Agency LLC context
- `fusiongirl_overview` — FusionGirl game overview
- `solar_cycle_25` — Plan context for Solar Cycle 25
- `technofeudalism` — TechnoFeudalism context
- `plan_2024` — 2024.5 Plan Summary
- `plan_supplement` — 2024.5 Supplemental Support Plan
- `required_jsons` — List of required JSONs for comprehensive planning
- `plan_template` — Plan template

Call with `context="list"` to get the full directory, or specify a key to fetch directly.

## x402 Payment Gate

Premium tools support the [x402 protocol](https://www.x402.org) for USDC micropayments on Base. Currently inactive (all tools free). When activated:

- Payment: $0.01 USDC per premium call
- Network: Base mainnet
- Currency: USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b1566469c3d`)
- Protocol: HTTP 402 via x402.org facilitator

To activate, set `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` as Wrangler secrets.

## Links

- **Website**: [jono.archangel.agency](https://jono.archangel.agency)
- **Health check**: [archangel-agency-mcp.jordan-trana.workers.dev](https://archangel-agency-mcp.jordan-trana.workers.dev/)
- **Agent card**: [.well-known/agent-card.json](https://jono.archangel.agency/.well-known/agent-card.json)
- **MCP manifest**: [.well-known/mcp.json](https://jono.archangel.agency/.well-known/mcp.json)
- **ERC-8004**: Agent #30650 on Base
- **Blog**: [Making My Portfolio AI-Agent-Ready](https://dev.to/jonothora)

## License

MIT