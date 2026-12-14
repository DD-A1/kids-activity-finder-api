import { readPlace, isRoundupTitle } from "./draftCatalog.js";

// Public lookup for staff drafts. No paid API and no secret.
// DuckDuckGo HTML search finds public pages. Those pages are read for
// schema.org JSON-LD, a public image, and any date, time, or age they state.
// If that finds nothing, Wikidata looks up one theater, one class, one show,
// one festival, and other single venues in that city. Each lookup is separate,
// so one slow query does not drop the rest. A missing image is filled from the
// official page when that page has one. If the page has no image, a public
// photo of that place is used when Wikidata or Wikimedia Commons has one.
// That photo is kept only after the file URL answers as an image. A guessed
// file name is never stored. This returns [] when neither source has a
// specific listing.

const searchTimeoutMs = 6000;
const pageTimeoutMs = 4000;
const maxPageBytes = 400000;
const maxListings = 30;
const maxSearchPages = 15;
const maxPagesOpened = 45;
const maxChildLinks = 30;
const maxListingsPerPage = 15;
const userAgent = "ZenGoPlayDrafts/1.0 (staff draft lookup of public pages)";

const categoryWords = [
  [
    "SPORTS",
    ["sport", "sports", "soccer", "swim", "swimming", "baseball", "basketball"],
  ],
  [
    "STEM_AND_TECHNOLOGY",
    [
      "stem",
      "science",
      "dinosaur",
      "natural history",
      "planetarium",
      "technology",
    ],
  ],
  ["MUSIC", ["music", "concert", "orchestra", "choir"]],
  [
    "ARTS_AND_CRAFTS",
    ["art", "arts", "craft", "puppet", "theater", "theatre", "museum of art"],
  ],
  [
    "READING_AND_LITERACY",
    ["reading", "library", "book", "storytime", "story time", "literacy"],
  ],
  [
    "EDUCATION",
    [
      "education",
      "museum",
      "learn",
      "learning",
      "children's museum",
      "dance",
      "ballet",
    ],
  ],
  [
    "RECREATION",
    ["zoo", "park", "garden", "parade", "festival", "recreation", "aquarium"],
  ],
];

const eventTypes = new Set([
  "event",
  "childrensevent",
  "educationevent",
  "sportsevent",
  "festival",
  "musicevent",
  "theaterevent",
  "visualartsevent",
  "screeningevent",
  "socialevent",
  "exhibitionevent",
  "literaryevent",
  "foodevent",
]);

const placeTypes = new Set([
  "touristattraction",
  "museum",
  "park",
  "zoo",
  "library",
  "civicstructure",
  "place",
  "performingartstheater",
  "aquarium",
  "artgallery",
]);

const blockedHosts = [
  "duckduckgo.com",
  "google.com",
  "bing.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "twitter.com",
  "x.com",
];

const clip = (value, max) => {
  const text = String(value || "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return text.slice(0, max).trim();
};

const plainValue = (value) => {
  if (Array.isArray(value)) return plainValue(value[0]);
  if (value && typeof value === "object")
    return value["@value"] || value.name || "";
  return value;
};

const decodeText = (value) =>
  clip(
    String(plainValue(value) || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">"),
    500,
  );

const includesText = (haystack, needle) => {
  const text = String(needle || "")
    .trim()
    .toLowerCase();
  return (
    Boolean(text) &&
    String(haystack || "")
      .toLowerCase()
      .includes(text)
  );
};

const placeFields = ({ venue, street, city }) => {
  const cityText = String(city || "").trim();
  let venueText = String(venue || "").trim();
  let streetText = String(street || "").trim();
  if (
    venueText &&
    cityText &&
    venueText.toLowerCase() === cityText.toLowerCase()
  )
    venueText = "";
  if (
    streetText &&
    (streetText.toLowerCase() === cityText.toLowerCase() ||
      streetText.toLowerCase() === venueText.toLowerCase())
  ) {
    streetText = "";
  }
  let address = streetText;
  const cityAlreadyNamed =
    includesText(address, cityText) || includesText(venueText, cityText);
  if (cityText && !cityAlreadyNamed)
    address = [address, cityText].filter(Boolean).join(", ");
  if (!address && !venueText) address = cityText;
  return { venue: venueText, address, city: cityText || null };
};

const readPrice = (offer) => {
  const node = Array.isArray(offer) ? offer[0] : offer;
  if (!node || typeof node !== "object") return { known: false, amount: null };
  const raw = node.price ?? node.priceSpecification?.price;
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return { known: false, amount: null };
  if (/^free$/i.test(String(raw).trim())) return { known: true, amount: 0 };
  const amount = Number(String(raw).replace(/[$,]/g, ""));
  if (!Number.isFinite(amount) || amount < 0)
    return { known: false, amount: null };
  return { known: true, amount };
};

const isPrivateHost = (hostname) => {
  const host = String(hostname || "").toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host === "0.0.0.0"
  )
    return true;
  return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(
    host,
  );
};

