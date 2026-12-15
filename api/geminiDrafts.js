import { isRoundupTitle, readPlace } from "./draftCatalog.js";

// Staff search uses Gemini only when GEMINI_API_KEY is set on the server.
// The key is read from process.env.GEMINI_API_KEY and is not written here.
// A missing key returns null. An empty list means the call failed or no row
// was usable. The drafts route then uses the public-page search.

const maxListings = 30;
const requestTimeoutMs = 25000;

const categories = [
  [
    "SPORTS",
    [
      "sports",
      "sport",
      "soccer",
      "swimming",
      "swim",
      "baseball",
      "basketball",
      "gymnastics",
      "skating",
      "cheer",
      "tennis",
      "football",
      "softball",
      "lacrosse",
    ],
  ],
  ["EDUCATION", ["education", "learning"]],
  ["ARTS_AND_CRAFTS", ["arts and crafts", "arts", "crafts"]],
  ["MUSIC", ["music", "choir", "piano"]],
  ["RECREATION", ["recreation", "playground", "zoo", "aquarium"]],
  ["READING_AND_LITERACY", ["reading", "literacy", "storytime", "story time"]],
  ["STEM_AND_TECHNOLOGY", ["stem", "science", "technology"]],
];

const categoryCodes = new Set(categories.map(([code]) => code));

const geminiKey = () => {
  const value = process.env.GEMINI_API_KEY;
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

const clip = (value, max) => {
  const text = String(value || "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return text.slice(0, max).trim();
};

const titleKey = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\bcamps\b/g, "camp");

const linkKey = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    parsed.hash = "";
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const path = parsed.pathname.replace(/\/$/, "");
    return `${host}${path}${parsed.search}`.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
};

const publicUrl = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local")) return "";
    if (
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(
        host,
      )
    )
      return "";
    return parsed.toString();
  } catch {
    return "";
  }
};

const namedCategories = (request) => {
  const text = String(request || "");
  const hits = [];
  for (const [code, words] of categories) {
    let index = -1;
    for (const word of words) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const found = text.search(new RegExp(`\\b${escaped}\\b`, "i"));
      if (found >= 0 && (index < 0 || found < index)) index = found;
    }
    if (index >= 0) hits.push({ code, index });
  }
  hits.sort((left, right) => left.index - right.index);
  return hits.map((hit) => hit.code);
};

const categoryCode = (row, request) => {
  const raw = String(row?.category || row?.categoryCode || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const named = namedCategories(request);
  if (categoryCodes.has(raw)) {
    if (named.length === 0 || named.includes(raw)) return raw;
    return "";
  }
  const label = String(row?.category || row?.categoryCode || "");
  const match = namedCategories(label)[0] || "";
  if (!match) return "";
  if (named.length === 0 || named.includes(match)) return match;
  return "";
};

const clock24 = (value) => {
  const text = String(value || "").trim();
  const ampm = text.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)/i);
  if (ampm) {
    let hour = Number(ampm[1]);
    const minute = ampm[2] || "00";
    const suffix = ampm[3].toLowerCase().replace(/\./g, "");
    if (hour > 12 || Number(minute) > 59) return "";
    if (suffix === "pm" && hour < 12) hour += 12;
    if (suffix === "am" && hour === 12) hour = 0;
    return `${String(hour).padStart(2, "0")}:${minute}`;
  }
  const plain = text.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
  if (!plain) return "";
  const hour = Number(plain[1]);
  if (hour > 23 || Number(plain[2]) > 59) return "";
  return `${String(hour).padStart(2, "0")}:${plain[2]}`;
};

const monthNumbers = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const isoDay = (year, month, day) => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const isoDate = (value) => {
  const text = String(value || "").trim();
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const named = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(\d{4})\b/i,
  );
  if (named)
    return isoDay(
      Number(named[3]),
      monthNumbers[named[1].toLowerCase()],
      Number(named[2]),
    );
  const us = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (us) return isoDay(Number(us[3]), Number(us[1]), Number(us[2]));
  return "";
};

