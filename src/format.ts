// Turns raw CVR Elasticsearch documents into compact objects that fit an LLM's context.
// The raw documents carry the full history of every field; we keep current values only.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

interface Periode {
  gyldigFra?: string | null;
  gyldigTil?: string | null;
}

const isCurrent = (p?: Periode) => !p || p.gyldigTil == null;

function current<T extends { periode?: Periode }>(items?: T[]): T | undefined {
  if (!items?.length) return undefined;
  return items.find((i) => isCurrent(i.periode)) ?? items[items.length - 1];
}

export function formatAddress(a: Any): string | undefined {
  if (!a) return undefined;
  if (a.fritekst) return a.fritekst;
  const street = [a.vejnavn, [a.husnummerFra, a.bogstavFra].filter(Boolean).join("")].filter(Boolean).join(" ");
  const unit = [a.etage, a.sidedoer].filter(Boolean).join(" ");
  const city = [a.postnummer, a.postdistrikt].filter(Boolean).join(" ");
  const parts = [a.conavn ? `c/o ${a.conavn}` : undefined, [street, unit].filter(Boolean).join(", "), city];
  return parts.filter(Boolean).join(", ") || undefined;
}

function contacts(items: Any[] | undefined): string[] {
  return (items ?? []).filter((c) => isCurrent(c.periode) && !c.hemmelig).map((c) => c.kontaktoplysning);
}

/** Roles (direktør, bestyrelsesmedlem, ejer, …) from a CVR `organisationer` array, current only. */
function roles(organisationer: Any[] | undefined): Array<{ role: string; since?: string; ownershipShare?: string }> {
  const out: Array<{ role: string; since?: string; ownershipShare?: string }> = [];
  for (const org of organisationer ?? []) {
    const orgName = current<Any>(org.organisationsNavn)?.navn ?? org.hovedtype;
    for (const member of org.medlemsData ?? []) {
      const attrs: Any[] = member.attributter ?? [];
      const fn = attrs.find((a) => a.type === "FUNKTION");
      const share = attrs.find((a) => a.type === "EJERANDEL_PROCENT");
      const fnValue = current<Any>(fn?.vaerdier);
      if (fn && fnValue && !isCurrent(fnValue.periode)) continue; // role has ended
      const shareValue = current<Any>(share?.vaerdier);
      out.push({
        role: fnValue?.vaerdi ?? orgName,
        since: fnValue?.periode?.gyldigFra ?? undefined,
        ownershipShare: shareValue && isCurrent(shareValue.periode) ? shareValue.vaerdi : undefined,
      });
    }
  }
  return out;
}

export function companySummary(src: Any) {
  const v = src?.Vrvirksomhed ?? src;
  const m = v?.virksomhedMetadata ?? {};
  return {
    cvr: v?.cvrNummer,
    name: m.nyesteNavn?.navn,
    status: m.sammensatStatus,
    form: m.nyesteVirksomhedsform?.langBeskrivelse ?? m.nyesteVirksomhedsform?.kortBeskrivelse,
    industry: m.nyesteHovedbranche
      ? { code: m.nyesteHovedbranche.branchekode, text: m.nyesteHovedbranche.branchetekst }
      : undefined,
    address: formatAddress(m.nyesteBeliggenhedsadresse),
    municipality: m.nyesteBeliggenhedsadresse?.kommune?.kommuneNavn,
    founded: m.stiftelsesDato,
  };
}

export function companyDetails(src: Any) {
  const v = src?.Vrvirksomhed ?? src;
  const m = v?.virksomhedMetadata ?? {};
  const employees = m.nyesteErstMaanedsbeskaeftigelse ?? m.nyesteKvartalsbeskaeftigelse ?? m.nyesteAarsbeskaeftigelse;

  const people = (v?.deltagerRelation ?? [])
    .map((rel: Any) => ({
      name: current<Any>(rel.deltager?.navne)?.navn,
      unitNumber: rel.deltager?.enhedsNummer,
      type: rel.deltager?.enhedstype, // PERSON or VIRKSOMHED
      roles: roles(rel.organisationer),
    }))
    .filter((p: Any) => p.roles.length > 0);

  return {
    ...companySummary(src),
    otherNames: (v?.binavne ?? []).filter((n: Any) => isCurrent(n.periode)).map((n: Any) => n.navn),
    secondaryIndustries: [m.nyesteBibranche1, m.nyesteBibranche2, m.nyesteBibranche3]
      .filter(Boolean)
      .map((b: Any) => ({ code: b.branchekode, text: b.branchetekst })),
    employees: employees
      ? {
          period: [employees.aar, employees.kvartal ?? employees.maaned].filter((x) => x != null).join("-"),
          count: employees.antalAnsatte ?? employees.intervalKodeAntalAnsatte,
          fullTimeEquivalents: employees.antalAarsvaerk ?? employees.intervalKodeAntalAarsvaerk,
        }
      : undefined,
    productionUnits: m.antalPenheder ?? (v?.penheder ?? []).filter((p: Any) => isCurrent(p.periode)).length,
    email: contacts(v?.elektroniskPost),
    phone: contacts(v?.telefonNummer),
    website: contacts(v?.hjemmeside),
    advertisingProtected: v?.reklamebeskyttet,
    ended: current<Any>(v?.livsforloeb)?.periode?.gyldigTil ?? undefined,
    people,
  };
}

export function productionUnit(src: Any) {
  const p = src?.VrproduktionsEnhed ?? src;
  const m = p?.produktionsEnhedMetadata ?? {};
  return {
    pNumber: p?.pNummer,
    name: m.nyesteNavn?.navn,
    status: m.sammensatStatus,
    cvr: m.nyesteCvrNummerRelation ?? current<Any>(p?.virksomhedsrelation)?.cvrNummer,
    industry: m.nyesteHovedbranche
      ? { code: m.nyesteHovedbranche.branchekode, text: m.nyesteHovedbranche.branchetekst }
      : undefined,
    address: formatAddress(m.nyesteBeliggenhedsadresse),
    municipality: m.nyesteBeliggenhedsadresse?.kommune?.kommuneNavn,
    email: contacts(p?.elektroniskPost),
    phone: contacts(p?.telefonNummer),
  };
}

export function participant(src: Any) {
  const d = src?.Vrdeltagerperson ?? src;
  const companies = (d?.virksomhedSummariskRelation ?? [])
    .map((rel: Any) => ({
      cvr: rel.virksomhed?.cvrNummer,
      name: current<Any>(rel.virksomhed?.navne)?.navn,
      roles: roles(rel.organisationer),
    }))
    .filter((c: Any) => c.roles.length > 0);
  return {
    unitNumber: d?.enhedsNummer,
    type: d?.enhedstype,
    name: current<Any>(d?.navne)?.navn,
    companies,
  };
}

export function financialReport(src: Any) {
  return {
    cvr: src?.cvrNummer,
    caseNumber: src?.sagsNummer,
    publishedAt: src?.offentliggoerelsestidspunkt,
    type: src?.offentliggoerelsestype,
    period: src?.regnskab?.regnskabsperiode
      ? { start: src.regnskab.regnskabsperiode.startDato, end: src.regnskab.regnskabsperiode.slutDato }
      : undefined,
    documents: (src?.dokumenter ?? []).map((d: Any) => ({
      type: d.dokumentType,
      mimeType: d.dokumentMimeType,
      url: d.dokumentUrl,
    })),
  };
}