const publicUrl = (value, base) => {
  const raw = String(value || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw, base);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateHost(parsed.hostname)) return null;
    const text = parsed.toString();
    if (text.length > 1500) return null;
    return text;
  } catch {
    return null;
  }
};

const hostBlocked = (value) => {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return blockedHosts.some(
      (blocked) => host === blocked || host.endsWith(`.${blocked}`),
    );
  } catch {
    return true;
  }
};

const categoryFor = (text) => {
  const haystack = String(text || "").toLowerCase();
  const found = categoryWords.find(([, words]) =>
    words.some((word) => haystack.includes(word)),
  );
  return found ? found[0] : "RECREATION";
};

const agesFrom = (text) => {
  const value = String(text || "");
  if (/\ball ages\b/i.test(value)) {
    return {
      minimumAgeMonths: 0,
      maximumAgeMonths: null,
      age: "All ages.",
      given: true,
    };
  }
  const span = value.match(
    /\b(?:ages?|aged)?\s*(\d{1,2})\s*(?:-|to|through)\s*(\d{1,2})\b/i,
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
  return {
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "Ages were not on the page.",
    given: false,
  };
};

const dateParts = (value) => {
  const text = String(value || "").trim();
  const match = text.match(
    /(20\d{2})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/,
  );
  if (!match) return { date: null, time: null };
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const time = match[4] ? `${match[4]}:${match[5]}` : null;
  return { date, time };
};

const imageFrom = (image, base) => {
  if (!image) return null;
  if (typeof image === "string") return publicUrl(image, base);
  if (Array.isArray(image)) return imageFrom(image[0], base);
  if (typeof image === "object")
    return publicUrl(image.url || image.contentUrl, base);
  return null;
};

const metaContent = (html, property) => {
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
      "i",
    ),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeText(match[1]);
  }
  return "";
};

const typesOf = (node) => {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter(Boolean).map((item) =>
    String(item)
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/schema\.org\//, "")
      .replace(/^.*[:/]/, ""),
  );
};

const walkNodes = (node, out, seen = new Set()) => {
  if (!node || typeof node !== "object") return;
  if (seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    node.forEach((item) => walkNodes(item, out, seen));
    return;
  }
  out.push(node);
  if (node["@graph"]) walkNodes(node["@graph"], out, seen);
  if (node.mainEntity) walkNodes(node.mainEntity, out, seen);
  if (node.itemListElement) walkNodes(node.itemListElement, out, seen);
  if (node.item) walkNodes(node.item, out, seen);
};

const jsonLdNodes = (html) => {
  const nodes = [];
  const blocks = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const block of blocks) {
    try {
      walkNodes(JSON.parse(block[1]), nodes);
    } catch {
      // A page can contain one broken block and still have another.
    }
  }
  return nodes;
};

const listingShell = ({
  title,
  kind,
  categoryCode,
  date,
  startTime,
  endTime,
  ages,
  venue,
  address,
  city,
  postalCode,
  imageUrl,
  pageUrl,
  timezone,
  ticketed,
  priceKnown = false,
  priceAmount = null,
}) => {
  if (isRoundupTitle(title) || String(title || "").trim().length < 3)
    return null;
  const located = placeFields({ venue, street: address, city });
  const notes = ["Found on a public page. Not published."];
  if (pageUrl) notes.push(`Source: ${pageUrl}`);
  const knownPrice =
    priceKnown === true && Number.isFinite(Number(priceAmount));
  if (knownPrice && Number(priceAmount) > 0)
    notes.push(`Price $${priceAmount}.`);
  if (knownPrice && Number(priceAmount) === 0) notes.push("Free.");
  if (!knownPrice) notes.push("Price was not listed.");
  const link = pageUrl ? clip(pageUrl, 1000) : null;
  return {
    kind,
    origin: "search",
    title: clip(title, 180),
    categoryCode,
    date: date || null,
    startTime: startTime || null,
    endTime: endTime || null,
    minimumAgeMonths: ages.given ? ages.minimumAgeMonths : null,
    maximumAgeMonths: ages.given ? ages.maximumAgeMonths : null,
    age: ages.given ? ages.age : "",
    venue: clip(located.venue, 255),
    address: clip(located.address, 255),
    city: located.city,
    postalCode: postalCode || null,
    ticketed: Boolean(ticketed) || (knownPrice && Number(priceAmount) > 0),
    priceKnown: knownPrice,
    priceAmount:
      knownPrice && Number(priceAmount) > 0 ? Number(priceAmount) : null,
    registrationUrl: link,
    imageUrl: imageUrl || null,
    imageAlt: imageUrl ? `Public image for ${clip(title, 120)}.` : null,
    summary: notes.join(" "),
    timezone: timezone || "America/New_York",
    keywords: [],
  };
};