const ageFromText = (text) => {
  const value = String(text || "");
  const span =
    value.match(
      /\b(?:ages?|aged)\s*(\d{1,2})\s*(?:-|–|—|to|through)\s*(\d{1,2})\b/i,
    ) ||
    value.match(
      /\b(\d{1,2})\s*(?:-|–|—|to|through)\s*(\d{1,2})\s*(?:years?|yrs?)\b/i,
    );
  if (span && Number(span[1]) <= Number(span[2]) && Number(span[2]) <= 18) {
    const minimum = Number(span[1]);
    const maximum = Number(span[2]);
    return {
      minimumAgeMonths: minimum * 12,
      maximumAgeMonths: maximum * 12 + 11,
      age: `Ages ${minimum} through ${maximum} years.`,
    };
  }
  const andUp = value.match(/\bages?\s*(\d{1,2})\s*(?:\+|and up|and older)\b/i);
  if (andUp && Number(andUp[1]) <= 14) {
    return {
      minimumAgeMonths: Number(andUp[1]) * 12,
      maximumAgeMonths: null,
      age: `Ages ${andUp[1]} and up.`,
    };
  }
  const months = value.match(/\b(\d{1,2})\s*months?\b/i);
  if (months && Number(months[1]) <= 36) {
    return {
      minimumAgeMonths: Number(months[1]),
      maximumAgeMonths: null,
      age: `Ages ${months[1]} months and up.`,
    };
  }
  if (/\ball ages\b/i.test(value))
    return { minimumAgeMonths: 0, maximumAgeMonths: null, age: "All ages." };
  if (/\b(kids?|children|child|youth|family)\b/i.test(value)) {
    return {
      minimumAgeMonths: 0,
      maximumAgeMonths: 12 * 12 + 11,
      age: "Children.",
    };
  }
  return null;
};

const ageFromMonths = (minimum, maximum) => {
  const min = Number(minimum);
  const max =
    maximum === null || maximum === undefined || maximum === ""
      ? null
      : Number(maximum);
  if (!Number.isInteger(min) || min < 0 || min > 18 * 12) return null;
  if (
    max !== null &&
    (!Number.isInteger(max) || max < min || max > 18 * 12 + 11)
  )
    return null;
  if (min % 12 === 0 && (max === null || max % 12 === 11)) {
    const start = min / 12;
    if (max === null)
      return {
        minimumAgeMonths: min,
        maximumAgeMonths: null,
        age: `Ages ${start} and up.`,
      };
    return {
      minimumAgeMonths: min,
      maximumAgeMonths: max,
      age: `Ages ${start} through ${Math.floor(max / 12)} years.`,
    };
  }
  return {
    minimumAgeMonths: min,
    maximumAgeMonths: max,
    age:
      max === null
        ? `Ages ${min} months and up.`
        : `Ages ${min} through ${max} months.`,
  };
};

const childAges = (ages, title) => {
  if (!ages) return false;
  if (/\badults?\b/i.test(title) && /all ages/i.test(ages.age)) return false;
  if (ages.minimumAgeMonths >= 18 * 12) return false;
  if (ages.maximumAgeMonths === null || ages.maximumAgeMonths === undefined) {
    return ages.minimumAgeMonths <= 14 * 12;
  }
  return (
    ages.maximumAgeMonths <= 18 * 12 + 11 && ages.minimumAgeMonths < 18 * 12
  );
};

const priceAmount = (row) => {
  const raw = row?.priceAmount ?? row?.price ?? row?.cost;
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return null;
  const text = String(raw).trim();
  if (/\bfree\b/i.test(text) && !/\$?\d/.test(text)) return 0;
  const amount = Number(text.replace(/[$,]/g, ""));
  if (Number.isFinite(amount) && amount >= 0) return amount;
  const found = text.match(/\$?\s*(\d+(?:\.\d{1,2})?)/);
  if (!found) return /\bfree\b/i.test(text) ? 0 : null;
  const parsed = Number(found[1]);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
};

const addressOk = (address) => {
  const text = String(address || "");
  if (!text || /not on the page|not in the request/i.test(text)) return false;
  return (
    /\d/.test(text) ||
    /\b(park|center|centre|school|elementary|church|academy|library|museum|ymca|field|gym|pool|playground|club|studio|house|gallery)\b/i.test(
      text,
    )
  );
};

const normalizePlace = (place, request) => {
  const text = `${place?.city || ""} ${request || ""}`;
  if (/\batlanta\b/i.test(text)) {
    return {
      city: "Atlanta",
      stateName: place?.stateName || "Georgia",
      stateAbbr: place?.stateAbbr || "GA",
      timezone: place?.timezone || "America/New_York",
      label: "Atlanta, Georgia",
    };
  }
  return place;
};

