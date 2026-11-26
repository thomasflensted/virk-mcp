#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CvrClient } from "./client.js";
import { createServer } from "./server.js";

const client = new CvrClient({
  baseUrl: process.env.CVR_BASE_URL,
  username: process.env.CVR_USERNAME,
  password: process.env.CVR_PASSWORD,
});

if (!client.hasCredentials) {
  console.error("cvr-mcp: CVR_USERNAME/CVR_PASSWORD not set; only list_financial_reports will work.");
}

await createServer(client).connect(new StdioServerTransport());