const draftFromNode = (node, pageUrl, requestPlace) => {
  const types = typesOf(node);
  const isEvent = types.some((type) => eventTypes.has(type));
  const isPlace = types.some((type) => placeTypes.has(type));
  if (!isEvent && !isPlace) return null;
  const title = decodeText(node.name);
  if (isRoundupTitle(title)) return null;

  const start = dateParts(node.startDate || node.doorTime);
  const end = dateParts(node.endDate);
  const ages = agesFrom(
    `${node.typicalAgeRange || ""} ${node.description || ""}`,
  );
  const location = Array.isArray(node.location)
    ? node.location[0]
    : node.location;
  let venue = "";
  let address = "";
  let locality = "";
  let postalCode = null;
  if (typeof location === "string") {
    venue = decodeText(location);
  } else if (location && typeof location === "object") {
    venue = decodeText(location.name);
    const addr = location.address;
    if (typeof addr === "string") {
      address = decodeText(addr);
    } else if (addr && typeof addr === "object") {
      locality = decodeText(addr.addressLocality);
      postalCode =
        String(addr.postalCode || "").match(/\b\d{5}\b/)?.[0] || null;
      address = [
        addr.streetAddress,
        addr.addressLocality,
        addr.addressRegion,
        addr.postalCode,
      ]
        .map((part) => decodeText(part))
        .filter(Boolean)
        .join(", ");
    }
  }
  const imageUrl = imageFrom(node.image, pageUrl);
  const price = readPrice(node.offers);
  const link = publicUrl(plainValue(node.url), pageUrl) || pageUrl;
  const text = `${title} ${node.description || ""} ${types.join(" ")}`;
  return listingShell({
    title,
    kind: isEvent ? "event" : "activity",
    categoryCode: categoryFor(text),
    date: start.date,
    startTime: start.time,
    endTime: end.time,
    ages,
    venue,
    address,
    city: locality || requestPlace?.city || null,
    postalCode,
    imageUrl,
    pageUrl: link,
    timezone: requestPlace?.timezone,
    ticketed: price.known && price.amount > 0,
    priceKnown: price.known,
    priceAmount: price.amount,
  });
};

const pageTitleOf = (html) =>
  metaContent(html, "og:title") ||
  decodeText((String(html || "").match(/<title>([^<]+)<\/title>/i) || [])[1]);

export const listingsFromEmbedded = (html, pageUrl, requestPlace) =>
  jsonLdNodes(html)
    .map((node) => draftFromNode(node, pageUrl, requestPlace))
    .filter(Boolean)
    .slice(0, maxListings);

const skipAnchor =
  /^(home|about|contact|privacy|login|log in|sign in|menu|search|share|next|previous|more|read more|learn more|see all|view all|click here|subscribe|newsletter)$/i;

export const childPageLinks = (html, pageUrl) => {
  const found = [];
  const add = (href, label) => {
    if (found.length >= maxChildLinks) return;
    const text = decodeText(label);
    if (
      text.length < 3 ||
      text.length > 90 ||
      isRoundupTitle(text) ||
      skipAnchor.test(text)
    )
      return;
    const url = publicUrl(href, pageUrl);
    if (!url || hostBlocked(url) || found.includes(url)) return;
    try {
      const parsed = new URL(url);
      const current = pageUrl ? new URL(pageUrl).href.split("#")[0] : "";
      if (current && parsed.href.split("#")[0] === current) return;
      if (/\.(jpg|jpeg|png|gif|webp|pdf|css|js)$/i.test(parsed.pathname))
        return;
    } catch {
      return;
    }
    found.push(url);
  };
  for (const node of jsonLdNodes(String(html || ""))) {
    add(plainValue(node.url), decodeText(node.name));
  }
  const anchors =
    String(html || "").match(
      /<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/gi,
    ) || [];
  const ranked = [];
  for (const tag of anchors) {
    const href = (tag.match(/\bhref=["']([^"']+)["']/i) || [])[1];
    const text = decodeText(tag.replace(/<[^>]+>/g, " "));
    if (
      !href ||
      text.length < 3 ||
      isRoundupTitle(text) ||
      skipAnchor.test(text)
    )
      continue;
    const score =
      (/\b(museum|zoo|park|garden|library|theater|theatre|festival|parade|aquarium|center|centre|show|concert|story|camp|class)\b/i.test(
        text,
      )
        ? 2
        : 0) + (text.split(/\s+/).length >= 2 ? 1 : 0);
    if (score > 0) ranked.push({ href, text, score });
  }
  ranked.sort((left, right) => right.score - left.score);
  for (const row of ranked) add(row.href, row.text);
  return found;
};

