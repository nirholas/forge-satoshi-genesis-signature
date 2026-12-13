#!/usr/bin/env node
// Forge Satoshi Genesis Signature MCP server over stdio.
//
//   npx -y @nirholas/forge-satoshi-genesis-signature
//
// Hosted, with nothing to install: https://forge-satoshi-genesis-signature.nirholas.workers.dev/mcp
import { serveStdio } from '@nirholas/agent-api-kit/stdio';
import server from '../src/server.js';

serveStdio(server);
