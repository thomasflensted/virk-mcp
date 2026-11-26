# cvr-mcp

An MCP server for querying the Danish CVR business register (Erhvervsstyrelsen / virk.dk) through its official
[system-til-system](https://datacvr.virk.dk/artikel/system-til-system-adgang-til-cvr-data) Elasticsearch API.
Add it to Claude (or any MCP client) and ask things like *"Who are the directors of CVR 10150817?"* or
*"How many active IT companies are there in 8000 Aarhus C?"*

## Tools

| Tool | What it does |
| --- | --- |
| `get_company` | One company by CVR number: name, status, form, industry, address, employees, contact info, current directors/board/owners |
| `search_companies` | Search by name, postal code, municipality code, DB07 industry code (prefix ok); returns `total` for counting |
| `get_production_unit` | A P-unit by P-number, or all P-units of a CVR number |
| `search_people` | Directors, board members and owners by name or `enhedsNummer`, with their current company roles |
| `list_financial_reports` | Published annual reports for a CVR number, newest first, with PDF/XBRL links |
| `raw_search` | Read-only Elasticsearch `_search` against any CVR index, for aggregations and anything else (size capped at 25) |

Responses are trimmed to current values. The raw CVR documents carry the full history of every field and are large.

## Credentials

The CVR indices need a free username and password from Erhvervsstyrelsen. Request access through the
CVR self-service on virk.dk ("System-til-system adgang til CVR-data"). The annual-report index
(`offentliggoerelser`) is public, so `list_financial_reports` works without credentials.

| Variable | Default |
| --- | --- |
| `CVR_USERNAME` | — |
| `CVR_PASSWORD` | — |
| `CVR_BASE_URL` | `http://distribution.virk.dk` |

## Setup

```sh
npm install
npm run build
```

### Claude Code

```sh
claude mcp add cvr -e CVR_USERNAME=... -e CVR_PASSWORD=... -- node /absolute/path/to/cvr-mcp/dist/index.js
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "cvr": {
      "command": "node",
      "args": ["/absolute/path/to/cvr-mcp/dist/index.js"],
      "env": { "CVR_USERNAME": "...", "CVR_PASSWORD": "..." }
    }
  }
}
```

## Development

```sh
npm test        # vitest, against a mocked endpoint
npm run build
```

## Data use

CVR data includes personal data about directors and owners. Your access agreement with Erhvervsstyrelsen sets how
you may use and store it. Respect `advertisingProtected` (reklamebeskyttelse) before using contact details for
marketing.