const searchPlace = (place) => {
  if (!place?.city) return place;
  if (/\batlanta\b/i.test(place.city)) {
    return {
      ...place,
      city: "Atlanta",
      stateName: place.stateName || "Georgia",
      stateAbbr: place.stateAbbr || "GA",
      label: "Atlanta, Georgia",
      timezone: "America/New_York",
    };
  }
  return place;
};

const mentionsCity = (item, place) => {
  const city = String(place?.city || "").toLowerCase();
  if (!city) return true;
  const haystack =
    `${item.title} ${item.venue} ${item.address} ${item.city || ""} ${item.registrationUrl || ""}`.toLowerCase();
  return haystack.includes(city);
};

export const listingsFromHtml = (html, pageUrl, requestPlace) => {
  const page = String(html || "");
  const pageTitle =
    metaContent(page, "og:title") ||
    decodeText((page.match(/<title>([^<]+)<\/title>/i) || [])[1]);
  if (isRoundupTitle(pageTitle)) return [];

  const fromLd = jsonLdNodes(page)
    .map((node) => draftFromNode(node, pageUrl, requestPlace))
    .filter(Boolean);
  if (fromLd.length > 0) return fromLd.slice(0, maxListingsPerPage);

  const description =
    metaContent(page, "og:description") || metaContent(page, "description");
  const imageUrl = publicUrl(metaContent(page, "og:image"), pageUrl);
  const timeTag = (page.match(/<time[^>]+datetime=["']([^"']+)["']/i) || [])[1];
  const start = dateParts(timeTag);
  const ages = agesFrom(`${pageTitle} ${description}`);
  const priceText =
    metaContent(page, "product:price:amount") ||
    metaContent(page, "og:price:amount");
  const price = readPrice(priceText ? { price: priceText } : null);
  return [
    listingShell({
      title: pageTitle,
      kind: start.date ? "event" : "activity",
      categoryCode: categoryFor(`${pageTitle} ${description}`),
      date: start.date,
      startTime: start.time,
      endTime: null,
      ages,
      venue: "",
      address: "",
      city: requestPlace?.city || null,
      postalCode: null,
      imageUrl,
      pageUrl,
      timezone: requestPlace?.timezone,
      ticketed: price.known && price.amount > 0,
      priceKnown: price.known,
      priceAmount: price.amount,
    }),
  ].filter(Boolean);
};

const binding = (row, name) => row?.[name]?.value || "";

const listingRole = (kindLabel, title) => {
  const kind = String(kindLabel || "").toLowerCase();
  const name = String(title || "").toLowerCase();
  if (/\bfestival\b/.test(`${kind} ${name}`)) return "festival";
  if (/dance school|ballet school|dance studio/.test(kind)) return "class";
  if (
    /theatre company|theater company|theatre troupe|theater troupe/.test(kind)
  )
    return "show";
  if (/theatre|theater/.test(kind)) return "theater";
  return "venue";
};

const specificScore = ({ web, street, imageUrl, date, title }) => {
  let score = 0;
  if (web) score += 4;
  if (street) score += 3;
  if (imageUrl) score += 2;
  if (date) score += 2;
  if (/\b(child|children|kids|family|puppet|zoo|music)\b/i.test(title || ""))
    score += 3;
  return score;
};

const chooseSpecific = (candidates) => {
  const used = new Set();
  const picked = [];
  const take = (role) => {
    const winner = candidates
      .filter(
        (item) =>
          item.role === role &&
          item.listing &&
          !used.has(item.listing.title.toLowerCase()),
      )
      .sort((left, right) => right.score - left.score)[0];
    if (!winner) return;
    used.add(winner.listing.title.toLowerCase());
    picked.push(winner.listing);
  };
  take("theater");
  take("class");
  take("show");
  take("festival");
  const rest = candidates
    .filter(
      (item) =>
        item.role === "venue" &&
        item.listing &&
        item.listing.registrationUrl &&
        /\d/.test(item.listing.address || "") &&
        !used.has(item.listing.title.toLowerCase()),
    )
    .sort((left, right) => right.score - left.score);
  for (const item of rest) {
    if (picked.length >= maxListings) break;
    used.add(item.listing.title.toLowerCase());
    picked.push(item.listing);
  }
  return picked.slice(0, maxListings);
};