const mentionsPlace = (item, place) => {
  const city = String(place?.city || "")
    .trim()
    .toLowerCase();
  if (!city) return true;
  const own = `${item.venue} ${item.address} ${item.city || ""}`.toLowerCase();
  if (own.includes(city)) return true;
  if (city === "atlanta") return /\batlanta\b/.test(own);
  return false;
};

const savedIndex = (rows) => {
  const titles = new Set();
  const links = new Set();
  for (const row of rows || []) {
    const title = titleKey(row?.title);
    const link = linkKey(row?.link || row?.registrationUrl);
    if (title) titles.add(title);
    if (link) links.add(link);
  }
  return { titles, links };
};

const alreadySaved = (item, blocked) => {
  const title = titleKey(item.title);
  const link = linkKey(item.registrationUrl);
  return Boolean(
    (title && blocked.titles.has(title)) || (link && blocked.links.has(link)),
  );
};

const listingsIn = (parsed) => {
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.listings)) return parsed.listings;
  if (Array.isArray(parsed?.events)) return parsed.events;
  if (Array.isArray(parsed?.activities)) return parsed.activities;
  return [];
};

const balancedSlices = (text) => {
  const slices = [];
  const closers = { "{": "}", "[": "]" };
  for (let start = 0; start < text.length; start += 1) {
    const closer = closers[text[start]];
    if (!closer) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === text[start]) depth += 1;
      else if (char === closer) {
        depth -= 1;
        if (depth === 0) {
          slices.push(text.slice(start, index + 1));
          break;
        }
      }
    }
  }
  return slices;
};

const parsePayload = (text) => {
  const raw = String(text || "").trim();
  if (!raw) return [];
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(
    (match) => match[1],
  );
  const sources = fenced.length ? fenced : [raw];
  let best = [];
  for (const source of sources) {
    for (const slice of balancedSlices(source)) {
      try {
        const rows = listingsIn(JSON.parse(slice));
        if (rows.length > best.length) best = rows;
      } catch {
        // A note can contain braces that are not the listing JSON.
      }
    }
  }
  return best;
};

const listingFromRow = (row, request, place, today) => {
  const title = clip(row?.title, 180);
  if (!title || title.length < 3 || isRoundupTitle(title)) return null;
  const category = categoryCode(row, request);
  const date = isoDate(row?.date);
  const startTime = clock24(row?.startTime || row?.time);
  const endTime = clock24(row?.endTime);
  const ages =
    ageFromText(row?.age) ||
    ageFromMonths(row?.minimumAgeMonths, row?.maximumAgeMonths);
  const amount = priceAmount(row);
  const link = publicUrl(row?.link || row?.registrationUrl || row?.pageUrl);
  const imageUrl = publicUrl(row?.imageUrl || row?.picture || row?.image);
  const venue = clip(row?.venue, 255);
  const city = clip(row?.city || place?.city, 120);
  const street = clip(row?.address, 255);
  const address = clip(
    street && city && street.toLowerCase().includes(city.toLowerCase())
      ? street
      : [street, city].filter(Boolean).join(", "),
    255,
  );
  if (
    !category ||
    !date ||
    date < today ||
    !startTime ||
    !ages ||
    !childAges(ages, title)
  )
    return null;
  if (!addressOk(address) || amount === null || !link || !imageUrl) return null;
  const kind = /\b(class|classes|camp|lesson|program|practice)\b/i.test(title)
    ? "activity"
    : "event";
  const item = {
    kind,
    origin: "gemini",
    title,
    categoryCode: category,
    date,
    startTime,
    endTime: endTime || null,
    minimumAgeMonths: ages.minimumAgeMonths,
    maximumAgeMonths: ages.maximumAgeMonths,
    age: ages.age,
    venue,
    address,
    city: city || null,
    postalCode: String(row?.postalCode || "").match(/\b\d{5}\b/)?.[0] || null,
    ticketed: amount > 0,
    priceKnown: true,
    priceAmount: amount,
    registrationUrl: link,
    imageUrl,
    imageAlt: `Public image for ${clip(title, 120)}.`,
    summary: "Found with Gemini from a public page. Not published.",
    timezone: place?.timezone || "America/New_York",
    keywords: [],
  };
  if (!mentionsPlace(item, place)) return null;
  return item;
};

