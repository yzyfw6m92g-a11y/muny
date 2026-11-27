import type { ZoneRef } from "./types";

// City (or region) names → IANA zone. Several names may share a line, separated by commas.
const CITIES = `
new york,nyc,boston,washington,washington dc,miami,atlanta,philadelphia,detroit,orlando,pittsburgh:America/New_York
toronto,montreal,ottawa:America/Toronto
chicago,dallas,houston,austin,minneapolis,new orleans,nashville,kansas city,st louis,san antonio:America/Chicago
denver,salt lake city,boulder:America/Denver
phoenix:America/Phoenix
los angeles,san francisco,seattle,san diego,las vegas,portland,san jose,silicon valley,california:America/Los_Angeles
vancouver:America/Vancouver
calgary,edmonton:America/Edmonton
winnipeg:America/Winnipeg
halifax:America/Halifax
anchorage,alaska:America/Anchorage
honolulu,hawaii:Pacific/Honolulu
mexico city:America/Mexico_City
bogota,bogotá:America/Bogota
lima:America/Lima
santiago:America/Santiago
buenos aires:America/Argentina/Buenos_Aires
sao paulo,são paulo,rio de janeiro,rio,brasilia:America/Sao_Paulo
caracas:America/Caracas
havana:America/Havana
panama,panama city:America/Panama
san juan,puerto rico:America/Puerto_Rico
montevideo:America/Montevideo
quito:America/Guayaquil
la paz:America/La_Paz
london,edinburgh,manchester,glasgow,birmingham,uk:Europe/London
dublin:Europe/Dublin
lisbon,porto:Europe/Lisbon
madrid,barcelona,valencia:Europe/Madrid
paris,lyon,marseille:Europe/Paris
brussels:Europe/Brussels
amsterdam,rotterdam:Europe/Amsterdam
berlin,munich,frankfurt,hamburg,cologne,stuttgart,germany:Europe/Berlin
zurich,zürich,geneva,bern,basel:Europe/Zurich
vienna:Europe/Vienna
rome,milan,naples,turin:Europe/Rome
prague:Europe/Prague
warsaw,krakow,kraków:Europe/Warsaw
budapest:Europe/Budapest
copenhagen:Europe/Copenhagen
stockholm:Europe/Stockholm
oslo:Europe/Oslo
helsinki:Europe/Helsinki
athens:Europe/Athens
istanbul,ankara:Europe/Istanbul
kyiv,kiev:Europe/Kyiv
bucharest:Europe/Bucharest
sofia:Europe/Sofia
belgrade:Europe/Belgrade
zagreb:Europe/Zagreb
moscow,st petersburg,saint petersburg:Europe/Moscow
reykjavik:Atlantic/Reykjavik
luxembourg:Europe/Luxembourg
tallinn:Europe/Tallinn
riga:Europe/Riga
vilnius:Europe/Vilnius
minsk:Europe/Minsk
cairo:Africa/Cairo
lagos:Africa/Lagos
nairobi:Africa/Nairobi
johannesburg,cape town,pretoria,durban:Africa/Johannesburg
casablanca,rabat:Africa/Casablanca
accra:Africa/Accra
addis ababa:Africa/Addis_Ababa
algiers:Africa/Algiers
tunis:Africa/Tunis
dar es salaam:Africa/Dar_es_Salaam
kampala:Africa/Kampala
kinshasa:Africa/Kinshasa
dubai,abu dhabi,uae:Asia/Dubai
riyadh,jeddah:Asia/Riyadh
doha,qatar:Asia/Qatar
kuwait,kuwait city:Asia/Kuwait
tel aviv,jerusalem:Asia/Jerusalem
tehran:Asia/Tehran
baghdad:Asia/Baghdad
amman:Asia/Amman
beirut:Asia/Beirut
muscat:Asia/Muscat
karachi,lahore,islamabad:Asia/Karachi
mumbai,delhi,new delhi,bangalore,bengaluru,chennai,hyderabad,kolkata,pune,india:Asia/Kolkata
dhaka:Asia/Dhaka
colombo:Asia/Colombo
kathmandu:Asia/Kathmandu
tashkent:Asia/Tashkent
almaty:Asia/Almaty
bangkok:Asia/Bangkok
hanoi,ho chi minh,ho chi minh city,saigon:Asia/Ho_Chi_Minh
jakarta:Asia/Jakarta
singapore:Asia/Singapore
kuala lumpur:Asia/Kuala_Lumpur
manila:Asia/Manila
hong kong:Asia/Hong_Kong
shanghai,beijing,shenzhen,guangzhou,china:Asia/Shanghai
taipei:Asia/Taipei
seoul,korea:Asia/Seoul
tokyo,osaka,kyoto,yokohama,japan:Asia/Tokyo
ulaanbaatar:Asia/Ulaanbaatar
yangon:Asia/Yangon
phnom penh:Asia/Phnom_Penh
kabul:Asia/Kabul
baku:Asia/Baku
tbilisi:Asia/Tbilisi
yerevan:Asia/Yerevan
sydney,melbourne,canberra:Australia/Sydney
brisbane:Australia/Brisbane
adelaide:Australia/Adelaide
perth:Australia/Perth
darwin:Australia/Darwin
hobart:Australia/Hobart
auckland,wellington,new zealand:Pacific/Auckland
fiji:Pacific/Fiji
`;

