import { isRoundupTitle, readPlace } from "./draftCatalog.js";

// Staff search uses Gemini only when GEMINI_API_KEY is set on the server.
// The key is read from process.env.GEMINI_API_KEY and is not written here.
// A missing key returns null so the existing public-page search still runs.

const model = "gemini-2.5-flash";
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const maxListings = 30;
const requestTimeoutMs = 45000;
const imageTimeoutMs = 4000;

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
  return value.trim();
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
  const ampm = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (ampm) {
    let hour = Number(ampm[1]);
    const minute = ampm[2] || "00";
    const suffix = ampm[3].toLowerCase();
    if (hour > 12) return "";
    if (suffix === "pm" && hour < 12) hour += 12;
    if (suffix === "am" && hour === 12) hour = 0;
    return `${String(hour).padStart(2, "0")}:${minute}`;
  }
  const plain = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!plain) return "";
  const hour = Number(plain[1]);
  if (hour > 23) return "";
  return `${String(hour).padStart(2, "0")}:${plain[2]}`;
};

const isoDate = (value) => {
  const match = String(value || "")
    .trim()
    .match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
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
  const text = `${title} ${ages.age}`;
  if (/\badults?\b/i.test(title) && /all ages/i.test(ages.age)) return false;
  if (ages.minimumAgeMonths >= 18 * 12) return false;
  if (ages.maximumAgeMonths === null || ages.maximumAgeMonths === undefined) {
    return ages.minimumAgeMonths <= 14 * 12;
  }
  return (
    ages.maximumAgeMonths <= 18 * 12 + 11 &&
    ages.minimumAgeMonths < 18 * 12 &&
    /\b(child|children|kids?|youth|ages?|toddler|preschool|infant|family)\b/i.test(
      text,
    )
  );
};

const priceAmount = (row) => {
  const raw = row?.priceAmount ?? row?.price;
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return null;
  if (/^free$/i.test(String(raw).trim())) return 0;
  const amount = Number(String(raw).replace(/[$,]/g, ""));
  if (!Number.isFinite(amount) || amount < 0) return null;
  return amount;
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

const mentionsPlace = (item, place) => {
  const city = String(place?.city || "")
    .trim()
    .toLowerCase();
  if (!city) return true;
  const own = `${item.venue} ${item.address} ${item.city || ""}`.toLowerCase();
  return own.includes(city);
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

const parsePayload = (text) => {
  const raw = String(text || "").trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1].trim() : raw;
  const objectAt = body.indexOf("{");
  const arrayAt = body.indexOf("[");
  let slice = body;
  if (objectAt >= 0 && (arrayAt < 0 || objectAt < arrayAt))
    slice = body.slice(objectAt);
  else if (arrayAt >= 0) slice = body.slice(arrayAt);
  const end = slice.trim().startsWith("[")
    ? slice.lastIndexOf("]")
    : slice.lastIndexOf("}");
  if (end >= 0) slice = slice.slice(0, end + 1);
  const parsed = JSON.parse(slice);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.listings)) return parsed.listings;
  return [];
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
  const place = readPlace(request);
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

const imageResponds = async (url) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), imageTimeoutMs);
  try {
    const response = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "ZenGoPlayDrafts/1.0" },
    });
    if (!response.ok) return false;
    const type = String(response.headers.get("content-type") || "");
    return type.startsWith("image/") && type !== "image/svg+xml";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

const promptFor = (request, savedRows, place) => {
  const today = new Date().toISOString().slice(0, 10);
  const where = place?.label || place?.city || "the place named in the request";
  const named = namedCategories(request);
  const categoryLine = named.length
    ? `Use only these categories: ${named.join(", ")}.`
    : `Choose one category for each listing: ${[...categoryCodes].join(", ")}.`;
  const skipped = (savedRows || [])
    .slice(0, 80)
    .map((row) => {
      const title = clip(row?.title, 120);
      const link = clip(row?.link || row?.registrationUrl, 180);
      return [title, link].filter(Boolean).join(" | ");
    })
    .filter(Boolean);
  return [
    "Find real children's activities or events for a parent.",
    `Request: ${request}`,
    `Place: ${where}.`,
    categoryLine,
    `Today is ${today}. Keep a listing only when a public page states every field: category, date (YYYY-MM-DD, today or later), start time, age, street or venue address, price (0 when free), https link, and https picture.`,
    "Return at most 30 listings. Omit a listing when any field is missing. Do not invent a date, time, age, price, address, link, or picture.",
    "Children only. Skip adult events.",
    skipped.length
      ? `Skip these titles and links. They are already pending, published, or rejected: ${skipped.join("; ")}.`
      : "Skip any listing that is already pending, published, or rejected.",
    'Reply with JSON only: {"listings":[{"title":"","kind":"activity","category":"SPORTS","date":"YYYY-MM-DD","startTime":"HH:MM","endTime":"","age":"Ages 5 through 12 years.","venue":"","address":"","city":"","postalCode":"","priceAmount":0,"link":"https://","imageUrl":"https://"}]}',
  ].join("\n");
};

const responseText = (payload) => {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part?.text || "").join("\n");
};

export const searchGeminiDrafts = async (request, savedRows = []) => {
  const key = geminiKey();
  if (!key) return null;

  const place = readPlace(request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: promptFor(request, savedRows, place) }],
          },
        ],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    if (!response.ok) {
      console.error("Gemini draft search error:", response.status);
      return [];
    }
    const payload = await response.json();
    const ready = draftsFromGeminiText(
      responseText(payload),
      request,
      savedRows,
    );
    const confirmed = [];
    for (const item of ready) {
      if (confirmed.length >= maxListings) break;
      if (await imageResponds(item.imageUrl)) confirmed.push(item);
    }
    return confirmed;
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
