// Sample rows are examples only. A staff request for any city and state
// is saved from that request. This file does not search the web and does
// not read a secret. Nothing here is published.

const commonsImage = (fileName) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(fileName)}?width=960`;

export const draftCatalogLimit =
  "This route looks up public pages for the city in the request, then public museums, zoos, parks, libraries, gardens, and festivals if those pages have no listings. It does not use a paid API key or a secret. Listings are saved as PENDING_REVIEW and are not published. If that search finds nothing, Atlanta requests use the built-in example rows, and any other city is drafted from the request text.";

const sampleCategoryWords = {
  SPORTS: ["sports", "sport"],
  EDUCATION: ["education", "learn", "learning"],
  ARTS_AND_CRAFTS: ["arts", "art", "craft", "crafts", "puppet"],
  MUSIC: ["music", "concert"],
  RECREATION: ["recreation"],
  READING_AND_LITERACY: ["reading", "literacy", "books", "storytime"],
  STEM_AND_TECHNOLOGY: ["stem", "science", "technology"],
};

const categorySearch = {
  SPORTS: ["sports", "sport", "soccer", "swim", "swimming"],
  EDUCATION: ["education", "learn", "learning", "museum"],
  ARTS_AND_CRAFTS: ["arts", "art", "craft", "crafts", "puppet"],
  MUSIC: ["music", "concert"],
  RECREATION: ["recreation", "zoo", "garden", "parade"],
  READING_AND_LITERACY: [
    "reading",
    "literacy",
    "books",
    "storytime",
    "library",
  ],
  STEM_AND_TECHNOLOGY: ["stem", "science", "technology", "dinosaur"],
};

const categoryLabels = {
  SPORTS: "Sports",
  EDUCATION: "Education",
  ARTS_AND_CRAFTS: "Arts and crafts",
  MUSIC: "Music",
  RECREATION: "Recreation",
  READING_AND_LITERACY: "Reading and literacy",
  STEM_AND_TECHNOLOGY: "STEM and technology",
};

const states = {
  alabama: ["AL", "America/Chicago"],
  alaska: ["AK", "America/Anchorage"],
  arizona: ["AZ", "America/Phoenix"],
  arkansas: ["AR", "America/Chicago"],
  california: ["CA", "America/Los_Angeles"],
  colorado: ["CO", "America/Denver"],
  connecticut: ["CT", "America/New_York"],
  delaware: ["DE", "America/New_York"],
  "district of columbia": ["DC", "America/New_York"],
  florida: ["FL", "America/New_York"],
  georgia: ["GA", "America/New_York"],
  hawaii: ["HI", "Pacific/Honolulu"],
  idaho: ["ID", "America/Boise"],
  illinois: ["IL", "America/Chicago"],
  indiana: ["IN", "America/Indiana/Indianapolis"],
  iowa: ["IA", "America/Chicago"],
  kansas: ["KS", "America/Chicago"],
  kentucky: ["KY", "America/New_York"],
  louisiana: ["LA", "America/Chicago"],
  maine: ["ME", "America/New_York"],
  maryland: ["MD", "America/New_York"],
  massachusetts: ["MA", "America/New_York"],
  michigan: ["MI", "America/Detroit"],
  minnesota: ["MN", "America/Chicago"],
  mississippi: ["MS", "America/Chicago"],
  missouri: ["MO", "America/Chicago"],
  montana: ["MT", "America/Denver"],
  nebraska: ["NE", "America/Chicago"],
  nevada: ["NV", "America/Los_Angeles"],
  "new hampshire": ["NH", "America/New_York"],
  "new jersey": ["NJ", "America/New_York"],
  "new mexico": ["NM", "America/Denver"],
  "new york": ["NY", "America/New_York"],
  "north carolina": ["NC", "America/New_York"],
  "north dakota": ["ND", "America/Chicago"],
  ohio: ["OH", "America/New_York"],
  oklahoma: ["OK", "America/Chicago"],
  oregon: ["OR", "America/Los_Angeles"],
  pennsylvania: ["PA", "America/New_York"],
  "rhode island": ["RI", "America/New_York"],
  "south carolina": ["SC", "America/New_York"],
  "south dakota": ["SD", "America/Chicago"],
  tennessee: ["TN", "America/Chicago"],
  texas: ["TX", "America/Chicago"],
  utah: ["UT", "America/Denver"],
  vermont: ["VT", "America/New_York"],
  virginia: ["VA", "America/New_York"],
  washington: ["WA", "America/Los_Angeles"],
  "west virginia": ["WV", "America/New_York"],
  wisconsin: ["WI", "America/Chicago"],
  wyoming: ["WY", "America/Denver"],
};

const stateByAbbr = Object.fromEntries(
  Object.entries(states).map(([name, [abbr, timezone]]) => [
    abbr,
    { name, timezone },
  ]),
);

const genericWords = new Set([
  "add",
  "and",
  "the",
  "with",
  "for",
  "in",
  "of",
  "on",
  "to",
  "a",
  "an",
  "or",
  "area",
  "metro",
  "atlanta",
  "child",
  "children",
  "kid",
  "kids",
  "friendly",
  "family",
  "families",
  "event",
  "events",
  "activity",
  "activities",
  "include",
  "including",
  "publicly",
  "public",
  "sourced",
  "source",
  "images",
  "image",
  "picture",
  "pictures",
  "photo",
  "photos",
  "date",
  "dates",
  "time",
  "times",
  "age",
  "ages",
  "please",
  "some",
  "new",
  "local",
  "from",
  "into",
  "near",
]);

const months = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

export const draftCatalog = [
  {
    kind: "activity",
    title: "Zoo Atlanta",
    categoryCode: "RECREATION",
    date: "2026-12-05",
    startTime: "09:00",
    endTime: "17:00",
    minimumAgeMonths: 0,
    maximumAgeMonths: 143,
    age: "Birth through 11 years. Child admission is ages 3–11. Children under 3 are free. Children under 12 must be with an adult.",
    venue: "Zoo Atlanta",
    address: "800 Cherokee Avenue SE, Atlanta, GA 30315",
    city: "Atlanta",
    postalCode: "30315",
    ticketed: true,
    registrationUrl: "https://zooatlanta.org/visit/",
    imageUrl: commonsImage("Zoo Atlanta African Savanna.jpg"),
    imageAlt:
      "African savanna at Zoo Atlanta. Public photo from Wikimedia Commons.",
    summary: "Visit the animals at Zoo Atlanta in Grant Park.",
    keywords: ["zoo", "animals", "grant park"],
  },
  {
    kind: "activity",
    title: "Children's Museum of Atlanta",
    categoryCode: "EDUCATION",
    date: "2026-12-05",
    startTime: "09:30",
    endTime: "16:30",
    minimumAgeMonths: 0,
    maximumAgeMonths: 107,
    age: "Birth through 8 years. Exhibits are planned for children 8 and younger.",
    venue: "Children's Museum of Atlanta",
    address: "275 Centennial Olympic Park Drive NW, Atlanta, GA 30313",
    city: "Atlanta",
    postalCode: "30313",
    ticketed: true,
    registrationUrl: "https://childrensmuseumatlanta.org/plan-your-visit/",
    imageUrl: commonsImage("Children's Museum of Atlanta.jpg"),
    imageAlt:
      "Children's Museum of Atlanta. Public photo from Wikimedia Commons.",
    summary:
      "Hands-on exhibits for young children beside Centennial Olympic Park.",
    keywords: ["museum", "toddler", "downtown", "play"],
  },
  {
    kind: "activity",
    title: "Fernbank Museum of Natural History",
    categoryCode: "STEM_AND_TECHNOLOGY",
    date: "2026-12-05",
    startTime: "10:00",
    endTime: "17:00",
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "All ages.",
    venue: "Fernbank Museum of Natural History",
    address: "767 Clifton Road NE, Atlanta, GA 30307",
    city: "Atlanta",
    postalCode: "30307",
    ticketed: true,
    registrationUrl: "https://fernbankmuseum.org/",
    imageUrl: commonsImage("Fernbank Museum - Atlanta - Flickr - hyku (1).jpg"),
    imageAlt:
      "Fernbank Museum of Natural History. Public photo from Wikimedia Commons.",
    summary:
      "Dinosaurs, WildWoods, and the natural history exhibits at Fernbank.",
    keywords: ["fernbank", "dinosaur", "dinosaurs", "nature", "museum"],
  },
  {
    kind: "activity",
    title: "Lou Glenn Children's Garden",
    categoryCode: "RECREATION",
    date: "2026-12-05",
    startTime: "09:00",
    endTime: "15:00",
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "Children's garden. Children 2 and under do not need a ticket.",
    venue: "Atlanta Botanical Garden",
    address: "1345 Piedmont Avenue NE, Atlanta, GA 30309",
    city: "Atlanta",
    postalCode: "30309",
    ticketed: true,
    registrationUrl: "https://atlantabg.org/garden-guide/family-adventure/",
    imageUrl: commonsImage(
      "Atlanta Botanical Garden - Atlanta, Georgia (7030020463).jpg",
    ),
    imageAlt: "Atlanta Botanical Garden. Public photo from Wikimedia Commons.",
    summary:
      "Play in the Lou Glenn Children's Garden at the Atlanta Botanical Garden.",
    keywords: ["garden", "botanical", "piedmont", "play"],
  },
  {
    kind: "event",
    title: "Garden Lights, Holiday Nights",
    categoryCode: "RECREATION",
    date: "2026-12-05",
    startTime: "17:00",
    endTime: "23:00",
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "All ages. Children 2 and under do not need a ticket.",
    venue: "Atlanta Botanical Garden",
    address: "1345 Piedmont Avenue NE, Atlanta, GA 30309",
    city: "Atlanta",
    postalCode: "30309",
    ticketed: true,
    registrationUrl:
      "https://atlantabg.org/plan-your-visit/atlanta-garden-calendar/garden-lights-holiday-nights/",
    imageUrl: commonsImage(
      "Atlanta Botanical Garden - Atlanta, Georgia (7030020463).jpg",
    ),
    imageAlt: "Atlanta Botanical Garden. Public photo from Wikimedia Commons.",
    summary:
      "Evening holiday lights at the Atlanta Botanical Garden. Last entry is 11 p.m.",
    keywords: ["garden", "lights", "holiday", "botanical", "piedmont"],
  },
  {
    kind: "event",
    title: "Sparkle Sandy Springs Parade",
    categoryCode: "RECREATION",
    date: "2026-12-06",
    startTime: "18:00",
    endTime: null,
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "All ages.",
    venue: "Sparkle Sandy Springs Parade",
    address: "Mount Vernon Highway and Lake Forrest Drive, Sandy Springs, GA",
    city: "Sandy Springs",
    postalCode: null,
    ticketed: false,
    registrationUrl: null,
    imageUrl: null,
    imageAlt: null,
    summary:
      "Sparkle Sandy Springs parade, followed by a tree and menorah lighting.",
    keywords: ["parade", "sparkle", "sandy springs", "holiday"],
  },
];

const clip = (value, max) => {
  const text = String(value || "")
    .trim()
    .replace(/\s+/g, " ");
  if (text.length <= max) return text;
  return text.slice(0, max).trim();
};

const titleCase = (value) =>
  String(value || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");

const stateFrom = (raw) => {
  const value = String(raw || "")
    .toLowerCase()
    .replace(/\./g, "")
    .trim();
  if (states[value]) {
    const [abbr, timezone] = states[value];
    return { name: titleCase(value), abbr, timezone };
  }
  const found = stateByAbbr[value.toUpperCase()];
  if (!found) return null;
  return {
    name: titleCase(found.name),
    abbr: value.toUpperCase(),
    timezone: found.timezone,
  };
};

const statePattern = Object.keys(states)
  .sort((a, b) => b.length - a.length)
  .join("|");

const cityWords = "([a-z][a-z.'-]*(?:\\s+[a-z][a-z.'-]*){0,3})";

const placeFrom = (cityRaw, stateRaw) => {
  const state = stateFrom(stateRaw);
  if (!state) return null;
  const city = titleCase(String(cityRaw || "").replace(/^(the|a|an)\s+/i, ""));
  if (!city || months[city.toLowerCase()]) return null;
  return {
    city,
    stateName: state.name,
    stateAbbr: state.abbr,
    timezone: state.timezone,
    label: `${city}, ${state.name}`,
  };
};

const tidyCity = (raw) => {
  let words = String(raw || "")
    .trim()
    .split(/\s+/);
  const lastIn = words.findLastIndex((word) => word.toLowerCase() === "in");
  if (lastIn >= 0 && lastIn < words.length - 1) words = words.slice(lastIn + 1);
  while (words.length > 1 && genericWords.has(words[0].toLowerCase()))
    words.shift();
  return words.join(" ");
};

export const readPlace = (request) => {
  const text = String(request || "");
  const stateTail = `(${statePattern}|[a-z]{2}|d\\.c\\.)`;
  const comma = new RegExp(`\\b${cityWords}\\s*,\\s*${stateTail}\\b`, "ig");
  const found = [];
  for (const match of text.matchAll(comma)) {
    const place = placeFrom(tidyCity(match[1]), match[2]);
    if (place) found.push(place);
  }
  if (found.length > 0) {
    const specific = found.find((place) => !isSamplePlace(place));
    return specific || found[0];
  }

  const spaced = new RegExp(
    `\\b(?:in|at|near)\\s+(?:the\\s+)?${cityWords}\\s+(${statePattern})\\b`,
    "i",
  );
  const spacedMatch = text.match(spaced);
  if (spacedMatch) {
    const place = placeFrom(spacedMatch[1], spacedMatch[2]);
    if (place) return place;
  }

  const cityOnly = text.match(
    /\b(?:in|at|near)\s+(?:the\s+)?([a-z][^,.]{0,80})/i,
  );
  if (!cityOnly) return null;
  const stop =
    /^(and|for|with|on|from|at|ages?|include|including|image|images|photo|photos|date|dates|time|times)$/i;
  const kept = [];
  for (const word of cityOnly[1].trim().split(/\s+/)) {
    const bare = word.replace(/[^a-z.'-]/gi, "");
    if (!bare || stop.test(bare)) break;
    kept.push(bare);
    if (kept.length === 3) break;
  }
  const city = titleCase(kept.join(" "));
  if (!city || months[city.toLowerCase()] || city.length < 3) return null;
  return {
    city,
    stateName: "",
    stateAbbr: "",
    timezone: "America/New_York",
    label: city,
  };
};

const isSamplePlace = (place) => {
  if (!place) return false;
  const city = place.city.toLowerCase();
  return city.includes("atlanta") || city.includes("sandy springs");
};

const tokensOf = (request) => {
  const words =
    String(request || "")
      .toLowerCase()
      .match(/[a-z0-9]+/g) || [];
  return words.filter((word) => word.length >= 3 && !genericWords.has(word));
};

const allowsKind = (request, kind) => {
  const text = String(request || "").toLowerCase();
  const wantsActivity = /\bactivit/.test(text);
  const wantsEvent = /\bevents?\b/.test(text);
  if (wantsActivity === wantsEvent) return true;
  return wantsActivity ? kind === "activity" : kind === "event";
};

const haystack = (item) =>
  [
    ...item.keywords,
    ...(sampleCategoryWords[item.categoryCode] || []),
    item.city,
    item.venue,
    item.title,
  ]
    .join(" ")
    .toLowerCase();

const tokenHits = (item, token) => {
  const words = haystack(item)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.includes(token)) return true;
  return token.length >= 4 && words.some((word) => word.includes(token));
};

const sampleMatches = (request, place) => {
  const placeWords = new Set(
    `${place?.city || ""} ${place?.stateName || ""} ${place?.stateAbbr || ""}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 2),
  );
  const tokens = tokensOf(request).filter((token) => !placeWords.has(token));
  return draftCatalog
    .filter((item) => {
      if (!allowsKind(request, item.kind)) return false;
      if (tokens.length === 0) return true;
      return tokens.some((token) => tokenHits(item, token));
    })
    .map((item) => ({
      ...item,
      origin: "sample",
      timezone: "America/New_York",
    }));
};