export const draftsFromGeminiText = (text, request, savedRows = []) => {
  let rows = [];
  try {
    rows = parsePayload(text);
  } catch {
    return [];
  }
  const place = normalizePlace(readPlace(request), request);
  const today = new Date().toISOString().slice(0, 10);
  const blocked = savedIndex(savedRows);
  const seen = new Set();
  const ready = [];
  for (const row of rows) {
    if (ready.length >= maxListings) break;
    const item = listingFromRow(row, request, place, today);
    if (!item || alreadySaved(item, blocked)) continue;
    const title = titleKey(item.title);
    const link = linkKey(item.registrationUrl);
    if (seen.has(title) || seen.has(link)) continue;
    seen.add(title);
    seen.add(link);
    blocked.titles.add(title);
    if (link) blocked.links.add(link);
    ready.push(item);
  }
  return ready;
};

const promptFor = (request, place) => {
  const today = new Date().toISOString().slice(0, 10);
  const where = place?.label || place?.city || "the place named in the request";
  const named = namedCategories(request);
  const categoryLine = named.length
    ? `Use only these categories: ${named.join(", ")}.`
    : `Choose one category for each listing: ${[...categoryCodes].join(", ")}.`;
  return [
    "Find real children's activities or events for a parent.",
    `Request: ${request}`,
    `Place: ${where}.`,
    categoryLine,
    `Today is ${today}. Return up to 30 listings. Each listing needs a category, a date on or after today, a start time, an age, a street or venue address in that place, a price (0 when free), an https page link, and an https picture link.`,
    "Use dates as YYYY-MM-DD and times as HH:MM. Children only. Skip adult events.",
    'Reply with JSON only, in this shape: {"listings":[{"title":"","category":"SPORTS","date":"YYYY-MM-DD","startTime":"HH:MM","age":"Ages 6 through 10 years.","venue":"","address":"","city":"","priceAmount":0,"link":"","imageUrl":""}]}',
  ].join("\n");
};

const responseText = (payload) => {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  const visible = parts.filter((part) => part?.text && part.thought !== true);
  const chosen = visible.length ? visible : parts.filter((part) => part?.text);
  return chosen.map((part) => part.text).join("\n");
};

const groundedBody = (request, place) => ({
  contents: [{ role: "user", parts: [{ text: promptFor(request, place) }] }],
  tools: [{ google_search: {} }],
  generationConfig: { temperature: 0.2 },
});

const jsonBody = (request, place) => ({
  contents: [{ role: "user", parts: [{ text: promptFor(request, place) }] }],
  generationConfig: {
    temperature: 0.2,
    responseMimeType: "application/json",
  },
});

const geminiModel = "gemini-2.5-flash";

const callGemini = async (key, modelName, body, signal) => {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
    {
      method: "POST",
      redirect: "follow",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify(body),
    },
  );
  return response;
};

const listingsFromResponse = async (response, request, savedRows) => {
  if (!response.ok) {
    await response.text().catch(() => "");
    console.error("Gemini draft search error:", response.status);
    return { status: response.status, listings: [] };
  }
  const payload = await response.json();
  const listings = draftsFromGeminiText(
    responseText(payload),
    request,
    savedRows,
  );
  return { status: response.status, listings };
};

export const searchGeminiDrafts = async (request, savedRows = []) => {
  const key = geminiKey();
  if (!key) return null;

  const place = normalizePlace(readPlace(request), request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const structured = await callGemini(
      key,
      geminiModel,
      jsonBody(request, place),
      controller.signal,
    );
    const first = await listingsFromResponse(structured, request, savedRows);
    if (first.listings.length > 0) return first.listings.slice(0, maxListings);
    if (first.status === 404) return [];
    const grounded = await callGemini(
      key,
      geminiModel,
      groundedBody(request, place),
      controller.signal,
    );
    const second = await listingsFromResponse(grounded, request, savedRows);
    return second.listings.slice(0, maxListings);
  } catch (error) {
    const message = String(error?.message || "Gemini request failed")
      .split(key)
      .join("[key]");
    console.error("Gemini draft search error:", message);
    return [];
  } finally {
    clearTimeout(timer);
  }
};
