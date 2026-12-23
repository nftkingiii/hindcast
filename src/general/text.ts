/** Small text helpers shared by the general routes. */

export const fold = (s: string): string =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const words = (s: string): string[] => fold(s).split(" ").filter(Boolean);

const FILLER = new Set(["the", "a", "an", "of", "fc", "f", "c", "cf", "afc", "sc", "club", "team", "national", "football", "mens", "womens", "men", "women", "cricket", "season"]);

export const nameWords = (s: string): string[] => words(s).filter((w) => !FILLER.has(w) && !/^\d+$/.test(w));

const ALIASES: Record<string, string> = {
  "man city": "manchester city", "man utd": "manchester united", "man united": "manchester united", spurs: "tottenham hotspur",
  psg: "paris saint germain", usa: "united states", us: "united states", uk: "united kingdom", barca: "barcelona",
  "inter milan": "inter", dems: "democratic", democrats: "democratic", republicans: "republican", gop: "republican",
  conservatives: "conservative", tories: "conservative", liberals: "liberal",
};

/**
 * Do two names refer to the same side? Every word of the shorter must appear in the longer
 * ("Chiefs" / "Kansas City Chiefs"), but a lone word that is only a place or qualifier is not enough.
 */
export function sameName(a: string, b: string): boolean {
  const norm = (s: string) => nameWords(ALIASES[fold(s)] ?? s);
  const x = norm(a);
  const y = norm(b);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (!short.every((w) => long.includes(w))) return false;
  if (short.length === long.length) return true;
  // "United", "City", "New" alone name nothing
  return !(short.length === 1 && /^(united|city|new|real|state|san|los|north|south|west|east|indian|korea|republic)$/.test(short[0]!));
}

export const sentences = (text: string): string[] =>
  text
    .replace(/==+[^=\n]*==+/g, "\n")
    // "Roe v. Wade", "U.S. Senate" and "Mr. Smith" do not end a sentence
    .split(/(?<=[.!?])(?<!\b(?:v|vs|U\.S|U\.K|Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|No|Gen|Sen|Rep|[A-Z])\.)\s+(?=[A-Z0-9"“])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20 && s.length < 600);

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const longDay = (day: string): string => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
