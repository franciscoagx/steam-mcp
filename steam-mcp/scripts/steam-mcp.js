#!/usr/bin/env node
'use strict';

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { ListToolsRequestSchema, CallToolRequestSchema, ErrorCode, McpError } = require('@modelcontextprotocol/sdk/types.js');

const SERVER_NAME = 'steam-mcp';
const SERVER_VERSION = '0.1.0';

const toolDefinitions = [
  {
    name: 'resolve_steam_identity',
    description:
      'Resolve a Steam profile URL, vanity name, or SteamID64 to a canonical Steam identity.',
    inputSchema: {
      type: 'object',
      properties: {
        steamId64: { type: 'string' },
        profileUrl: { type: 'string' },
        vanityName: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fetch_steam_snapshot',
    description:
      'Fetch a normalized Steam profile snapshot from the public Steam Web API.',
    inputSchema: {
      type: 'object',
      properties: {
        steamId64: { type: 'string' },
        profileUrl: { type: 'string' },
        vanityName: { type: 'string' },
        includeOwnedGames: { type: 'boolean' },
        includeRecentlyPlayed: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
];

async function main() {
  const server = new Server(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: toolDefinitions };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params?.name;
    const args =
      request.params && request.params.arguments && typeof request.params.arguments === 'object'
        ? request.params.arguments
        : {};

    if (name === 'resolve_steam_identity') {
      const resolved = await resolveSteamIdentity(args);
      return toTextToolResult(resolved);
    }

    if (name === 'fetch_steam_snapshot') {
      const snapshot = await fetchSteamSnapshot(args);
      return toTextToolResult(snapshot);
    }

    throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${String(name)}`);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

async function resolveSteamIdentity(args) {
  const key = resolveIdentityInput(args);

  if (looksLikeSteamId64(key.steamId64)) {
    const profile = await getPlayerSummary(key.steamId64);
    return {
      steamId64: key.steamId64,
      personaName: profile?.personaname ?? null,
      profileUrl: profileUrlForSteamId(key.steamId64),
      avatarUrl: profile?.avatarfull ?? null,
      communityVisibilityState: profile?.communityvisibilitystate ?? null,
      lastLogoff: profile?.lastlogoff ?? null,
    };
  }

  if (key.vanityName) {
    const steamId64 = await resolveVanityName(key.vanityName);
    const profile = await getPlayerSummary(steamId64);
    return {
      steamId64,
      personaName: profile?.personaname ?? null,
      profileUrl: profileUrlForSteamId(steamId64),
      vanityName: key.vanityName,
      avatarUrl: profile?.avatarfull ?? null,
      communityVisibilityState: profile?.communityvisibilitystate ?? null,
      lastLogoff: profile?.lastlogoff ?? null,
    };
  }

  throw new Error(
    'Provide steamId64, profileUrl, vanityName, or set STEAM_ID64 / STEAM_PROFILE_URL / STEAM_VANITY_NAME.',
  );
}

async function fetchSteamSnapshot(args) {
  const identity = await resolveSteamIdentity(args);
  const includeOwnedGames = args?.includeOwnedGames !== false;
  const includeRecentlyPlayed = args?.includeRecentlyPlayed !== false;
  const now = new Date().toISOString();

  const [profile, ownedGamesResponse, recentGamesResponse] = await Promise.all([
    getPlayerSummary(identity.steamId64),
    includeOwnedGames ? getOwnedGames(identity.steamId64) : Promise.resolve(null),
    includeRecentlyPlayed ? getRecentlyPlayedGames(identity.steamId64) : Promise.resolve(null),
  ]);

  const ownedGames = normalizeOwnedGames(ownedGamesResponse?.games ?? []);
  const recentGames = normalizeOwnedGames(recentGamesResponse?.games ?? []);

  const notes = [];
  if (profile?.personastate !== undefined) {
    notes.push(`Persona state: ${describePersonaState(profile.personastate)}`);
  }
  if (recentGames.length > 0) {
    notes.push(
      `Recently played: ${recentGames
        .slice(0, 5)
        .map((game) => game.name)
        .join(', ')}`,
    );
  }
  notes.push(
    'Wishlist is not exposed by the public Steam Web API; add wishlist items manually or through a Steam Store integration.',
  );

  const summaryParts = [
    identity.personaName || profile?.personaname || identity.steamId64,
    `owned games: ${ownedGames.length}`,
  ];
  if (recentGames.length > 0) {
    summaryParts.push(`recently played: ${recentGames.length}`);
  }

  return {
    identity,
    snapshot: {
      displayName: profile?.personaname ?? identity.personaName ?? null,
      ownedGames,
      favoriteGames: [],
      dislikedGames: [],
      wishlist: [],
      preferences: [],
      notes,
      summary: `Steam snapshot for ${summaryParts.join(', ')}.`,
      lastSyncedAt: now,
    },
    provenance: {
      source: 'steam-mcp',
      fetchedAt: now,
      ownedGamesFetched: includeOwnedGames,
      recentGamesFetched: includeRecentlyPlayed,
      limitations: ['wishlist', 'favorite_games'],
    },
  };
}

async function getPlayerSummary(steamId64) {
  const response = await steamApi('ISteamUser/GetPlayerSummaries/v2/', {
    steamids: steamId64,
  });
  return response?.response?.players?.[0] ?? null;
}

async function getOwnedGames(steamId64) {
  const response = await steamApi('IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId64,
    include_appinfo: '1',
    include_played_free_games: '1',
    format: 'json',
  });
  return response?.response ?? null;
}

async function getRecentlyPlayedGames(steamId64) {
  const response = await steamApi('IPlayerService/GetRecentlyPlayedGames/v1/', {
    steamid: steamId64,
  });
  return response?.response ?? null;
}

async function resolveVanityName(vanityName) {
  const response = await steamApi('ISteamUser/ResolveVanityURL/v1/', {
    vanityurl: vanityName,
  });
  if (response?.response?.success !== 1 || !response?.response?.steamid) {
    throw new Error(`Could not resolve vanity name: ${vanityName}`);
  }
  return response.response.steamid;
}

async function steamApi(methodPath, params) {
  const apiKey = resolveApiKey();
  const url = new URL(`https://api.steampowered.com/${methodPath}`);
  url.searchParams.set('key', apiKey);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'steam-mcp/0.1.0',
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Steam API request failed for ${methodPath}: ${response.status} ${response.statusText}`);
  }

  const json = await response.json();
  if (!json || typeof json !== 'object') {
    throw new Error(`Steam API returned an invalid payload for ${methodPath}`);
  }

  return json;
}

function resolveApiKey() {
  const key = process.env.STEAM_API_KEY;
  if (!key) {
    throw new Error('Missing STEAM_API_KEY in the runtime environment.');
  }
  return key;
}

function resolveIdentityInput(args) {
  const steamId64 = normalizeText(args?.steamId64) || normalizeText(process.env.STEAM_ID64);
  const profileUrl =
    normalizeText(args?.profileUrl) ||
    normalizeText(process.env.STEAM_PROFILE_URL) ||
    normalizeText(process.env.STEAM_VANITY_URL);
  const vanityName =
    normalizeText(args?.vanityName) ||
    normalizeText(process.env.STEAM_VANITY_NAME);

  const parsedFromProfile = parseSteamProfileUrl(profileUrl);
  return {
    steamId64: steamId64 || parsedFromProfile?.steamId64 || null,
    vanityName: vanityName || parsedFromProfile?.vanityName || null,
  };
}

function parseSteamProfileUrl(value) {
  if (!value) {
    return null;
  }

  const profilesMatch = value.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
  if (profilesMatch) {
    return { steamId64: profilesMatch[1], vanityName: null };
  }

  const vanityMatch = value.match(/steamcommunity\.com\/id\/([^/?#]+)/i);
  if (vanityMatch) {
    return { steamId64: null, vanityName: decodeURIComponent(vanityMatch[1]) };
  }

  if (/^\d{17}$/.test(value)) {
    return { steamId64: value, vanityName: null };
  }

  return { steamId64: null, vanityName: value };
}

function normalizeOwnedGames(games) {
  if (!Array.isArray(games)) {
    return [];
  }

  return games
    .map((game) => {
      if (!game || typeof game !== 'object') {
        return null;
      }

      const appId = Number(game.appid);
      const name = typeof game.name === 'string' && game.name.trim().length > 0 ? game.name.trim() : `App ${appId}`;
      const playtimeHours =
        typeof game.playtime_forever === 'number' ? roundToTwo(game.playtime_forever / 60) : undefined;

      return {
        appId: Number.isFinite(appId) ? appId : undefined,
        name,
        genres: [],
        tags: [],
        platforms: ['pc'],
        playtimeHours,
        storeUrl: Number.isFinite(appId) ? `https://store.steampowered.com/app/${appId}/` : undefined,
      };
    })
    .filter(Boolean)
    .sort((left, right) => {
      const leftPlaytime = typeof left.playtimeHours === 'number' ? left.playtimeHours : 0;
      const rightPlaytime = typeof right.playtimeHours === 'number' ? right.playtimeHours : 0;
      return rightPlaytime - leftPlaytime;
    });
}

function profileUrlForSteamId(steamId64) {
  return `https://steamcommunity.com/profiles/${steamId64}/`;
}

function describePersonaState(state) {
  const states = {
    0: 'offline',
    1: 'online',
    2: 'busy',
    3: 'away',
    4: 'snooze',
    5: 'looking to trade',
    6: 'looking to play',
  };
  return states[state] || `unknown (${state})`;
}

function normalizeText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim();
}

function looksLikeSteamId64(value) {
  return typeof value === 'string' && /^\d{17}$/.test(value);
}

function roundToTwo(value) {
  return Math.round(value * 100) / 100;
}

function toTextToolResult(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
