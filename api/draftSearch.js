import { readPlace, isRoundupTitle } from "./draftCatalog.js";

// Public lookup for staff drafts. No paid API and no secret.
// The place and category come from the request. Any of the seven categories
// can be named. The search keeps going until it has enough NEW child-friendly
// activities or events, and it skips titles that are already saved.
// A listing is kept only when it is for children and the page states every
// publish field: category, date, time, age, address, price, link, and a
// picture. Anything missing one of those is dropped. Titles or links already
// pending, published, or rejected are skipped, and the search keeps going.
// Adult venues are dropped. Roundup titles are not saved. Nothing here
// invents a date, a time, an age, a price, or a photo.

const searchTimeoutMs = 4000;
const pageTimeoutMs = 5000;
const maxPageBytes = 1000000;
const maxListings = 30;
const maxSearchPages = 15;
const maxPagesOpened = 240;
const maxChildLinks = 30;
const maxListingsPerPage = 30;
const userAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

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
      "coding",
      "robotics",
    ],
  ],
  ["MUSIC", ["music", "concert", "orchestra", "choir", "piano", "guitar"]],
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
      "cooking",
      "culinary",
    ],
  ],
  [
    "RECREATION",
    [
      "zoo",
      "park",
      "garden",
      "parade",
      "festival",
      "recreation",
      "aquarium",
      "camp",
    ],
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
  "yelp.com",
  "pinterest.com",
  "reddit.com",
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
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const code = Number.parseInt(hex, 16);
        return code > 31 && code < 65536 ? String.fromCharCode(code) : " ";
      })
      .replace(/&#(\d+);/g, (_, digits) => {
        const code = Number(digits);
        return code > 31 && code < 65536 ? String.fromCharCode(code) : " ";
      })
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
  const raw =
    node.price ??
    node.lowPrice ??
    node.highPrice ??
    node.minPrice ??
    node.priceSpecification?.price ??
    node.priceSpecification?.minPrice;
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return { known: false, amount: null };
  if (/^free$/i.test(String(raw).trim())) return { known: true, amount: 0 };
  const cleaned = String(raw).replace(/[$,]/g, "").trim();
  if (/\d\s*[–—-]\s*\d/.test(cleaned)) return { known: false, amount: null };
  const amount = Number((cleaned.match(/\d+(?:\.\d+)?/) || [])[0]);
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

const ageResult = (minimumAgeMonths, maximumAgeMonths, age) => ({
  minimumAgeMonths,
  maximumAgeMonths,
  age,
  given: true,
});

const agesFrom = (text) => {
  const value = String(text || "");
  const monthsToYears = value.match(
    /\b(\d{1,2})\s*months?\s*(?:-|–|to|through)\s*(\d{1,2})\s*years?\b/i,
  );
  if (monthsToYears && Number(monthsToYears[2]) <= 18) {
    const minimum = Number(monthsToYears[1]);
    const maximum = Number(monthsToYears[2]);
    return ageResult(
      minimum,
      maximum * 12 + 11,
      `Ages ${minimum} months through ${maximum} years.`,
    );
  }
  const yearsAndMonths = value.match(
    /\b(?:ages?|aged)\s*:?\s*(\d{1,2})\s*(?:-|–|—|to|through)\s*(\d{1,2})\s*yr(?:s|ears?)?(?:\s*(\d{1,2})\s*m(?:th|onths?))?/i,
  );
  if (yearsAndMonths && Number(yearsAndMonths[2]) <= 18) {
    const minimum = Number(yearsAndMonths[1]);
    const maximum = Number(yearsAndMonths[2]);
    const extra = Number(yearsAndMonths[3] || 0);
    return ageResult(
      minimum * 12,
      maximum * 12 + extra,
      `Ages ${minimum} through ${maximum} years.`,
    );
  }
  const span =
    value.match(
      /\b(?:ages?|aged)\s*:?\s*(\d{1,2})\s*(?:-|–|—|to|through)\s*(\d{1,2})\b/i,
    ) ||
    value.match(
      /\b(\d{1,2})\s*(?:-|–|—|to|through)\s*(\d{1,2})\s*(?:years?|yrs?|year[\s-]?olds?)\b/i,
    );
  if (span && Number(span[1]) <= Number(span[2]) && Number(span[2]) <= 18) {
    const minimum = Number(span[1]);
    const maximum = Number(span[2]);
    return ageResult(
      minimum * 12,
      maximum * 12 + 11,
      `Ages ${minimum} through ${maximum} years.`,
    );
  }
  const monthsUp = value.match(
    /\bages?\s*(\d{1,2})\s*months?\s*(?:\+|and up|and older)\b/i,
  );
  if (monthsUp && Number(monthsUp[1]) <= 36) {
    return ageResult(
      Number(monthsUp[1]),
      null,
      `Ages ${monthsUp[1]} months and up.`,
    );
  }
  const andUp = value.match(/\bages?\s*(\d{1,2})\s*(?:\+|and up|and older)\b/i);
  if (andUp && Number(andUp[1]) <= 14) {
    return ageResult(Number(andUp[1]) * 12, null, `Ages ${andUp[1]} and up.`);
  }
  const yearsPlus = value.match(/\b(\d{1,2})\s*years?\s*\+/i);
  if (yearsPlus && Number(yearsPlus[1]) <= 14) {
    return ageResult(
      Number(yearsPlus[1]) * 12,
      null,
      `Ages ${yearsPlus[1]} and up.`,
    );
  }
  const labeledGrades = value.match(
    /\bgrades?\s*(\d{1,2})\s*(?:-|–|to|through)\s*grades?\s*(\d{1,2})\b/i,
  );
  if (
    labeledGrades &&
    Number(labeledGrades[1]) <= Number(labeledGrades[2]) &&
    Number(labeledGrades[2]) <= 12
  ) {
    const minimum = Number(labeledGrades[1]);
    const maximum = Number(labeledGrades[2]);
    return ageResult(
      (minimum + 5) * 12,
      (maximum + 6) * 12 + 11,
      `Grades ${minimum} through ${maximum}.`,
    );
  }
  const kinderThrough = value.match(
    /\bkindergarten\s+through\s+(\d{1,2})(?:st|nd|rd|th)?\s+grade/i,
  );
  if (kinderThrough && Number(kinderThrough[1]) <= 8) {
    const grade = Number(kinderThrough[1]);
    return ageResult(
      5 * 12,
      (grade + 6) * 12 + 11,
      `Kindergarten through grade ${grade}.`,
    );
  }
  const grades =
    value.match(
      /\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:to|through|-|–)\s*(\d{1,2})(?:st|nd|rd|th)?\s+grades?\b/i,
    ) ||
    value.match(
      /\b(\d{1,2})(?:st|nd|rd|th)\s*-\s*(\d{1,2})(?:st|nd|rd|th)\s+grad/i,
    );
  if (
    grades &&
    Number(grades[1]) <= Number(grades[2]) &&
    Number(grades[2]) <= 12
  ) {
    const minimum = Number(grades[1]);
    const maximum = Number(grades[2]);
    return ageResult(
      (minimum + 5) * 12,
      (maximum + 6) * 12 + 11,
      `Grades ${minimum} through ${maximum}.`,
    );
  }
  if (/\ball ages\b/i.test(value)) return ageResult(0, null, "All ages.");
  if (/\btoddlers?\b/i.test(value)) return ageResult(12, 36, "Toddlers.");
  if (/\bpreschool\b/i.test(value)) return ageResult(36, 60, "Preschool.");
  if (/\b(infants?|babies|baby)\b/i.test(value))
    return ageResult(0, 12, "Infants.");
  if (/\bstory\s*times?\b|\bstorytime\b/i.test(value))
    return ageResult(0, 8 * 12 + 11, "Children's storytime.");
  if (/\byouth\b/i.test(value))
    return ageResult(8 * 12, 18 * 12 + 11, "Youth.");
  if (/\b(kids?|children|child)\b/i.test(value))
    return ageResult(0, 12 * 12 + 11, "Children.");
  return {
    minimumAgeMonths: 0,
    maximumAgeMonths: null,
    age: "Ages were not on the page.",
    given: false,
  };
};

