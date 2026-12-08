export type NetflixMediaType = "Series" | "Movie";

export type NetflixItem = {
  id: string;
  netflixId: string | null;
  title: string;
  type: NetflixMediaType;
  year: number;
  rating: string;
  runtime: string;
  categories: string[];
  synopsis: string;
  trailerId: string | null;
  netflixUrl: string;
  custom?: boolean;
};

export const NETFLIX_CATEGORIES = [
  "All",
  "Trending",
  "TV Shows",
  "Movies",
  "Action",
  "Sci-Fi",
  "Thriller",
  "Comedy",
  "Anime",
  "My List",
] as const;

export type NetflixCategory = (typeof NETFLIX_CATEGORIES)[number];

export const NETFLIX_CATALOG: NetflixItem[] = [
  {
    id: "nf-80057281",
    netflixId: "80057281",
    title: "Stranger Things",
    type: "Series",
    year: 2016,
    rating: "TV-14",
    runtime: "4 Seasons",
    categories: ["Trending", "TV Shows", "Sci-Fi", "Thriller"],
    synopsis:
      "When a young boy vanishes in Hawkins, Indiana, his friends uncover a secret experiment, supernatural forces, and a mysterious girl with extraordinary powers.",
    trailerId: "b9EkMc79ZSU",
    netflixUrl: "https://www.netflix.com/title/80057281",
  },
  {
    id: "nf-81040344",
    netflixId: "81040344",
    title: "Squid Game",
    type: "Series",
    year: 2021,
    rating: "TV-MA",
    runtime: "2 Seasons",
    categories: ["Trending", "TV Shows", "Thriller", "Action"],
    synopsis:
      "Hundreds of cash-strapped players accept a strange invitation to compete in children's games for a life-changing prize—with deadly high stakes.",
    trailerId: "oqxAJKy0ii4",
    netflixUrl: "https://www.netflix.com/title/81040344",
  },
  {
    id: "nf-81231974",
    netflixId: "81231974",
    title: "Wednesday",
    type: "Series",
    year: 2022,
    rating: "TV-14",
    runtime: "1 Season",
    categories: ["Trending", "TV Shows", "Comedy", "Thriller"],
    synopsis:
      "Smart, sarcastic, and a little dead inside, Wednesday Addams investigates a murder spree while navigating new friends and foes at Nevermore Academy.",
    trailerId: "Di310WS8zLk",
    netflixUrl: "https://www.netflix.com/title/81231974",
  },
  {
    id: "nf-80217863",
    netflixId: "80217863",
    title: "ONE PIECE",
    type: "Series",
    year: 2023,
    rating: "TV-14",
    runtime: "1 Season",
    categories: ["Trending", "TV Shows", "Action", "Comedy"],
    synopsis:
      "With his straw hat and ragtag crew, young pirate Monkey D. Luffy sets sail on an epic voyage across the Grand Line in search of legendary treasure.",
    trailerId: "Ades3pQbeh8",
    netflixUrl: "https://www.netflix.com/title/80217863",
  },
  {
    id: "nf-81435684",
    netflixId: "81435684",
    title: "Arcane",
    type: "Series",
    year: 2021,
    rating: "TV-14",
    runtime: "2 Seasons",
    categories: ["Trending", "TV Shows", "Action", "Sci-Fi", "Anime"],
    synopsis:
      "Amid the escalating conflict between twin cities Piltover and Zaun, two sisters fight on rival sides of a war over arcane magic and clashing beliefs.",
    trailerId: "fXmAurh012s",
    netflixUrl: "https://www.netflix.com/title/81435684",
  },
  {
    id: "nf-80230399",
    netflixId: "80230399",
    title: "Extraction",
    type: "Movie",
    year: 2020,
    rating: "R",
    runtime: "1h 57m",
    categories: ["Trending", "Movies", "Action", "Thriller"],
    synopsis:
      "A hardened black-market mercenary embarks on the deadliest mission of his career when hired to rescue the kidnapped son of an international crime lord.",
    trailerId: "L6P3nI6VnlY",
    netflixUrl: "https://www.netflix.com/title/80230399",
  },
  {
    id: "nf-81458416",
    netflixId: "81458416",
    title: "Glass Onion: A Knives Out Mystery",
    type: "Movie",
    year: 2022,
    rating: "PG-13",
    runtime: "2h 20m",
    categories: ["Trending", "Movies", "Comedy", "Thriller"],
    synopsis:
      "World-famous detective Benoit Blanc travels to a private Greek island to peel back the layers of a mystery involving a tech billionaire and his eclectic friends.",
    trailerId: "gj5ibYSz8C0",
    netflixUrl: "https://www.netflix.com/title/81458416",
  },
  {
    id: "nf-81161626",
    netflixId: "81161626",
    title: "Red Notice",
    type: "Movie",
    year: 2021,
    rating: "PG-13",
    runtime: "1h 58m",
    categories: ["Movies", "Action", "Comedy"],
    synopsis:
      "In the world of international crime, an Interpol agent attempts to hunt down and capture the world's most wanted art thief with an unlikely partner.",
    trailerId: "Pj0wz7zu3Ms",
    netflixUrl: "https://www.netflix.com/title/81161626",
  },
  {
    id: "nf-80189685",
    netflixId: "80189685",
    title: "The Witcher",
    type: "Series",
    year: 2019,
    rating: "TV-MA",
    runtime: "3 Seasons",
    categories: ["TV Shows", "Action", "Sci-Fi"],
    synopsis:
      "Geralt of Rivia, a mutated monster-hunter for hire, journeys toward his destiny in a turbulent world where people often prove more wicked than beasts.",
    trailerId: "ndl1W4ltcmg",
    netflixUrl: "https://www.netflix.com/title/80189685",
  },
  {
    id: "nf-80192098",
    netflixId: "80192098",
    title: "Money Heist",
    type: "Series",
    year: 2017,
    rating: "TV-MA",
    runtime: "5 Parts",
    categories: ["TV Shows", "Action", "Thriller"],
    synopsis:
      "Eight thieves take hostages and lock themselves in the Royal Mint of Spain as a criminal mastermind manipulates the police to carry out his plan.",
    trailerId: "_InqQJRqGW4",
    netflixUrl: "https://www.netflix.com/title/80192098",
  },
  {
    id: "nf-81002370",
    netflixId: "81002370",
    title: "Cobra Kai",
    type: "Series",
    year: 2018,
    rating: "TV-14",
    runtime: "6 Seasons",
    categories: ["TV Shows", "Action", "Comedy"],
    synopsis:
      "Decades after the tournament that changed their lives, the rivalry between Johnny Lawrence and Daniel LaRusso reignites in a new generation of karate.",
    trailerId: "xCwwxNbtK6Y",
    netflixUrl: "https://www.netflix.com/title/81002370",
  },
  {
    id: "nf-70264888",
    netflixId: "70264888",
    title: "Black Mirror",
    type: "Series",
    year: 2011,
    rating: "TV-MA",
    runtime: "6 Seasons",
    categories: ["TV Shows", "Sci-Fi", "Thriller"],
    synopsis:
      "This sci-fi anthology series explores a twisted, high-tech near-future where humanity's greatest innovations and darkest instincts collide.",
    trailerId: "jDiYGjp5iFg",
    netflixUrl: "https://www.netflix.com/title/70264888",
  },
  {
    id: "nf-81054853",
    netflixId: "81054853",
    title: "Cyberpunk: Edgerunners",
    type: "Series",
    year: 2022,
    rating: "TV-MA",
    runtime: "1 Season",
    categories: ["TV Shows", "Anime", "Sci-Fi", "Action"],
    synopsis:
      "In a dystopia riddled with corruption and cybernetic implants, a talented but reckless street kid strives to become a mercenary outlaw—an edgerunner.",
    trailerId: "JtqIas3bYhg",
    netflixUrl: "https://www.netflix.com/title/81054853",
  },
  {
    id: "nf-80196789",
    netflixId: "80196789",
    title: "Bird Box",
    type: "Movie",
    year: 2018,
    rating: "R",
    runtime: "2h 4m",
    categories: ["Movies", "Thriller", "Sci-Fi"],
    synopsis:
      "Five years after an ominous unseen presence drives most of society to chaos, a survivor and her two children make a desperate bid to reach safety blindfolded.",
    trailerId: "o2AsIXSh2xo",
    netflixUrl: "https://www.netflix.com/title/80196789",
  },
  {
    id: "nf-81260280",
    netflixId: "81260280",
    title: "All Quiet on the Western Front",
    type: "Movie",
    year: 2022,
    rating: "R",
    runtime: "2h 28m",
    categories: ["Movies", "Action", "Thriller"],
    synopsis:
      "When 17-year-old Paul joins the Western Front in World War I, his initial excitement is soon shattered by the grim reality of life in the trenches.",
    trailerId: "hf8EYbVxtCY",
    netflixUrl: "https://www.netflix.com/title/81260280",
  },
  {
    id: "nf-80232398",
    netflixId: "80232398",
    title: "Bridgerton",
    type: "Series",
    year: 2020,
    rating: "TV-MA",
    runtime: "3 Seasons",
    categories: ["TV Shows", "Comedy"],
    synopsis:
      "The eight close-knit siblings of the Bridgerton family look for love and happiness in London high society under the watchful eye of Lady Whistledown.",
    trailerId: "gpv7ayf_tyE",
    netflixUrl: "https://www.netflix.com/title/80232398",
  },
];

