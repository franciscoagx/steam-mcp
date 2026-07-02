# Steam MCP

An MCP server that provides normalized Steam profile data to AI assistants such as OpenClaw, Claude Desktop, Cursor, and other MCP-compatible clients.

It wraps the public Steam Web API and exposes simple tools for resolving Steam identities and retrieving player snapshots.

## What it does

- Resolves a Steam identity from:
  - `steamId64`
  - a Steam profile URL
  - a Steam vanity name
  - environment variables such as `STEAM_ID64`, `STEAM_PROFILE_URL`, or `STEAM_VANITY_NAME`
- Fetches:
  - player summary
  - owned games
  - recently played games
- Returns a normalized snapshot that any MCP client can consume

## Limitations

The public Steam Web API does not expose:

- wishlist
- reviews
- screenshots
- friends' private data
- followed games

These features require other services or scraping.

## Tools

### resolve_steam_identity

Resolves any of the following into a canonical Steam identity:

- SteamID64
- Steam profile URL
- Vanity URL

Returns:

- SteamID64
- display name
- profile URL
- avatar
- visibility state

---

### fetch_steam_snapshot

Fetches a normalized Steam snapshot containing:

- player profile
- owned games
- recently played games
- normalized metadata

## Features

- Steam profile resolution
- Owned library retrieval
- Recently played games
- Normalized JSON responses
- No database required
- Stateless
- MCP-native

## Runtime requirements

- Node.js 18+
- `STEAM_API_KEY` must be available to the runtime
- For automatic profile fetching, provide a SteamID64, vanity name, or profile URL

## Local usage

Install dependencies:

```bash
npm install
```

Start the MCP server:

```bash
npm start
```

Example MCP config:

```json
{
  "mcpServers": {
    "steam-mcp": {
      "command": "node",
      "args": ["./scripts/steam-mcp.js"],
      "env": {
        "STEAM_API_KEY": "your_steam_api_key"
      }
    }
  }
}
```
