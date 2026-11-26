import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CvrClient, CvrError, type Index } from "./client.js";
import { companyDetails, companySummary, financialReport, participant, productionUnit } from "./format.js";

const MAX_RAW_CHARS = 60_000;

const V = "Vrvirksomhed";
const VM = `${V}.virksomhedMetadata`;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown) {
  const message = err instanceof CvrError || err instanceof Error ? err.message : String(err);
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

async function run<T>(fn: () => Promise<T>) {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

const cvrNumber = z
  .string()
  .regex(/^\d{8}$/, "A CVR number is 8 digits")
  .describe("8-digit CVR number, e.g. 10150817");

export function createServer(client: CvrClient): McpServer {
  const server = new McpServer({ name: "cvr-mcp", version: "0.1.0" });

  server.registerTool(
    "get_company",
    {
      title: "Get company",
      description:
        "Look up one Danish company in the CVR register by CVR number. Returns current name, status, form, industry, address, employees, contact info and the people/companies in roles such as director, board member or owner.",
      inputSchema: { cvr: cvrNumber },
    },
    ({ cvr }) =>
      run(async () => {
        const res = await client.search("virksomhed", {
          query: { term: { [`${V}.cvrNummer`]: Number(cvr) } },
          size: 1,
        });
        if (!res.hits.length) throw new Error(`No company found with CVR ${cvr}`);
        return companyDetails(res.hits[0]._source);
      }),
  );

  server.registerTool(
    "search_companies",
    {
      title: "Search companies",
      description:
        "Search Danish companies in the CVR register by name and/or filters. Returns compact summaries; use get_company for details. `total` is the full match count, so this also answers 'how many …' questions.",
      inputSchema: {
        name: z.string().optional().describe("Company name or part of it (all words must match)"),
        postalCode: z.string().regex(/^\d{4}$/).optional().describe("4-digit postal code, e.g. 8000"),
        municipalityCode: z
          .string()
          .regex(/^\d{1,3}$/)
          .optional()
          .describe("Municipality code, e.g. 101 (København), 751 (Aarhus)"),
        industryCode: z
          .string()
          .regex(/^\d{1,6}$/)
          .optional()
          .describe("DB07 industry code. 6 digits matches exactly; fewer digits matches as prefix (e.g. 62 = IT)"),
        activeOnly: z.boolean().default(true).describe("Only companies with status Aktiv/Normal"),
        limit: z.number().int().min(1).max(50).default(10),
        offset: z.number().int().min(0).max(3000).default(0),
      },
    },
    (args) =>
      run(async () => {
        const must: unknown[] = [];
        const filter: unknown[] = [];
        if (args.name) must.push({ match: { [`${VM}.nyesteNavn.navn`]: { query: args.name, operator: "and" } } });
        if (args.postalCode)
          filter.push({ term: { [`${VM}.nyesteBeliggenhedsadresse.postnummer`]: Number(args.postalCode) } });
        if (args.municipalityCode)
          filter.push({ term: { [`${VM}.nyesteBeliggenhedsadresse.kommune.kommuneKode`]: Number(args.municipalityCode) } });
        if (args.industryCode) {
          const field = `${VM}.nyesteHovedbranche.branchekode`;
          filter.push(
            args.industryCode.length === 6
              ? { term: { [field]: args.industryCode } }
              : { prefix: { [field]: args.industryCode } },
          );
        }
        if (args.activeOnly) {
          filter.push({ terms: { [`${VM}.sammensatStatus`]: ["Aktiv", "Normal", "aktiv", "normal", "AKTIV", "NORMAL"] } });
        }
        if (!must.length && !filter.length) throw new Error("Give at least a name or one filter");

        const res = await client.search("virksomhed", {
          query: { bool: { must, filter } },
          from: args.offset,
          size: args.limit,
          _source: [`${V}.cvrNummer`, `${VM}`],
        });
        return { total: res.total, results: res.hits.map((h) => companySummary(h._source)) };
      }),
  );

  server.registerTool(
    "get_production_unit",
    {
      title: "Get production unit",
      description:
        "Look up a production unit (P-enhed, a physical workplace of a company) by P-number, or list the production units of a company by CVR number.",
      inputSchema: {
        pNumber: z.string().regex(/^\d{10}$/).optional().describe("10-digit P-number"),
        cvr: cvrNumber.optional().describe("List all production units belonging to this CVR number"),
        limit: z.number().int().min(1).max(50).default(20),
      },
    },
    ({ pNumber, cvr, limit }) =>
      run(async () => {
        if (!pNumber && !cvr) throw new Error("Give a pNumber or a cvr");
        const query = pNumber
          ? { term: { "VrproduktionsEnhed.pNummer": Number(pNumber) } }
          : { term: { "VrproduktionsEnhed.produktionsEnhedMetadata.nyesteCvrNummerRelation": Number(cvr) } };
        const res = await client.search("produktionsenhed", { query, size: pNumber ? 1 : limit });
        return { total: res.total, results: res.hits.map((h) => productionUnit(h._source)) };
      }),
  );

  server.registerTool(
    "search_people",
    {
      title: "Search people and owners",
      description:
        "Search participants in the CVR register (directors, board members, owners, founders) by name. Returns each match with the companies they currently hold a role in. Use `unitNumber` to fetch one exactly.",
      inputSchema: {
        name: z.string().optional().describe("Full or partial name; all words must match"),
        unitNumber: z.string().regex(/^\d+$/).optional().describe("The participant's enhedsNummer"),
        limit: z.number().int().min(1).max(25).default(10),
      },
    },
    ({ name, unitNumber, limit }) =>
      run(async () => {
        if (!name && !unitNumber) throw new Error("Give a name or a unitNumber");
        const query = unitNumber
          ? { term: { "Vrdeltagerperson.enhedsNummer": Number(unitNumber) } }
          : { match: { "Vrdeltagerperson.navne.navn": { query: name, operator: "and" } } };
        const res = await client.search("deltager", { query, size: unitNumber ? 1 : limit });
        return { total: res.total, results: res.hits.map((h) => participant(h._source)) };
      }),
  );

  server.registerTool(
    "list_financial_reports",
    {
      title: "List financial reports",
      description:
        "List a company's published annual reports (regnskaber), newest first, with links to the PDF/XBRL documents.",
      inputSchema: {
        cvr: cvrNumber,
        limit: z.number().int().min(1).max(25).default(5),
      },
    },
    ({ cvr, limit }) =>
      run(async () => {
        const res = await client.search("offentliggoerelser", {
          query: { term: { cvrNummer: Number(cvr) } },
          sort: [{ offentliggoerelsestidspunkt: { order: "desc" } }],
          size: limit,
        });
        return { total: res.total, results: res.hits.map((h) => financialReport(h._source)) };
      }),
  );

  server.registerTool(
    "raw_search",
    {
      title: "Raw Elasticsearch search",
      description:
        "Escape hatch: run a read-only Elasticsearch _search against a CVR index, for questions the other tools can't answer (aggregations, counts by field, unusual filters). Field paths are prefixed, e.g. Vrvirksomhed.virksomhedMetadata.nyesteHovedbranche.branchekode. Prefer the specific tools; output is truncated.",
      inputSchema: {
        index: z.enum(["virksomhed", "produktionsenhed", "deltager", "offentliggoerelser"]),
        body: z
          .record(z.string(), z.unknown())
          .describe("Elasticsearch request body: query, aggs, sort, _source, size (max 25)"),
      },
    },
    ({ index, body }) =>
      run(async () => {
        const size = Math.min(Number(body.size ?? 10), 25);
        const res = await client.search(index as Index, { ...body, size });
        const text = JSON.stringify(res);
        return text.length > MAX_RAW_CHARS
          ? { truncated: true, note: "Narrow _source or lower size", data: text.slice(0, MAX_RAW_CHARS) }
          : res;
      }),
  );

  return server;
}