export const listingsFromPlaces = (payload, requestPlace) => {
  const rows = payload?.results?.bindings;
  if (!Array.isArray(rows) || !requestPlace?.city) return [];
  const city = requestPlace.city.toLowerCase();
  const byItem = new Map();
  for (const row of rows) {
    const id = (binding(row, "item").match(/Q\d+$/) || [])[0];
    const title = decodeText(binding(row, "itemLabel"));
    if (!id || isRoundupTitle(title) || title.toLowerCase() === city) continue;
    const imageUrl = publicUrl(binding(row, "image"));
    const kindLabel = decodeText(binding(row, "kindLabel"));
    const street = decodeText(binding(row, "street"));
    const web = publicUrl(binding(row, "web"));
    const start = dateParts(binding(row, "start"));
    if (start.time === "00:00") start.time = null;
    const ages = agesFrom(`${title} ${kindLabel}`);
    const role = listingRole(kindLabel, title);
    const listing = listingShell({
      title,
      kind: role === "festival" ? "event" : "activity",
      categoryCode:
        role === "class" ? "EDUCATION" : categoryFor(`${title} ${kindLabel}`),
      date: start.date,
      startTime: start.time,
      endTime: null,
      ages,
      venue: title,
      address: street,
      city: requestPlace.city,
      postalCode: (street.match(/\b\d{5}\b/) || [])[0] || null,
      imageUrl,
      pageUrl: web,
      timezone: requestPlace.timezone,
      ticketed: false,
      priceKnown: false,
      priceAmount: null,
    });
    if (!listing) continue;
    let score = specificScore({
      web,
      street,
      imageUrl,
      date: start.date,
      title,
    });
    if (role === "class" && /\b(dance|ballet|class)\b/i.test(title)) score += 2;
    if (
      role === "festival" &&
      /\b(child|children|kids|family|music|folk|parade)\b/i.test(title)
    )
      score += 4;
    if (role === "festival" && /\b(conference|film)\b/i.test(title)) score -= 3;
    const candidate = {
      role,
      score,
      listing: { ...listing, focus: role },
    };
    const previous = byItem.get(id);
    if (previous && previous.score >= candidate.score) continue;
    byItem.set(id, candidate);
  }
  return chooseSpecific([...byItem.values()]);
};

const resultLinks = (html) => {
  const links = [];
  const add = (href) => {
    if (!href || links.length >= maxSearchPages) return;
    const raw = href.replace(/&amp;/g, "&");
    const absolute = raw.startsWith("//") ? `https:${raw}` : raw;
    let target = absolute;
    try {
      const parsed = new URL(absolute, "https://duckduckgo.com");
      const wrapped = parsed.searchParams.get("uddg");
      if (wrapped) target = wrapped;
    } catch {
      return;
    }
    const clean = publicUrl(target);
    if (!clean || hostBlocked(clean) || links.includes(clean)) return;
    links.push(clean);
  };
  const tags = String(html || "").match(/<a\b[^>]*>/gi) || [];
  const ranked = tags.filter((tag) => /result__a|result-link/i.test(tag));
  const chosen = ranked.length > 0 ? ranked : tags;
  for (const tag of chosen) {
    add((tag.match(/\bhref=["']([^"']+)["']/i) || [])[1]);
  }
  return links;
};

const fetchText = async (url, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      },
    });
    if (!response.ok) return "";
    const reader = response.body?.getReader?.();
    if (!reader) return (await response.text()).slice(0, maxPageBytes);
    const chunks = [];
    let received = 0;
    while (received < maxPageBytes) {
      const step = await reader.read();
      if (step.done) break;
      received += step.value.length;
      chunks.push(step.value);
    }
    await reader.cancel().catch(() => {});
    return Buffer.concat(chunks).toString("utf8").slice(0, maxPageBytes);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
};

const searchQuery = (request, place) => {
  const where = [place?.city, place?.stateName].filter(Boolean).join(" ");
  const text = where
    ? `child friendly events and activities in ${where}`
    : `${String(request || "").slice(0, 120)} child friendly events activities`;
  return clip(text, 180);
};

const duckLinks = async (query) => {
  const htmlUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const html = await fetchText(htmlUrl, searchTimeoutMs);
  const fromHtml = resultLinks(html);
  if (fromHtml.length > 0) return fromHtml;
  const liteUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
  const lite = await fetchText(liteUrl, searchTimeoutMs);
  return resultLinks(lite);
};