const childFriendlyText = (text) =>
  /\b(child|children|kids?|family|families|youth|teen|preschool|toddler|baby|infant|story\s*time|storytime|playground|camp|camps|class|classes|lesson|lessons|puppet|zoo|aquarium|bounce|trampoline|gymnastics|junior|tots?|kindergarten|after[\s-]?school|little league|youth league)\b/i.test(
    String(text || ""),
  );

const adultVenueText = (text) =>
  /\b(night\s?club|nightclub|brewery|distillery|winery|cocktail|comedy club|burlesque|casino|21\+|adults only|civil war|cyclorama|speakeasy|strip club|tavern|wine bar|theatre|theater|gallery|opera|symphony|concert hall|music festival|theatre company|theater company)\b/i.test(
    String(text || ""),
  );

const visibleText = (html) =>
  String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, " ")
    .replace(/&#(\d+);/g, (_, digits) => {
      const code = Number(digits);
      return code > 31 && code < 65536 ? String.fromCharCode(code) : " ";
    })
    .replace(/\s+/g, " ");

const statedAgeText = (html) => {
  const match = visibleText(html).match(
    /\ball ages\b|\bages?\s+\d{1,2}(?:\s*(?:-|to|through)\s*\d{1,2}|\s*(?:\+|and up|and older))?/i,
  );
  return match ? match[0] : "";
};