const pad = (value) => String(value).padStart(2, "0");

const isoDate = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad(month)}-${pad(day)}`;
};

const readDate = (request) => {
  const text = String(request || "");
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (slash)
    return isoDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  const named = text.match(
    new RegExp(
      `\\b(${Object.keys(months).join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,)?\\s+(20\\d{2})\\b`,
      "i",
    ),
  );
  if (named)
    return isoDate(
      Number(named[3]),
      months[named[1].toLowerCase()],
      Number(named[2]),
    );
  return null;
};

const fallbackDate = () => {
  const now = new Date();
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;
};

const clockFrom = (token) => {
  const match = String(token || "").match(
    /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i,
  );
  if (!match) return null;
  if (!match[2] && !match[3]) return null;
  let hour = Number(match[1]);
  const minute = match[2] || "00";
  if (Number(minute) > 59 || hour > 23) return null;
  const suffix = match[3] ? match[3].toLowerCase() : "";
  if (suffix === "pm" && hour < 12) hour += 12;
  if (suffix === "am" && hour === 12) hour = 0;
  if (hour > 23) return null;
  return `${pad(hour)}:${minute}`;
};

const readTimes = (request) => {
  const text = String(request || "");
  const rangeRe =
    /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:to|-|–)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/gi;
  for (const range of text.matchAll(rangeRe)) {
    if (!/:|am|pm/i.test(range[1]) && !/:|am|pm/i.test(range[2])) continue;
    const endSuffix = (range[2].match(/am|pm/i) || [])[0];
    const startToken =
      /am|pm/i.test(range[1]) || !endSuffix
        ? range[1]
        : `${range[1]} ${endSuffix}`;
    const start = clockFrom(startToken);
    const end = clockFrom(range[2]);
    if (start) return { start, end };
  }
  const one = text.match(
    /\b(\d{1,2}:\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm))\b/i,
  );
  if (!one) return { start: null, end: null };
  return { start: clockFrom(one[1]), end: null };
};

const readAges = (request) => {
  const text = String(request || "");
  if (/\ball ages\b/i.test(text)) {
    return {
      minimumAgeMonths: 0,
      maximumAgeMonths: null,
      age: "All ages.",
      given: true,
    };
  }
  const span = text.match(
    /\b(?:ages?|aged)?\s*(\d{1,2})\s*(?:-|to|through)\s*(\d{1,2})\s*(?:years?|yrs?)?\b/i,
  );
  if (span && Number(span[1]) <= Number(span[2]) && Number(span[2]) <= 18) {
    const minimum = Number(span[1]);
    const maximum = Number(span[2]);
    return {
      minimumAgeMonths: minimum * 12,
      maximumAgeMonths: maximum * 12 + 11,
      age: `Ages ${minimum} through ${maximum} years.`,
      given: true,
    };
  }
  const plus = text.match(/\bages?\s*(\d{1,2})\s*\+/i);
  if (plus && Number(plus[1]) <= 18) {
    return {
      minimumAgeMonths: Number(plus[1]) * 12,
      maximumAgeMonths: null,
      age: `Ages ${plus[1]} and up.`,
      given: true,
    };
  }
  const under = text.match(/\bunder\s+(\d{1,2})\b/i);
  if (under && Number(under[1]) > 0 && Number(under[1]) <= 18) {
    return {
      minimumAgeMonths: 0,
      maximumAgeMonths: Number(under[1]) * 12 - 1,
      age: `Under ${under[1]} years.`,
      given: true,
    };
  }
  return {
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "Ages were not in the request.",
    given: false,
  };
};

const readImage = (request) => {
  const match = String(request || "").match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  const url = match[0].replace(/[),.;]+$/, "");
  if (url.length > 1500) return null;
  const hinted = /\b(image|images|photo|photos|picture|pictures)\b/i.test(
    request,
  );
  const looks = /\.(jpe?g|png|webp|gif)(?:\?|#|$)/i.test(url);
  if (!hinted && !looks) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    if (parsed.username || parsed.password) return null;
  } catch {
    return null;
  }
  return url;
};

const readTitle = (request) => {
  const quoted = String(request || "").match(/["“]([^"”]{3,180})["”]/);
  if (quoted) return quoted[1].trim();
  const called = String(request || "").match(
    /\b(?:called|named|titled)\s+([^.,;]{3,180})/i,
  );
  if (called) return called[1].trim();
  return null;
};

const readVenue = (request) => {
  const match = String(request || "").match(
    /\bat\s+(?!\d)([a-z0-9][^.,;\n]{2,80}?)(?=\s+in\b|\s+on\b|\s+for\b|,|\.|$)/i,
  );
  if (!match) return null;
  return titleCase(match[1]);
};

const categoriesIn = (request) => {
  const text = String(request || "").toLowerCase();
  const found = Object.entries(categorySearch)
    .filter(([, words]) =>
      words.some((word) => new RegExp(`\\b${word}\\b`, "i").test(text)),
    )
    .map(([code]) => code);
  return found.length > 0 ? found : ["RECREATION"];
};

const kindsIn = (request) => {
  const text = String(request || "").toLowerCase();
  const activity = /\bactivit/.test(text);
  const event = /\bevents?\b/.test(text);
  if (activity && event) return ["activity", "event"];
  if (event) return ["event"];
  return ["activity"];
};

const zipOf = (request) => {
  const match = String(request || "").match(/\b(\d{5})(?:-\d{4})?\b/);
  return match ? match[1] : null;
};

const draftsFromRequest = (request, place) => {
  const givenTitle = readTitle(request);
  const date = readDate(request);
  const times = readTimes(request);
  const ages = readAges(request);
  const imageUrl = readImage(request);
  const venue = readVenue(request);
  const placeLabel = place?.label || "the requested place";
  const address = clip(
    [venue, place?.label].filter(Boolean).join(", ") ||
      "Place was not in the request.",
    255,
  );
  const categories = categoriesIn(request);
  const kinds = kindsIn(request);
  const many = categories.length * kinds.length > 1;
  const ticketed = /\bticket/i.test(request);
  const saidFree = /\bfree\b/i.test(request);
  const notes = ["Saved from the staff request. Not published."];
  if (!date) notes.push("Date was not in the request.");
  if (!times.start) notes.push("Time was not in the request.");
  if (!ages.given) notes.push("Ages were not in the request.");
  if (!place) notes.push("Place was not in the request.");
  if (!imageUrl) notes.push("No image URL was in the request.");

  return kinds.flatMap((kind) =>
    categories.map((categoryCode) => {
      const kindWord = kind === "event" ? "event" : "activity";
      const base =
        givenTitle ||
        `${categoryLabels[categoryCode]} ${kindWord} in ${placeLabel}`;
      const title = clip(
        many && givenTitle
          ? `${givenTitle} (${categoryLabels[categoryCode]} ${kindWord})`
          : base,
        180,
      );
      return {
        kind,
        origin: "request",
        title,
        categoryCode,
        date: date || fallbackDate(),
        startTime: times.start || "09:00",
        endTime: times.end,
        minimumAgeMonths: ages.minimumAgeMonths,
        maximumAgeMonths: ages.maximumAgeMonths,
        age: ages.age,
        venue: venue || place?.city || "Place was not in the request",
        address,
        city: place?.city || null,
        postalCode: zipOf(request),
        ticketed,
        priceKnown: ticketed || saidFree ? true : false,
        registrationUrl: null,
        imageUrl,
        imageAlt: imageUrl
          ? `Image from the staff request for ${title}.`
          : null,
        summary: `${title}. ${notes.join(" ")}`,
        timezone: place?.timezone || "America/New_York",
        keywords: [],
      };
    }),
  );
};

const exampleRows = () =>
  draftCatalog.map((item) => ({
    ...item,
    origin: "sample",
    timezone: "America/New_York",
  }));

const namesAtlanta = (request) => /\batlanta\b/i.test(String(request || ""));

export const pickDrafts = (request) => {
  if (namesAtlanta(request)) return exampleRows();
  const place = readPlace(request);
  if (place && !isSamplePlace(place)) return draftsFromRequest(request, place);
  const samples = sampleMatches(request, place);
  if (samples.length > 0) return samples;
  return draftsFromRequest(request, place);
};