const pickCityEntity = (results, place) => {
  const city = String(place?.city || "").toLowerCase();
  const state = String(place?.stateName || "").toLowerCase();
  if (!city) return null;
  let best = null;
  let bestScore = 0;
  for (const row of results || []) {
    const label = String(row.label || "").toLowerCase();
    const description = String(row.description || "").toLowerCase();
    if (!label.startsWith(city)) continue;
    if (!/^Q\d+$/.test(row.id || "")) continue;
    let score = 0;
    if (label === city || (state && label === `${city}, ${state}`)) score += 5;
    if (/\b(city|town|village|borough|county seat)\b/.test(description))
      score += 4;
    if (state && description.includes(state)) score += 3;
    if (
      /\b(human|person|actor|actress|singer|album|film|photograph|history)\b/.test(
        description,
      )
    )
      score -= 6;
    if (score > bestScore) {
      best = row;
      bestScore = score;
    }
  }
  return bestScore >= 3 ? best : null;
};

const placeListings = async (place) => {
  if (!place?.city) return [];
  const search = new URL("https://www.wikidata.org/w/api.php");
  search.searchParams.set("action", "wbsearchentities");
  search.searchParams.set(
    "search",
    [place.city, place.stateName].filter(Boolean).join(", "),
  );
  search.searchParams.set("language", "en");
  search.searchParams.set("format", "json");
  search.searchParams.set("type", "item");
  search.searchParams.set("limit", "5");
  const found = await fetchText(search.toString(), searchTimeoutMs);
  if (!found) return [];
  let entity = null;
  try {
    entity = pickCityEntity(JSON.parse(found).search, place);
  } catch {
    return [];
  }
  if (!entity) return [];

  const id = entity.id;
  const details = `
      OPTIONAL { ?item wdt:P18 ?image }
      OPTIONAL { ?item wdt:P6375 ?street }
      OPTIONAL { ?item wdt:P856 ?web }
      OPTIONAL { ?item wdt:P580 ?start }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }`;
  const queries = [
    `
    SELECT ?item ?itemLabel ?kindLabel ?image ?street ?web ?start WHERE {
      VALUES ?kind { wd:Q24354 wd:Q2416110 }
      ?item wdt:P31 ?kind .
      ?item wdt:P131* wd:${id} .
      ${details}
    } LIMIT 8`,
    `
    SELECT ?item ?itemLabel ?kindLabel ?image ?street ?web ?start WHERE {
      VALUES ?kind { wd:Q1561361 wd:Q23005233 }
      ?item wdt:P31 ?kind .
      ?item wdt:P131* wd:${id} .
      ${details}
    } LIMIT 8`,
    `
    SELECT ?item ?itemLabel ?kindLabel ?image ?street ?web ?start WHERE {
      VALUES ?kind { wd:Q742421 }
      ?item wdt:P31 ?kind .
      ?item wdt:P131* wd:${id} .
      FILTER EXISTS { ?item wdt:P856 ?site }
      ${details}
    } LIMIT 6`,
    `
    SELECT ?item ?itemLabel ?kindLabel ?image ?street ?web ?start WHERE {
      ?item wdt:P131* wd:${id} .
      ?item rdfs:label ?itemLabel . FILTER(LANG(?itemLabel)="en")
      FILTER(CONTAINS(LCASE(?itemLabel), "festival"))
      BIND("festival" AS ?kindLabel)
      OPTIONAL { ?item wdt:P18 ?image }
      OPTIONAL { ?item wdt:P6375 ?street }
      OPTIONAL { ?item wdt:P856 ?web }
      OPTIONAL { ?item wdt:P580 ?start }
    } LIMIT 12`,
    `
    SELECT ?item ?itemLabel ?kindLabel ?image ?street ?web ?start WHERE {
      VALUES ?kind { wd:Q33506 wd:Q43501 wd:Q22698 wd:Q7075 wd:Q167346 }
      ?item wdt:P31 ?kind .
      ?item wdt:P131* wd:${id} .
      ${details}
    } LIMIT 12`,
  ];
  const groups = await Promise.all(queries.map((sparql) => sparqlRows(sparql)));
  return listingsFromPlaces({ results: { bindings: groups.flat() } }, place);
};