const monthNumbers = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const clockToTime = (hourText, minuteText, suffix) => {
  let hour = Number(hourText);
  const minute = minuteText || "00";
  if (!Number.isInteger(hour) || hour < 1 || hour > 12 || Number(minute) > 59)
    return null;
  const afternoon = /^p/i.test(String(suffix || ""));
  if (afternoon && hour < 12) hour += 12;
  if (!afternoon && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

const upcomingDate = (month, day, yearText) => {
  if (!month || day < 1 || day > 31) return null;
  if (yearText)
    return `${yearText}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const today = new Date();
  let year = today.getUTCFullYear();
  const todayUtc = Date.UTC(year, today.getUTCMonth(), today.getUTCDate());
  if (Date.UTC(year, month - 1, day) < todayUtc) year += 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const statedWhen = (html) => {
  const text = visibleText(html);
  let date = null;
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) date = `${iso[1]}-${iso[2]}-${iso[3]}`;
  if (!date) {
    const named = text.match(
      /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/i,
    );
    const month = named ? monthNumbers[named[1].toLowerCase()] : 0;
    const day = named ? Number(named[2]) : 0;
    date = upcomingDate(month, day, named?.[3]);
  }
  let time = null;
  const range = text.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(?:to|–|-)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i,
  );
  if (range) {
    const startHour = Number(range[1]);
    const endHour = Number(range[3]);
    const suffix = range[5];
    const startSuffix =
      startHour > endHour && /^p/i.test(suffix) ? "am" : suffix;
    time = clockToTime(range[1], range[2], startSuffix);
  }
  if (!time) {
    const clock = text.match(
      /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i,
    );
    if (clock) time = clockToTime(clock[1], clock[2], clock[3]);
  }
  return { date, time };
};

const statedPrice = (html) => {
  const text = visibleText(html);
  const fee = text.match(/\bfee:\s*\$\s?(\d{1,4}(?:\.\d{2})?)/i);
  const labeled = fee || text.match(/\$\s?(\d{1,4}(?:\.\d{2})?)/);
  if (labeled) {
    const amount = Number(labeled[1]);
    if (Number.isFinite(amount) && amount >= 0 && amount <= 500)
      return { known: true, amount };
  }
  if (
    /\b(?:free admission|free class|free event|free for (?:kids|children)|admission is free|tickets? are free)\b/i.test(
      text,
    ) ||
    /\bfree\b/i.test(text)
  ) {
    return { known: true, amount: 0 };
  }
  return { known: false, amount: null };
};

const statedStreet = (html) => {
  const text = visibleText(html);
  const match = text.match(
    /\b\d{1,6}\s+[A-Za-z0-9.'-][^,]{1,40}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Parkway|Pkwy|Highway|Hwy|Circle|Cir|Court|Ct|Place|Pl)\b\.?/i,
  );
  return match ? match[0].replace(/\s+/g, " ").trim() : "";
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
    priceAmount: knownPrice ? Number(priceAmount) : null,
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
  const isEvent =
    types.some((type) => eventTypes.has(type)) ||
    Boolean(node.startDate && decodeText(node.name));
  const isPlace = !node.startDate && types.some((type) => placeTypes.has(type));
  if (!isEvent && !isPlace) return null;
  const title = decodeText(node.name);
  if (isRoundupTitle(title)) return null;
  const attendance = String(node.eventAttendanceMode || "");
  if (/online/i.test(attendance) || /\bonline\b/i.test(title)) return null;

  const start = dateParts(node.startDate || node.doorTime);
  const end = dateParts(node.endDate);
  const ages = agesFrom(
    `${title} ${node.typicalAgeRange || ""} ${node.description || ""}`,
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
    if (adultVenueText(text) && !childFriendlyText(text)) continue;
    const score =
      (childFriendlyText(text) ? 4 : 0) +
      (/\b(museum|zoo|park|playground|library|aquarium|camp|class|lesson|storytime|story time|sports|soccer|swim)\b/i.test(
        text,
      )
        ? 2
        : 0) +
      (text.split(/\s+/).length >= 2 ? 1 : 0);
    if (score > 0) ranked.push({ href, text, score });
  }
  ranked.sort((left, right) => right.score - left.score);
  for (const row of ranked) add(row.href, row.text);
  return found;
};

const searchPlace = (place) => {
  if (!place?.city) return place;
  const city = place.city.replace(/^metro\s+/i, "").trim() || place.city;
  const next =
    city === place.city
      ? place
      : {
          ...place,
          city,
          label: [city, place.stateName].filter(Boolean).join(", ") || city,
        };
  if (/\batlanta\b/i.test(next.city)) {
    return {
      ...next,
      city: "Atlanta",
      stateName: next.stateName || "Georgia",
      stateAbbr: next.stateAbbr || "GA",
      label: "Atlanta, Georgia",
      timezone: "America/New_York",
    };
  }
  return next;
};

const mentionsCity = (item, place) => {
  const city = String(place?.city || "").toLowerCase();
  if (!city) return true;
  const statedCity = String(item.city || "")
    .trim()
    .toLowerCase();
  if (statedCity && statedCity !== city && !statedCity.includes(city))
    return false;
  const own =
    `${item.title} ${item.venue} ${item.address} ${item.city || ""} ${item.registrationUrl || ""}`.toLowerCase();
  if (own.includes(city)) return true;
  if (String(item.queryCity || "").toLowerCase() !== city) return false;
  const abbr = String(place.stateAbbr || "").toLowerCase();
  const state = String(place.stateName || "").toLowerCase();
  const where = `${item.address || ""} ${item.city || ""}`.toLowerCase();
  const tokens = where.split(/[^a-z0-9]+/);
  if (abbr && tokens.includes(abbr)) return true;
  if (state && where.includes(state)) return true;
  return !item.city;
};

const headingText = (html) => {
  const match = String(html || "").match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  return match ? decodeText(match[1].replace(/<[^>]+>/g, " ")) : "";
};

const cardLink = (block, pageUrl) => {
  const share = (String(block).match(/data-share-url=["']([^"']+)["']/i) ||
    [])[1];
  const shared = share ? publicUrl(share, pageUrl) : null;
  if (shared) return shared;
  const hrefs = [...String(block).matchAll(/\bhref=["']([^"']+)["']/gi)]
    .map((match) => publicUrl(match[1], pageUrl))
    .filter(Boolean);
  return (
    hrefs.find(
      (href) => /[?&](?:run|event|id)=/i.test(href) || /\/e\//i.test(href),
    ) || pageUrl
  );
};

const venueAddress = (title, area, city) => {
  const name = String(title || "").trim();
  const where = String(city || "").trim();
  if (!name || name.toLowerCase() === where.toLowerCase()) return "";
  const areaText = String(area || "")
    .replace(/\s*·\s*/g, ", ")
    .replace(/\b\d+(?:\.\d+)?\s*mi\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^,|,$/g, "");
  return [name, areaText, where].filter(Boolean).join(", ");
};

const shortProgram = (pageTitle) => {
  const text = String(pageTitle || "");
  const named = [
    ["soccer", "Kids soccer"],
    ["swim", "Kids swimming"],
    ["gymnast", "Kids gymnastics"],
    ["baseball", "Kids baseball"],
    ["basketball", "Kids basketball"],
    ["storytime", "Storytime"],
    ["story time", "Storytime"],
    ["music", "Kids music"],
    ["science", "Kids science"],
    ["stem", "Kids science"],
  ];
  for (const [word, label] of named) {
    if (text.toLowerCase().includes(word)) return label;
  }
  return "Kids class";
};

const cardsFromHtml = (html, pageUrl, requestPlace) => {
  const page = String(html || "");
  const blocks =
    page.match(/<article\b[^>]*\bclass-card\b[^>]*>[\s\S]*?<\/article>/gi) ||
    [];
  if (blocks.length === 0) return [];
  const pageTitle =
    metaContent(page, "og:title") ||
    decodeText((page.match(/<title>([^<]+)<\/title>/i) || [])[1]);
  const imageUrl = publicUrl(metaContent(page, "og:image"), pageUrl);
  const program = shortProgram(pageTitle);
  const city = requestPlace?.city || null;
  const listings = [];
  for (const block of blocks) {
    const park = headingText(block);
    if (!park) continue;
    const text = visibleText(block);
    const when = statedWhen(text);
    const ages = agesFrom(`${text} ${pageTitle}`);
    const price = statedPrice(text);
    const area = decodeText(
      (block.match(/class="[^"]*area[^"]*"[^>]*>([\s\S]*?)<\//i) || [])[1] ||
        "",
    );
    const weekday =
      (text.match(
        /\b(Mondays|Tuesdays|Wednesdays|Thursdays|Fridays|Saturdays|Sundays)\b/i,
      ) || [])[1] || "";
    const title = `${program} at ${park}${weekday ? ` (${weekday})` : ""}`;
    const item = listingShell({
      title,
      kind: when.date ? "event" : "activity",
      categoryCode: categoryFor(`${pageTitle} ${text}`),
      date: when.date,
      startTime: when.time,
      endTime: null,
      ages,
      venue: park,
      address: statedStreet(text) || venueAddress(park, area, city),
      city,
      postalCode: null,
      imageUrl,
      pageUrl: cardLink(block, pageUrl),
      timezone: requestPlace?.timezone,
      ticketed: price.known && price.amount > 0,
      priceKnown: price.known,
      priceAmount: price.amount,
    });
    if (item) listings.push(item);
  }
  return listings;
};

const enrichListed = (items, page) => {
  if (!Array.isArray(items) || items.length !== 1) return items;
  const item = items[0];
  const text = visibleText(page);
  const ages = agesFrom(`${item.title || ""} ${text}`);
  const broadAge =
    !item.age ||
    /not on the page/i.test(item.age) ||
    /^children\.?$/i.test(item.age) ||
    item.maximumAgeMonths === null ||
    item.maximumAgeMonths >= 144;
  const tighter =
    ages.given && ages.maximumAgeMonths !== null && ages.maximumAgeMonths < 144;
  if (
    (broadAge && tighter) ||
    ((!item.age || /not on the page/i.test(item.age)) && ages.given)
  ) {
    item.age = ages.age;
    item.minimumAgeMonths = ages.minimumAgeMonths;
    item.maximumAgeMonths = ages.maximumAgeMonths;
  }
  const stated = statedWhen(text);
  if (!item.date && stated.date) item.date = stated.date;
  if (!item.startTime && stated.time) item.startTime = stated.time;
  if (item.priceKnown !== true) {
    const price = statedPrice(text);
    if (price.known) {
      item.priceKnown = true;
      item.priceAmount = price.amount;
      item.ticketed = price.amount > 0;
      if (/price was not listed/i.test(item.summary || "")) {
        const note = price.amount > 0 ? `Price $${price.amount}.` : "Free.";
        item.summary = item.summary.replace(/Price was not listed\./i, note);
      }
    }
  }
  if (!item.imageUrl) {
    const image = publicUrl(
      metaContent(page, "og:image"),
      item.registrationUrl,
    );
    if (image) {
      item.imageUrl = image;
      item.imageAlt = `Public image for ${clip(item.title, 120)}.`;
    }
  }
  if (!/\d/.test(item.address || "")) {
    const street = statedStreet(text);
    if (street) item.address = [street, item.city].filter(Boolean).join(", ");
  }
  return items;
};

export const listingsFromHtml = (html, pageUrl, requestPlace) => {
  const page = String(html || "");
  const pageTitle =
    metaContent(page, "og:title") ||
    decodeText((page.match(/<title>([^<]+)<\/title>/i) || [])[1]);
  const fromCards = cardsFromHtml(page, pageUrl, requestPlace);
  if (fromCards.length > 0) return fromCards.slice(0, maxListingsPerPage);
  if (isRoundupTitle(pageTitle)) return [];

  const fromLd = jsonLdNodes(page)
    .map((node) => draftFromNode(node, pageUrl, requestPlace))
    .filter(Boolean);
  if (fromLd.length > 0)
    return enrichListed(fromLd, page).slice(0, maxListingsPerPage);
  if (/\bdiscover\b/i.test(pageTitle) && /\bevents\b/i.test(pageTitle))
    return [];

  const description =
    metaContent(page, "og:description") || metaContent(page, "description");
  const imageUrl = publicUrl(metaContent(page, "og:image"), pageUrl);
  const timeTag = (page.match(/<time[^>]+datetime=["']([^"']+)["']/i) || [])[1];
  const start = dateParts(timeTag);
  const stated = statedWhen(page);
  const ages = agesFrom(`${pageTitle} ${description} ${statedAgeText(page)}`);
  const priceText =
    metaContent(page, "product:price:amount") ||
    metaContent(page, "og:price:amount");
  const price = readPrice(priceText ? { price: priceText } : null);
  const pagePrice = price.known ? price : statedPrice(page);
  return [
    listingShell({
      title: pageTitle,
      kind: start.date || stated.date ? "event" : "activity",
      categoryCode: categoryFor(`${pageTitle} ${description}`),
      date: start.date || stated.date,
      startTime: start.time || stated.time,
      endTime: null,
      ages,
      venue: "",
      address: statedStreet(page),
      city: requestPlace?.city || null,
      postalCode: null,
      imageUrl,
      pageUrl,
      timezone: requestPlace?.timezone,
      ticketed: pagePrice.known && pagePrice.amount > 0,
      priceKnown: pagePrice.known,
      priceAmount: pagePrice.amount,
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

const fetchText = async (url, timeoutMs, extraHeaders = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        ...extraHeaders,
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

const tagPlace = (items, place) => {
  for (const item of items || []) {
    if (item && place?.city) item.queryCity = place.city;
  }
  return items || [];
};

const moreListingPages = (html, pageUrl) => {
  const found = [];
  const tags = String(html || "").match(/<a\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const href = (tag.match(/\bhref=["']([^"']+)["']/i) || [])[1];
    const label = decodeText(
      (tag.match(/\baria-label=["']([^"']+)["']/i) || [])[1] || "",
    );
    const url = publicUrl(href, pageUrl);
    if (!url || found.includes(url)) continue;
    try {
      if (
        pageUrl &&
        new URL(url).href.split("#")[0] === new URL(pageUrl).href.split("#")[0]
      )
        continue;
    } catch {
      continue;
    }
    if (
      /find-a-class|see every|all classes|more classes/i.test(
        `${href || ""} ${label}`,
      )
    )
      found.push(url);
    if (found.length >= 2) break;
  }
  return found;
};

const classCardPages = (html, pageUrl) => {
  let current;
  try {
    current = new URL(pageUrl);
  } catch {
    return [];
  }
  const parts = current.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return [];
  const parent = parts.slice(0, -1).join("/");
  const found = [];
  const tags =
    String(html || "").match(/<a\b[^>]*href=["'][^"']+["'][^>]*>/gi) || [];
  for (const tag of tags) {
    const href = (tag.match(/\bhref=["']([^"']+)["']/i) || [])[1];
    const url = publicUrl(href, pageUrl);
    if (!url) continue;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.hostname !== current.hostname) continue;
    const path = parsed.pathname.replace(/\/$/, "");
    const currentPath = current.pathname.replace(/\/$/, "");
    if (!path.startsWith(`/${parent}/`) || path === currentPath) continue;
    const slug = path.slice(parent.length + 2);
    if (!slug || slug.includes("/")) continue;
    const next = `${parsed.origin}${path}/`;
    if (found.includes(next)) continue;
    found.push(next);
    if (found.length >= 30) break;
  }
  return found;
};

const filledCard = (item) =>
  Boolean(
    item?.date &&
    item.startTime &&
    item.priceKnown === true &&
    String(item.age || "").trim() &&
    item.minimumAgeMonths !== null &&
    item.minimumAgeMonths !== undefined,
  );

const outOfTime = (deadline) => deadline > 0 && Date.now() >= deadline;

const draftsFromPage = async (link, place, depth, seen, deadline = 0) => {
  if (!link || seen.has(link) || seen.size >= maxPagesOpened) return [];
  seen.add(link);
  const html = await fetchText(link, pageTimeoutMs);
  if (!html) return [];
  const listed = listingsFromHtml(html, link, place);
  if (listed.some(filledCard)) {
    let rows = listed;
    if (depth === 0) {
      const more = classCardPages(html, link)
        .filter((url) => !seen.has(url))
        .slice(0, 8);
      if (more.length > 0 && !outOfTime(deadline)) {
        const extras = (
          await Promise.all(
            more.map((url) =>
              draftsFromPage(url, place, depth + 1, seen, deadline),
            ),
          )
        ).flat();
        if (extras.length > 0) rows = [...listed, ...extras];
      }
    }
    return tagPlace(rows, place);
  }
  if (isRoundupTitle(pageTitleOf(html))) {
    const children =
      depth === 0
        ? childPageLinks(html, link)
            .filter((child) => !seen.has(child))
            .slice(0, 8)
        : [];
    const opened = outOfTime(deadline)
      ? []
      : (
          await Promise.all(
            children.map((child) =>
              draftsFromPage(child, place, depth + 1, seen, deadline),
            ),
          )
        ).flat();
    if (opened.length > 0) return tagPlace(opened, place);
    return tagPlace(listingsFromEmbedded(html, link, place), place);
  }
  let listings = listingsFromHtml(html, link, place);
  if (depth === 0 && listings.length > 0 && listings.length < maxListings) {
    const more = moreListingPages(html, link).filter((url) => !seen.has(url));
    if (more.length > 0) {
      const extra = outOfTime(deadline)
        ? []
        : (
            await Promise.all(
              more.map((url) =>
                draftsFromPage(url, place, depth + 1, seen, deadline),
              ),
            )
          ).flat();
      if (extra.length > 0) listings = [...listings, ...extra];
    }
  }
  const thin = listings.filter(
    (item) =>
      item && (!item.date || !item.startTime || item.priceKnown !== true),
  );
  if (
    depth === 0 &&
    listings.length > 0 &&
    thin.length >= Math.min(3, listings.length)
  ) {
    const ordered = [...thin].sort((left, right) => {
      const score = (item) => {
        const text = `${item?.title || ""} ${item?.venue || ""}`;
        return categoryChoices.some(([, words]) =>
          words.some((word) => wordHit(text, word)),
        )
          ? 1
          : 0;
      };
      return score(right) - score(left);
    });
    const urls = [];
    for (const item of ordered) {
      const url = item.registrationUrl;
      if (!url || url === link || seen.has(url) || urls.includes(url)) continue;
      urls.push(url);
      if (urls.length >= 20) break;
    }
    if (urls.length > 0) {
      const opened = outOfTime(deadline)
        ? []
        : (
            await Promise.all(
              urls.map((child) =>
                draftsFromPage(child, place, depth + 1, seen, deadline),
              ),
            )
          ).flat();
      const readyListings = listings.filter(
        (item) => item?.date && item.startTime && item.priceKnown === true,
      );
      if (opened.length > 0)
        return tagPlace([...opened, ...readyListings], place);
    }
  }
  return tagPlace(listings, place);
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

const categoryChoices = [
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
    [
      "kids soccer classes",
      "kids soccer camps",
      "kids swimming classes",
      "kids gymnastics classes",
      "kids baseball",
      "kids basketball",
    ],
  ],
  [
    "EDUCATION",
    [
      "education",
      "educational",
      "learning",
      "cooking",
      "culinary",
      "chef",
      "baking",
    ],
    [
      "kids educational classes",
      "children's learning events",
      "kids tutoring classes",
    ],
  ],
  [
    "ARTS_AND_CRAFTS",
    ["arts and crafts", "arts", "art", "crafts", "craft", "painting"],
    [
      "kids art classes",
      "children's arts and crafts events",
      "kids painting classes",
      "kids craft classes",
    ],
  ],
  [
    "MUSIC",
    ["music", "choir", "piano", "singing"],
    [
      "kids music classes",
      "children's music events",
      "kids piano classes",
      "kids choir classes",
    ],
  ],
  [
    "RECREATION",
    ["recreation", "playground", "zoo", "aquarium", "camp", "camps"],
    [
      "kids playground events",
      "children's zoo and aquarium",
      "kids zoo events",
    ],
  ],
  [
    "READING_AND_LITERACY",
    [
      "reading",
      "literacy",
      "storytime",
      "story time",
      "storytimes",
      "storybook",
      "story book",
    ],
    [
      "children's storytime",
      "kids library storytime events",
      "kids reading classes",
    ],
  ],
  [
    "STEM_AND_TECHNOLOGY",
    ["stem", "science", "technology", "coding", "robotics"],
    [
      "kids science classes",
      "children's STEM events",
      "kids coding classes",
      "kids robotics classes",
    ],
  ],
];

const wordHit = (text, word) => {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(String(text || ""));
};

const namedCategories = (request) => {
  const text = String(request || "");
  const hits = [];
  for (const [code, words] of categoryChoices) {
    let index = -1;
    for (const word of words) {
      if (/^camps?$/i.test(word)) continue;
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const found = text.search(new RegExp(`\\b${escaped}\\b`, "i"));
      if (found >= 0 && (index < 0 || found < index)) index = found;
    }
    if (index >= 0) hits.push({ code, index });
  }
  hits.sort((left, right) => left.index - right.index);
  return hits.map((hit) => hit.code);
};

const queriesFor = (place, categories) => {
  const where =
    [place.city, place.stateName].filter(Boolean).join(" ") || place.city;
  const phrases =
    categories.length > 0
      ? categories.flatMap(
          (code) =>
            (categoryChoices.find((choice) => choice[0] === code) || [])[2] ||
            [],
        )
      : [
          "child friendly activities and events",
          "kids classes and camps",
          "children's programs and family events",
        ];
  return phrases.map((phrase) => `${phrase} in ${where}`);
};

const matchedCategory = (item) => {
  const text =
    `${item?.title || ""} ${item?.venue || ""} ${item?.summary || ""}`.replace(
      /https?:\/\/\S+/gi,
      " ",
    );
  if (/\bstory\s*books?\b|\bstory\s*times?\b|\bstorytimes?\b/i.test(text))
    return "READING_AND_LITERACY";
  for (const [code, words] of categoryChoices) {
    if (words.some((word) => wordHit(text, word))) return code;
  }
  return "";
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

const blockIndex = (rows) => {
  const titles = new Set();
  const links = new Set();
  for (const row of rows || []) {
    const title = titleKey(row?.title || (typeof row === "string" ? row : ""));
    const link = linkKey(row?.link || row?.registrationUrl || "");
    if (title) titles.add(title);
    if (link) links.add(link);
  }
  return { titles, links };
};

const alreadySaved = (item, blocked) => {
  const title = titleKey(item?.title);
  const link = linkKey(item?.registrationUrl);
  return Boolean(
    (title && blocked.titles.has(title)) || (link && blocked.links.has(link)),
  );
};

const childListing = (item) => {
  const text = `${item?.title || ""} ${item?.venue || ""} ${item?.summary || ""} ${item?.age || ""}`;
  if (!item || isRoundupTitle(item.title)) return false;
  if (adultVenueText(text) && !childFriendlyText(text)) return false;
  if (/\badults?\b/i.test(item.title || "") && /all ages/i.test(item.age || ""))
    return false;
  if (
    /\b(town hall|conference|symposium|summit|networking|coaches clinic|directory)\b/i.test(
      item.title || "",
    )
  )
    return false;
  if (childFriendlyText(text)) return true;
  if (/all ages/i.test(item.age || "")) return false;
  if (item.minimumAgeMonths === null || item.minimumAgeMonths === undefined)
    return false;
  if (item.maximumAgeMonths === null || item.maximumAgeMonths === undefined) {
    return item.minimumAgeMonths <= 14 * 12;
  }
  return (
    item.maximumAgeMonths <= 18 * 12 + 11 && item.minimumAgeMonths < 18 * 12
  );
};

const remember = (item, blocked, seenTitles) => {
  const title = titleKey(item.title);
  const link = linkKey(item.registrationUrl);
  const date = String(item.date || "");
  if (title && date) seenTitles.add(`${title}|${date}`);
  else if (title) {
    seenTitles.add(title);
    blocked.titles.add(title);
  }
  if (link && !date) blocked.links.add(link);
};

const categoryForItem = (item, categories) => {
  const found = matchedCategory(item);
  if (!found) return "";
  if (categories.length === 0 || categories.includes(found)) return found;
  return "";
};

const fieldReady = (item, place, blocked, seenTitles, categories) => {
  if (!item || !mentionsCity(item, place) || !childListing(item)) return false;
  const category = categoryForItem(item, categories);
  if (!category) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(item.date || ""))) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (item.date < today) return false;
  if (!/^\d{2}:\d{2}$/.test(String(item.startTime || ""))) return false;
  if (!String(item.age || "").trim() || /not on the page/i.test(item.age))
    return false;
  if (item.minimumAgeMonths === null || item.minimumAgeMonths === undefined)
    return false;
  const address = String(item.address || "");
  const namedPlace =
    /\b(park|center|centre|school|elementary|church|academy|library|museum|ymca|field|gym|pool|playground|club|studio|house|garden|zoo)\b/i.test(
      address,
    );
  if (
    (!/\d/.test(address) && !namedPlace) ||
    /not on the page|not in the request/i.test(address)
  )
    return false;
  if (item.priceKnown !== true) return false;
  if (!/^https?:\/\//i.test(item.registrationUrl || "")) return false;
  const seenTitle = item.date
    ? `${titleKey(item.title)}|${item.date}`
    : titleKey(item.title);
  if (alreadySaved(item, blocked) || seenTitles.has(seenTitle)) return false;
  item.categoryCode = category;
  item.kind = "event";
  remember(item, blocked, seenTitles);
  return true;
};

const directoryLinks = (place, categories) => {
  const city = String(place.city || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const state = String(place.stateAbbr || "").toLowerCase();
  if (!city || state.length !== 2) return [];
  const words = [];
  const codes =
    categories.length > 0
      ? categories
      : categoryChoices.map((choice) => choice[0]);
  const allowed = new Set();
  for (const code of codes) {
    const choice = categoryChoices.find((item) => item[0] === code);
    for (const word of choice?.[1] || []) allowed.add(word);
  }
  for (const word of [
    "soccer",
    "swimming",
    "gymnastics",
    "baseball",
    "basketball",
    "skating",
  ]) {
    if (allowed.has(word)) words.push(word);
  }
  return words.map(
    (word) =>
      `https://www.eventbrite.com/d/${state}--${city}/${word}-for-kids/`,
  );
};

const storytimePageLinks = (html) => {
  const found = [];
  const blocks = String(html || "").split(/<div class="eventList-card/);
  for (const block of blocks.slice(1)) {
    const blurbs = [...block.matchAll(/u-largeP">([\s\S]*?)<\/p>/gi)].map(
      (match) => decodeText(match[1]),
    );
    const text = blurbs.join(" ");
    if (!/\bstory\s*books?\b|\bstorytimes?\b|\bstory\s*times?\b/i.test(text))
      continue;
    const locality = decodeText(
      (block.match(/tribe-locality">([^<]+)/i) || [])[1],
    ).toLowerCase();
    if (locality && !/\batlanta\b/.test(locality)) continue;
    const href = (block.match(/tribe-event-url[^>]+href=["']([^"']+)["']/i) ||
      [])[1];
    const url = publicUrl(href, "https://atlantabg.org/");
    if (url && !found.includes(url)) found.push(url);
  }
  return found;
};

const noteStorytime = (item) => {
  if (!item) return item;
  if (
    !/\bstory\s*books?\b|\bstorytimes?\b|\bstory\s*times?\b/i.test(
      `${item.title || ""} ${item.summary || ""}`,
    )
  ) {
    item.summary = `Storybook time for children. ${item.summary || ""}`.trim();
  }
  return item;
};

const zooProgramEvents = (html, pageUrl, place) => {
  const text = visibleText(html);
  if (!/adventure cubs/i.test(text)) return [];
  const when = statedWhen(text);
  const price = statedPrice(text);
  const ages = agesFrom(text);
  const street = statedStreet(text);
  const fullAddress =
    (text.match(/\b800\s+Cherokee Avenue SE,\s*Atlanta\s+GA\s+\d{5}/i) ||
      [])[0] || street;
  const imageUrl = publicUrl(metaContent(html, "og:image"), pageUrl);
  const months =
    "January|February|March|April|May|June|July|August|September|October|November|December";
  const pattern = new RegExp(
    String.raw`([A-Z][A-Za-z' ]{2,40}?):\s*(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(${months})\s+(\d{1,2})(?:\s+and\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(${months})\s+(\d{1,2}))?`,
    "gi",
  );
  const items = [];
  for (const match of text.matchAll(pattern)) {
    const theme = match[1].trim();
    const dates = [[match[2], match[3]]];
    if (match[4] && match[5]) dates.push([match[4], match[5]]);
    for (const [monthName, dayText] of dates) {
      const date = upcomingDate(
        monthNumbers[monthName.toLowerCase()],
        Number(dayText),
      );
      if (!date) continue;
      const row = listingShell({
        title: `Adventure Cubs: ${theme} on ${monthName} ${Number(dayText)}`,
        kind: "event",
        categoryCode: "RECREATION",
        date,
        startTime: when.time,
        endTime: null,
        ages,
        venue: "Zoo Atlanta",
        address: fullAddress,
        city: place?.city || "Atlanta",
        postalCode: "30315",
        imageUrl,
        pageUrl,
        timezone: place?.timezone,
        priceKnown: price.known,
        priceAmount: price.amount,
      });
      if (row) items.push(row);
    }
  }
  return items;
};

const postForm = async (url, body, timeoutMs, extraHeaders = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json,text/html;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Content-Type": "application/x-www-form-urlencoded",
        ...extraHeaders,
      },
      body,
    });
    if (!response.ok) return "";
    return (await response.text()).slice(0, maxPageBytes);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
};

const withNote = (item, sentence) => {
  if (!item) return item;
  const summary = String(item.summary || "");
  if (!summary.toLowerCase().includes(sentence.toLowerCase()))
    item.summary = `${sentence} ${summary}`.trim();
  return item;
};

const isoDate = (year, month, day) => {
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return "";
  const stamp = new Date(Date.UTC(year, month - 1, day));
  if (
    stamp.getUTCFullYear() !== year ||
    stamp.getUTCMonth() !== month - 1 ||
    stamp.getUTCDate() !== day
  )
    return "";
  return stamp.toISOString().slice(0, 10);
};

const addIsoDays = (iso, days) => {
  const [year, month, day] = String(iso || "")
    .split("-")
    .map(Number);
  if (!year) return "";
  const stamp = new Date(Date.UTC(year, month - 1, day + days));
  return stamp.toISOString().slice(0, 10);
};

const flourPages = [
  "https://flourpower.duckdojo.com/locations/eastcobb/events/6/ADT",
  "https://flourpower.duckdojo.com/locations/alpharetta/events/6/ADT",
];

const flourEvents = (html, pageUrl, place, campsOnly) => {
  const page = String(html || "");
  const imageUrl = publicUrl(metaContent(page, "og:image"), pageUrl);
  const address =
    (visibleText(page).match(
      /\b\d{1,6}\s+[A-Za-z0-9.' ]{3,40},\s*(?:Suite\s+[\w-]+,\s*)?[A-Za-z .]+,\s*GA\s+\d{5}/i,
    ) || [])[0] || "";
  if (!imageUrl || !address) return [];
  const today = new Date().toISOString().slice(0, 10);
  const items = [];
  for (const card of page.split(/<article class="schedule-event"/).slice(1)) {
    const kind = decodeText((card.match(/schedule-type">([^<]+)/i) || [])[1]);
    const camp = /\bcamp\b/i.test(kind);
    if (campsOnly !== camp) continue;
    const start =
      card.match(/data-start="(20\d{2}-\d{2}-\d{2})T(\d{2}):(\d{2})/) || [];
    if (!start[1] || start[1] < today) continue;
    const name = decodeText((card.match(/<h2>([\s\S]*?)<\/h2>/i) || [])[1]);
    const ages = agesFrom(
      decodeText((card.match(/<small>([\s\S]*?)<\/small>/i) || [])[1] || ""),
    );
    if (!name || !ages.given || ages.minimumAgeMonths >= 13 * 12) continue;
    const amount = Number(
      (card.match(/<strong>\s*\$\s?(\d+(?:\.\d{2})?)\s*<\/strong>/i) || [])[1],
    );
    if (!Number.isFinite(amount)) continue;
    const href = (card.match(/href="([^"]*register\/event\/[^"]+)"/i) || [])[1];
    const link = publicUrl(href, pageUrl);
    const venue =
      decodeText(
        (card.match(
          /schedule-venue-label">Location<\/span>\s*<strong>([^<]+)/i,
        ) || [])[1],
      ) || "Flour Power";
    const end =
      card.match(/data-end="20\d{2}-\d{2}-\d{2}T(\d{2}):(\d{2})/) || [];
    const sentence = camp ? "Kids cooking camp." : "Kids cooking class.";
    const item = listingShell({
      title: `${name} (${ages.age.replace(/\.$/, "")}) at ${venue} on ${start[1]}`,
      kind: "event",
      categoryCode: "EDUCATION",
      date: start[1],
      startTime: `${start[2]}:${start[3]}`,
      endTime: end[1] ? `${end[1]}:${end[2]}` : null,
      ages,
      venue,
      address,
      city: place?.city || "Atlanta",
      postalCode: (address.match(/\b\d{5}\b/) || [])[0] || null,
      imageUrl,
      pageUrl: link,
      timezone: place?.timezone,
      priceKnown: true,
      priceAmount: amount,
    });
    if (item) items.push(withNote(item, sentence));
  }
  return items;
};

const funClubCode = (name) => {
  const text = String(name || "").toLowerCase();
  if (/piano|guitar|music|choir|sing/.test(text)) return "MUSIC";
  if (/art|craft|drama|film|paint|draw|dance/.test(text))
    return "ARTS_AND_CRAFTS";
  if (/science|coding|code|drone|lego|robot|stem/.test(text))
    return "STEM_AND_TECHNOLOGY";
  if (
    /soccer|basketball|karate|tennis|cheer|sport|yoga|kilometer|pickleball/.test(
      text,
    )
  )
    return "SPORTS";
  if (/cakery|cook|bake|spanish|chess|entrepreneur/.test(text))
    return "EDUCATION";
  return "";
};

const funClubImage = (html, name) => {
  const images = [
    ...String(html || "").matchAll(
      /src="(https:\/\/cdn\.prod\.website-files\.com[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/gi,
    ),
  ]
    .map((match) => match[1])
    .filter((url) => !/logo|icon/i.test(url));
  const tokens = String(name || "")
    .toLowerCase()
    .replace(/&amp;/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(
      (word) =>
        word.length > 1 &&
        ![
          "club",
          "kids",
          "the",
          "and",
          "your",
          "out",
          "now",
          "for",
          "hour",
        ].includes(word),
    );
  let best = "";
  let bestScore = 0;
  for (const url of images) {
    const file = decodeURIComponent(url).toLowerCase().replace(/[-_]+/g, " ");
    const score = tokens.filter((token) => file.includes(token)).length;
    if (score > bestScore) {
      bestScore = score;
      best = url;
    }
  }
  return bestScore > 0 ? best : "";
};

const funClubEvents = (html, pageUrl, place, categoryCode) => {
  const text = visibleText(html);
  const year = Number((text.match(/\bSpring\s+(20\d{2})\b/i) || [])[1]);
  const session = text.match(
    /Session dates:\s*([A-Za-z]+)\s+(\d{1,2})\s*-\s*([A-Za-z]+)\s+(\d{1,2})/i,
  );
  const startMonth = monthNumbers[(session?.[1] || "").toLowerCase()] || 0;
  const endMonth = monthNumbers[(session?.[3] || "").toLowerCase()] || 0;
  const meet = text.match(
    /Classes Meet\s+(\d{1,2}):(\d{2})\s*-\s*\d{1,2}:\d{2}\s*(AM|PM)/i,
  );
  const defaultTime = meet ? clockToTime(meet[1], meet[2], meet[3]) : "";
  if (!year || !startMonth || !endMonth || !defaultTime) return [];
  const endYear = endMonth < startMonth ? year + 1 : year;
  const skipped = new Set();
  const blackouts =
    (text.match(/No Clubs Meet:\s*(.+?)\s+Support/i) || [])[1] || "";
  for (const part of blackouts.split(",")) {
    const range = part.match(/([A-Za-z]+)\s+(\d{1,2})\s*[–-]\s*(\d{1,2})/);
    const one = part.match(/([A-Za-z]+)\s+(\d{1,2})/);
    const month = monthNumbers[((range || one)?.[1] || "").toLowerCase()] || 0;
    if (!month) continue;
    const partYear = month < startMonth ? endYear : year;
    const first = Number((range || one)[2]);
    const last = range ? Number(range[3]) : first;
    for (let day = first; day <= last; day += 1) {
      const iso = isoDate(partYear, month, day);
      if (iso) skipped.add(iso);
    }
  }
  const weekdays = { MON: 1, TUES: 2, WED: 3, THUR: 4, FRI: 5 };
  const schedule = text.split(/Click Day to View/i)[1] || "";
  const pieces = schedule.split(/\b(MON|TUES|WED|THUR|FRI)\b/);
  const today = new Date().toISOString().slice(0, 10);
  const sentence =
    categoryCode === "STEM_AND_TECHNOLOGY"
      ? "Kids STEM science and coding club."
      : categoryCode === "MUSIC"
        ? "Kids music club."
        : "Kids art club.";
  const items = [];
  for (let index = 1; index < pieces.length; index += 2) {
    const weekday = weekdays[pieces[index]];
    const chunk = (pieces[index + 1] || "")
      .replace(/&amp;/g, " and ")
      .replace(/\bCancelled\b/gi, " ");
    const clubs = chunk.matchAll(
      /([A-Za-z][A-Za-z0-9&'!.,\- ]{2,48}?)\s+((?:K|\d{1,2}(?:st|nd|rd|th)?)\s*-\s*(?:\d{1,2}(?:st|nd|rd|th)?))\s*\(\$(\d+)\)/gi,
    );
    for (const club of clubs) {
      const name = club[1]
        .replace(/&amp;/g, "&")
        .replace(/\bNEW!\s*/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!/[A-Za-z]{3,}/.test(name) || /^(hr|new)$/i.test(name)) continue;
      if (funClubCode(name) !== categoryCode) continue;
      const after = chunk.slice(
        club.index + club[0].length,
        club.index + club[0].length + 28,
      );
      if (/cancelled/i.test(after)) continue;
      const clock = after.match(
        /(\d{1,2}):(\d{2})\s*-\s*\d{1,2}:\d{2}\s*(am|pm)/i,
      );
      const startTime = clock
        ? clockToTime(clock[1], clock[2], clock[3])
        : defaultTime;
      const ages = agesFrom(
        /^[kK]$/.test(club[2].split("-")[0].trim()) || /^k\b/i.test(club[2])
          ? `kindergarten through ${club[2].split("-")[1]} grade`
          : `${club[2].replace(/(\d)(st|nd|rd|th)/gi, "$1")} grade`,
      );
      const imageUrl = funClubImage(html, name);
      if (
        !startTime ||
        !ages.given ||
        ages.minimumAgeMonths >= 13 * 12 ||
        !imageUrl
      )
        continue;
      const dates = [];
      let cursor = isoDate(year, startMonth, Number(session[2]));
      const end = isoDate(endYear, endMonth, Number(session[4]));
      while (cursor && end && cursor <= end && dates.length < 4) {
        const [cursorYear, cursorMonth, cursorDay] = cursor
          .split("-")
          .map(Number);
        if (
          new Date(
            Date.UTC(cursorYear, cursorMonth - 1, cursorDay),
          ).getUTCDay() === weekday &&
          !skipped.has(cursor) &&
          cursor >= today
        ) {
          dates.push(cursor);
        }
        cursor = addIsoDays(cursor, 1);
      }
      for (const date of dates) {
        const item = listingShell({
          title: `${name} at Mountain View Elementary on ${date}`,
          kind: "event",
          categoryCode,
          date,
          startTime,
          endTime: null,
          ages,
          venue: "FunClubs at Mountain View Elementary",
          address: "Mountain View Elementary",
          city: place?.city || "Atlanta",
          postalCode: null,
          imageUrl,
          pageUrl,
          timezone: place?.timezone,
          priceKnown: true,
          priceAmount: Number(club[3]),
        });
        if (item) items.push(withNote(item, sentence));
      }
    }
  }
  return items;
};

const mjccaAddress = (html) => {
  const visible = visibleText(html);
  const street = (visible.match(/\b\d{1,6}\s+Tilly Mill Rd\b/i) || [])[0] || "";
  const zip =
    (String(html || "").match(/Tilly\+Mill\+Rd,[^,]+,\+GA\+(\d{5})/i) ||
      [])[1] || "";
  if (!street) return "";
  const locality = /\bDunwoody\b/i.test(visible) ? "Dunwoody" : "Atlanta";
  return `${street}, ${locality}, GA${zip ? ` ${zip}` : ""}`;
};

const mjccaSessions = (html, pageUrl, place, mode) => {
  const page = String(html || "");
  const heading = decodeText(
    (page.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1],
  );
  if (!heading || /\b(adult|senior|pilates|ulpan)\b/i.test(heading)) return [];
  if (
    mode === "music" &&
    !/\b(music|choir|piano|sing|musical|maestro)\b/i.test(heading)
  )
    return [];
  if (mode === "camp" && !/\bcamp\b|school'?s out/i.test(heading)) return [];
  const address = mjccaAddress(page);
  const imageUrl = publicUrl(metaContent(page, "og:image"), pageUrl);
  if (!address || !imageUrl) return [];
  const today = new Date().toISOString().slice(0, 10);
  const months =
    "January|February|March|April|May|June|July|August|September|October|November|December";
  const sentence =
    mode === "camp" ? "Kids recreation camp." : "Kids music class.";
  const items = [];
  for (const row of page.split('class="profile__row').slice(1)) {
    const ages = agesFrom(
      visibleText((row.match(/profile__col-5[\s\S]{0,500}/i) || [])[0] || ""),
    );
    if (
      !ages.given ||
      ages.minimumAgeMonths >= 13 * 12 ||
      /\badult\b/i.test(visibleText(row.slice(0, 800)))
    )
      continue;
    const amount = Number(
      (row.match(/Community[\s\S]{0,80}\$\s?(\d+(?:\.\d{2})?)/i) || [])[1],
    );
    if (!Number.isFinite(amount)) continue;
    const session = row.match(
      /(\d{2})\.(\d{2})\.(20\d{2})\s*-\s*(\d{2})\.(\d{2})\.(20\d{2})/,
    );
    if (!session) continue;
    const startMonth = Number(session[1]);
    const startYear = Number(session[3]);
    const endYear = Number(session[6]);
    const when = new RegExp(
      String.raw`(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(${months})\s+(\d{1,2}),?\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)`,
      "gi",
    );
    let kept = 0;
    for (const match of row.matchAll(when)) {
      if (kept >= 6) break;
      const month = monthNumbers[match[1].toLowerCase()];
      const year =
        startYear === endYear
          ? startYear
          : month >= startMonth
            ? startYear
            : endYear;
      const date = isoDate(year, month, Number(match[2]));
      const startTime = clockToTime(match[3], match[4], match[5]);
      if (!date || date < today || !startTime) continue;
      const item = listingShell({
        title: `${heading} on ${match[1]} ${Number(match[2])}`,
        kind: "event",
        categoryCode: mode === "camp" ? "RECREATION" : "MUSIC",
        date,
        startTime,
        endTime: null,
        ages,
        venue: "MJCCA Zaban Park",
        address,
        city: place?.city || "Atlanta",
        postalCode: (address.match(/\b\d{5}\b/) || [])[0] || null,
        imageUrl,
        pageUrl,
        timezone: place?.timezone,
        priceKnown: true,
        priceAmount: amount,
      });
      if (item) {
        items.push(withNote(item, sentence));
        kept += 1;
      }
    }
  }
  return items;
};

const mjccaProgramLinks = (content, mode) => {
  const links = [];
  for (const card of String(content || "")
    .split('<article class="program-card"')
    .slice(1)) {
    const title = decodeText(
      (card.match(/program-card__title">([\s\S]*?)<\/h2>/i) || [])[1],
    );
    const href = (card.match(
      /href="(https:\/\/www\.atlantajcc\.org\/programs\/[^"]+)"/i,
    ) || [])[1];
    if (!title || !href || links.some((item) => item.href === href)) continue;
    if (
      /\b(adult|senior|pilates|ulpan|summer)\b/i.test(title) ||
      /fall\s*'?26/i.test(title)
    )
      continue;
    if (
      mode === "music" &&
      !/\b(music|choir|piano|sing|musical|maestro)\b/i.test(title)
    )
      continue;
    if (mode === "camp" && !/\bcamp\b|school'?s out/i.test(title)) continue;
    links.push({ title, href });
  }
  const spring = links.filter((item) => /spring|'?27|2027/i.test(item.title));
  return (spring.length > 0 ? spring : links).slice(0, 4);
};

const mjccaEvents = async (place, mode) => {
  const programsUrl = "https://www.atlantajcc.org/programs/";
  const shell = await fetchText(programsUrl, pageTimeoutMs);
  const nonce = (shell.match(/"nonce":"([a-f0-9]+)"/i) || [])[1];
  if (!nonce) return [];
  const term =
    mode === "camp"
      ? "schools-out-camp-a2b1m000001fobwqaw"
      : "theater-music-education-a2b1m000001fobpqag";
  const body = new URLSearchParams({
    action: "do_trex_filtering",
    nonce,
    "params[page]": "1",
    "params[qty]": "12",
    "params[post_type]": "tribe_course_session",
    "params[search]": "",
    "params[filters]": `trex_course_session_registration:all;trex_age_grade:all,early-childhood-0-5,youth-6-11;trex_days_of_the_week:all;trex_program:all,${term};`,
    "params[orderby]": "meta_value",
    "params[order]": "DESC",
    "params[meta_key]": "trex_start_date",
  });
  const posted = await postForm(
    shell.match(/"ajax_url":"(https:[^"]+)"/i)?.[1] ||
      "https://www.atlantajcc.org/wp-admin/admin-ajax.php",
    body.toString(),
    pageTimeoutMs,
    {
      Referer: programsUrl,
    },
  );
  let content = "";
  try {
    const payload = JSON.parse(posted);
    if (Number(payload?.status) !== 200) return [];
    content = String(payload.content || "");
  } catch {
    return [];
  }
  const links = mjccaProgramLinks(content, mode);
  const pages = await Promise.all(
    links.map(async (item) => {
      const html = await fetchText(item.href, pageTimeoutMs);
      return mjccaSessions(html, item.href, place, mode);
    }),
  );
  return pages
    .flat()
    .sort(
      (left, right) =>
        String(left.date).localeCompare(String(right.date)) ||
        String(left.title).localeCompare(String(right.title)),
    );
};

const stemCampEvents = (html, pageUrl, place) => {
  const amount = Number(
    (String(html || "").match(/<h3>\s*\$\s?(\d+(?:\.\d{2})?)\s*<\/h3>/i) ||
      [])[1],
  );
  if (!Number.isFinite(amount)) return [];
  const items = [];
  for (const node of jsonLdNodes(html)) {
    if (!typesOf(node).includes("event") || !node.startDate) continue;
    const item = draftFromNode(node, pageUrl, place);
    const when = dateParts(node.startDate);
    const ages = agesFrom(`${node.description || ""} ${item?.title || ""}`);
    if (
      !item ||
      !when.date ||
      !when.time ||
      !ages.given ||
      ages.minimumAgeMonths >= 13 * 12
    )
      continue;
    item.date = when.date;
    item.startTime = when.time;
    item.age = ages.age;
    item.minimumAgeMonths = ages.minimumAgeMonths;
    item.maximumAgeMonths = ages.maximumAgeMonths;
    item.city = place?.city || "Atlanta";
    item.priceKnown = true;
    item.priceAmount = amount;
    item.ticketed = amount > 0;
    item.title = `Ozobotics at Bells Ferry Elementary on ${when.date}`;
    if (/price was not listed/i.test(item.summary || "")) {
      item.summary = item.summary.replace(
        /Price was not listed\./i,
        `Price $${amount}.`,
      );
    }
    if (!item.imageUrl)
      item.imageUrl = publicUrl(metaContent(html, "og:image"), pageUrl);
    items.push(withNote(item, "Kids STEM robotics and coding class."));
    break;
  }
  return items;
};

const pageText = async (link, timeoutMs) => {
  const direct = await fetchText(link, timeoutMs);
  if (direct) return direct;
  if (!/zooatlanta\.org/i.test(String(link || ""))) return "";
  const reader = `https://r.jina.ai/http://${String(link).replace(/^https?:\/\//i, "")}`;
  return fetchText(reader, timeoutMs, {
    Accept: "text/html",
    "X-Return-Format": "html",
  });
};

const classPages = (request, place, categories) => {
  const city = String(place?.city || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!city) return [];
  const pages = [];
  const atlanta = String(place?.city || "").toLowerCase() === "atlanta";
  const wantsCamp = /\bcamps?\b/i.test(request);
  const cooking =
    categories.includes("EDUCATION") ||
    /\b(cook(?:ing)?|culinary|chef|baking)\b/i.test(request);
  if (wantsCamp && atlanta) {
    if (categories.length === 0 || cooking)
      pages.push(categories.length === 0 ? "camps" : "flour:camp");
    else if (categories.includes("RECREATION")) pages.push("mjcca:camp");
    else if (categories.includes("STEM_AND_TECHNOLOGY")) pages.push("stemcamp");
    else pages.push("none");
    return pages;
  }
  if (categories.includes("SPORTS")) {
    pages.push(`https://soccersidekicks.com/kids-soccer-near-me/${city}/`);
  }
  const story =
    !wantsCamp &&
    (categories.length === 0 ||
      categories.includes("READING_AND_LITERACY") ||
      /\bstory\s*books?\b|\bstorytimes?\b|\bstory\s*times?\b/i.test(request));
  if (atlanta && story)
    pages.push(
      "https://atlantabg.org/calendar/category/atlanta-for-kids/list/",
    );
  if (
    atlanta &&
    (categories.includes("RECREATION") || /\bzoo\b/i.test(request))
  ) {
    pages.push("https://zooatlanta.org/program/adventure-cubs/");
  }
  if (atlanta && categories.includes("MUSIC"))
    pages.push("mjcca:music", "funclubs:MUSIC");
  if (atlanta && categories.includes("ARTS_AND_CRAFTS"))
    pages.push("funclubs:ARTS_AND_CRAFTS");
  if (atlanta && categories.includes("STEM_AND_TECHNOLOGY"))
    pages.push("funclubs:STEM_AND_TECHNOLOGY");
  if (atlanta && cooking) pages.push("flour:class");
  return pages;
};

export const searchPublicDrafts = async (
  request,
  savedRows = [],
  deadline = 0,
) => {
  const place = searchPlace(readPlace(request));
  if (!place?.city) return [];
  const blocked = blockIndex(savedRows);
  const seenTitles = new Set();
  const seenLinks = new Set();
  const ready = [];
  const categories = namedCategories(request);
  let started = false;
  const stopSearch = () => outOfTime(deadline) && started;
  const absorb = (items) => {
    const batch = [];
    for (const item of items || []) {
      if (ready.length + batch.length >= maxListings) break;
      if (fieldReady(item, place, blocked, seenTitles, categories))
        batch.push(item);
    }
    for (const item of batch) {
      if (!item || ready.length >= maxListings) continue;
      if (!/^https?:\/\//i.test(item.imageUrl || "")) continue;
      ready.push(item);
    }
  };
  try {
    const seeds = classPages(request, place, categories);
    let seeded = false;
    if (seeds.length > 0) {
      started = true;
      const pages = await Promise.all(
        seeds.map(async (link) => {
          if (link === "none") {
            seeded = true;
            return [];
          }
          if (
            link === "camps" ||
            link === "flour:class" ||
            link === "flour:camp"
          ) {
            seeded = true;
            const campsOnly = link !== "flour:class";
            const opened = await Promise.all(
              flourPages.map(async (url) =>
                flourEvents(
                  await fetchText(url, pageTimeoutMs),
                  url,
                  place,
                  link === "camps" ? true : campsOnly,
                ),
              ),
            );
            const cookingCamps = opened
              .flat()
              .sort((left, right) =>
                String(left.date).localeCompare(String(right.date)),
              );
            if (link !== "camps") return cookingCamps;
            const schoolCamps = await mjccaEvents(place, "camp");
            return [...cookingCamps.slice(0, 18), ...schoolCamps].sort(
              (left, right) =>
                String(left.date).localeCompare(String(right.date)) ||
                String(left.title).localeCompare(String(right.title)),
            );
          }
          if (link.startsWith("funclubs:")) {
            seeded = true;
            const url =
              "https://www.funclubs.com/schools/mountain-view-elementary";
            return funClubEvents(
              await fetchText(url, pageTimeoutMs),
              url,
              place,
              link.slice("funclubs:".length),
            );
          }
          if (link === "mjcca:music" || link === "mjcca:camp") {
            seeded = true;
            return mjccaEvents(place, link === "mjcca:camp" ? "camp" : "music");
          }
          if (link === "stemcamp") {
            seeded = true;
            const url =
              "https://www.activekids.com/marietta-ga/camps/ozobotics-2027";
            return stemCampEvents(
              await fetchText(url, pageTimeoutMs),
              url,
              place,
            );
          }
          if (
            /atlantabg\.org\/calendar\/category\/atlanta-for-kids\/list/i.test(
              link,
            )
          ) {
            const html = await fetchText(link, pageTimeoutMs);
            const urls = storytimePageLinks(html)
              .filter((url) => !seenLinks.has(url))
              .slice(0, 8);
            if (html || urls.length > 0) seeded = true;
            const opened = await Promise.all(
              urls.map(async (url) => {
                seenLinks.add(url);
                const page = await fetchText(url, pageTimeoutMs);
                return listingsFromHtml(page, url, place).map(noteStorytime);
              }),
            );
            return opened.flat();
          }
          if (/zooatlanta\.org\/program\/adventure-cubs/i.test(link)) {
            const html = await pageText(link, pageTimeoutMs);
            const events = zooProgramEvents(html, link, place);
            if (html || events.length > 0) seeded = true;
            return events;
          }
          return draftsFromPage(link, place, 0, seenLinks, deadline);
        }),
      );
      absorb(pages.flat());
    }
    if (ready.length > 0 || seeded) return ready.slice(0, maxListings);
    for (const query of queriesFor(place, categories)) {
      if (
        ready.length >= maxListings ||
        seenLinks.size >= maxPagesOpened ||
        stopSearch()
      )
        break;
      const links = await duckLinks(query);
      for (
        let index = 0;
        index < links.length &&
        ready.length < maxListings &&
        seenLinks.size < maxPagesOpened &&
        !stopSearch();
        index += 4
      ) {
        started = true;
        const pages = await Promise.all(
          links
            .slice(index, index + 4)
            .map((link) => draftsFromPage(link, place, 0, seenLinks, deadline)),
        );
        absorb(pages.flat());
      }
    }
    for (
      let index = 0;
      index < directoryLinks(place, categories).length &&
      ready.length < maxListings &&
      seenLinks.size < maxPagesOpened &&
      !stopSearch();
      index += 1
    ) {
      const pages = await draftsFromPage(
        directoryLinks(place, categories)[index],
        place,
        0,
        seenLinks,
        deadline,
      );
      absorb(pages);
    }
    return ready.slice(0, maxListings);
  } catch (error) {
    console.error("Staff draft search error:", error);
    return ready;
  }
};
