import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CvrClient } from "./client.js";
import { createServer } from "./server.js";

const company = {
  Vrvirksomhed: {
    cvrNummer: 12345678,
    reklamebeskyttet: false,
    telefonNummer: [{ kontaktoplysning: "11223344", hemmelig: false, periode: { gyldigFra: "2010-01-01", gyldigTil: null } }],
    elektroniskPost: [{ kontaktoplysning: "secret@x.dk", hemmelig: true, periode: { gyldigTil: null } }],
    livsforloeb: [{ periode: { gyldigFra: "2010-01-01", gyldigTil: null } }],
    virksomhedMetadata: {
      nyesteNavn: { navn: "Testfirma ApS" },
      sammensatStatus: "Aktiv",
      stiftelsesDato: "2010-01-01",
      nyesteVirksomhedsform: { kortBeskrivelse: "APS", langBeskrivelse: "Anpartsselskab" },
      nyesteHovedbranche: { branchekode: "620100", branchetekst: "Computerprogrammering" },
      nyesteBeliggenhedsadresse: {
        vejnavn: "Vestergade",
        husnummerFra: 12,
        bogstavFra: "B",
        postnummer: 8000,
        postdistrikt: "Aarhus C",
        kommune: { kommuneKode: 751, kommuneNavn: "AARHUS" },
      },
      nyesteErstMaanedsbeskaeftigelse: { aar: 2026, maaned: 9, antalAnsatte: 14, antalAarsvaerk: 12 },
      antalPenheder: 1,
    },
    deltagerRelation: [
      {
        deltager: { enhedsNummer: 4000001, enhedstype: "PERSON", navne: [{ navn: "Jens Hansen", periode: { gyldigTil: null } }] },
        organisationer: [
          {
            hovedtype: "LEDELSESORGAN",
            organisationsNavn: [{ navn: "Direktion", periode: { gyldigTil: null } }],
            medlemsData: [
              {
                attributter: [
                  { type: "FUNKTION", vaerdier: [{ vaerdi: "Direktør", periode: { gyldigFra: "2015-03-01", gyldigTil: null } }] },
                ],
              },
            ],
          },
        ],
      },
      {
        deltager: { enhedsNummer: 4000002, enhedstype: "PERSON", navne: [{ navn: "Former Boss", periode: { gyldigTil: null } }] },
        organisationer: [
          {
            hovedtype: "LEDELSESORGAN",
            medlemsData: [
              { attributter: [{ type: "FUNKTION", vaerdier: [{ vaerdi: "Direktør", periode: { gyldigFra: "2010-01-01", gyldigTil: "2015-02-28" } }] }] },
            ],
          },
        ],
      },
    ],
  },
};

function setup(responses: unknown[], opts: { credentials?: boolean } = {}) {
  const requests: Array<{ url: string; body: any; auth?: string }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(init.body as string), auth: (init.headers as any).Authorization });
    return new Response(JSON.stringify(responses.shift()), { status: 200 });
  }) as unknown as typeof fetch;
  const cvr = new CvrClient({
    fetchImpl,
    ...(opts.credentials === false ? {} : { username: "u", password: "p" }),
  });
  return { cvr, requests };
}

async function connect(cvr: CvrClient) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([createServer(cvr).connect(a), client.connect(b)]);
  return client;
}

const parse = (r: any) => JSON.parse(r.content[0].text);
const hits = (...sources: unknown[]) => ({ hits: { total: sources.length, hits: sources.map((s, i) => ({ _id: String(i), _source: s })) } });

describe("cvr-mcp", () => {
  it("lists the tools", async () => {
    const client = await connect(setup([]).cvr);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "get_company",
      "get_production_unit",
      "list_financial_reports",
      "raw_search",
      "search_companies",
      "search_people",
    ]);
  });

  it("get_company returns current details only", async () => {
    const { cvr, requests } = setup([hits(company)]);
    const client = await connect(cvr);
    const result = parse(await client.callTool({ name: "get_company", arguments: { cvr: "12345678" } }));

    expect(requests[0].url).toBe("http://distribution.virk.dk/cvr-permanent/virksomhed/_search");
    expect(requests[0].auth).toBe("Basic " + Buffer.from("u:p").toString("base64"));
    expect(requests[0].body.query).toEqual({ term: { "Vrvirksomhed.cvrNummer": 12345678 } });
    expect(result).toMatchObject({
      cvr: 12345678,
      name: "Testfirma ApS",
      form: "Anpartsselskab",
      industry: { code: "620100", text: "Computerprogrammering" },
      address: "Vestergade 12B, 8000 Aarhus C",
      employees: { period: "2026-9", count: 14, fullTimeEquivalents: 12 },
      phone: ["11223344"],
      email: [],
      people: [{ name: "Jens Hansen", roles: [{ role: "Direktør", since: "2015-03-01" }] }],
    });
    expect(result.people).toHaveLength(1);
  });

  it("search_companies builds filters and returns total", async () => {
    const { cvr, requests } = setup([{ hits: { total: 523, hits: [{ _id: "1", _source: company }] } }]);
    const client = await connect(cvr);
    const result = parse(
      await client.callTool({ name: "search_companies", arguments: { name: "test", postalCode: "8000", industryCode: "62" } }),
    );
    const { bool } = requests[0].body.query;
    expect(bool.must).toHaveLength(1);
    expect(bool.filter).toContainEqual({ prefix: { "Vrvirksomhed.virksomhedMetadata.nyesteHovedbranche.branchekode": "62" } });
    expect(result.total).toBe(523);
    expect(result.results[0].name).toBe("Testfirma ApS");
  });

  it("reports missing credentials as a tool error", async () => {
    const client = await connect(setup([], { credentials: false }).cvr);
    const result: any = await client.callTool({ name: "get_company", arguments: { cvr: "12345678" } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/CVR_USERNAME/);
  });

  it("list_financial_reports works without credentials", async () => {
    const report = {
      cvrNummer: 12345678,
      offentliggoerelsestidspunkt: "2026-05-01T10:00:00Z",
      regnskab: { regnskabsperiode: { startDato: "2025-01-01", slutDato: "2025-12-31" } },
      dokumenter: [{ dokumentType: "AARSRAPPORT", dokumentMimeType: "application/pdf", dokumentUrl: "http://example/r.pdf" }],
    };
    const { cvr, requests } = setup([hits(report)], { credentials: false });
    const client = await connect(cvr);
    const result = parse(await client.callTool({ name: "list_financial_reports", arguments: { cvr: "12345678" } }));
    expect(requests[0].url).toMatch(/\/offentliggoerelser\/_search$/);
    expect(result.results[0]).toMatchObject({ period: { start: "2025-01-01", end: "2025-12-31" } });
  });

  it("raw_search caps size", async () => {
    const { cvr, requests } = setup([hits()]);
    const client = await connect(cvr);
    await client.callTool({ name: "raw_search", arguments: { index: "deltager", body: { query: { match_all: {} }, size: 1000 } } });
    expect(requests[0].body.size).toBe(25);
  });
});