const sparqlRows = async (sparql) => {
  const query = new URL("https://query.wikidata.org/sparql");
  query.searchParams.set("query", sparql);
  query.searchParams.set("format", "json");
  const body = await fetchText(query.toString(), 30000);
  if (!body) return [];
  try {
    const rows = JSON.parse(body)?.results?.bindings;
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
};

const uniqueListings = (items) => {
  const seen = new Set();
  const kept = [];
  for (const item of items) {
    if (!item || isRoundupTitle(item.title)) continue;
    const key = item.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
    if (kept.length >= maxListings) break;
  }
  return kept;
};

const draftsFromPage = async (link, place, depth, seen) => {
  if (!link || seen.has(link) || seen.size >= maxPagesOpened) return [];
  seen.add(link);
  const html = await fetchText(link, pageTimeoutMs);
  if (!html) return [];
  if (isRoundupTitle(pageTitleOf(html))) {
    const children =
      depth === 0
        ? childPageLinks(html, link)
            .filter((child) => !seen.has(child))
            .slice(0, maxChildLinks)
        : [];
    const opened = (
      await Promise.all(
        children.map((child) => draftsFromPage(child, place, depth + 1, seen)),
      )
    ).flat();
    if (opened.length > 0) return opened;
    return listingsFromEmbedded(html, link, place);
  }
  return listingsFromHtml(html, link, place);
};

const inferredFocus = (item) => {
  if (item?.focus) return item.focus;
  const text = `${item?.title || ""} ${item?.venue || ""}`.toLowerCase();
  if (/\bfestival\b/.test(text)) return "festival";
  if (/\b(dance|ballet|class)\b/.test(text)) return "class";
  if (/\b(theater|theatre)\b/.test(text)) return "theater";
  return "venue";
};

const pageImage = (html, pageUrl) => {
  const image = publicUrl(metaContent(html, "og:image"), pageUrl);
  if (!image) return null;
  if (
    /default-image|placeholder|squarespace\.png|spacer|blank\.(png|gif|jpe?g)/i.test(
      image,
    )
  )
    return null;
  return image;
};

const addPageImages = async (items) => {
  await Promise.all(
    items.map(async (item) => {
      if (!item || item.imageUrl || !item.registrationUrl) return;
      const html = await fetchText(item.registrationUrl, pageTimeoutMs);
      const image = pageImage(html, item.registrationUrl);
      if (!image) return;
      item.imageUrl = image;
      item.imageAlt = `Public image for ${clip(item.title, 120)}.`;
    }),
  );
  return items;
};

const imageResponds = async (url) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), pageTimeoutMs);
  try {
    const response = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": userAgent },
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

const confirmedImageUrl = async (info) => {
  if (!info) return null;
  const mime = String(info.mime || "");
  if (!mime.startsWith("image/") || mime === "image/svg+xml") return null;
  const candidates = [info.thumburl, info.url]
    .map((value) => publicUrl(value))
    .filter(Boolean);
  for (const url of candidates) {
    if (await imageResponds(url)) return url;
  }
  return null;
};

const commonsFileUrl = async (fileName) => {
  const name = String(fileName || "")
    .replace(/^File:/i, "")
    .trim();
  if (!name) return null;
  const query = new URL("https://commons.wikimedia.org/w/api.php");
  query.searchParams.set("action", "query");
  query.searchParams.set("titles", `File:${name}`);
  query.searchParams.set("prop", "imageinfo");
  query.searchParams.set("iiprop", "url|mime");
  query.searchParams.set("iiurlwidth", "960");
  query.searchParams.set("format", "json");
  const body = await fetchText(query.toString(), searchTimeoutMs);
  if (!body) return null;
  let pages = [];
  try {
    pages = Object.values(JSON.parse(body)?.query?.pages || {});
  } catch {
    return null;
  }
  for (const page of pages) {
    if (page.missing !== undefined) continue;
    const url = await confirmedImageUrl(page.imageinfo?.[0]);
    if (url) return url;
  }
  return null;
};

const wikidataPlaceImage = async (name) => {
  const search = new URL("https://www.wikidata.org/w/api.php");
  search.searchParams.set("action", "wbsearchentities");
  search.searchParams.set("search", clip(name, 80));
  search.searchParams.set("language", "en");
  search.searchParams.set("format", "json");
  search.searchParams.set("type", "item");
  search.searchParams.set("limit", "5");
  const found = await fetchText(search.toString(), searchTimeoutMs);
  if (!found) return null;
  let results = [];
  try {
    results = JSON.parse(found).search || [];
  } catch {
    return null;
  }
  const wanted = String(name || "")
    .trim()
    .toLowerCase();
  const placeLike =
    /zoo|museum|park|garden|library|theat|aquarium|school|center|centre|festival|hall|gallery|playground/;
  const entity =
    results.find(
      (row) =>
        String(row.label || "")
          .trim()
          .toLowerCase() === wanted,
    ) ||
    results.find((row) => {
      const label = String(row.label || "")
        .trim()
        .toLowerCase();
      const description = String(row.description || "").toLowerCase();
      return label.includes(wanted) && placeLike.test(description);
    });
  if (!entity?.id || !/^Q\d+$/.test(entity.id)) return null;
  const detailsUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${entity.id}&props=claims&format=json`;
  const details = await fetchText(detailsUrl, searchTimeoutMs);
  if (!details) return null;
  let fileName = "";
  try {
    const claims = JSON.parse(details).entities?.[entity.id]?.claims?.P18 || [];
    fileName = claims[0]?.mainsnak?.datavalue?.value || "";
  } catch {
    return null;
  }
  if (typeof fileName !== "string" || !fileName.trim()) return null;
  return commonsFileUrl(fileName);
};

const commonsSearchImage = async (name, city) => {
  const place = clip(name, 80);
  const where = clip(city, 80);
  const searchText =
    where && !place.toLowerCase().includes(where.toLowerCase())
      ? `${place} ${where}`
      : place;
  const query = new URL("https://commons.wikimedia.org/w/api.php");
  query.searchParams.set("action", "query");
  query.searchParams.set("generator", "search");
  query.searchParams.set("gsrsearch", searchText);
  query.searchParams.set("gsrnamespace", "6");
  query.searchParams.set("gsrlimit", "6");
  query.searchParams.set("prop", "imageinfo");
  query.searchParams.set("iiprop", "url|mime");
  query.searchParams.set("iiurlwidth", "960");
  query.searchParams.set("format", "json");
  const body = await fetchText(query.toString(), searchTimeoutMs);
  if (!body) return null;
  let pages = [];
  try {
    pages = Object.values(JSON.parse(body)?.query?.pages || {});
  } catch {
    return null;
  }
  const needed = String(name || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);
  const generic = new Set([
    "park",
    "garden",
    "museum",
    "library",
    "center",
    "centre",
    "school",
    "festival",
    "parade",
    "theater",
    "theatre",
  ]);
  if (needed.length === 0) return null;
  if (needed.length === 1 && generic.has(needed[0])) return null;
  const skipTitle =
    /logo|icon|flag|coat of arms|locator|diagram|\bmap\b|signature|seal\b|wordmark/i;
  const files = pages.filter((page) => page && typeof page === "object");
  files.sort((left, right) => (left.index || 0) - (right.index || 0));
  for (const page of files) {
    const title = String(page.title || "");
    if (skipTitle.test(title)) continue;
    const haystack = title.toLowerCase();
    const matched = needed.filter((word) => haystack.includes(word));
    const enough =
      needed.length === 1 ? matched.length === 1 : matched.length >= 2;
    if (!enough) continue;
    const url = await confirmedImageUrl(page.imageinfo?.[0]);
    if (url) return url;
  }
  return null;
};

const publicPlaceImage = async (item) => {
  const city = clip(item?.city, 80);
  const venue = clip(item?.venue, 120);
  const title = clip(item?.title, 120);
  const place =
    venue && venue.toLowerCase() !== city.toLowerCase() ? venue : title;
  if (!place || place.length < 3) return null;
  return (await wikidataPlaceImage(place)) || commonsSearchImage(place, city);
};

const addPlaceImages = async (items) => {
  await addPageImages(items);
  await Promise.all(
    items.map(async (item) => {
      if (!item || item.imageUrl) return;
      const image = await publicPlaceImage(item);
      if (!image) return;
      item.imageUrl = image;
      item.imageAlt = `Public image of ${clip(item.venue || item.title, 120)}.`;
    }),
  );
  return items;
};

const mergeSpecific = (pages, places) => {
  const combined = [];
  const seen = new Set();
  const add = (item) => {
    if (!item || isRoundupTitle(item.title)) return;
    const key = String(item.title || "")
      .trim()
      .toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    combined.push(item);
  };
  for (const role of ["theater", "class", "show", "festival"]) {
    add(
      pages.find((item) => inferredFocus(item) === role) ||
        places.find((item) => item.focus === role),
    );
  }
  for (const item of [...pages, ...places]) add(item);
  return combined;
};

export const searchPublicDrafts = async (request) => {
  const text = String(request || "");
  let place = searchPlace(readPlace(text));
  if (!place?.city && /\batlanta\b/i.test(text)) {
    place = searchPlace({
      city: "Atlanta",
      stateName: "Georgia",
      label: "Atlanta, Georgia",
    });
  }
  if (!place?.city) return [];
  const query = searchQuery(request, place);
  try {
    const [links, places] = await Promise.all([
      duckLinks(query),
      placeListings(place),
    ]);
    const seen = new Set();
    const pages = await Promise.all(
      links.map((link) => draftsFromPage(link, place, 0, seen)),
    );
    const localPages = pages.flat().filter((item) => mentionsCity(item, place));
    const fromPlaces = places.filter((item) => mentionsCity(item, place));
    const listings = uniqueListings(mergeSpecific(localPages, fromPlaces));
    try {
      return await addPlaceImages(listings);
    } catch {
      return listings;
    }
  } catch {
    return [];
  }
};