const MY_LIST_KEY = "coolerup:netflix-mylist";
const CUSTOM_ITEMS_KEY = "coolerup:netflix-custom-titles";

/** Pull a numeric Netflix title id out of a Netflix link or raw id. */
export function extractNetflixId(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (/^\d{5,12}$/.test(input)) return input;
  try {
    const withProto = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "netflix.com" && !host.endsWith(".netflix.com")) return null;
    const match = /\/(?:title|watch)\/(\d{5,12})\b/i.exec(parsed.pathname);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Validate and normalize a Netflix title link to `https://www.netflix.com/title/<id>`. */
export function normalizeNetflixUrl(raw: string): string | null {
  const id = extractNetflixId(raw);
  if (!id) return null;
  return `https://www.netflix.com/title/${id}`;
}

/** Crisp YouTube trailer thumbnail for a Netflix item when a trailer id is available. */
export function netflixThumbnailUrl(item: Pick<NetflixItem, "trailerId">): string | null {
  if (!item.trailerId) return null;
  return `https://i.ytimg.com/vi/${encodeURIComponent(item.trailerId)}/hqdefault.jpg`;
}

export function filterNetflixItems(
  items: NetflixItem[],
  category: NetflixCategory,
  search: string,
  myListIds: Set<string>,
): NetflixItem[] {
  const q = search.trim().toLowerCase();
  return items.filter((item) => {
    if (category === "My List" && !myListIds.has(item.id)) return false;
    if (category !== "All" && category !== "My List") {
      const matchesCat =
        item.categories.includes(category) ||
        (category === "TV Shows" && item.type === "Series") ||
        (category === "Movies" && item.type === "Movie");
      if (!matchesCat) return false;
    }
    if (!q) return true;
    const haystack = `${item.title} ${item.synopsis} ${item.categories.join(" ")} ${item.type} ${item.year}`.toLowerCase();
    return haystack.includes(q);
  });
}

export function readMyList(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(MY_LIST_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveMyList(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MY_LIST_KEY, JSON.stringify(ids));
  } catch {
    /* ignore storage quota failures */
  }
}

export function readCustomNetflixItems(): NetflixItem[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(CUSTOM_ITEMS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is NetflixItem => {
        if (!x || typeof x !== "object") return false;
        const item = x as Record<string, unknown>;
        return (
          typeof item["id"] === "string" &&
          typeof item["title"] === "string" &&
          typeof item["netflixUrl"] === "string" &&
          normalizeNetflixUrl(item["netflixUrl"]) !== null
        );
      })
      .map((item) => ({ ...item, custom: true }));
  } catch {
    return [];
  }
}

export function saveCustomNetflixItems(items: NetflixItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_ITEMS_KEY, JSON.stringify(items));
  } catch {
    /* ignore storage quota failures */
  }
}