// Abbreviations are read as "the time people on that clock keep", so EST and EDT are both
// New York time whatever the season.
const ABBREVIATIONS = `
utc,gmt,z,zulu:UTC
est,edt,et,eastern,eastern time:America/New_York
cst,cdt,ct,central,central time:America/Chicago
mst,mdt,mt,mountain,mountain time:America/Denver
pst,pdt,pt,pacific,pacific time:America/Los_Angeles
akst,akdt:America/Anchorage
hst:Pacific/Honolulu
ast,adt:America/Halifax
bst:Europe/London
wet,west:Europe/Lisbon
cet,cest:Europe/Paris
eet,eest:Europe/Athens
msk:Europe/Moscow
ist:Asia/Kolkata
pkt:Asia/Karachi
gst:Asia/Dubai
ict:Asia/Bangkok
wib:Asia/Jakarta
sgt:Asia/Singapore
hkt:Asia/Hong_Kong
jst:Asia/Tokyo
kst:Asia/Seoul
aest,aedt:Australia/Sydney
acst,acdt:Australia/Adelaide
awst:Australia/Perth
nzst,nzdt:Pacific/Auckland
brt:America/Sao_Paulo
art:America/Argentina/Buenos_Aires
sast:Africa/Johannesburg
eat:Africa/Nairobi
wat:Africa/Lagos
`;

const ZONES = new Map<string, { id: string; abbr: boolean }>();
let maxWords = 1;
for (const [table, abbr] of [
  [CITIES, false],
  [ABBREVIATIONS, true],
] as const) {
  for (const line of table.trim().split("\n")) {
    const at = line.lastIndexOf(":");
    const id = line.slice(at + 1);
    for (const name of line.slice(0, at).split(",")) {
      ZONES.set(name, { id, abbr });
      maxWords = Math.max(maxWords, name.split(" ").length);
    }
  }
}

const titleCase = (s: string) => s.replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/**
 * Longest zone name starting at `words[0]` (`new york`, `PST`, `UTC+5:30` arrives pre-joined).
 */
export function lookupZone(words: string[]): { zone: ZoneRef; len: number } | undefined {
  const lower = words.map((w) => w.toLowerCase());
  for (let len = Math.min(maxWords, lower.length); len >= 1; len--) {
    const key = lower.slice(0, len).join(" ");
    const hit = ZONES.get(key);
    if (hit) {
      const label = hit.abbr && key.length <= 4 ? key.toUpperCase() : titleCase(key);
      return { zone: { id: hit.id, label }, len };
    }
  }
  return undefined;
}

/** `UTC+2`, `GMT-5`, `UTC+5:30` → a fixed-offset zone. */
export function fixedOffsetZone(text: string): ZoneRef | undefined {
  const m = /^(?:utc|gmt)([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(text);
  if (!m) return undefined;
  const hours = Number(m[2]);
  const minutes = Number(m[3] ?? 0);
  if (hours > 14 || minutes > 59) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  const id = `UTC${m[1]}${pad(hours)}:${pad(minutes)}`;
  return { id, label: `UTC${m[1]}${hours}${minutes ? `:${pad(minutes)}` : ""}` };
}

/** Every zone name, for autocomplete. */
export function zoneCatalog(): { name: string; id: string }[] {
  return [...ZONES.entries()].map(([name, z]) => ({
    name: z.abbr && name.length <= 4 ? name.toUpperCase() : titleCase(name),
    id: z.id,
  }));
}
