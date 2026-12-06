// Install-as-app support (same recipe as Bible Peruser's window.bpInstall).
// Chromium (desktop + Android) fires beforeinstallprompt when the page is
// installable and not yet installed; it can arrive before DOMContentLoaded,
// so this must stay the first thing in the file. Safari and Firefox never
// fire it, so canPrompt() stays false there and the About modal simply
// doesn't offer the button. Android is left entirely to Chrome: it shows its
// own install banner there, which works well and which preventDefault()
// would suppress - so on Android the event is neither prevented nor kept.
// There is deliberately no service worker: installed still means online.
(function () {
  let deferred = null;
  const notify = () => document.dispatchEvent(new Event("be-install-change"));
  window.addEventListener("beforeinstallprompt", (e) => {
    if (/Android/i.test(navigator.userAgent)) return;
    e.preventDefault();
    deferred = e;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
  window.beInstall = {
    canPrompt: () => !!deferred,
    // Resolves true if the user accepted. The event is single-use.
    prompt: async () => {
      if (!deferred) return false;
      const evt = deferred;
      deferred = null;
      notify();
      try {
        evt.prompt();
        const choice = await evt.userChoice;
        return !!choice && choice.outcome === "accepted";
      } catch (err) {
        return false;
      }
    },
    isStandalone: () =>
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true,
  };
})();

const treemapEl = document.getElementById("treemap");
const stateSlider = document.querySelector(".state-slider");
const stateCaptions = document.querySelectorAll(".state-captions span");
const statePill = document.querySelector(".control-pill");
const topicInput = document.getElementById("topic-input");
const topicClearBtn = document.getElementById("topic-clear-btn");
const topicSubtopicToggleBtn = document.getElementById("topic-subtopic-toggle-btn");
const topicSuggestionsToggleBtn = document.getElementById("topic-suggestions-toggle-btn");
const topicRandomBtn = document.getElementById("topic-random-btn");
const topicBackBtn = document.getElementById("topic-back-btn");
const topicForwardBtn = document.getElementById("topic-forward-btn");
const topicPrevBtn = document.getElementById("topic-prev-btn");
const topicNextBtn = document.getElementById("topic-next-btn");
const topicCopyVersesBtn = document.getElementById("topic-copy-verses-btn");
const topicVerseListBtn = document.getElementById("topic-verselist-btn");
const currentTopicEl = document.getElementById("current-topic");
const sourceLabelEl = document.querySelector(".source");
const datasetModeSelect = document.getElementById("dataset-mode");
const topicSearchLabel = document.getElementById("topic-search-label");
const aboutLinkBtn = document.getElementById("about-link-btn");

// Mobile layout mode — must match the @media (max-width: 899.98px) block in style.css
const MOBILE_LAYOUT_QUERY = window.matchMedia("(max-width: 899.98px)");
const isMobileLayout = () => MOBILE_LAYOUT_QUERY.matches;

// Mobile slide-down menu (hamburger repositions .header-right via CSS below 900px)
const menuToggle = document.getElementById("menu-toggle");
const setMenuOpen = (open) => {
  document.body.classList.toggle("menu-open", open);
  if (menuToggle) menuToggle.setAttribute("aria-expanded", String(open));
};
const closeMobileMenu = () => setMenuOpen(false);
if (menuToggle) {
  menuToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setMenuOpen(!document.body.classList.contains("menu-open"));
  });
  document.addEventListener("click", (e) => {
    if (!document.body.classList.contains("menu-open")) return;
    if (e.target.closest("#header-menu") || e.target.closest("#menu-toggle")) return;
    closeMobileMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMobileMenu();
  });
}

// Global state for topics
let topicsData = {};
let verseCounts = {}; // Book verse counts for percentage calculation
let characterCounts = {}; // Book character counts for proportional Overview sizing
let bibleData = {}; // Bible text data
let bookSummaries = {}; // Book summaries
let selectedTopic = null;
// Subclassification filter (e.g. Nave's "WORD OF GOD" -> "Taught by the
// apostles") - null means "All". Shown whenever the current topic has more
// than one distinct subtopic value, regardless of verse count.
let selectedSubtopic = null;
let subtopicFilterInfo = { enabled: false };
let subtopicFilterTopicKey = null;
let booksData = [];
let selectedBookId = null;
let selectedReadReference = null;
let preserveSelectedBookForNextRender = false;
let isRenderingStateTransition = false;
let isRestoringHistory = false;
let pinnedLegendGenre = null;
let activeDatasetMode = "topics";
// Topic Back/Forward now just drives the real browser history (every topic/
// subtopic/dataset change pushes a real entry - see syncHistory) instead of
// keeping a separate shadow stack. Browsers don't expose "how many entries
// can I go back/forward to" to a page for privacy reasons, so this pair of
// counters approximates it: historySeqCounter is the highest sequence number
// pushed so far this page load, currentHistorySeq is where we currently sit.
// Each push/replace tags its entry with { seq } (synced back out of
// event.state on popstate) so Back/Forward can be disabled at the edges of
// THIS page load's history - it can't know about entries from before the
// page loaded, which is an inherent, accepted limitation (see button click
// handlers below).
let historySeqCounter = 0;
let currentHistorySeq = 0;
const DEFAULT_TOPIC = "JESUS, THE CHRIST";
const FALLBACK_NAV_TOPIC = "Love";
const FALLBACK_NAV_BOOK = "JHN";
const STORED_TOPIC_KEY = "bibleExplorerTopic";
const STORED_DATASET_KEY = "bibleExplorerDatasetMode";
// Verses state: "subtopic" (default - verses grouped under their subtopic,
// Bible order within each group) or "bible" (one flat Genesis -> Revelation
// list). Only matters for topics that have subtopics and no single subtopic
// selected; a per-viewer preference, so it lives in localStorage, not the URL.
const STORED_VERSES_SORT_KEY = "bibleExplorerVersesSort";
// Set the first time the Verses state is opened with a topic. Until then the
// "Read all N verses" button on the Bible view pulses and the Verses entry in
// the state switcher carries a dot, so a first-time visitor doesn't leave
// without ever finding the reading list.
const STORED_VERSES_VISITED_KEY = "bibleExplorerVersesVisited";
const readStoredFlag = (key) => {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    return null;
  }
};
const writeStoredFlag = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    /* private mode / blocked storage - preference just won't persist */
  }
};
let versesSortMode = readStoredFlag(STORED_VERSES_SORT_KEY) === "bible" ? "bible" : "subtopic";
// Overview book order (the #book-order control): a per-viewer preference
// like the Verses sort, deliberately not in the URL.
const STORED_BOOK_ORDER_KEY = "bibleExplorerBookOrder";
// No "genre" mode: canonical order already runs Law, History, Poetry,
// Prophecy, Gospels, Epistles, Apocalyptic, so it re-sorted nothing (removed
// Nov 2026; a stored "genre" falls back to "canon").
const BOOK_ORDER_MODES = ["canon", "date", "author"];
let bookOrderMode = BOOK_ORDER_MODES.includes(readStoredFlag(STORED_BOOK_ORDER_KEY))
  ? readStoredFlag(STORED_BOOK_ORDER_KEY)
  : "canon";
if (!readStoredFlag(STORED_VERSES_VISITED_KEY)) {
  document.body.classList.add("verses-unvisited");
}
const topicsIndex = new Map();
let allTopicNames = [];
// Only populated for datasets with `defaultSuggestionsBy: "popularity"` - the
// blank-query suggestion list for those (People/Places) shows this instead of
// alphabetical allTopicNames. allTopicNames itself is left untouched since
// it's also what Prev/Next-topic and the random-topic button step through,
// and what typed-query matching iterates - reordering it would change all of
// those, not just the empty-search default.
let popularTopicNames = [];
const MAX_TOPIC_OPTIONS = 200;
const DEFAULT_POPULAR_SUGGESTION_COUNT = 50;
const DATASET_CONFIG = {
  topics: {
    file: "data/topics-with-references.json",
    label: "Nave's Topics",
    placeholder: "Search topics",
    countNoun: "topics",
    defaultTopic: "JESUS, THE CHRIST",
    defaultSuggestionsBy: "popularity"
  },
  "bsb-topics": {
    file: "data/bsb-topics-with-references.json",
    label: "BSB Topics",
    placeholder: "Search BSB topics",
    countNoun: "topics",
    defaultTopic: "Light",
    defaultSuggestionsBy: "popularity"
  },
  people: {
    file: "data/theographic-people-with-references.json",
    label: "People",
    placeholder: "Search people",
    countNoun: "people",
    defaultTopic: "Jesus Christ",
    // With 1,870 entries, an alphabetical blank-query list is mostly obscure
    // genealogy names starting with "A" - a by-verse-count "most mentioned"
    // list is a far more useful thing to show before the user's typed anything.
    defaultSuggestionsBy: "popularity"
  },
  places: {
    file: "data/theographic-places-with-references.json",
    label: "Places",
    placeholder: "Search places",
    countNoun: "places",
    defaultTopic: "Jerusalem",
    defaultSuggestionsBy: "popularity"
  },
  prophecy: {
    file: "data/prophecy-topics-with-references.json",
    label: "Prophecy",
    placeholder: "Search prophecy references",
    countNoun: "prophecies",
    defaultTopic: "[All] OT + NT Combined",
    // Entries are numbered 1-351 - the default 200-item cap (MAX_TOPIC_OPTIONS)
    // cut the list off mid-list with no indication there was more, since
    // unlike the other datasets there's no obviously-truncated alphabetical
    // pattern to hint at it. Entries are also already numbered in the source
    // doc's own order (1, 2, 3, ... 351) - that reads more naturally as the
    // blank-query default than a popularity re-sort, so no
    // defaultSuggestionsBy here (unlike every other non-Custom dataset).
    maxOptions: 400
  },
  concordance: {
    file: "data/bsb-concordance-with-references.json",
    label: "BSB Concordance",
    placeholder: "Search words",
    countNoun: "words",
    defaultTopic: "Eternal",
    defaultSuggestionsBy: "popularity"
  },
  custom: {
    file: "data/custom-topics-with-references.json",
    label: "Custom Dataset",
    placeholder: "Search custom topics",
    countNoun: "topics",
    defaultTopic: "Jesus is God",
    note: "Custom dataset — from the developer's own study and observations."
  },
  // Generated from the Gospelgo Web game's typology quests by
  // scripts/build-types-of-christ.js - one topic per Old Testament figure,
  // each verse's subtopics being the features of Christ it shows plus
  // "The type (Old Testament)" or "Jesus fulfills the type". Topics from the
  // game's typology-foundations.json (not tied to one figure) come first.
  "types-of-christ": {
    file: "data/types-of-christ-with-references.json",
    label: "Types of Christ",
    placeholder: "Search types of Christ",
    countNoun: "types",
    defaultTopic: "Joseph — Type of Christ",
    note: "Old Testament figures who foreshadow Jesus — from the Gospelgo World game's quests."
  },
  // Not a file: the verses of a shared link (?refs=...), see readSharedLink.
  // Its label is set from the link's ?from= source when one is recognised.
  shared: {
    file: null,
    label: "Shared link",
    placeholder: "Shared verses",
    countNoun: "lists",
    defaultTopic: "Shared verses",
    note: "These verses came from a link, not from one of Bible Explorer's own datasets."
  }
};
const PROPHECY_AGGREGATE_TOPICS = [
  { key: "[All] OT Prophecies Made", mode: "ot" },
  { key: "[All] NT Fulfillments", mode: "nt" },
  { key: "[All] OT + NT Combined", mode: "both" }
];
const PROPHECY_OT_PREFIX = "Prophecy (OT):";
const PROPHECY_NT_PREFIX = "Fulfillment (NT):";
// Duplicated verbatim from scripts/parse-bsb-topics.js (same convention as
// the PROPHECY_*_PREFIX constants above, duplicated from parse-prophecy-docx.js).
const BSB_NAVES_SOURCE_TAG = " — Nave's";
const BSB_TORREYS_SOURCE_TAG = " — Torrey's";
const BSB_SOURCE_TAG_RE = new RegExp(`(${BSB_NAVES_SOURCE_TAG}|${BSB_TORREYS_SOURCE_TAG})$`);

// Datasets where `subtopics` holds real, shared categories worth filtering
// by. Prophecy repurposes the field for a near-unique per-verse label
// ("Prophecy (OT): Gen 3:15") rather than a shared classification, so it's
// deliberately excluded. People/Places/Concordance never populate
// `subtopics` at all, so the feature never triggers for them regardless.
const SUBTOPIC_FILTER_MODES = new Set(["topics", "bsb-topics", "custom", "types-of-christ"]);
// No verse-count floor - a topic qualifies purely by having more than one
// distinct subtopic, even a small one (e.g. "Obed" having 5 distinct people
// across just 14 verses is exactly the case worth surfacing: without the
// dropdown there's no way to tell the topic isn't about a single person).
const SUBTOPIC_FILTER_MIN_VERSES = 0;
// Custom Dataset verses carry free-form per-verse notes in `subtopics` as
// well as (optionally) a shared theme - see the authoring-format comment in
// scripts/build-custom-dataset.js. Every note is unique, so without a floor
// a hand-annotated topic like "Jesus is God" would offer ~50 one-note
// "groups" that bury the handful of real recurring themes. The floor counts
// PASSAGES (runs of consecutive verses in one book), not verses: a single
// "Luke 4:16-29 | note" line is 14 verses but one passage, and must stay
// hidden just like a one-verse note. The sourced datasets keep the no-floor
// behavior (a single-verse Nave's subtopic is a real classification, not
// commentary).
const SUBTOPIC_FILTER_MIN_PASSAGES = { custom: 2 };

const isProphecyAggregateTopic = (name) => {
  return PROPHECY_AGGREGATE_TOPICS.some((item) => item.key === name);
};

// Cap on how many verse refs the "Open in Verse List" button will send in its
// deep link - very large topics (e.g. the Prophecy "[All] OT + NT Combined"
// aggregate) could otherwise produce an excessively long URL. The Copy button
// has no such cap since clipboard text has no practical size concern here.
const VERSELIST_MAX_REFS = 300;
const VERSELIST_BASE_URL = "https://verselist.gospelgo.org/";

const getPreferredTopicFallback = () => {
  if (activeDatasetMode === "prophecy") {
    const firstSpecific = allTopicNames.find((name) => !isProphecyAggregateTopic(name));
    if (firstSpecific) return firstSpecific;
  }
  return allTopicNames[0] || "";
};

// Picks a topic at random from the currently active dataset, skipping the
// synthetic Prophecy "[All] ..." aggregate topics and (when possible)
// avoiding re-picking the topic that's already selected.
const pickRandomTopic = () => {
  const candidates = allTopicNames.filter((name) => !isProphecyAggregateTopic(name));
  if (candidates.length === 0) return null;
  const pool = candidates.length > 1
    ? candidates.filter((name) => name !== selectedTopic)
    : candidates;
  const finalPool = pool.length > 0 ? pool : candidates;
  return finalPool[Math.floor(Math.random() * finalPool.length)];
};

// Resolve a dataset's configured default topic. An empty defaultTopic (e.g.
// Prophecy) means "start blank" rather than falling back to another topic.
const getDatasetDefaultTopic = (mode) => {
  const config = DATASET_CONFIG[mode];
  if (!config) return getPreferredTopicFallback() || null;
  if (config.defaultTopic === "") return null;
  return resolveTopicKey(config.defaultTopic) || getPreferredTopicFallback() || null;
};

const buildAggregateProphecyTopic = (baseTopics, mode, title) => {
  const refsByBook = {};

  Object.entries(baseTopics).forEach(([topicKey, topicData]) => {
    if (isProphecyAggregateTopic(topicKey)) return;
    const topicName = topicData?.name || topicKey;
    const references = topicData?.references || {};

    Object.entries(references).forEach(([bookId, entries]) => {
      if (!Array.isArray(entries) || entries.length === 0) return;
      if (!refsByBook[bookId]) {
        refsByBook[bookId] = new Map();
      }
      const bookMap = refsByBook[bookId];

      entries.forEach((entry) => {
        const subtopics = Array.isArray(entry.subtopics) ? entry.subtopics : [];
        const filteredSubtopics = subtopics.filter((subtopic) => {
          if (mode === "ot") return subtopic.startsWith(PROPHECY_OT_PREFIX);
          if (mode === "nt") return subtopic.startsWith(PROPHECY_NT_PREFIX);
          return subtopic.startsWith(PROPHECY_OT_PREFIX) || subtopic.startsWith(PROPHECY_NT_PREFIX);
        });

        if (filteredSubtopics.length === 0) return;
        const verseKey = Number(entry.verse);
        if (!Number.isFinite(verseKey)) return;

        const existing = bookMap.get(verseKey) || {
          verse: verseKey,
          subtopics: new Set(),
          refs: new Set()
        };

        filteredSubtopics.forEach((subtopic) => {
          existing.subtopics.add(`${topicName} — ${subtopic}`);
        });
        (Array.isArray(entry.refs) ? entry.refs : []).forEach((ref) => {
          existing.refs.add(ref);
        });
        bookMap.set(verseKey, existing);
      });
    });
  });

  const references = {};
  const books = [];
  Object.entries(refsByBook).forEach(([bookId, verseMap]) => {
    const verseList = Array.from(verseMap.values())
      .map((entry) => ({
        verse: entry.verse,
        subtopics: Array.from(entry.subtopics),
        refs: Array.from(entry.refs)
      }))
      .sort((a, b) => a.verse - b.verse);
    if (verseList.length > 0) {
      references[bookId] = verseList;
      books.push(bookId);
    }
  });

  return {
    name: title,
    references,
    books
  };
};

const withProphecyAggregateTopics = (baseTopics) => {
  const enriched = {};
  PROPHECY_AGGREGATE_TOPICS.forEach((item) => {
    enriched[item.key] = buildAggregateProphecyTopic(baseTopics, item.mode, item.key);
  });

  Object.entries(baseTopics).forEach(([key, value]) => {
    enriched[key] = value;
  });

  return enriched;
};

const mergeReferenceKinds = (left, right) => {
  if (!left) return right || null;
  if (!right) return left || null;
  if (left === right) return left;
  return "mixed";
};

const NT_BOOK_IDS = new Set([
  "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL",
  "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV"
]);

const REF_BOOK_TO_ID = {
  GEN: "GEN", GE: "GEN", GN: "GEN", GENESIS: "GEN",
  EX: "EXO", EXO: "EXO", EXOD: "EXO", EXODUS: "EXO",
  LEV: "LEV", LE: "LEV", LEVITICUS: "LEV",
  NUM: "NUM", NU: "NUM", NUMBERS: "NUM",
  DEU: "DEU", DEUT: "DEU", DEUTERONOMY: "DEU", DT: "DEU",
  JOS: "JOS", JOSH: "JOS", JOSHUA: "JOS",
  JDG: "JDG", JUDG: "JDG", JUDGES: "JDG",
  RUT: "RUT", RUTH: "RUT",
  "1SA": "1SA", "1SAM": "1SA", "1SAMUEL": "1SA",
  "2SA": "2SA", "2SAM": "2SA", "2SAMUEL": "2SA",
  "1KI": "1KI", "1KGS": "1KI", "1KINGS": "1KI",
  "2KI": "2KI", "2KGS": "2KI", "2KINGS": "2KI",
  "1CH": "1CH", "1CHR": "1CH", "1CHRONICLES": "1CH",
  "2CH": "2CH", "2CHR": "2CH", "2CHRONICLES": "2CH",
  EZR: "EZR", EZRA: "EZR",
  NEH: "NEH", NEHEMIAH: "NEH",
  EST: "EST", ESTHER: "EST",
  JOB: "JOB",
  PSA: "PSA", PS: "PSA", PSALM: "PSA", PSALMS: "PSA",
  PRO: "PRO", PROV: "PRO", PROVERBS: "PRO",
  ECC: "ECC", ECCL: "ECC", ECCLESIASTES: "ECC",
  SNG: "SNG", SONG: "SNG", CANT: "SNG", SONGOFSONGS: "SNG",
  ISA: "ISA", ISAIAH: "ISA",
  JER: "JER", JEREMIAH: "JER",
  LAM: "LAM", LAMENTATIONS: "LAM",
  EZK: "EZK", EZEK: "EZK", EZEKIEL: "EZK",
  DAN: "DAN", DANIEL: "DAN",
  HOS: "HOS", HOSEA: "HOS",
  JOL: "JOL", JOEL: "JOL",
  AMO: "AMO", AMOS: "AMO",
  OBA: "OBA", OBAD: "OBA", OBADIAH: "OBA",
  JON: "JON", JONAH: "JON",
  MIC: "MIC", MICAH: "MIC",
  NAM: "NAM", NAH: "NAM", NAHUM: "NAM",
  HAB: "HAB", HABAKKUK: "HAB",
  ZEP: "ZEP", ZEPH: "ZEP", ZEPHANIAH: "ZEP",
  HAG: "HAG", HAGGAI: "HAG",
  ZEC: "ZEC", ZECH: "ZEC", ZECHARIAH: "ZEC",
  MAL: "MAL", MALACHI: "MAL",
  MAT: "MAT", MATT: "MAT", MT: "MAT", MATTHEW: "MAT",
  MRK: "MRK", MARK: "MRK", MK: "MRK", MR: "MRK",
  LUK: "LUK", LUKE: "LUK", LK: "LUK", LU: "LUK",
  JHN: "JHN", JOHN: "JHN", JN: "JHN", JNO: "JHN", JOH: "JHN",
  ACT: "ACT", ACTS: "ACT", AC: "ACT",
  ROM: "ROM", ROMANS: "ROM", RO: "ROM", RM: "ROM",
  "1CO": "1CO", "1COR": "1CO", "1CORINTHIANS": "1CO",
  "2CO": "2CO", "2COR": "2CO", "2CORINTHIANS": "2CO",
  GAL: "GAL", GALATIANS: "GAL",
  EPH: "EPH", EPHESIANS: "EPH",
  PHP: "PHP", PHIL: "PHP", PHILIPPIANS: "PHP",
  COL: "COL", COLOSSIANS: "COL",
  "1TH": "1TH", "1THESS": "1TH", "1THESSALONIANS": "1TH",
  "2TH": "2TH", "2THESS": "2TH", "2THESSALONIANS": "2TH",
  "1TI": "1TI", "1TIM": "1TI", "1TIMOTHY": "1TI",
  "2TI": "2TI", "2TIM": "2TI", "2TIMOTHY": "2TI",
  TIT: "TIT", TITUS: "TIT",
  PHM: "PHM", PHILEMON: "PHM", PHLM: "PHM",
  HEB: "HEB", HEBREWS: "HEB",
  JAS: "JAS", JAMES: "JAS",
  "1PE": "1PE", "1PET": "1PE", "1PETER": "1PE",
  "2PE": "2PE", "2PET": "2PE", "2PETER": "2PE",
  "1JN": "1JN", "1JOHN": "1JN", "1JN": "1JN",
  "2JN": "2JN", "2JOHN": "2JN", "2JN": "2JN",
  "3JN": "3JN", "3JOHN": "3JN", "3JN": "3JN",
  JUD: "JUD", JUDE: "JUD",
  REV: "REV", REVELATION: "REV"
};

const getBookIdFromRef = (ref = "") => {
  const text = String(ref || "").trim();
  if (!text) return null;
  const match = text.match(/^([1-3]?\s*[A-Za-z\.]+(?:\s+[A-Za-z\.]+)*)\s+\d+:\d+/);
  if (!match) return null;
  const normalized = match[1].replace(/\./g, "").replace(/\s+/g, "").toUpperCase();
  return REF_BOOK_TO_ID[normalized] || null;
};

const getReferenceKindFromData = ({ subtopics = [], refs = [], bookId = null } = {}) => {
  const candidateKinds = [];

  if (bookId) {
    candidateKinds.push(NT_BOOK_IDS.has(bookId) ? "nt" : "ot");
  }

  // The refs are consulted only when the caller doesn't know the book. An
  // entry's refs are always in its own book, so with a bookId they add
  // nothing - and guessing the book back out of a ref string can be wrong:
  // Nave's writes Judges as "Jud", which the lookup reads as Jude, and that
  // coloured Judges' squares half Old Testament, half New.
  const refValues = !bookId && Array.isArray(refs) ? refs : [];
  refValues.forEach((ref) => {
    const refBookId = getBookIdFromRef(ref);
    if (!refBookId) return;
    candidateKinds.push(NT_BOOK_IDS.has(refBookId) ? "nt" : "ot");
  });

  const subtopicValues = Array.isArray(subtopics)
    ? subtopics
    : String(subtopics || "").split(";").map((value) => value.trim()).filter(Boolean);

  const hasOTLabel = subtopicValues.some((value) => String(value).startsWith(PROPHECY_OT_PREFIX));
  const hasNTLabel = subtopicValues.some((value) => String(value).startsWith(PROPHECY_NT_PREFIX));
  if (hasOTLabel) candidateKinds.push("ot");
  if (hasNTLabel) candidateKinds.push("nt");

  const hasOT = candidateKinds.includes("ot");
  const hasNT = candidateKinds.includes("nt");
  if (hasOT && hasNT) return "mixed";
  if (hasOT) return "ot";
  if (hasNT) return "nt";
  return null;
};

const applyReferenceKindClass = (element, baseClassName, kind) => {
  if (!element || !baseClassName || !kind) return;
  element.classList.add(`${baseClassName}--${kind}`);
};

// Tracks "a pin-line inside this card is hovered" via a JS-toggled class
// rather than a live :has(.pin-line:hover) CSS selector (see the
// .pin-line-hover-active comment in css/style.css for why) - removal is
// debounced so ordinary mouse jitter at a tiny line's hit-area edge doesn't
// rapidly toggle the class on and off.
const markCardPinLineHover = (card) => {
  if (!card) return;
  if (card._pinLineHoverResetTimer) {
    clearTimeout(card._pinLineHoverResetTimer);
    card._pinLineHoverResetTimer = null;
  }
  card.classList.add("pin-line-hover-active");
};

const clearCardPinLineHoverSoon = (card) => {
  if (!card) return;
  card._pinLineHoverResetTimer = setTimeout(() => {
    card.classList.remove("pin-line-hover-active");
    card._pinLineHoverResetTimer = null;
  }, 120);
};

// The Prophecy dataset's "[All] ..." aggregate topics (PROPHECY_AGGREGATE_TOPICS)
// merge every real prophecy topic together, prefixing each subtopic string
// "RealTopicName — Prophecy (OT): ..." (see buildAggregateProphecyTopic). To
// find a verse's OT/NT counterpart while viewing an aggregate topic, recover
// the real topic name from that prefix so the lookup can use the real
// topic's own reference list instead of the aggregate's mixed-together one.
const resolveRealProphecyTopicName = (topicName, subtopicText) => {
  if (!isProphecyAggregateTopic(topicName)) return topicName;
  const first = String(subtopicText || "").split(";")[0].trim();
  const idx = first.indexOf(" — ");
  return idx === -1 ? null : first.slice(0, idx).trim();
};

// Prophecy topic keys are "N. <name>" (see scripts/parse-prophecy-docx.js),
// but showVerseModal/renderReadView only carry the topic's plain `.name`
// (no index prefix) - so a lookup by key alone misses. Fall back to scanning
// by `.name` field; this also covers datasets where key === name already.
const findTopicDataByName = (name) => {
  if (!name) return null;
  if (topicsData[name]) return topicsData[name];
  return Object.values(topicsData).find((entry) => entry && entry.name === name) || null;
};

// Returns reference strings for the "opposite side" (OT<->NT) verse(s)
// sharing this verse's real prophecy topic - e.g. an OT verse's icon reveals
// its NT fulfillment ref(s), and vice versa. No counterpart is resolved for
// "mixed" verses, since both sides are already shown there.
const getProphecyCounterpartRefs = (topicName, kind) => {
  if (!topicName || (kind !== "ot" && kind !== "nt")) return [];
  const topicData = findTopicDataByName(topicName);
  if (!topicData || !topicData.references) return [];
  const opposite = kind === "ot" ? "nt" : "ot";
  const refs = new Set();
  Object.entries(topicData.references).forEach(([entryBookId, entries]) => {
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      const entryKind = getReferenceKindFromData({
        subtopics: entry.subtopics,
        refs: entry.refs,
        bookId: entryBookId
      });
      if (entryKind === opposite || entryKind === "mixed") {
        (Array.isArray(entry.refs) ? entry.refs : []).forEach((ref) => refs.add(ref));
      }
    });
  });
  return Array.from(refs);
};

// Builds the OT/NT counterpart tooltip text, pairing each counterpart
// reference with its verse text (when resolvable) so the hint is useful
// without needing to open the verse detail popup separately.
const buildCounterpartTooltipText = (label, refs) => {
  const lines = refs.map((ref) => {
    const bookId = getBookIdFromRef(ref);
    const parsed = parseChapterVerse(ref);
    const verseText = bookId && parsed ? getVerseText(bookId, parsed.chapter, parsed.verse) : null;
    return verseText ? `${ref} — ${verseText}` : ref;
  });
  return `${label}:\n${lines.join("\n")}`;
};

// Builds a human-readable ref string for a pin-line range: "Book Ch:V" for
// a single verse, or a condensed "Book Ch:V-V" for a same-book-chapter
// range. Deliberately NOT a naive "${startRef} - ${endRef}" concatenation
// for multi-verse ranges - with both refs already full "Book Ch:V" strings,
// that produces e.g. "1 Tim 1:18 - 1 Tim 1:19", which showTooltip's
// regex-based preview parser can misread (it can grab the leading "1" from
// the second "1 Tim" as if it were the end verse, showing a reversed
// 18-down-to-1 countdown instead of verses 18-19).
const buildRangeRefText = (startVp, endVp, verseCount) => {
  const startRef = startVp.refs && startVp.refs[0];
  const endRef = endVp.refs && endVp.refs[0];
  if (verseCount === 1 || !startRef || !endRef) return startRef;
  const startPrefix = startRef.includes(":") ? startRef.split(":")[0] : null;
  const endPrefix = endRef.includes(":") ? endRef.split(":")[0] : null;
  if (startVp.chapter && endVp.chapter && startVp.chapter === endVp.chapter && startPrefix && startPrefix === endPrefix) {
    return `${startPrefix}:${startVp.verse}-${endVp.verse}`;
  }
  return `${startRef} - ${endRef}`;
};

// Map a verse-range's verse count to a flex-basis percentage, implementing a
// 4-columns-per-row pin-line layout (1/2/3/4 quarter-slots).
const getPinLineWidthPercent = (verseCount) => {
  if (verseCount <= 1) return 25;
  if (verseCount <= 3) return 50;
  if (verseCount <= 6) return 75;
  return 100;
};

// Trailing hint line for the pin-line hover tooltip, shown before any modal
// is open - explains what each of the two click targets (the pin itself vs.
// the card behind it) does, since that's not otherwise obvious. showTooltip's
// default ("Click to view full range") is used instead once a modal is
// already open (e.g. hovering a verse-line/list-item inside it), where
// there's no card-click action to describe.
const OVERVIEW_CELL_CLICK_HINT = "Click this chapter square to read the chapter with these verses highlighted.\nClick the book card to view verses separated into chapter cards.";
const BOOK_VIEW_CELL_CLICK_HINT = "Click any verse square to read the chapter from that verse.";
const BOOK_VIEW_PIN_CLICK_HINT = "Click this line indicator to view a list of all verses in this chapter.\nClick the chapter card to view topic verses in context with all verses in this chapter.";

// Number of vertical "bands" pin-lines are grouped into, so a reference's
// position within a card reflects its position within the book/chapter.
const PIN_LINE_BANDS = 8;

// Map a 0-100 position percentage to a band index (0..PIN_LINE_BANDS-1).
const getPinLineBandIndex = (percentage) =>
  Math.min(PIN_LINE_BANDS - 1, Math.max(0, Math.floor((percentage / 100) * PIN_LINE_BANDS)));

// Approximate budget for how many of the PIN_LINE_BANDS bands can actually
// be populated and stay usable on a given card height, before .pin-line-band's
// overflow:hidden starts clipping them - see the .pin-lines/.pin-line-band
// CSS this mirrors (css/style.css). Deliberately approximate (a fixed
// overhead rather than exactly matching every density/viewport variant) -
// being off by a band just shifts the clustering threshold slightly, which
// isn't a correctness issue here.
const PIN_LINES_VERTICAL_OVERHEAD = 44; // ~top(34) + bottom(10)
const PIN_LINE_BAND_GAP = 1; // .pin-lines gap
const PIN_LINE_MIN_USABLE_HEIGHT = 8; // matches .pin-line height

const getMaxPopulatedPinLineBands = (cardHeight) => Math.max(1, Math.floor(
  (cardHeight - PIN_LINES_VERTICAL_OVERHEAD - (PIN_LINE_BANDS - 1) * PIN_LINE_BAND_GAP) / PIN_LINE_MIN_USABLE_HEIGHT
));

// Repeatedly merges the two position-adjacent groups with the smallest
// percentage gap (simple 1-D nearest-neighbor agglomeration) until at most
// maxGroups remain. Used only when a card doesn't have room to show every
// distinct verse-reference position as its own pin-line - merges verses
// that are already close together, so "all near the end of the book"
// converges toward one line near the end, weighted by how many verses are
// on each side.
const clusterPinLineGroups = (groups, maxGroups) => {
  const clusters = groups.map((g) => ({ percentage: g.percentage, verses: g.verses, isCluster: false }));
  while (clusters.length > maxGroups) {
    let minGap = Infinity;
    let minIndex = 0;
    for (let i = 0; i < clusters.length - 1; i += 1) {
      const gap = clusters[i + 1].percentage - clusters[i].percentage;
      if (gap < minGap) {
        minGap = gap;
        minIndex = i;
      }
    }
    const a = clusters[minIndex];
    const b = clusters[minIndex + 1];
    const aCount = a.verses.length;
    const bCount = b.verses.length;
    const mergedPercentage = (a.percentage * aCount + b.percentage * bCount) / (aCount + bCount);
    clusters.splice(minIndex, 2, {
      percentage: mergedPercentage,
      verses: [...a.verses, ...b.verses],
      isCluster: true
    });
  }
  return clusters;
};

// Shared by renderTreemap (Overview state) and renderBookView (Book state):
// turns a book/chapter's versePositions into PIN_LINE_BANDS bands of
// "line group" descriptors ({ verses, isCluster }), adaptively clustering
// nearby groups together when the card doesn't have room to show every
// position as its own hoverable line. `getPositionValue(vp)` returns the
// integer used for the adjacent-verse merge step (absoluteVerse for
// Overview, verse for Book state - the two states number positions
// differently, everything else about the pipeline is identical).
const buildPinLineGroups = (versePositions, cardHeight, getPositionValue) => {
  // The same verse can appear more than once in versePositions (e.g. tagged
  // under both a Nave's and a Torrey's subtopic for the same topic) - collapse
  // those duplicates into one position first, merging their subtopics/refs, so
  // they can't be mistaken for a second, adjacent verse below and inflate a
  // single verse into a false range like "27:1-1" with a stretched-out line.
  const collapsedPositions = [];
  versePositions.forEach((vp) => {
    const positionValue = getPositionValue(vp);
    const last = collapsedPositions[collapsedPositions.length - 1];
    if (last && getPositionValue(last) === positionValue) {
      last.subtopics = [...new Set([...(last.subtopics || []), ...(vp.subtopics || [])])];
      last.refs = [...new Set([...(last.refs || []), ...(vp.refs || [])])];
    } else {
      collapsedPositions.push({ ...vp });
    }
  });

  const verseRanges = [];
  let currentRange = null;
  collapsedPositions.forEach((vp) => {
    const positionValue = getPositionValue(vp);
    if (!currentRange || positionValue > currentRange.endPosition + 1) {
      if (currentRange) verseRanges.push(currentRange);
      currentRange = { endPosition: positionValue, verses: [vp] };
    } else {
      currentRange.endPosition = positionValue;
      currentRange.verses.push(vp);
    }
  });
  if (currentRange) verseRanges.push(currentRange);

  let groups = verseRanges.map((range) => ({
    percentage: (range.verses[0].percentage + range.verses[range.verses.length - 1].percentage) / 2,
    verses: range.verses,
    isCluster: false
  }));

  const populatedBandCount = new Set(groups.map((g) => getPinLineBandIndex(g.percentage))).size;
  const maxPopulatedBands = getMaxPopulatedPinLineBands(cardHeight);
  if (populatedBandCount > maxPopulatedBands) {
    groups = clusterPinLineGroups(groups, maxPopulatedBands);
  }

  const bands = Array.from({ length: PIN_LINE_BANDS }, () => []);
  groups.forEach((group) => {
    bands[getPinLineBandIndex(group.percentage)].push(group);
  });
  return bands;
};

// Verse text caching and tooltip management
let verseTextCache = {};
let currentTooltip = null;

const getVerseText = (bookId, chapter, verse) => {
  if (!bibleData[bookId]) return null;
  const cacheKey = `${bookId}-${chapter}-${verse}`;
  if (verseTextCache[cacheKey]) {
    return verseTextCache[cacheKey];
  }
  
  const book = bibleData[bookId];
  if (!book.chapters || !book.chapters[chapter - 1]) return null;
  
  const chapterData = book.chapters[chapter - 1];
  if (!chapterData.verses || !Array.isArray(chapterData.verses)) return null;
  const verseEntry = chapterData.verses.find((entry) => Number(entry.n ?? entry.number) === Number(verse));
  if (!verseEntry) return null;

  const verseText = verseEntry.text;
  verseTextCache[cacheKey] = verseText;
  return verseText;
};

const getChapterVerseCount = (bookId, chapter) => {
  const book = bibleData[bookId];
  const chapterData = book && Array.isArray(book.chapters) ? book.chapters[chapter - 1] : null;
  if (!chapterData) return 0;
  return Number(chapterData.verseCount) || (Array.isArray(chapterData.verses) ? chapterData.verses.length : 0);
};

const positionTooltip = (tooltip, e) => {
  let x = e.clientX + 20;
  let y = e.clientY + 20;
  const tw = tooltip.offsetWidth;
  const th = tooltip.offsetHeight;

  // Keep on screen
  if (x + tw > window.innerWidth) x = e.clientX - tw - 20;
  if (y + th > window.innerHeight) y = e.clientY - th - 20;
  if (x < 0) x = 10;
  if (y < 0) y = 10;

  tooltip.style.left = x + 'px';
  tooltip.style.top = y + 'px';
  tooltip.classList.add('show');
};

const updateTooltipPosition = (e) => {
  if (!currentTooltip) return;
  positionTooltip(currentTooltip, e);
};

const showTooltip = (e, refText, subtopicText, bookId, verseNumber, clickHint = "Click to view full range") => {
  // Touch devices have no hover; a tap would leave the tooltip stuck open.
  if (window.matchMedia("(hover: none)").matches) return;
  // Build text
  let text = refText;
  if (subtopicText) {
    text += ` (${subtopicText})`;
  }

  const parseRangeFromRefText = (value) => {
    if (!value) return null;
    const dashMatch = value.match(/(\d+):(\d+)\s*-\s*(\d+)(?!:)/);
    if (dashMatch) {
      const chapter = parseInt(dashMatch[1], 10);
      const startVerse = parseInt(dashMatch[2], 10);
      const endVerse = parseInt(dashMatch[3], 10);
      return {
        startChapter: chapter,
        endChapter: chapter,
        startVerse,
        endVerse
      };
    }

    const matches = [...value.matchAll(/(\d+):(\d+)/g)];
    if (matches.length >= 1) {
      const first = matches[0];
      const last = matches[matches.length - 1];
      return {
        startChapter: parseInt(first[1], 10),
        startVerse: parseInt(first[2], 10),
        endChapter: parseInt(last[1], 10),
        endVerse: parseInt(last[2], 10)
      };
    }

    return null;
  };

  // Parse refText to extract chapter and verse (e.g., "Acts 15:16")
  const range = parseRangeFromRefText(refText);
  if (range) {
    const { startChapter, endChapter, startVerse, endVerse } = range;
    if (Number.isFinite(startChapter) && Number.isFinite(endChapter) && Number.isFinite(startVerse) && Number.isFinite(endVerse)) {
      const lines = [];
      if (startChapter === endChapter && startVerse > endVerse) {
        // Only occurs for a same-chapter range (parseRangeFromRefText's
        // multi-match fallback can't reverse chapters); walk it backwards
        // instead of producing an empty range below.
        for (let v = startVerse; v >= endVerse; v -= 1) {
          const verseText = getVerseText(bookId, startChapter, v);
          if (verseText) lines.push(`${startChapter}:${v} — ${verseText}`);
        }
      } else {
        // Walk every verse from startChapter:startVerse through
        // endChapter:endVerse, rolling over chapter boundaries as needed
        // (e.g. "Acts 19:12 - Acts 21:15" spans chapters 19-21).
        for (let c = startChapter; c <= endChapter; c += 1) {
          const firstVerse = c === startChapter ? startVerse : 1;
          const lastVerse = c === endChapter ? endVerse : (getChapterVerseCount(bookId, c) || endVerse);
          for (let v = firstVerse; v <= lastVerse; v += 1) {
            const verseText = getVerseText(bookId, c, v);
            if (verseText) lines.push(`${c}:${v} — ${verseText}`);
          }
        }
      }

      // A tooltip can't scroll, so a long range is previewed rather than
      // shown in full: the first and last few verses, with a "..." gap
      // marking how many were skipped.
      const EDGE_VERSE_COUNT = 3;
      if (lines.length > EDGE_VERSE_COUNT * 2) {
        const skipped = lines.length - EDGE_VERSE_COUNT * 2;
        const head = lines.slice(0, EDGE_VERSE_COUNT);
        const tail = lines.slice(lines.length - EDGE_VERSE_COUNT);
        text += `\n\n${head.join("\n")}\n\n... (${skipped} more verse${skipped !== 1 ? 's' : ''}) ...\n\n${tail.join("\n")}`;
      } else if (lines.length > 0) {
        text += `\n\n${lines.join("\n")}`;
      }
    } else {
      const verseText = getVerseText(bookId, startChapter, startVerse);
      if (verseText) {
        text += `\n\n${verseText}`;
      }
    }
  }

  text += `\n\n${clickHint}`;

  if (currentTooltip && currentTooltip.dataset.content === text) {
    positionTooltip(currentTooltip, e);
    return;
  }

  if (currentTooltip) currentTooltip.remove();

  // Create tooltip element
  const tooltip = document.createElement('tip');
  tooltip.textContent = text;
  tooltip.dataset.content = text;
  document.body.appendChild(tooltip);
  currentTooltip = tooltip;

  requestAnimationFrame(() => {
    positionTooltip(tooltip, e);
  });
};

// A lighter tooltip than showTooltip() - no ref-text parsing, no verse-preview
// lookup, no "Click to view full range" suffix. Used for hints that are just
// a fixed line of text (e.g. the Prophecy OT/NT counterpart icon).
const showPlainTooltip = (e, text) => {
  if (window.matchMedia("(hover: none)").matches) return;
  if (currentTooltip && currentTooltip.dataset.content === text) {
    positionTooltip(currentTooltip, e);
    return;
  }
  if (currentTooltip) currentTooltip.remove();

  const tooltip = document.createElement('tip');
  // A blank line in the text marks a section break (heading / verses /
  // click hint); each section becomes its own block, with a small gap
  // between them set in CSS (.tip-block) rather than a whole empty line.
  const sections = String(text).split("\n\n");
  if (sections.length > 1) {
    sections.forEach((section) => {
      const block = document.createElement("div");
      block.className = "tip-block";
      block.textContent = section;
      tooltip.appendChild(block);
    });
  } else {
    tooltip.textContent = text;
  }
  tooltip.dataset.content = text;
  document.body.appendChild(tooltip);
  currentTooltip = tooltip;

  requestAnimationFrame(() => {
    positionTooltip(tooltip, e);
  });
};

const hideTooltip = () => {
  if (currentTooltip) {
    currentTooltip.classList.remove('show');
    // Capture which element this timeout is for - if the user quickly moves
    // to an adjacent pin-line before this fires, showTooltip/showPlainTooltip
    // will have already replaced currentTooltip with a new element. Without
    // this check, this stale timeout would remove that NEW tooltip and null
    // out the live reference instead of just finishing this old one's
    // cleanup - which read as the tooltip "not showing" when hovering
    // quickly between adjacent lines, since it would appear then vanish
    // moments later.
    const tooltipToRemove = currentTooltip;
    setTimeout(() => {
      tooltipToRemove.remove();
      if (currentTooltip === tooltipToRemove) {
        currentTooltip = null;
      }
    }, 150);
  }
};

const normalizeTopicKey = (value) => String(value || "").trim().toLowerCase();

const resolveTopicKey = (value) => {
  const normalized = normalizeTopicKey(value);
  return topicsIndex.get(normalized) || null;
};

const getCurrentState = () => Number(stateSlider?.value) || 1;

const updateStateUI = (stateValue = getCurrentState()) => {
  if (statePill) {
    statePill.innerHTML = "<strong>State</strong> " + stateNames[stateValue];
  }
  document.body.dataset.state = String(stateValue);
  updateTopicActionState(stateValue);
};

const setSourceLabel = (text) => {
  if (!sourceLabelEl) return;
  sourceLabelEl.textContent = text || "Berean Standard Bible";
};

const clearLegendActive = () => {
  document.querySelectorAll(".legend-genre.active").forEach((node) => {
    node.classList.remove("active");
  });
};

const setPinnedLegendGenre = (genre = null) => {
  pinnedLegendGenre = genre || null;
  clearLegendActive();
  if (!pinnedLegendGenre) return;
  const legendItem = document.querySelector(`.legend-genre[data-genre="${pinnedLegendGenre}"]`);
  if (legendItem) {
    legendItem.classList.add("active");
  }
};

const getBookOrderIndex = (bookId) => {
  const orderIndex = BOOK_ORDER.indexOf(bookId);
  if (orderIndex >= 0) return orderIndex;
  return 0;
};

const getAdjacentBookId = (bookId, direction = 1) => {
  const total = BOOK_ORDER.length;
  if (total === 0) return bookId;
  const currentIndex = getBookOrderIndex(bookId);
  const nextIndex = (currentIndex + direction + total) % total;
  return BOOK_ORDER[nextIndex] || bookId;
};

const openBookInState2 = (bookId) => {
  if (!bookId) return;
  selectedBookId = bookId;
  selectedReadReference = null;
  preserveSelectedBookForNextRender = true;
  isRenderingStateTransition = true;
  setState(2);
};

const openChapterInState3 = (bookId, chapterNumber, verseNumber = 1) => {
  const book = bibleData[bookId];
  const bookName = BOOK_NAMES[bookId] || book?.name || bookId;
  selectedBookId = bookId;
  selectedReadReference = {
    refText: `${bookName} ${chapterNumber}:${verseNumber}`,
    chapter: chapterNumber,
    verse: verseNumber
  };
  preserveSelectedBookForNextRender = true;
  isRenderingStateTransition = true;
  setState(3);
};

const resolveNavigationTopic = () => {
  if (selectedTopic && topicsData[selectedTopic]) {
    return selectedTopic;
  }

  // Only auto-assign fallback topic in Overview state (state 1)
  // In Book/Verse views (states 2-3), allow empty topic selection
  const stateValue = getCurrentState();
  if (stateValue !== 1) {
    return null;
  }

  const resolvedFallback = resolveTopicKey(FALLBACK_NAV_TOPIC)
    || resolveTopicKey(DEFAULT_TOPIC)
    || Object.keys(topicsData || {})[0]
    || null;

  if (resolvedFallback) {
    selectedTopic = resolvedFallback;
    if (topicInput) {
      topicInput.value = resolvedFallback;
    }
    setStoredTopic(resolvedFallback);
    updateCurrentTopicLabel();
  }

  return resolvedFallback;
};

const getOrderedReferencedBookIds = (topicName) => {
  const references = topicName && topicsData[topicName] && topicsData[topicName].references
    ? topicsData[topicName].references
    : {};

  const ordered = [];
  const seen = new Set();

  BOOK_ORDER.forEach((bookId) => {
    const entries = references[bookId];
    if (Array.isArray(entries) && entries.length > 0) {
      ordered.push(bookId);
      seen.add(bookId);
    }
  });

  Object.keys(references).forEach((bookId) => {
    if (seen.has(bookId)) return;
    const entries = references[bookId];
    if (Array.isArray(entries) && entries.length > 0) {
      ordered.push(bookId);
      seen.add(bookId);
    }
  });

  return ordered;
};

// Flattens a topic's references into one Bible-ordered list of merged verse
// records (Genesis -> Revelation, chapter:verse ascending within each book).
// Multiple subtopics on the same verse are merged into one record. Note
// entry.verse (-> absoluteVerse) is only monotonic within a single book, not
// Bible-wide, so books must be sorted first via getOrderedReferencedBookIds
// and verses sorted only within each book - not by a single flat sort.
// Each record: { bookId, refText, chapter, verse, absoluteVerse, subtopics, rawRefs }
const getTopicVerseRefs = (topicName) => {
  const topicData = topicName ? topicsData[topicName] : null;
  if (!topicData || !topicData.references) return [];

  const orderedBookIds = getOrderedReferencedBookIds(topicName);
  const result = [];

  orderedBookIds.forEach((bookId) => {
    const entries = topicData.references[bookId];
    if (!Array.isArray(entries) || entries.length === 0) return;

    const mergedByRef = new Map();
    entries.forEach((entry) => {
      const refText = Array.isArray(entry.refs) ? entry.refs[0] : null;
      const parsed = parseChapterVerse(refText);
      if (!refText || !parsed) return;
      const key = `${parsed.chapter}:${parsed.verse}`;
      if (!mergedByRef.has(key)) {
        mergedByRef.set(key, {
          bookId,
          refText,
          chapter: parsed.chapter,
          verse: parsed.verse,
          absoluteVerse: Number(entry.verse) || 0,
          subtopics: [],
          rawRefs: entry.refs || [],
          // In the list only because its whole chapter is cited (Nave's).
          wholeChapter: true
        });
      }
      const merged = mergedByRef.get(key);
      if (!entry.wholeChapter) merged.wholeChapter = false;
      (entry.subtopics || []).forEach((note) => {
        if (note && !merged.subtopics.includes(note)) merged.subtopics.push(note);
      });
    });

    Array.from(mergedByRef.values())
      .sort((a, b) => a.absoluteVerse - b.absoluteVerse)
      .forEach((v) => result.push(v));
  });

  return result;
};

// Builds the subclassification filter's option list for a topic: one entry
// per distinct subtopic value, each carrying the set of raw subtopic strings
// it represents (BSB Topics collapses "X — Nave's" and "X — Torrey's" into
// one option by label, but still matches verses tagged with either) and how
// many distinct verses carry it. Returns { enabled: false } when the topic
// doesn't meet the two conditions (>20 verses AND >1 distinct subtopic) or
// the active dataset doesn't support this feature at all.
const computeSubtopicFilterInfo = (topicName) => {
  if (!topicName || !SUBTOPIC_FILTER_MODES.has(activeDatasetMode)) {
    return { enabled: false };
  }
  const flatVerses = getTopicVerseRefs(topicName);
  if (flatVerses.length <= SUBTOPIC_FILTER_MIN_VERSES) {
    return { enabled: false };
  }

  // flatVerses is ordered book by book, ascending verse within each, so a
  // group's passage count can be tracked inline: a verse starts a new
  // passage unless it directly follows the group's previous verse.
  const groups = new Map(); // label -> { label, count, passages, rawKeys: Set, last: { bookId, absoluteVerse } }
  flatVerses.forEach((verse) => {
    const seenLabels = new Set();
    (verse.subtopics || []).forEach((raw) => {
      if (!raw) return;
      const label = activeDatasetMode === "bsb-topics" ? raw.replace(BSB_SOURCE_TAG_RE, "") : raw;
      if (!groups.has(label)) {
        groups.set(label, { label, count: 0, passages: 0, rawKeys: new Set(), last: null });
      }
      const group = groups.get(label);
      group.rawKeys.add(raw);
      if (!seenLabels.has(label)) {
        group.count += 1;
        seenLabels.add(label);
        const continues = group.last
          && group.last.bookId === verse.bookId
          && group.last.absoluteVerse === verse.absoluteVerse - 1;
        if (!continues) group.passages += 1;
        group.last = { bookId: verse.bookId, absoluteVerse: verse.absoluteVerse };
      }
    });
  });

  const minPassages = SUBTOPIC_FILTER_MIN_PASSAGES[activeDatasetMode] || 0;
  const options = Array.from(groups.values())
    .filter((group) => group.passages >= minPassages)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  if (options.length <= 1) {
    return { enabled: false };
  }

  const optionsByLabel = new Map(options.map((option) => [option.label, option]));
  return { enabled: true, totalCount: flatVerses.length, options, optionsByLabel };
};

// Recomputes subtopicFilterInfo whenever (dataset, topic) actually changes,
// resetting selectedSubtopic back to "All" for the new topic. Pure state -
// no DOM - call this BEFORE renderCurrentState() so the render reflects the
// right filter; pair with renderSubtopicFilterControl() (DOM only) after,
// once other end-of-selection UI updates (e.g. updateTopicActionState) have
// run, so this has the final say over the search-box/clear-button.
const syncSubtopicFilterInfo = () => {
  const topicKey = `${activeDatasetMode}::${selectedTopic || ""}`;
  if (topicKey !== subtopicFilterTopicKey) {
    subtopicFilterTopicKey = topicKey;
    subtopicFilterInfo = computeSubtopicFilterInfo(selectedTopic);
    selectedSubtopic = null;
  }
};

// True if a verse (given its merged subtopics array) belongs to the
// currently selected subclassification - or always true when "All"/disabled.
const verseMatchesSubtopic = (subtopicsArray) => {
  if (!selectedSubtopic || !subtopicFilterInfo.enabled) return true;
  const option = subtopicFilterInfo.optionsByLabel.get(selectedSubtopic);
  if (!option) return true;
  return Array.isArray(subtopicsArray) && subtopicsArray.some((raw) => option.rawKeys.has(raw));
};

// Drop-in replacement for `topicsData[topicName].references[bookId]` that
// additionally narrows to the selected subclassification. Used by every
// per-book renderer (Overview, Book, Chapter) so they all stay in sync with
// the Verses state's getVisibleTopicVerseRefs below.
const getVisibleReferencesForBook = (topicName, bookId) => {
  const entries = topicName && topicsData[topicName] && topicsData[topicName].references
    ? topicsData[topicName].references[bookId]
    : null;
  if (!Array.isArray(entries)) return entries;
  if (!selectedSubtopic || !subtopicFilterInfo.enabled) return entries;
  return entries.filter((entry) => verseMatchesSubtopic(entry.subtopics));
};

// Same idea as getVisibleReferencesForBook, but for the already-merged,
// Bible-wide flat list getTopicVerseRefs produces (Verses state, Copy
// verses, Open in Verse List).
const getVisibleTopicVerseRefs = (topicName) => {
  const all = getTopicVerseRefs(topicName);
  if (!selectedSubtopic || !subtopicFilterInfo.enabled) return all;
  return all.filter((verse) => verseMatchesSubtopic(verse.subtopics));
};

// The input stays a plain text field at all times now - it never swaps for
// a <select> (a native select's box can grow to fit its longest <option>
// text regardless of an explicit width, which was blowing out the whole
// header layout on long subtopic labels). Instead, the subtopic-filter
// toggle chevron just shows/hides next to the existing × clear button.
const renderSubtopicFilterControl = () => {
  if (!topicSubtopicToggleBtn || !topicInput) return;
  topicSubtopicToggleBtn.hidden = !subtopicFilterInfo.enabled;
  if (topicClearBtn) topicClearBtn.hidden = !selectedTopic;
  if (!subtopicFilterInfo.enabled) {
    hideSubtopicSuggestions();
  }
};

const getSubtopicSuggestionsList = () => document.getElementById("topic-subtopic-suggestions");

const hideSubtopicSuggestions = () => {
  const list = getSubtopicSuggestionsList();
  if (list && !list.hidden) {
    list.hidden = true;
    // Same stranded-tooltip case as hideTopicSuggestions.
    hideTooltip();
  }
  if (topicSubtopicToggleBtn) topicSubtopicToggleBtn.setAttribute("aria-expanded", "false");
};

// .topic-suggestion-item truncates with an ellipsis (fixed-width dropdown,
// variable-length topic/subtopic names), so the full text can be cut off
// with no way to read the rest. Reuses the same mouse-follow tooltip as the
// pin-line hovers (showPlainTooltip/updateTooltipPosition/hideTooltip)
// rather than the native `title` attribute, so it looks and behaves like
// every other hover tooltip in the app instead of the browser's own delayed,
// unstyled one. Only fires when the text is actually clipped (scrollWidth >
// clientWidth) - checked at hover time, once the item has real layout -
// so short entries that already fit don't get a redundant popup.
const attachTruncatedItemTooltip = (item) => {
  item.addEventListener("mouseenter", (e) => {
    if (item.scrollWidth > item.clientWidth) showPlainTooltip(e, item.textContent);
  });
  item.addEventListener("mousemove", updateTooltipPosition);
  item.addEventListener("mouseleave", hideTooltip);
};

// Mirrors renderTopicSuggestions()'s listbox pattern exactly (same CSS
// classes, same lazy-build-then-reuse shape) so the two popovers look and
// behave identically - just a fixed list of this topic's subclassifications
// instead of a typed/filtered topic search.
const renderSubtopicSuggestions = () => {
  if (!topicInput || !subtopicFilterInfo.enabled) return;
  let list = getSubtopicSuggestionsList();
  if (!list) {
    list = document.createElement("ul");
    list.id = "topic-subtopic-suggestions";
    list.className = "topic-suggestions";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    list.addEventListener("mousedown", (e) => {
      const item = e.target.closest(".topic-suggestion-item");
      if (!item) return;
      e.preventDefault();
      selectedSubtopic = item.dataset.subtopicValue || null;
      updateCurrentTopicLabel();
      renderCurrentState();
      syncHistory({ push: true });
      hideSubtopicSuggestions();
    });
    topicInput.parentElement.appendChild(list);
  }

  list.innerHTML = "";
  const fragment = document.createDocumentFragment();

  const makeItem = (value, label, isSelected) => {
    const item = document.createElement("li");
    item.className = "topic-suggestion-item" + (isSelected ? " active" : "");
    item.textContent = label;
    item.dataset.subtopicValue = value;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", isSelected ? "true" : "false");
    attachTruncatedItemTooltip(item);
    return item;
  };

  fragment.appendChild(makeItem("", `${selectedTopic}: All (${subtopicFilterInfo.totalCount})`, !selectedSubtopic));
  subtopicFilterInfo.options.forEach((option) => {
    fragment.appendChild(makeItem(option.label, `${option.label} (${option.count})`, selectedSubtopic === option.label));
  });

  list.appendChild(fragment);
  list.hidden = false;
  topicSubtopicToggleBtn.setAttribute("aria-expanded", "true");
};

const getFirstReferenceForBook = (topicName, bookId) => {
  const entries = topicName && topicsData[topicName] && topicsData[topicName].references
    ? topicsData[topicName].references[bookId]
    : null;

  if (!Array.isArray(entries) || entries.length === 0) {
    return null;
  }

  const normalized = entries
    .map((entry) => {
      const refs = Array.isArray(entry.refs) ? entry.refs : [];
      const refText = refs[0] || "";
      const parsed = parseChapterVerse(refText);
      const chapter = parsed?.chapter || entry.chapter || null;
      const verse = parsed?.verse || entry.verse || null;
      if (!chapter || !verse) return null;
      const absoluteVerse = getAbsoluteVerseIndex(bookId, chapter, verse) || Number.POSITIVE_INFINITY;
      return {
        refText,
        chapter,
        verse,
        absoluteVerse
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.absoluteVerse - b.absoluteVerse);

  return normalized[0] || null;
};

const ensureNavigationContext = (stateValue) => {
  if (stateValue < 2) {
    return;
  }

  const topicName = resolveNavigationTopic();
  const referencedBookIds = getOrderedReferencedBookIds(topicName);
  const fallbackBookId = referencedBookIds[0] || FALLBACK_NAV_BOOK;
  const shouldPreserveSelectedBook = preserveSelectedBookForNextRender;
  console.log('[ensureNavigationContext] shouldPreserveSelectedBook:', shouldPreserveSelectedBook, 'selectedBookId:', selectedBookId);
  preserveSelectedBookForNextRender = false;

  if (!shouldPreserveSelectedBook) {
    if (!selectedBookId || !referencedBookIds.includes(selectedBookId)) {
      console.log('[ensureNavigationContext] Slider case - setting fallback:', fallbackBookId);
      selectedBookId = fallbackBookId;
    }
  } else {
    console.log('[ensureNavigationContext] Book click case - preserving:', selectedBookId);
    if (!selectedBookId) {
      selectedBookId = fallbackBookId;
    }
  }

  if (stateValue === 3) {
    // Only set a fallback reference if we don't already have one
    if (!selectedReadReference) {
      const preferredRef = getFirstReferenceForBook(topicName, selectedBookId)
        || getFirstReferenceForBook(topicName, fallbackBookId)
        || null;
      selectedReadReference = preferredRef;
    }
  }
};

const renderCurrentState = () => {
  const stateValue = getCurrentState();
  if (stateValue === 1) {
    isRenderingStateTransition = false;
    renderTreemap(booksData, selectedTopic);
    return;
  }
  if (stateValue === 4) {
    isRenderingStateTransition = false;
    renderVersesView(selectedTopic);
    return;
  }
  if (!isRenderingStateTransition) {
    ensureNavigationContext(stateValue);
  }
  isRenderingStateTransition = false;
  if (stateValue === 2) {
    renderBookView(selectedBookId, selectedTopic);
    return;
  }
  renderReadView(selectedBookId, selectedTopic);
};

const setState = (nextState) => {
  const stateValue = Number(nextState) || 1;
  if (stateSlider) {
    stateSlider.value = String(stateValue);
  }
  updateStateUI(stateValue);
  renderCurrentState();
  // Push after the render so ensureNavigationContext has already resolved
  // any fallback book/verse into the URL. Re-selecting the current state is
  // deduped inside syncHistory (identical URL -> no entry).
  syncHistory({ push: true });
};

const NO_TOPIC_SELECTED_TEXT = "No Topic Selected";

// Dataset before topic (not just the topic name) so mobile - where the
// dataset dropdown itself is hidden off-canvas - can still tell which
// dataset is active from this label alone.
const getCurrentTopicDisplayText = ({ includeVerseCount = false } = {}) => {
  const config = DATASET_CONFIG[activeDatasetMode] || DATASET_CONFIG.topics;
  const topicText = selectedTopic || NO_TOPIC_SELECTED_TEXT;
  // Append the active subclassification so it stays visible once the
  // dropdown that set it has closed - otherwise the only verses shown
  // (a subset) have no persistent indication they're filtered at all. BSB
  // Topics subtopic strings already repeat the topic name as their own
  // prefix (e.g. "God: Preserver: ..."), so strip that back off first -
  // otherwise it reads "God: God: Preserver: ...".
  let subtopicDisplay = selectedSubtopic && subtopicFilterInfo.enabled ? selectedSubtopic : null;
  if (subtopicDisplay) {
    const redundantPrefix = `${topicText}: `;
    if (subtopicDisplay.toLowerCase().startsWith(redundantPrefix.toLowerCase())) {
      subtopicDisplay = subtopicDisplay.slice(redundantPrefix.length);
    }
  }
  const subtopicSuffix = subtopicDisplay ? `: ${subtopicDisplay}` : "";
  let verseCountSuffix = "";
  if (includeVerseCount && selectedTopic) {
    const verseCount = getVisibleTopicVerseRefs(selectedTopic).length;
    verseCountSuffix = ` (${verseCount} verse${verseCount !== 1 ? "s" : ""})`;
  }
  return `${config.label} • ${topicText}${subtopicSuffix}${verseCountSuffix}`;
};

// Shrinks an element's width, then its font-size, until its text fits
// without overlapping the next header sibling and without relying on
// ellipsis to truncate it. Resets both overrides to the CSS default
// first, so a later, shorter string isn't left artificially shrunk from
// a previous call.
const fitTextToWidth = (el, { minScale = 0.6 } = {}) => {
  if (!el) return;
  el.style.width = "";
  el.style.fontSize = "";

  // .state-current-topic sits in a CSS Grid auto-track. Verified
  // empirically: that track's boundary doesn't reliably shrink to match
  // the element's own current rendered width (whether that's narrowed via
  // font-size or max-width) - it can stay wide enough that a neighboring
  // 1fr sibling (.state-meta, justify-self: end) ends up positioned
  // *before* this element's own right edge, i.e. a visual overlap that
  // persists no matter how small this element's own box claims to be.
  // A single analytical "available space" calculation isn't reliable
  // either (also verified empirically - sibling widths measured up front
  // don't always predict the real boundary). So: measure the actual gap
  // to the next sibling directly and iteratively shrink an explicit
  // `width` (not max-width - only an explicit width reliably narrows this
  // track) until it's verified non-overlapping, then shrink font-size to
  // fit the text within that now-correct box.
  const header = el.closest(".state-header");
  const nextSibling = header && Array.from(header.children).includes(el) ? el.nextElementSibling : null;
  if (nextSibling) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const elRect = el.getBoundingClientRect();
      const siblingRect = nextSibling.getBoundingClientRect();
      // Stacked header (mobile, one grid column): the sibling sits on its
      // own row below, so there is nothing to overlap - without this the
      // label was squeezed down to the 20px floor.
      // A hidden sibling (the Overview's verses button with no topic) has an
      // all-zero rect, which would read as a huge overlap.
      if (siblingRect.width === 0 && siblingRect.height === 0) break;
      if (siblingRect.top >= elRect.bottom) break;
      const overflowPx = elRect.right - siblingRect.left;
      if (overflowPx <= 0) break;
      const newWidth = elRect.width - overflowPx - 4;
      if (newWidth < 20) {
        el.style.width = "20px";
        break;
      }
      el.style.width = `${newWidth}px`;
    }
  }

  if (el.scrollWidth <= el.clientWidth) return;
  const naturalFontSize = parseFloat(getComputedStyle(el).fontSize);
  const minFontSize = naturalFontSize * minScale;
  const scale = Math.max(minScale, el.clientWidth / el.scrollWidth);
  el.style.fontSize = `${Math.max(minFontSize, naturalFontSize * scale)}px`;

  // One re-check/nudge in case the linear estimate wasn't quite enough
  // (e.g. letter-spacing rounding).
  if (el.scrollWidth > el.clientWidth) {
    const currentFontSize = parseFloat(el.style.fontSize);
    const refinedFontSize = Math.max(minFontSize, currentFontSize * (el.clientWidth / el.scrollWidth));
    el.style.fontSize = `${refinedFontSize}px`;
  }
};

// The Bible view's "Read all N verses" button: the one place the pins turn
// into readable text, so it's offered right where the count is shown. Hidden
// with no topic (nothing to read). Counts the same subtopic-filtered list
// the Verses state will actually show.
const updateVersesCta = () => {
  const btn = document.getElementById("verses-cta-btn");
  if (!btn) return;
  const count = selectedTopic ? getVisibleTopicVerseRefs(selectedTopic).length : 0;
  btn.hidden = count === 0;
  if (count > 0) {
    btn.textContent = count === 1 ? "Read this verse ›" : `Read all ${count.toLocaleString()} verses ›`;
  }
};

// Duplicated verbatim from scripts/build-custom-dataset.js (PROOFREAD_SUFFIX):
// a Custom Dataset topic still awaiting proofreading is published with this
// suffix on its name.
const PROOFREAD_SUFFIX = " - not proofread yet";

// Floating "not proofread yet" note for such topics. Lives on <body> above
// the modal overlays, so it stays put through every state and the About
// modal, and can be dragged out of the way (position kept for the page
// load). No close button on purpose: it leaves when the topic does, and
// says so.
let proofreadNoticeEl = null;
let proofreadNoticePos = null; // { left, top } once dragged
const placeProofreadNotice = () => {
  if (!proofreadNoticeEl || !proofreadNoticePos) return;
  const rect = proofreadNoticeEl.getBoundingClientRect();
  const left = Math.max(4, Math.min(proofreadNoticePos.left, window.innerWidth - rect.width - 4));
  const top = Math.max(4, Math.min(proofreadNoticePos.top, window.innerHeight - rect.height - 4));
  proofreadNoticeEl.style.left = `${left}px`;
  proofreadNoticeEl.style.top = `${top}px`;
  proofreadNoticeEl.style.right = "auto";
  proofreadNoticeEl.style.bottom = "auto";
};
const updateProofreadNotice = () => {
  const needed = !!selectedTopic && selectedTopic.endsWith(PROOFREAD_SUFFIX);
  if (!needed) {
    if (proofreadNoticeEl) proofreadNoticeEl.hidden = true;
    return;
  }
  if (!proofreadNoticeEl) {
    const el = document.createElement("div");
    el.className = "proofread-notice";
    el.setAttribute("role", "status");
    el.title = "Drag to move";
    const grip = document.createElement("span");
    grip.className = "proofread-notice-grip";
    grip.setAttribute("aria-hidden", "true");
    const body = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = "Not proofread yet";
    const text = document.createElement("p");
    text.textContent =
      "Just a heads-up that this topic hasn't been proofread. This note goes away when you switch to a regular topic. Drag it anywhere.";
    body.appendChild(heading);
    body.appendChild(text);
    el.appendChild(grip);
    el.appendChild(body);

    let drag = null;
    el.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const rect = el.getBoundingClientRect();
      drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      el.setPointerCapture(event.pointerId);
      el.classList.add("is-dragging");
      event.preventDefault();
    });
    el.addEventListener("pointermove", (event) => {
      if (!drag) return;
      proofreadNoticePos = { left: event.clientX - drag.dx, top: event.clientY - drag.dy };
      placeProofreadNotice();
    });
    const endDrag = () => {
      drag = null;
      el.classList.remove("is-dragging");
    };
    el.addEventListener("pointerup", endDrag);
    el.addEventListener("pointercancel", endDrag);
    window.addEventListener("resize", placeProofreadNotice);

    document.body.appendChild(el);
    proofreadNoticeEl = el;
  }
  proofreadNoticeEl.hidden = false;
  placeProofreadNotice();
};

const updateCurrentTopicLabel = () => {
  updateVersesCta();
  updateTopicSpread();
  updateCompareUI();
  updateProofreadNotice();
  if (!currentTopicEl) return;
  const label = getCurrentTopicDisplayText({ includeVerseCount: true });
  currentTopicEl.textContent = label;
  currentTopicEl.title = label;
  // Affordance first: its info badge adds width that the fit must account for.
  applyTopicBioAffordance(currentTopicEl);
  // The affordance owns the tooltip while there is a bio, and clears it when
  // one goes away - restore the plain full-label tooltip in that case.
  if (!currentTopicEl.dataset.bioHint) currentTopicEl.title = label;
  fitTextToWidth(currentTopicEl);
};

const getStoredTopic = () => {
  try {
    return localStorage.getItem(STORED_TOPIC_KEY);
  } catch (error) {
    return null;
  }
};

const getStoredDatasetMode = () => {
  try {
    return localStorage.getItem(STORED_DATASET_KEY);
  } catch (error) {
    return null;
  }
};

const setStoredDatasetMode = (mode) => {
  // A shared link's verses exist only while that link is open - never the
  // dataset to come back to on the next visit.
  if (mode === "shared") return;
  try {
    localStorage.setItem(STORED_DATASET_KEY, mode);
  } catch (error) {
    // Ignore storage failures.
  }
};

// Serializes the full app position into the URL: ?dataset=&topic= plus
// &subtopic= (only when the current topic qualifies for subclassification
// filtering and a specific one is selected - "All" carries no param) and
// &state=&book= (states 2-3) and &ch=&v= (state 3). State 1 carries no nav
// params so the root URL stays clean and shareable. State 4 (Verses) spans
// every book for the topic, so it sets only &state=4, with no book/ch/v.
const buildStateUrl = () => {
  const url = new URL(window.location.href);
  url.searchParams.set("dataset", activeDatasetMode);
  if (selectedTopic) {
    url.searchParams.set("topic", selectedTopic);
  } else {
    url.searchParams.delete("topic");
  }
  if (selectedSubtopic && subtopicFilterInfo.enabled) {
    url.searchParams.set("subtopic", selectedSubtopic);
  } else {
    url.searchParams.delete("subtopic");
  }

  // A shared link's position is its own refs, not a dataset + topic name.
  if (activeDatasetMode === SHARED_DATASET_MODE && sharedLink) {
    url.searchParams.delete("dataset");
    url.searchParams.delete("topic");
    url.searchParams.set("refs", sharedLink.refsParam);
    if (sharedLink.from) url.searchParams.set("from", sharedLink.from);
    else url.searchParams.delete("from");
  } else {
    url.searchParams.delete("refs");
    url.searchParams.delete("from");
  }

  const stateValue = getCurrentState();
  if (stateValue === 4) {
    url.searchParams.set("state", "4");
    url.searchParams.delete("book");
  } else if (stateValue >= 2 && selectedBookId) {
    url.searchParams.set("state", String(stateValue));
    url.searchParams.set("book", selectedBookId);
  } else {
    url.searchParams.delete("state");
    url.searchParams.delete("book");
  }
  if (stateValue === 3 && selectedReadReference) {
    url.searchParams.set("ch", String(selectedReadReference.chapter));
    url.searchParams.set("v", String(selectedReadReference.verse));
  } else {
    url.searchParams.delete("ch");
    url.searchParams.delete("v");
  }
  if (stateValue === 1 && isArcsView()) {
    url.searchParams.set("view", "arcs");
  } else {
    url.searchParams.delete("view");
  }
  return url;
};

// Tab/bookmark/history title for the current position, e.g.
// "LOVE · Genesis 3 — Bible Explorer" (topic, then the Book/Chapter/Verses
// context; the full home title on the bare Overview). Mirrors the parts
// buildStateUrl() puts in the URL, so a bookmark or history entry reads as
// what it opens. Called from syncHistory() - the one place every committed
// change, history restore and deep-link boot already flows through.
const updateDocumentTitle = () => {
  const parts = [];
  if (selectedTopic) {
    parts.push(
      selectedSubtopic && subtopicFilterInfo.enabled
        ? `${selectedTopic}: ${selectedSubtopic}`
        : selectedTopic
    );
  }
  const stateValue = getCurrentState();
  if (stateValue === 4) {
    parts.push("Verses");
  } else if (stateValue >= 2 && selectedBookId) {
    const bookName = BOOK_NAMES[selectedBookId] || bibleData[selectedBookId]?.name || selectedBookId;
    parts.push(
      stateValue === 3 && selectedReadReference
        ? `${bookName} ${selectedReadReference.chapter}`
        : bookName
    );
  }
  const context = parts.join(" · ");
  document.title = context ? `${context} — Bible Explorer` : "Bible Explorer: visual Bible study by topic";
};

// push: any real user action (state/book/chapter/verse, topic, subtopic,
// dataset) - the browser's own Back/Forward (and the Topic nav buttons,
// which just call history.back()/forward()) retrace these.
// replace: in-chapter verse hops and history restores (popstate/deep-link
// boot) - not new actions, so no history spam and no double-entries.
// Every entry is tagged with a { seq } sequence number (read back out of
// event.state on popstate) purely so Back/Forward can approximate "is there
// anything to go back/forward to" - see historySeqCounter's comment above.
const syncHistory = ({ push = false } = {}) => {
  updateDocumentTitle();
  if (isRestoringHistory) return;
  try {
    const url = buildStateUrl();
    if (url.href === window.location.href) return;
    if (push) {
      historySeqCounter += 1;
      currentHistorySeq = historySeqCounter;
      history.pushState({ seq: currentHistorySeq }, "", url);
    } else {
      history.replaceState({ seq: currentHistorySeq }, "", url);
    }
    updateTopicNavButtonState();
  } catch (error) {
    // Ignore - URL sync is best-effort and shouldn't break navigation.
  }
};

// Reads &state=&book=&ch=&v= back out of a URL, validating against loaded
// data so a bad deep link degrades to the Overview instead of a blank view.
const parseUrlNavState = (params) => {
  const stateParam = Number(params.get("state"));
  let stateValue = stateParam === 2 || stateParam === 3 || stateParam === 4 ? stateParam : 1;
  const rawBook = params.get("book");
  const bookId = rawBook && (bibleData[rawBook] || BOOK_NAMES[rawBook]) ? rawBook : null;
  if (stateValue >= 2 && stateValue !== 4 && !bookId) {
    stateValue = 1;
  }
  let readRef = null;
  if (stateValue === 3) {
    const book = bibleData[bookId];
    const chapterCount = Array.isArray(book?.chapters) ? book.chapters.length : 0;
    let chapter = Number(params.get("ch"));
    let verse = Number(params.get("v"));
    chapter = Number.isFinite(chapter) && chapter >= 1 ? Math.floor(chapter) : 1;
    if (chapterCount > 0) {
      chapter = Math.min(chapter, chapterCount);
    }
    verse = Number.isFinite(verse) && verse >= 1 ? Math.floor(verse) : 1;
    // BOOK_NAMES first: bible.json's per-book "name" field is a parsing
    // artifact ("- Berean Standard Bible"), same ordering as renderReadView.
    const bookName = BOOK_NAMES[bookId] || book?.name || bookId;
    readRef = { refText: `${bookName} ${chapter}:${verse}`, chapter, verse };
  }
  const view = stateValue === 1 && params.get("view") === "arcs" ? "arcs" : "books";
  return { stateValue, bookId, readRef, view };
};

// Applies a parsed URL position to the app (popstate + boot deep links).
// Callers set isRestoringHistory around this so the renders it triggers
// can't push new entries mid-restore.
const applyUrlNavState = (params) => {
  const { stateValue, bookId, readRef, view } = parseUrlNavState(params);
  // Only an Overview URL says which Overview layout it means; leaving for
  // the Book/Chapter/Verses states keeps whichever one was showing.
  if (stateValue === 1) overviewViewMode = view;
  if (stateValue >= 2) {
    selectedBookId = bookId;
    selectedReadReference = readRef;
    preserveSelectedBookForNextRender = true;
    isRenderingStateTransition = true;
  } else {
    selectedReadReference = null;
  }
  if (stateSlider) {
    stateSlider.value = String(stateValue);
  }
  updateStateUI(stateValue);
  renderCurrentState();
};

// Restores dataset/topic/subtopic from a URL's query params - the topic-side
// counterpart to applyUrlNavState, used by real browser Back/Forward
// (popstate) to put the page back exactly how it looked when that entry was
// pushed. Callers set isRestoringHistory around this, same as
// applyUrlNavState, so it can't push new entries mid-restore.
const applyUrlTopicState = async (params) => {
  const isSharedLink = readSharedLink(params);
  const urlDatasetMode = isSharedLink ? SHARED_DATASET_MODE : params.get("dataset");
  const urlTopic = isSharedLink ? SHARED_TOPIC_NAME : params.get("topic");
  const urlSubtopic = params.get("subtopic");
  const targetMode = urlDatasetMode && DATASET_CONFIG[urlDatasetMode] ? urlDatasetMode : activeDatasetMode;

  if (targetMode !== activeDatasetMode || isSharedLink) {
    // (Also when already on a shared link: Back/Forward may hold a different one.)
    if (datasetModeSelect) datasetModeSelect.value = targetMode;
    await switchDataset(targetMode, { forceTopic: urlTopic || undefined, skipHistoryPush: true });
  } else {
    applyTopicSelection(urlTopic || "", { commit: true, skipHistoryPush: true });
  }

  // applyTopicSelection/switchDataset only reset selectedSubtopic to null via
  // syncSubtopicFilterInfo when the TOPIC itself changes - two URLs can share
  // the same topic with different subcategories (e.g. "God" ->
  // "God: Providence of"), in which case that reset never fires and the old
  // subcategory would otherwise stay stuck. So always resolve the target
  // subtopic explicitly (falling back to "All") instead of relying on
  // whatever syncSubtopicFilterInfo happened to leave behind.
  const nextSubtopic = urlSubtopic && subtopicFilterInfo.enabled && subtopicFilterInfo.optionsByLabel.has(urlSubtopic)
    ? urlSubtopic
    : null;
  if (nextSubtopic !== selectedSubtopic) {
    selectedSubtopic = nextSubtopic;
    updateCurrentTopicLabel();
    renderSubtopicFilterControl();
    renderCurrentState();
  }
};

// ---- Shared verse links (?refs=...) ----------------------------------------
// Another app (Bible Peruser, any GospelGo app, or anyone else) can open
// Bible Explorer on a list of verses: ?refs=GEN.3.15,GAL.4.4-5,PSA.23
// The format is documented for senders in docs/shared-verse-links.md.
//
// Safe by construction: the link carries verse REFERENCES and nothing else.
// Each one is read as book id + numbers and checked against the Bible text;
// anything that doesn't parse or doesn't exist is dropped, and nothing from
// the link is ever shown as text - the name, the labels and the verse text
// are all this app's own. The most a hand-made link can do is choose which
// real verses to light up. (No title or note is accepted, on purpose: free
// text would let a link put words on this site under its name.)
//
// The verses become the one topic of a synthetic dataset ("shared"), so
// every state, the mini-map and compare work on them unchanged.
const SHARED_DATASET_MODE = "shared";
const SHARED_TOPIC_NAME = "Shared verses";
const SHARED_LINK_MAX_VERSES = 1000;
const SHARED_LINK_MAX_PARAM_LENGTH = 12000;
// ?from= is matched against this list; the label shown is ours, never the
// link's. Anything else is ignored.
const SHARED_LINK_SOURCES = {
  peruser: "Bible Peruser",
  places: "Bible Places",
  verselist: "Verse List",
  gomap: "GoMap",
  gospelgo: "Gospel Go"
};
let sharedLink = null; // { refsParam, from, topicObj }

const parseSharedRefs = (refsText) => {
  const index = getVerseIndex();
  if (!index || !refsText) return null;
  const perBook = new Map();
  const kept = [];
  let verseCount = 0;
  const tokens = String(refsText).slice(0, SHARED_LINK_MAX_PARAM_LENGTH).split(/[,;]/);
  for (const rawToken of tokens) {
    if (verseCount >= SHARED_LINK_MAX_VERSES) break;
    const match = rawToken.trim().toUpperCase().match(/^([1-3]?[A-Z]{2,3})\.(\d{1,3})(?:\.(\d{1,3})(?:-(\d{1,3}))?)?$/);
    if (!match) continue;
    const bookId = match[1];
    const bookIndex = index.books[bookId];
    const chapter = Number(match[2]);
    const chapterMax = bookIndex ? bookIndex.chapterMax[chapter - 1] : 0;
    if (!chapterMax) continue;
    // BOOK.CH = the whole chapter; BOOK.CH.V = one verse; BOOK.CH.V-V = a
    // range inside that chapter.
    const first = match[3] ? Number(match[3]) : 1;
    const last = match[3] ? (match[4] ? Number(match[4]) : first) : chapterMax;
    if (first < 1 || first > chapterMax || last < first) continue;
    const end = Math.min(last, chapterMax);
    if (!perBook.has(bookId)) perBook.set(bookId, new Map());
    const verses = perBook.get(bookId);
    let added = false;
    for (let verse = first; verse <= end && verseCount < SHARED_LINK_MAX_VERSES; verse += 1) {
      const key = chapter * 1000 + verse;
      if (verses.has(key)) continue;
      verses.set(key, { chapter, verse });
      verseCount += 1;
      added = true;
    }
    if (added) kept.push(`${bookId}.${chapter}${match[3] ? `.${first}${end > first ? `-${end}` : ""}` : ""}`);
  }
  if (!verseCount) return null;

  const references = {};
  BOOK_ORDER.forEach((bookId) => {
    const verses = perBook.get(bookId);
    if (!verses) return;
    const bookName = BOOK_NAMES[bookId] || bookId;
    references[bookId] = Array.from(verses.values())
      .sort((a, b) => (a.chapter - b.chapter) || (a.verse - b.verse))
      .map(({ chapter, verse }) => ({
        verse: getAbsoluteVerseIndex(bookId, chapter, verse) || 1,
        subtopics: [],
        refs: [`${bookName} ${chapter}:${verse}`]
      }));
  });
  return {
    refsParam: kept.join(","),
    topicObj: { name: SHARED_TOPIC_NAME, references, books: Object.keys(references) }
  };
};

// Reads a shared link out of URL params (boot and Back/Forward). Returns
// true when the params hold a usable one, and makes it the current link.
const readSharedLink = (params) => {
  const parsed = parseSharedRefs(params.get("refs"));
  if (!parsed) return false;
  const fromKey = String(params.get("from") || "").toLowerCase();
  const from = Object.prototype.hasOwnProperty.call(SHARED_LINK_SOURCES, fromKey) ? fromKey : "";
  sharedLink = { ...parsed, from };
  DATASET_CONFIG[SHARED_DATASET_MODE].label = from ? `From ${SHARED_LINK_SOURCES[from]}` : "Shared link";
  // The dataset list offers it only once a link has supplied one.
  if (datasetModeSelect && !datasetModeSelect.querySelector(`option[value="${SHARED_DATASET_MODE}"]`)) {
    const option = document.createElement("option");
    option.value = SHARED_DATASET_MODE;
    option.textContent = "Shared verses (from a link)";
    datasetModeSelect.appendChild(option);
  }
  return true;
};

const updateDatasetUI = () => {
  const config = DATASET_CONFIG[activeDatasetMode] || DATASET_CONFIG.topics;
  if (topicSearchLabel) {
    topicSearchLabel.textContent = config.label;
    if (config.note) {
      topicSearchLabel.title = config.note;
    } else {
      topicSearchLabel.removeAttribute("title");
    }
  }
  if (topicInput) {
    topicInput.placeholder = getTopicInputPlaceholder(config);
  }
};

// Number of real entries in the active dataset - Prophecy's synthetic
// "[All] ..." aggregate topics (withProphecyAggregateTopics) are excluded so
// the count reads as "351 prophecies", not 354.
const getTopicCatalogCount = () => {
  if (!allTopicNames.length) return 0;
  if (activeDatasetMode !== "prophecy") return allTopicNames.length;
  const aggregateKeys = new Set(PROPHECY_AGGREGATE_TOPICS.map((entry) => entry.key));
  return allTopicNames.filter((name) => !aggregateKeys.has(name)).length;
};

// The search field is the narrowest portal between the user and the data, so
// its placeholder carries the dataset's size ("Search 5,312 topics") - the
// cheapest possible hint that the blank-query suggestion list (top 50 by
// popularity for most datasets) is a sample, not the whole catalog. Before
// the dataset has loaded (count 0) it falls back to the static placeholder.
const getTopicInputPlaceholder = (config) => {
  const count = getTopicCatalogCount();
  if (!count || !config.countNoun) return config.placeholder;
  return `Search ${count.toLocaleString()} ${config.countNoun}`;
};

// Caption shown as the first row of the blank-query suggestion list, saying
// what the list is (a top-N sample vs. the whole catalog) and how to reach
// the rest. Returns null when there's nothing to say.
const getTopicSuggestionsCaption = (shownCount) => {
  const config = DATASET_CONFIG[activeDatasetMode];
  const total = getTopicCatalogCount();
  if (!config || !total) return null;
  const noun = config.countNoun || "entries";
  const totalText = total.toLocaleString();
  if (config.defaultSuggestionsBy === "popularity" && shownCount < total) {
    return `Top ${shownCount} of ${totalText} ${noun} by references. Type to search all.`;
  }
  if (activeDatasetMode === "prophecy") {
    return `All ${totalText} ${noun}, in source order. Type to search.`;
  }
  if (shownCount < total) {
    return `First ${shownCount} of ${totalText} ${noun}. Type to search all.`;
  }
  return `All ${totalText} ${noun}. Type to search.`;
};

const parseChapterVerse = (refText) => {
  if (!refText) return null;
  const match = refText.match(/(\d+):(\d+)/);
  if (!match) return null;
  return {
    chapter: parseInt(match[1], 10),
    verse: parseInt(match[2], 10)
  };
};

const getAbsoluteVerseIndex = (bookId, chapterNumber, verseNumber) => {
  const book = bibleData[bookId];
  if (!book || !Array.isArray(book.chapters) || !chapterNumber || !verseNumber) return null;
  let total = 0;
  const limit = Math.min(chapterNumber - 1, book.chapters.length);
  for (let i = 0; i < limit; i += 1) {
    const chapter = book.chapters[i];
    const count = Number(chapter.verseCount) || (Array.isArray(chapter.verses) ? chapter.verses.length : 0);
    total += count;
  }

  const chapterData = book.chapters[chapterNumber - 1];
  if (chapterData && Array.isArray(chapterData.verses)) {
    const idx = chapterData.verses.findIndex((entry) => Number(entry.n ?? entry.number) === Number(verseNumber));
    if (idx >= 0) {
      return total + idx + 1;
    }
  }

  return total + verseNumber;
};

const getBookVerseTotal = (bookId) => {
  const book = bibleData[bookId];
  if (!book || !Array.isArray(book.chapters)) return null;
  return book.chapters.reduce((sum, chapter) => {
    const count = Number(chapter.verseCount) || (Array.isArray(chapter.verses) ? chapter.verses.length : 0);
    return sum + count;
  }, 0);
};

// ---- Verse index + topic model -------------------------------------------
// One ordinal per verse for the whole Bible (0..31,101), built once from the
// loaded Bible text. Per chapter it uses the HIGHEST verse number, not
// verseCount: the BSB omits 16 textual-variant verses (e.g. Mark 9:44), and
// counting entries would shift every later verse in that chapter.
let verseIndexCache = null;
const getVerseIndex = () => {
  if (verseIndexCache) return verseIndexCache;
  if (!bibleData || !Object.keys(bibleData).length) return null;
  const books = {};
  let ordinal = 0;
  BOOK_ORDER.forEach((bookId) => {
    const book = bibleData[bookId];
    const chapters = book && Array.isArray(book.chapters) ? book.chapters : [];
    const start = ordinal;
    const chapterMax = [];
    const chapterStart = [];
    chapters.forEach((chapter) => {
      let max = 0;
      (Array.isArray(chapter.verses) ? chapter.verses : []).forEach((entry) => {
        const n = Number(entry.n ?? entry.number) || 0;
        if (n > max) max = n;
      });
      if (!max) max = Number(chapter.verseCount) || 0;
      chapterStart.push(ordinal);
      chapterMax.push(max);
      ordinal += max;
    });
    books[bookId] = { start, total: ordinal - start, chapterMax, chapterStart };
  });
  verseIndexCache = { books, total: ordinal };
  return verseIndexCache;
};

// Turns a plain topic object ({ name, references: { BOOKID: [{ subtopics,
// refs }] } }) into per-book, per-chapter lists of distinct verses. Takes
// the object itself, never a topic name, so anything that can supply that
// shape can be drawn - not only an entry in the active dataset.
// Positions come from every string in `refs`, not the entry's `verse`
// number: in Nave's Topics that number is an estimate and one entry can
// carry several different verses. Refs that don't exist in the BSB text are
// counted in `skipped` and left out.
const buildTopicModel = (topicObj, matchesEntry = null) => {
  const model = { books: {}, verseCount: 0, skipped: 0 };
  const index = getVerseIndex();
  if (!index || !topicObj || !topicObj.references) return model;
  Object.entries(topicObj.references).forEach(([bookId, entries]) => {
    const bookIndex = index.books[bookId];
    if (!bookIndex || !Array.isArray(entries)) return;
    const byVerse = new Map();
    entries.forEach((entry) => {
      if (!entry || (matchesEntry && !matchesEntry(entry))) return;
      const subtopics = Array.isArray(entry.subtopics) ? entry.subtopics : [];
      (Array.isArray(entry.refs) ? entry.refs : []).forEach((ref) => {
        const parsed = parseChapterVerse(ref);
        const max = parsed ? bookIndex.chapterMax[parsed.chapter - 1] : 0;
        if (!parsed || !max || parsed.verse < 1 || parsed.verse > max) {
          model.skipped += 1;
          return;
        }
        const key = parsed.chapter * 1000 + parsed.verse;
        let hit = byVerse.get(key);
        if (!hit) {
          hit = {
            chapter: parsed.chapter,
            verse: parsed.verse,
            ordinal: bookIndex.chapterStart[parsed.chapter - 1] + parsed.verse - 1,
            ref,
            subtopics: [],
            // True while every citation of this verse is a whole-chapter one.
            wholeChapter: true
          };
          byVerse.set(key, hit);
        }
        if (!entry.wholeChapter) hit.wholeChapter = false;
        subtopics.forEach((subtopic) => {
          if (!hit.subtopics.includes(subtopic)) hit.subtopics.push(subtopic);
        });
      });
    });
    if (!byVerse.size) return;
    const verses = Array.from(byVerse.values()).sort((a, b) => a.ordinal - b.ordinal);
    const chapters = new Map();
    verses.forEach((hit) => {
      if (!chapters.has(hit.chapter)) chapters.set(hit.chapter, []);
      chapters.get(hit.chapter).push(hit);
    });
    model.books[bookId] = { verses, chapters };
    model.verseCount += verses.length;
  });
  return model;
};

// Chapter cells (Overview): one square per chapter, shaded by how many
// distinct verses of the topic fall in it.
const CHAPTER_CELL_GAP = 2;
const CHAPTER_CELL_MIN = 3;
const CHAPTER_CELL_MAX = 14;
const CHAPTER_CELL_PREFERRED_MIN = 6;

const getChapterCellLevel = (count) => {
  if (count >= 8) return 4;
  if (count >= 4) return 3;
  if (count >= 2) return 2;
  return 1;
};

// Largest square size (px) at which `count` cells fit a w x h area.
const getBestChapterCellSize = (count, w, h) => {
  for (let size = CHAPTER_CELL_MAX; size >= CHAPTER_CELL_MIN; size -= 1) {
    const cols = Math.floor((w + CHAPTER_CELL_GAP) / (size + CHAPTER_CELL_GAP));
    if (cols < 1) continue;
    const rows = Math.ceil(count / cols);
    if (rows * (size + CHAPTER_CELL_GAP) - CHAPTER_CELL_GAP <= h) return size;
  }
  return CHAPTER_CELL_MIN;
};

// Verse cells (Book state): sized after the chapter cards are in the page,
// from each card's real inner box - the Book grid's density variants change
// the insets in CSS, so measuring beats mirroring them here. Each card gets
// the largest size that fits it, capped at the median so roomy cards don't
// balloon; a card too small for all its verses even at the minimum shows
// only the topic's verses (.verse-cells--hits-only) rather than clip them.
const BOOK_VIEW_CHAPTER_WEIGHT_EXPONENT = 0.7;
const VERSE_CELL_GAP = 1;
const VERSE_CELL_MIN = 2;
const VERSE_CELL_MAX = 16;
const sizeVerseCells = (grid) => {
  const boxes = Array.from(grid.querySelectorAll(".verse-cells"));
  if (!boxes.length) return;
  const bests = boxes.map((box) => {
    const count = Number(box.dataset.count) || 0;
    // clientWidth rounds: the box can be a fraction of a pixel narrower, and
    // a row that fits exactly on paper then wraps its last square.
    const w = box.clientWidth - 1;
    const h = box.clientHeight;
    for (let size = VERSE_CELL_MAX; size >= VERSE_CELL_MIN; size -= 1) {
      const cols = Math.floor((w + VERSE_CELL_GAP) / (size + VERSE_CELL_GAP));
      if (cols < 1) continue;
      if (Math.ceil(count / cols) * (size + VERSE_CELL_GAP) - VERSE_CELL_GAP <= h) return size;
    }
    return 0; // doesn't fit at any size
  });
  const fitting = bests.filter((size) => size > 0).sort((a, b) => a - b);
  const cap = fitting.length ? fitting[Math.floor(fitting.length / 2)] : VERSE_CELL_MIN;
  boxes.forEach((box, i) => {
    box.classList.toggle("verse-cells--hits-only", bests[i] === 0);
    box.style.setProperty("--cell", `${bests[i] === 0 ? 4 : Math.min(cap, bests[i])}px`);
  });
};

// One cell size for (nearly) the whole view, so a cell means the same thing
// from card to card: the largest size that all but the
// CHAPTER_CELL_OUTLIERS tightest cards can fit, and never below the
// preferred minimum. The tightest cards get their own smaller size instead
// of dragging the other 64 down - at HD, Psalms' 150 chapters alone would
// hold every card to 9px where everything else fits 14px.
const CHAPTER_CELL_OUTLIERS = 2;
const assignChapterCellSizes = (items) => {
  const index = getVerseIndex();
  if (!index) return;
  const top = window.matchMedia("(min-width: 2560px)").matches ? 44 : 34;
  const bests = [];
  items.forEach((item) => {
    if (item.isSeparator) return;
    const bookIndex = index.books[item.id];
    item.chapterCount = bookIndex ? bookIndex.chapterMax.length : 0;
    if (!item.chapterCount) return;
    // Tile padding (8px a side) + card border + the .pin-lines insets.
    // A card with a second label line (Date / Author order) gives up its
    // bottom strip to it.
    // The label sits in the card's bottom inset (2px up, 12px a line), so
    // it costs the cells 6px for one line and 18px for two.
    let labelStrip = item.subLabel ? 12 * item.subLabel.split("\n").length - 6 : 0;
    if (labelStrip) {
      // ...unless the card is too short to hold both: then the cells win and
      // the label is left to the title bar's tooltip.
      // Judged at a 4px square: on a short screen a label is worth more
      // than keeping this card's squares at the preferred size.
      const tight = 4;
      const cols = Math.floor((item.w - 40 + CHAPTER_CELL_GAP) / (tight + CHAPTER_CELL_GAP));
      const rows = cols > 0 ? Math.ceil(item.chapterCount / cols) : Infinity;
      const needed = rows * (tight + CHAPTER_CELL_GAP) - CHAPTER_CELL_GAP;
      if (needed > item.h - 28 - top - labelStrip) {
        // A two-line label ("Unknown" / "trad. Samuel") falls back to its
        // first line before giving up: Ruth's short card lost "Unknown"
        // altogether on smaller screens.
        const firstLine = item.subLabel.split("\n")[0];
        if (firstLine !== item.subLabel && needed <= item.h - 28 - top - 6) {
          item.subLabelShown = firstLine;
          labelStrip = 6;
        } else {
          labelStrip = 0;
          item.subLabelHidden = true;
        }
      }
    }
    if (labelStrip) item.cellAreaBottom = 10 + labelStrip;
    item.cellBest = getBestChapterCellSize(item.chapterCount, item.w - 40, item.h - 28 - top - labelStrip);
    bests.push(item.cellBest);
  });
  if (!bests.length) return;
  bests.sort((a, b) => a - b);
  const shared = Math.max(
    bests[Math.min(CHAPTER_CELL_OUTLIERS, bests.length - 1)],
    CHAPTER_CELL_PREFERRED_MIN
  );
  items.forEach((item) => {
    if (item.cellBest) item.cellSize = Math.min(shared, item.cellBest);
  });
};

// ---- Book authorship / date (from js/book-metadata.js) --------------------
// Years and a single grouping author are derived from the same free-text
// `date` / `author` strings the book-summary modal shows, so there is one
// place to edit. Negative years are BC.
const parseBookDateRange = (dateText) => {
  const numbers = (String(dateText || "").match(/\d+/g) || []).map(Number);
  if (!numbers.length) return null;
  const isBC = /BC/i.test(dateText);
  const years = numbers.map((n) => (isBC ? -n : n));
  return { start: Math.min(...years), end: Math.max(...years) };
};

const UNKNOWN_AUTHOR = "Unknown";
// Psalms' author string is a long list; everything else groups under the
// first name in its string ("Moses, Joshua (?)" -> Moses).
const BOOK_AUTHOR_KEY_OVERRIDES = { PSA: "David and others" };
const BOOK_NO_TRADITION_HINT = new Set(["HEB"]);

const bookInfoCache = {};
const getBookInfo = (bookId) => {
  if (bookInfoCache[bookId]) return bookInfoCache[bookId];
  const meta = (window.BOOK_METADATA || {})[bookId] || {};
  const range = parseBookDateRange(meta.date);
  const firstAuthor = String(meta.author || "").split(",")[0].replace(/\(.*?\)/g, "").trim();
  // A book written "Unknown (traditionally Samuel)" stays Unknown: it groups
  // with the other anonymous books in Author order and is not counted as a
  // named author in the spread line. The tradition is only a hint on its
  // card label: a second line, "trad. Samuel" (Danny's call, Nov 2026).
  const traditional = ((String(meta.author || "").match(/\(traditionally\s+([^)]+)\)/i) || [])[1] || "").trim();
  const namedAuthor = BOOK_AUTHOR_KEY_OVERRIDES[bookId] || firstAuthor || UNKNOWN_AUTHOR;
  // Hebrews is left plain "Unknown" on its card - no "trad. Paul" hint -
  // although its metadata text mentions the tradition (Danny, Nov 2026).
  const isTraditional = namedAuthor === UNKNOWN_AUTHOR && Boolean(traditional)
    && !BOOK_NO_TRADITION_HINT.has(bookId);
  const info = {
    authorKey: namedAuthor,
    authorLabel: isTraditional ? `${UNKNOWN_AUTHOR}\ntrad. ${traditional}` : namedAuthor,
    dateLabel: meta.date || "",
    start: range ? range.start : null,
    end: range ? range.end : null
  };
  bookInfoCache[bookId] = info;
  return info;
};

const formatBookYear = (year) => (year < 0 ? `${-year} BC` : `AD ${year}`);

// One line under the Overview header saying how widely the current topic is
// spread: books, named authors, Testaments and the span of years in which
// those books were written. The layout shows this; the line states it.
const getTopicSpreadText = (model) => {
  const bookIds = BOOK_ORDER.filter((id) => model.books[id]);
  if (!bookIds.length) return "";
  const parts = [`In ${bookIds.length} of ${BOOK_ORDER.length} books`];

  const authors = new Set();
  let start = null;
  let end = null;
  bookIds.forEach((id) => {
    const info = getBookInfo(id);
    if (info.authorKey !== UNKNOWN_AUTHOR) authors.add(info.authorKey);
    if (info.start !== null && (start === null || info.start < start)) start = info.start;
    if (info.end !== null && (end === null || info.end > end)) end = info.end;
  });
  if (authors.size === 1) parts.push(`author: ${[...authors][0]}`);
  else if (authors.size > 1) parts.push(`${authors.size} named authors`);

  const hasOT = bookIds.some((id) => !NT_BOOK_IDS.has(id));
  const hasNT = bookIds.some((id) => NT_BOOK_IDS.has(id));
  parts.push(hasOT && hasNT ? "both Testaments" : (hasOT ? "Old Testament only" : "New Testament only"));

  if (start !== null && end !== null) {
    // No year 0 between 1 BC and AD 1.
    const span = end - start - (start < 0 && end > 0 ? 1 : 0);
    let written = start === end
      ? `written c. ${formatBookYear(start)}`
      : `written c. ${formatBookYear(start)} to ${formatBookYear(end)}`;
    if (span >= 100) written += ` (about ${(Math.round(span / 10) * 10).toLocaleString()} years)`;
    parts.push(written);
  }
  return parts.join(" · ");
};

const updateTopicSpread = () => {
  const el = document.getElementById("topic-spread");
  if (!el) return;
  const topicObj = selectedTopic ? topicsData[selectedTopic] : null;
  const text = topicObj
    ? getTopicSpreadText(buildTopicModel(topicObj, (entry) => verseMatchesSubtopic(entry.subtopics)))
    : "";
  el.textContent = text;
  el.hidden = !text;
};

// ---- Book order (Overview regroup control) --------------------------------

// Sort key per book for each order mode; ties always fall back to canonical
// order. "author" keeps each author's books together and orders authors by
// their earliest book, with anonymous books last.
const getBookOrderSortKey = (mode, bookId, authorStarts) => {
  const info = getBookInfo(bookId);
  if (mode === "date") return info.start === null ? Infinity : info.start;
  if (mode === "author") {
    return info.authorKey === UNKNOWN_AUTHOR ? Infinity : authorStarts.get(info.authorKey);
  }
  return 0;
};

// ---- Compare two topics (Overview) -----------------------------------------
// The pinned comparison topic is held as a plain topic object, a snapshot
// of what was on screen when it was pinned (subtopic filter applied), so it
// survives topic and dataset changes. Session only: not stored, not in the
// URL (restoring it on boot would mean loading a second dataset file).
let compareTopic = null;

const snapshotCurrentTopicForCompare = () => {
  const topicObj = selectedTopic ? topicsData[selectedTopic] : null;
  if (!topicObj || !topicObj.references) return null;
  const references = {};
  Object.entries(topicObj.references).forEach(([bookId, entries]) => {
    const kept = (Array.isArray(entries) ? entries : [])
      .filter((entry) => verseMatchesSubtopic(entry.subtopics))
      .map((entry) => ({ subtopics: entry.subtopics, refs: entry.refs }));
    if (kept.length) references[bookId] = kept;
  });
  const subtopic = selectedSubtopic && subtopicFilterInfo.enabled ? `: ${selectedSubtopic}` : "";
  return {
    name: `${topicObj.name || selectedTopic}${subtopic}`,
    datasetLabel: (DATASET_CONFIG[activeDatasetMode] || {}).label || "",
    references,
    sourceKey: getCompareSourceKey()
  };
};

// Identifies what is on screen (dataset + topic + subtopic). Right after
// pinning, the current topic IS the pinned one; comparing a topic with
// itself would paint every square "both", so the comparison only starts
// once something else is chosen (isComparePending).
const getCompareSourceKey = () =>
  `${activeDatasetMode}::${selectedTopic || ""}::${selectedSubtopic && subtopicFilterInfo.enabled ? selectedSubtopic : ""}`;
const isComparePending = () => Boolean(compareTopic) && compareTopic.sourceKey === getCompareSourceKey();

// The chip under the Overview header doubles as the colour legend: current
// topic, pinned topic, and how often the two meet.
const updateCompareUI = () => {
  updateCompareNotes();
  const btn = document.getElementById("compare-btn");
  if (btn) {
    btn.disabled = !compareTopic && !selectedTopic;
    btn.setAttribute("aria-pressed", String(Boolean(compareTopic)));
    btn.title = compareTopic
      ? "Stop comparing"
      : "Compare: pin this topic, then choose another to see where both occur";
    btn.setAttribute("aria-label", btn.title);
  }
  const chip = document.getElementById("compare-chip");
  if (!chip) return;
  chip.hidden = !compareTopic;
  chip.textContent = "";
  if (!compareTopic) return;

  const addClearButton = () => {
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "compare-chip-clear";
    // A worded button, not a bare x: the pin outlives topic changes and
    // browser Back/Forward (those only change the current topic), so how to
    // leave compare mode has to be obvious wherever you end up.
    clear.textContent = "× Stop comparing";
    clear.title = "Turn compare mode off";
    clear.setAttribute("aria-label", "Stop comparing");
    clear.addEventListener("click", () => setCompareTopic(null));
    chip.appendChild(clear);
  };

  // Says compare mode is on, in words, before the legend or the prompt.
  const status = document.createElement("span");
  status.className = "compare-chip-status";
  status.textContent = "Compare is on";
  chip.appendChild(status);

  if (isComparePending()) {
    // Pinned, nothing to compare it with yet: say what to do next instead of
    // showing a legend for a comparison that hasn't started.
    const item = document.createElement("span");
    item.className = "compare-chip-item";
    const swatch = document.createElement("span");
    swatch.className = "compare-swatch compare-swatch--b";
    const label = document.createElement("span");
    label.className = "compare-chip-prompt";
    label.textContent = `${compareTopic.name} is pinned. Now choose another topic to compare it with.`;
    item.append(swatch, label);
    chip.appendChild(item);
    addClearButton();
    return;
  }

  const topicObj = selectedTopic ? topicsData[selectedTopic] : null;
  const modelA = buildTopicModel(topicObj, (entry) => verseMatchesSubtopic(entry.subtopics));
  const modelB = buildTopicModel(compareTopic);
  let sharedBooks = 0;
  let sharedChapters = 0;
  Object.keys(modelA.books).forEach((bookId) => {
    const other = modelB.books[bookId];
    if (!other) return;
    sharedBooks += 1;
    modelA.books[bookId].chapters.forEach((_, chapter) => {
      if (other.chapters.has(chapter)) sharedChapters += 1;
    });
  });

  const addItem = (swatchClass, text) => {
    const item = document.createElement("span");
    item.className = "compare-chip-item";
    const swatch = document.createElement("span");
    swatch.className = `compare-swatch ${swatchClass}`;
    const label = document.createElement("span");
    label.textContent = text;
    item.append(swatch, label);
    chip.appendChild(item);
  };
  addItem("compare-swatch--a", topicObj ? (topicObj.name || selectedTopic) : "Choose a topic");
  addItem("compare-swatch--b", compareTopic.name);
  const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;
  addItem("compare-swatch--ab", `Both: ${plural(sharedBooks, "book")}, ${plural(sharedChapters, "chapter")}`);

  addClearButton();
};

// The pinned topic's model while a comparison is actually running (a topic
// other than the pinned one is on screen), else null. Cached per pin: the
// Book and Chapter states ask for it once per chapter card / render.
const compareModelCache = { topic: null, model: null };
const getActiveCompareModel = () => {
  if (!compareTopic || isComparePending()) return null;
  if (compareModelCache.topic !== compareTopic) {
    compareModelCache.topic = compareTopic;
    compareModelCache.model = buildTopicModel(compareTopic);
  }
  return compareModelCache.model;
};

// The Book, Chapter and Verses headers each carry a second line saying what
// the comparison is doing in that state (the Overview has the fuller legend,
// #compare-chip). Book/Chapter: the colour key, with the pinned topic's
// dataset since it may differ from the current one. Verses: that the list
// shows the current topic only, because the pinned one is not listed there.
const updateCompareNotes = () => {
  const topicObj = selectedTopic ? topicsData[selectedTopic] : null;
  const currentName = topicObj ? (topicObj.name || selectedTopic) : "the current topic";
  const pinnedName = compareTopic
    ? (compareTopic.datasetLabel ? `${compareTopic.datasetLabel} • ${compareTopic.name}` : compareTopic.name)
    : "";
  [["book-compare-note", "squares"], ["read-compare-note", "verses"], ["verses-compare-note", "list"]].forEach(([id, kind]) => {
    const note = document.getElementById(id);
    if (!note) return;
    note.hidden = !compareTopic;
    note.textContent = "";
    if (!compareTopic) return;

    const add = (className, text, swatchClass = "") => {
      const item = document.createElement("span");
      item.className = className;
      if (swatchClass) {
        const swatch = document.createElement("span");
        swatch.className = `compare-swatch ${swatchClass}`;
        item.appendChild(swatch);
      }
      const label = document.createElement("span");
      label.textContent = text;
      item.appendChild(label);
      note.appendChild(item);
    };
    add("compare-chip-status", "Compare is on");
    if (isComparePending()) {
      add("compare-chip-item compare-note-text", `${compareTopic.name} is pinned. Choose another topic to compare it with.`, "compare-swatch--b");
    } else if (kind === "list") {
      // A three-way switch for what the list holds; each choice wears the
      // colour its rows get.
      add("compare-chip-item", "List shows:");
      [["current", currentName, "compare-swatch--a"], ["pinned", pinnedName, "compare-swatch--b"], ["both", "Both", "compare-swatch--ab"]]
        .forEach(([mode, text, swatchClass]) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "jump-button compare-show-btn";
          btn.setAttribute("aria-pressed", String(versesCompareShow === mode));
          const swatch = document.createElement("span");
          swatch.className = `compare-swatch ${swatchClass}`;
          const label = document.createElement("span");
          label.textContent = text;
          btn.append(swatch, label);
          btn.addEventListener("click", () => {
            if (versesCompareShow === mode) return;
            versesCompareShow = mode;
            renderVersesView(selectedTopic);
            updateCompareNotes();
            const listEl = document.getElementById("verses-list");
            if (listEl) listEl.scrollTop = 0;
          });
          note.appendChild(btn);
        });
    } else {
      add("compare-chip-item", currentName, "compare-swatch--a");
      add("compare-chip-item compare-note-text", `compared with ${pinnedName}`, "compare-swatch--b");
      add("compare-chip-item", "in both", "compare-swatch--ab");
    }
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "compare-chip-clear";
    clear.textContent = "× Stop comparing";
    clear.title = "Turn compare mode off";
    clear.addEventListener("click", () => setCompareTopic(null));
    note.appendChild(clear);
  });
};

const setCompareTopic = (topicObj) => {
  compareTopic = topicObj;
  updateCompareUI();
  // Bible, Book and Chapter states all draw the comparison.
  renderCurrentState();
};

const setStoredTopic = (topicName) => {
  try {
    if (topicName) {
      localStorage.setItem(STORED_TOPIC_KEY, topicName);
    } else {
      localStorage.removeItem(STORED_TOPIC_KEY);
    }
  } catch (error) {
    // Ignore storage failures; topic will not persist across refresh.
  }
};

const updateTopicActionState = () => {
  if (topicClearBtn) {
    topicClearBtn.hidden = !selectedTopic;
  }
  if (topicRandomBtn) {
    const hasEligibleTopics = allTopicNames.some((name) => !isProphecyAggregateTopic(name));
    topicRandomBtn.disabled = !hasEligibleTopics;
  }
  updateTopicNavButtonState();
  if (topicPrevBtn || topicNextBtn) {
    const eligible = allTopicNames.filter((name) => !isProphecyAggregateTopic(name));
    const currentIndex = selectedTopic ? eligible.indexOf(selectedTopic) : -1;
    if (topicPrevBtn) topicPrevBtn.disabled = currentIndex <= 0;
    if (topicNextBtn) topicNextBtn.disabled = currentIndex === -1 || currentIndex >= eligible.length - 1;
  }
  if (topicCopyVersesBtn) {
    topicCopyVersesBtn.disabled = !selectedTopic;
  }
  if (topicVerseListBtn) {
    topicVerseListBtn.disabled = !selectedTopic;
  }
};

// Approximates Back/Forward's disabled state from this page load's own
// push count - see the historySeqCounter/currentHistorySeq comment above.
const updateTopicNavButtonState = () => {
  if (topicBackBtn) topicBackBtn.disabled = currentHistorySeq <= 0;
  if (topicForwardBtn) topicForwardBtn.disabled = currentHistorySeq >= historySeqCounter;
};

const applyTopicSelection = (topicName, options = {}) => {
  const { commit = false, skipHistoryPush = false } = options;
  const resolved = resolveTopicKey(topicName);
  const normalizedInput = normalizeTopicKey(topicName);
  const isExactMatch = resolved && normalizeTopicKey(resolved) === normalizedInput;

  if (!normalizedInput) {
    selectedTopic = null;
  } else if (commit || isExactMatch) {
    selectedTopic = resolved && topicsData[resolved] ? resolved : null;
  }

  if (topicInput && commit) {
    topicInput.value = selectedTopic || "";
  }

  // Typing out a topic's exact name (without pressing Enter or picking a
  // suggestion) never calls this with commit:true - only the "input" event
  // does, uncommitted. isExactMatch is how that case still persists/syncs
  // immediately instead of waiting for blur.
  if (commit || isExactMatch) {
    setStoredTopic(selectedTopic);
  }

  syncSubtopicFilterInfo();

  // Update the header label BEFORE rendering, not after - otherwise the
  // treemap sizes itself against the header's old (possibly shorter)
  // height, then the label grows the header a moment later, which trips
  // the #treemap ResizeObserver into a visible second, shrinking re-render.
  updateCurrentTopicLabel();

  // Only re-render during typing in Overview (state 1) and Book (state 2)
  // For Verse view (state 3), wait for commit to avoid scroll jumping
  const currentState = getCurrentState();
  if (commit || currentState <= 2) {
    renderCurrentState();
  }

  // Sync after the render: in states 2-3 the render can swap selectedBookId
  // to a fallback, and the URL must reflect what actually got drawn. A real
  // commit pushes a new browser-history entry for this topic selection;
  // skipHistoryPush (history restore via Back/Forward/popstate, or a
  // deep-linked initial load) only replaces, since that's not a new action.
  if (commit || isExactMatch) {
    syncHistory({ push: !skipHistoryPush });
  }

  updateTopicActionState();
  renderSubtopicFilterControl();
};

// Total verse-reference count for a topic entry - used as the "popularity"
// measure for datasets with defaultSuggestionsBy: "popularity" (People/Places).
const getTopicReferenceCount = (topicEntry) => {
  if (!topicEntry || !topicEntry.references) return 0;
  let total = 0;
  for (const refs of Object.values(topicEntry.references)) {
    total += Array.isArray(refs) ? refs.length : 0;
  }
  return total;
};

const getTopicOptions = (filterValue) => {
  const maxOptions = DATASET_CONFIG[activeDatasetMode]?.maxOptions || MAX_TOPIC_OPTIONS;
  const normalized = normalizeTopicKey(filterValue);
  if (!normalized) {
    if (DATASET_CONFIG[activeDatasetMode]?.defaultSuggestionsBy === "popularity" && popularTopicNames.length) {
      return popularTopicNames.slice(0, DEFAULT_POPULAR_SUGGESTION_COUNT);
    }
    return allTopicNames.slice(0, maxOptions);
  }
  // An exact (case-insensitive) match always leads, regardless of where it
  // falls in the dataset's own key order - e.g. typing "god" in BSB Topics
  // should rank the topic "God" first, not wherever it happens to sit among
  // "God Forgives", "God Hates Liars", etc. in the source JSON, since Enter
  // with nothing arrowed to yet selects whatever is first in this list.
  const exactMatch = resolveTopicKey(filterValue);
  const startsWithMatches = [];
  const containsMatches = [];
  for (const name of allTopicNames) {
    if (name === exactMatch) continue;
    const candidate = normalizeTopicKey(name);
    if (candidate.startsWith(normalized)) {
      startsWithMatches.push(name);
    } else if (candidate.includes(normalized)) {
      containsMatches.push(name);
    }
    if (startsWithMatches.length >= maxOptions) break;
  }
  const leading = exactMatch ? [exactMatch] : [];
  if (leading.length + startsWithMatches.length >= maxOptions) {
    return leading.concat(startsWithMatches).slice(0, maxOptions);
  }
  const combined = leading.concat(startsWithMatches, containsMatches);
  if (combined.length > maxOptions) {
    return combined.slice(0, maxOptions);
  }
  return combined;
};

// Switches the active dataset. Normally (forceTopic omitted) it tries to
// carry the current search term over into the new dataset - an exact
// case-insensitive match first, then the same startsWith/contains matcher
// the suggestion dropdown uses, and only then that dataset's configured
// default topic. forceTopic (used when restoring an exact prior
// dataset+topic pair from a URL - see applyUrlTopicState) skips all of
// that and just uses the given topic if it still exists.
const switchDataset = async (nextMode, { forceTopic, skipHistoryPush = false } = {}) => {
  if (!DATASET_CONFIG[nextMode]) return;

  activeDatasetMode = nextMode;
  setStoredDatasetMode(nextMode);
  updateDatasetUI();

  const carrySearchTerm = (topicInput && topicInput.value) || selectedTopic;
  await loadTopics();

  let nextTopic;
  if (forceTopic !== undefined) {
    nextTopic = forceTopic && topicsData[forceTopic] ? forceTopic : getDatasetDefaultTopic(nextMode);
  } else {
    const exactMatch = resolveTopicKey(carrySearchTerm);
    if (exactMatch && topicsData[exactMatch] && !isProphecyAggregateTopic(exactMatch)) {
      nextTopic = exactMatch;
    } else {
      // Only fuzzy-match a real term - getTopicOptions("") returns the
      // blank-query default list, whose first entry would otherwise win
      // over the dataset's own defaultTopic whenever the field was empty.
      const fuzzyMatches = carrySearchTerm
        ? getTopicOptions(carrySearchTerm).filter((name) => !isProphecyAggregateTopic(name))
        : [];
      nextTopic = fuzzyMatches[0] || getDatasetDefaultTopic(nextMode);
    }
  }
  selectedTopic = nextTopic;

  if (topicInput) {
    topicInput.value = selectedTopic || "";
    // Prophecy (and any other blank-default dataset) lands here with an
    // empty field - focus it so the suggestion dropdown is already open for
    // the user's next interaction.
    if (!selectedTopic) {
      topicInput.focus();
    }
  }
  setStoredTopic(selectedTopic);
  syncSubtopicFilterInfo();
  // Label before render - see the comment in applyTopicSelection.
  updateCurrentTopicLabel();
  renderCurrentState();
  syncHistory({ push: !skipHistoryPush });

  updateTopicActionState();
  renderSubtopicFilterControl();
  closeMobileMenu();
};

// Custom suggestion dropdown, replacing the native <input list> + <datalist>
// combo. Native datalist autocomplete is unreliable on mobile - iOS Safari
// doesn't render its popup at all, and Android Chrome doesn't reliably
// re-filter it as the underlying <option> list is mutated on each keystroke.
// This renders/filters/positions the list ourselves so behavior is identical
// on desktop and mobile.
let topicSuggestionNames = [];
let topicSuggestionActiveIndex = -1;

const getTopicSuggestionsList = () => document.getElementById("topic-suggestions");

const hideTopicSuggestions = () => {
  const list = getTopicSuggestionsList();
  if (list) {
    list.hidden = true;
    list.innerHTML = "";
  }
  topicSuggestionNames = [];
  topicSuggestionActiveIndex = -1;
  // The hovered item is removed without ever getting a mouseleave, so its
  // truncated-name tooltip (attachTruncatedItemTooltip) would be left behind.
  hideTooltip();
  if (topicInput) topicInput.setAttribute("aria-expanded", "false");
  if (topicSuggestionsToggleBtn) topicSuggestionsToggleBtn.setAttribute("aria-expanded", "false");
};

const highlightTopicSuggestion = (index) => {
  const list = getTopicSuggestionsList();
  if (!list) return;
  const items = list.querySelectorAll(".topic-suggestion-item");
  items.forEach((item, i) => {
    item.classList.toggle("active", i === index);
    item.setAttribute("aria-selected", i === index ? "true" : "false");
  });
  if (index >= 0 && items[index]) {
    items[index].scrollIntoView({ block: "nearest" });
  }
  topicSuggestionActiveIndex = index;
};

const selectTopicSuggestion = (topicName) => {
  applyTopicSelection(topicName, { commit: true });
  hideTopicSuggestions();
  closeMobileMenu();
};

const renderTopicSuggestions = (filterValue) => {
  if (!topicInput) return;
  let list = getTopicSuggestionsList();
  if (!list) {
    list = document.createElement("ul");
    list.id = "topic-suggestions";
    list.className = "topic-suggestions";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    // mousedown (not click) with preventDefault, so the browser's default
    // "clicking outside a focused text input blurs it" action never runs -
    // the input stays focused straight through the selection. Reacting on
    // click instead raced the "input" event's own DOM rebuild of this list
    // and the blur/change that firing outside-click-closes-menu logic could
    // trigger, occasionally clearing the field instead of selecting.
    list.addEventListener("mousedown", (e) => {
      const item = e.target.closest(".topic-suggestion-item");
      if (!item) return;
      e.preventDefault();
      selectTopicSuggestion(item.textContent);
    });
    topicInput.parentElement.appendChild(list);
    topicInput.setAttribute("role", "combobox");
    topicInput.setAttribute("aria-autocomplete", "list");
    topicInput.setAttribute("aria-controls", "topic-suggestions");
    topicInput.setAttribute("aria-expanded", "false");
  }

  topicSuggestionNames = getTopicOptions(filterValue);
  topicSuggestionActiveIndex = -1;
  list.innerHTML = "";

  if (topicSuggestionNames.length === 0) {
    list.hidden = true;
    topicInput.setAttribute("aria-expanded", "false");
    return;
  }

  const fragment = document.createDocumentFragment();
  // Blank query only - once the user is typing, the list is their own
  // filtered result and the "this is a sample" caption no longer applies.
  const caption = normalizeTopicKey(filterValue) ? null : getTopicSuggestionsCaption(topicSuggestionNames.length);
  if (caption) {
    const captionItem = document.createElement("li");
    captionItem.className = "topic-suggestions-caption";
    captionItem.setAttribute("role", "presentation");
    captionItem.textContent = caption;
    fragment.appendChild(captionItem);
  }
  topicSuggestionNames.forEach((topic, index) => {
    const item = document.createElement("li");
    item.className = "topic-suggestion-item";
    item.id = `topic-suggestion-${index}`;
    item.textContent = String(topic);
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    attachTruncatedItemTooltip(item);
    fragment.appendChild(item);
  });
  list.appendChild(fragment);
  list.hidden = false;
  topicInput.setAttribute("aria-expanded", "true");
  if (topicSuggestionsToggleBtn) topicSuggestionsToggleBtn.setAttribute("aria-expanded", "true");
};

const stateNames = {
  1: "Bible",
  2: "Book",
  3: "Chapter",
  4: "Verses"
};

if (stateSlider) {
  stateSlider.addEventListener("input", () => {
    const value = Number(stateSlider.value) || 1;
    setState(value);
  });
  // "change" (release), not "input", so the mobile menu doesn't vanish mid-drag
  stateSlider.addEventListener("change", closeMobileMenu);
  updateStateUI(Number(stateSlider.value) || 1);
}

stateCaptions.forEach(caption => {
  caption.addEventListener("click", () => {
    const targetState = Number(caption.dataset.state);
    if (targetState) {
      setState(targetState);
      closeMobileMenu();
    }
  });
});

document.querySelectorAll(".mini-state-switcher button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetState = Number(btn.dataset.state);
    if (targetState) {
      setState(targetState);
      closeMobileMenu();
    }
  });
});

const compareBtn = document.getElementById("compare-btn");
if (compareBtn) {
  compareBtn.addEventListener("click", () => {
    const pinning = !compareTopic;
    setCompareTopic(pinning ? snapshotCurrentTopicForCompare() : null);
    // Straight to the next step: the search field, ready for the second topic.
    if (pinning && compareTopic && topicInput) topicInput.focus();
  });
}

document.querySelectorAll("#overview-view [data-overview-view]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setOverviewView(btn.dataset.overviewView);
  });
});

const versesCtaBtn = document.getElementById("verses-cta-btn");
if (versesCtaBtn) {
  versesCtaBtn.addEventListener("click", () => setState(4));
}

document.querySelectorAll("#book-order [data-book-order]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = BOOK_ORDER_MODES.includes(btn.dataset.bookOrder) ? btn.dataset.bookOrder : "canon";
    if (mode === bookOrderMode) return;
    bookOrderMode = mode;
    writeStoredFlag(STORED_BOOK_ORDER_KEY, mode);
    renderTreemap(booksData, selectedTopic);
  });
});

document.querySelectorAll("#verses-sort [data-verses-sort]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.dataset.versesSort === "bible" ? "bible" : "subtopic";
    if (mode === versesSortMode) return;
    versesSortMode = mode;
    writeStoredFlag(STORED_VERSES_SORT_KEY, mode);
    renderVersesView(selectedTopic);
    const listEl = document.getElementById("verses-list");
    if (listEl) listEl.scrollTop = 0;
  });
});

const goToBookView = (bookId) => {
  if (!bookId) return;
  console.log('[goToBookView] Setting selectedBookId to:', bookId);
  selectedBookId = bookId;
  selectedReadReference = null;
  preserveSelectedBookForNextRender = true;
  isRenderingStateTransition = true;
  console.log('[goToBookView] preserveSelectedBookForNextRender set to true');
  setState(2);
};

const fallbackBooks = [
  { id: "GEN", name: "Genesis", verseCount: 1533 },
  { id: "EXO", name: "Exodus", verseCount: 1213 },
  { id: "LEV", name: "Leviticus", verseCount: 859 },
  { id: "NUM", name: "Numbers", verseCount: 1288 },
  { id: "DEU", name: "Deuteronomy", verseCount: 959 },
  { id: "JOS", name: "Joshua", verseCount: 658 },
  { id: "JDG", name: "Judges", verseCount: 618 },
  { id: "RUT", name: "Ruth", verseCount: 85 },
  { id: "PSA", name: "Psalms", verseCount: 2461 },
  { id: "ISA", name: "Isaiah", verseCount: 1292 }
];

const BOOK_ORDER = [
  "GEN",
  "EXO",
  "LEV",
  "NUM",
  "DEU",
  "JOS",
  "JDG",
  "RUT",
  "1SA",
  "2SA",
  "1KI",
  "2KI",
  "1CH",
  "2CH",
  "EZR",
  "NEH",
  "EST",
  "JOB",
  "PSA",
  "PRO",
  "ECC",
  "SNG",
  "ISA",
  "JER",
  "LAM",
  "EZK",
  "DAN",
  "HOS",
  "JOL",
  "AMO",
  "OBA",
  "JON",
  "MIC",
  "NAM",
  "HAB",
  "ZEP",
  "HAG",
  "ZEC",
  "MAL",
  "MAT",
  "MRK",
  "LUK",
  "JHN",
  "ACT",
  "ROM",
  "1CO",
  "2CO",
  "GAL",
  "EPH",
  "PHP",
  "COL",
  "1TH",
  "2TH",
  "1TI",
  "2TI",
  "TIT",
  "PHM",
  "HEB",
  "JAS",
  "1PE",
  "2PE",
  "1JN",
  "2JN",
  "3JN",
  "JUD",
  "REV"
];

const BOOK_NAMES = {
  GEN: "Genesis",
  EXO: "Exodus",
  LEV: "Leviticus",
  NUM: "Numbers",
  DEU: "Deuteronomy",
  JOS: "Joshua",
  JDG: "Judges",
  RUT: "Ruth",
  "1SA": "1 Samuel",
  "2SA": "2 Samuel",
  "1KI": "1 Kings",
  "2KI": "2 Kings",
  "1CH": "1 Chronicles",
  "2CH": "2 Chronicles",
  EZR: "Ezra",
  NEH: "Nehemiah",
  EST: "Esther",
  JOB: "Job",
  PSA: "Psalms",
  PRO: "Proverbs",
  ECC: "Ecclesiastes",
  SNG: "Song of Songs",
  ISA: "Isaiah",
  JER: "Jeremiah",
  LAM: "Lamentations",
  EZK: "Ezekiel",
  DAN: "Daniel",
  HOS: "Hosea",
  JOL: "Joel",
  AMO: "Amos",
  OBA: "Obadiah",
  JON: "Jonah",
  MIC: "Micah",
  NAM: "Nahum",
  HAB: "Habakkuk",
  ZEP: "Zephaniah",
  HAG: "Haggai",
  ZEC: "Zechariah",
  MAL: "Malachi",
  MAT: "Matthew",
  MRK: "Mark",
  LUK: "Luke",
  JHN: "John",
  ACT: "Acts",
  ROM: "Romans",
  "1CO": "1 Corinthians",
  "2CO": "2 Corinthians",
  GAL: "Galatians",
  EPH: "Ephesians",
  PHP: "Philippians",
  COL: "Colossians",
  "1TH": "1 Thessalonians",
  "2TH": "2 Thessalonians",
  "1TI": "1 Timothy",
  "2TI": "2 Timothy",
  TIT: "Titus",
  PHM: "Philemon",
  HEB: "Hebrews",
  JAS: "James",
  "1PE": "1 Peter",
  "2PE": "2 Peter",
  "1JN": "1 John",
  "2JN": "2 John",
  "3JN": "3 John",
  JUD: "Jude",
  REV: "Revelation"
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const BOOK_GENRES = {
  // Law (Torah/Pentateuch)
  GEN: "law",
  EXO: "law",
  LEV: "law",
  NUM: "law",
  DEU: "law",
  // History
  JOS: "history",
  JDG: "history",
  RUT: "history",
  "1SA": "history",
  "2SA": "history",
  "1KI": "history",
  "2KI": "history",
  "1CH": "history",
  "2CH": "history",
  EZR: "history",
  NEH: "history",
  EST: "history",
  // Poetry & Wisdom
  JOB: "poetry",
  PSA: "poetry",
  PRO: "poetry",
  ECC: "poetry",
  SNG: "poetry",
  // Prophecy
  ISA: "prophecy",
  JER: "prophecy",
  LAM: "prophecy",
  EZK: "prophecy",
  DAN: "prophecy",
  HOS: "prophecy",
  JOL: "prophecy",
  AMO: "prophecy",
  OBA: "prophecy",
  JON: "prophecy",
  MIC: "prophecy",
  NAM: "prophecy",
  HAB: "prophecy",
  ZEP: "prophecy",
  HAG: "prophecy",
  ZEC: "prophecy",
  MAL: "prophecy",
  // Gospels
  MAT: "gospel",
  MRK: "gospel",
  LUK: "gospel",
  JHN: "gospel",
  // Epistles
  ACT: "epistle",
  ROM: "epistle",
  "1CO": "epistle",
  "2CO": "epistle",
  GAL: "epistle",
  EPH: "epistle",
  PHP: "epistle",
  COL: "epistle",
  "1TH": "epistle",
  "2TH": "epistle",
  "1TI": "epistle",
  "2TI": "epistle",
  TIT: "epistle",
  PHM: "epistle",
  HEB: "epistle",
  JAS: "epistle",
  "1PE": "epistle",
  "2PE": "epistle",
  "1JN": "epistle",
  "2JN": "epistle",
  "3JN": "epistle",
  JUD: "epistle",
  // Apocalyptic
  REV: "apocalyptic"
};

const GENRE_LABELS = {
  law: "Law",
  history: "History",
  poetry: "Poetry & Wisdom",
  prophecy: "Prophecy",
  gospel: "Gospels",
  epistle: "Epistles",
  apocalyptic: "Apocalyptic"
};

const buildItems = (books) => {
  const orderIndex = new Map(BOOK_ORDER.map((id, index) => [id, index]));
  const items = books
    .map((book, index) => ({
      ...book,
      value: Math.max(1, Number(characterCounts[book.id]) || Number(book.verseCount) || 1),
      displayName: BOOK_NAMES[book.id] || book.id,
      order: orderIndex.has(book.id) ? orderIndex.get(book.id) : BOOK_ORDER.length + index,
      isSeparator: false,
      genre: BOOK_GENRES[book.id] || "history"
    }))
    .sort((a, b) => a.order - b.order);

  const mode = bookOrderMode;
  if (mode !== "canon") {
    const authorStarts = new Map();
    items.forEach((item) => {
      const info = getBookInfo(item.id);
      const start = info.start === null ? Infinity : info.start;
      if (!authorStarts.has(info.authorKey) || start < authorStarts.get(info.authorKey)) {
        authorStarts.set(info.authorKey, start);
      }
    });
    items.forEach((item) => {
      const info = getBookInfo(item.id);
      item.sortKey = getBookOrderSortKey(mode, item.id, authorStarts);
      item.authorKey = info.authorKey;
      // Second line on the card, so the new order explains itself.
      item.subLabel = mode === "date" ? info.dateLabel : (mode === "author" ? info.authorLabel : "");
    });
    items.sort((a, b) => {
      if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
      if (mode === "author" && a.authorKey !== b.authorKey) return a.authorKey < b.authorKey ? -1 : 1;
      return a.order - b.order;
    });
  }

  // The "~0 AD" marker only means something where the books run in time
  // order: after Malachi canonically, before the first AD book by date.
  let separatorIndex = -1;
  if (mode === "canon") {
    separatorIndex = items.findIndex((item) => item.id === "MAL") + 1 || -1;
  } else if (mode === "date") {
    separatorIndex = items.findIndex((item) => item.sortKey > 0);
  }
  if (separatorIndex > 0) {
    items.splice(separatorIndex, 0, {
      id: "SEPARATOR",
      displayName: "~0 AD",
      value: 100,
      isSeparator: true,
      order: items[separatorIndex - 1].order + 0.5
    });
  }

  return items;
};

const normalizeAreas = (items, width, height) => {
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
  const area = width * height;
  items.forEach((item) => {
    item.area = (item.value / total) * area;
  });
};

const worst = (row, side) => {
  if (!row.length) return Number.POSITIVE_INFINITY;
  const sum = row.reduce((acc, item) => acc + item.area, 0);
  const max = Math.max(...row.map((item) => item.area));
  const min = Math.min(...row.map((item) => item.area));
  const sideSquared = side * side;
  return Math.max((sideSquared * max) / (sum * sum), (sum * sum) / (sideSquared * min));
};

const layoutRow = (row, rect) => {
  const rowArea = row.reduce((sum, item) => sum + item.area, 0);
  if (rect.w >= rect.h) {
    const rowHeight = rowArea / rect.w;
    let offsetX = rect.x;
    row.forEach((item) => {
      const itemWidth = item.area / rowHeight;
      item.x = offsetX;
      item.y = rect.y;
      item.w = itemWidth;
      item.h = rowHeight;
      offsetX += itemWidth;
    });
    rect.y += rowHeight;
    rect.h -= rowHeight;
  } else {
    const rowWidth = rowArea / rect.h;
    let offsetY = rect.y;
    row.forEach((item) => {
      const itemHeight = item.area / rowWidth;
      item.x = rect.x;
      item.y = offsetY;
      item.w = rowWidth;
      item.h = itemHeight;
      offsetY += itemHeight;
    });
    rect.x += rowWidth;
    rect.w -= rowWidth;
  }
};

const squarify = (items, width, height) => {
  const rect = { x: 0, y: 0, w: width, h: height };
  const remaining = items.slice();
  let row = [];

  while (remaining.length) {
    const item = remaining[0];
    const side = Math.min(rect.w, rect.h);

    if (row.length === 0 || worst(row, side) >= worst(row.concat(item), side)) {
      row.push(item);
      remaining.shift();
    } else {
      layoutRow(row, rect);
      row = [];
    }
  }

  if (row.length) {
    layoutRow(row, rect);
  }

  return items;
};

const enforceAspectRatios = (items, width, height) => {
  const cols = 14;
  const colWidth = width / cols;
  // Scales down at small heights so the packing algorithm distributes books
  // evenly rather than overloading the last column with dozens of 3px items.
  const minHeight = height >= 700 ? 110 : Math.max(40, Math.floor(height / 7));

  // Cap how much a column's fillFactor can stretch its items. Without this,
  // a column dominated by floor-clamped tiny books (e.g. 2/3 John, Jude next
  // to Revelation) gets a much larger fillFactor than every other column,
  // inflating its one "real" book (Revelation) past the size of books with
  // far more characters. Columns whose natural fillFactor is below this cap
  // are unaffected; capped columns leave a small gap at the bottom instead.
  const MAX_COLUMN_FILL_FACTOR = 1.3;

  // Sub-linear weight: compresses the ~138x character-count range (Jeremiah
  // vs. 2 John) down to ~4.4x, so short books differentiate above minHeight
  // instead of nearly all of them clamping to the same floor value.
  items.forEach((item) => {
    item.sizeWeight = Math.pow(item.value, 0.3);
  });

  // Greedily pack items, in canonical order, into columns top-to-bottom then
  // left-to-right: keep adding to the current column until the next item
  // would overflow `height`, then start a new column. This lets a book with
  // spare room below it (e.g. 2 Samuel) absorb the next book (1 Kings)
  // instead of being forced into fixed-size groups of items per column.
  const packColumns = (unitHeight) => {
    const columns = Array.from({ length: cols }, () => []);
    let col = 0;
    let colHeight = 0;
    items.forEach((item) => {
      const itemHeight = Math.max(minHeight, item.sizeWeight * unitHeight);
      if (colHeight > 0 && colHeight + itemHeight > height && col < cols - 1) {
        col += 1;
        colHeight = 0;
      }
      columns[col].push(item);
      colHeight += itemHeight;
    });
    return columns;
  };

  // Binary-search for the smallest unitHeight that spreads items across all
  // 14 columns (too small leaves trailing columns empty; too large overflows
  // the last column - handled below by scaleFactor).
  const minWeight = Math.min(...items.map((item) => item.sizeWeight));
  let lo = 0;
  let hi = height / minWeight;
  for (let i = 0; i < 25; i += 1) {
    const mid = (lo + hi) / 2;
    const usedCols = packColumns(mid).filter((col) => col.length > 0).length;
    if (usedCols >= cols) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const columnItems = packColumns(hi);

  // Squeeze to fit if the densest resulting column still overflows `height`.
  let maxColumnHeight = 0;
  columnItems.forEach((column) => {
    if (!column.length) return;
    const totalHeight = column.reduce(
      (sum, item) => sum + Math.max(minHeight, item.sizeWeight * hi),
      0
    );
    maxColumnHeight = Math.max(maxColumnHeight, totalHeight);
  });
  const scaleFactor = maxColumnHeight > height ? height / maxColumnHeight : 1;

  // Apply final heights, stacking from the top of each column. Columns that
  // fall short of `height` (e.g. the last column often ends up sparser than
  // the rest after the binary search) are stretched uniformly to fill it,
  // so no column leaves empty space below its last card.
  columnItems.forEach((column, colIndex) => {
    if (!column.length) return;
    const x = colIndex * colWidth;

    const baseHeights = column.map(
      (item) => Math.max(minHeight, item.sizeWeight * hi) * scaleFactor
    );
    const columnSum = baseHeights.reduce((sum, h) => sum + h, 0);
    const fillFactor = columnSum < height
      ? Math.min(height / columnSum, MAX_COLUMN_FILL_FACTOR)
      : 1;

    let y = 0;
    column.forEach((item, i) => {
      const itemHeight = baseHeights[i] * fillFactor;
      item.w = colWidth;
      item.h = itemHeight;
      item.x = x;
      item.y = y;
      item.colIndex = colIndex;
      y += itemHeight;
    });
  });
};

// Mobile Overview packing: fixed column count from width, canonical order
// reading like text (Genesis top-left, left-to-right then down); total height
// is an OUTPUT the page scrolls through, unlike the desktop fixed-height pack.
// Returns the treemap pixel height.
// Below this window width the one-screen Overview (14 columns) is too
// crowded to be useful, so the book cards switch to the roomy packing the
// phone layout uses and the panel scrolls instead (Danny, Nov 2026). Only
// the cards change: the header and the rest of the desktop layout stay as
// they are down to the real mobile breakpoint (MOBILE_LAYOUT_QUERY).
const COMPACT_OVERVIEW_MAX_WIDTH = 1160;
const isCompactOverview = () => !isMobileLayout() && window.innerWidth < COMPACT_OVERVIEW_MAX_WIDTH;

const packTreemapMobile = (items, width, maxCols = 4) => {
  const cols = Math.max(2, Math.min(maxCols, Math.floor(width / 170)));
  const MIN_TILE_HEIGHT = 110; // title offset + 8 pin bands stay legible
  const TARGET_AVG_HEIGHT = 128;

  items.forEach((item) => {
    item.sizeWeight = Math.pow(item.value, 0.3);
  });
  const totalWeight = items.reduce((sum, item) => sum + item.sizeWeight, 0);
  const unit = (TARGET_AVG_HEIGHT * items.length) / totalWeight;

  // Each row's height = tallest tile in it, so rows stay aligned; the
  // final partial row stretches its tiles to fill the full width.
  let y = 0;
  for (let start = 0; start < items.length; start += cols) {
    const row = items.slice(start, start + cols);
    const tileWidth = width / row.length;
    const rowHeight = Math.max(
      ...row.map((item) => Math.max(MIN_TILE_HEIGHT, item.sizeWeight * unit))
    );
    row.forEach((item, i) => {
      item.x = i * tileWidth;
      item.y = y;
      item.w = tileWidth;
      item.h = rowHeight;
      item.colIndex = i;
    });
    y += rowHeight;
  }
  return Math.ceil(y);
};

// ---- Prophecy arcs (second Overview layout, Prophecy dataset only) --------
// The whole Bible as one strip, every verse at its true position (see
// getVerseIndex), with an arc from each Old Testament prophecy verse to each
// New Testament verse that fulfils it. Built from the 351 real prophecy
// topics, never the "[All] ..." aggregates: those keep only a prophecy's
// name, and 14 names are used by more than one prophecy.
const SVG_NS = "http://www.w3.org/2000/svg";
const ARC_MAX_PAIRS_PER_PROPHECY = 80;
// "books" | "arcs"; in the URL as view=arcs. Read here for a deep-link boot;
// popstate restores go through applyUrlNavState.
let overviewViewMode = new URLSearchParams(window.location.search).get("view") === "arcs" ? "arcs" : "books";

const isArcsCapableDataset = () => activeDatasetMode === "prophecy";
const isArcsView = () => overviewViewMode === "arcs" && isArcsCapableDataset();

// The one way in and out of the arcs layout: the header switch, the
// "Back to book cards" button drawn over the arcs, and Escape all call this.
const setOverviewView = (mode) => {
  const next = mode === "arcs" ? "arcs" : "books";
  if (next === overviewViewMode) return;
  overviewViewMode = next;
  renderTreemap(booksData, selectedTopic);
  syncHistory({ push: true });
};

const svgEl = (name, attrs = {}) => {
  const el = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, String(value)));
  return el;
};

const renderProphecyArcs = (topic) => {
  const index = getVerseIndex();
  if (!treemapEl || !index) return;
  treemapEl.classList.add("treemap--arcs");
  treemapEl.classList.remove("treemap--scroll");
  treemapEl.style.height = isMobileLayout() ? "440px" : "";
  const rect = treemapEl.getBoundingClientRect();
  const W = Math.max(rect.width, 320);
  const H = Math.max(rect.height, 260);
  const padX = 14;
  const stripH = 18;
  const baseY = H - 30 - stripH;
  const arcMaxH = baseY - 34;
  const span = W - padX * 2;
  const xOf = (ordinal) => padX + (ordinal / index.total) * span;
  const round = (n) => Math.round(n * 10) / 10;

  treemapEl.innerHTML = "";
  const svg = svgEl("svg", {
    class: "prophecy-arcs",
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": "Arcs from Old Testament prophecies to their New Testament fulfilments"
  });

  // Amber on the Old Testament side, cyan on the New (same hues as the cells).
  const defs = svgEl("defs");
  const gradient = svgEl("linearGradient", {
    id: "arc-gradient", gradientUnits: "userSpaceOnUse", x1: padX, y1: 0, x2: W - padX, y2: 0
  });
  [[0, "#ffbc5a"], [0.55, "#ffbc5a"], [0.85, "#50ebff"], [1, "#50ebff"]].forEach(([offset, color]) => {
    gradient.appendChild(svgEl("stop", { offset, "stop-color": color }));
  });
  defs.appendChild(gradient);
  svg.appendChild(defs);

  const selectedReal = topic && !isProphecyAggregateTopic(topic) && topicsData[topic] ? topic : null;
  svg.classList.toggle("has-active", Boolean(selectedReal));

  const arcLayer = svgEl("g", { class: "prophecy-arc-layer" });
  let activeGroup = null;
  let activeEnds = null;
  let arcTotal = 0;
  Object.keys(topicsData).forEach((key) => {
    if (isProphecyAggregateTopic(key)) return;
    const model = buildTopicModel(topicsData[key]);
    const ot = [];
    const nt = [];
    Object.entries(model.books).forEach(([bookId, bookHits]) => {
      (NT_BOOK_IDS.has(bookId) ? nt : ot).push(...bookHits.verses);
    });
    if (!ot.length || !nt.length) return;

    // Every prophecy verse to every fulfilment verse; a few prophecies have
    // dozens of each, so thin those out evenly rather than draw hundreds.
    const stride = Math.ceil((ot.length * nt.length) / ARC_MAX_PAIRS_PER_PROPHECY);
    let d = "";
    let pairIndex = 0;
    let drawn = 0;
    ot.forEach((from) => {
      nt.forEach((to) => {
        pairIndex += 1;
        if ((pairIndex - 1) % stride !== 0) return;
        const x1 = xOf(from.ordinal);
        const x2 = xOf(to.ordinal);
        const rx = (x2 - x1) / 2;
        const ry = rx * (arcMaxH / (span / 2));
        d += `M${round(x1)} ${baseY}A${round(rx)} ${round(ry)} 0 0 1 ${round(x2)} ${baseY}`;
        drawn += 1;
      });
    });
    arcTotal += drawn;

    const group = svgEl("g", { class: "prophecy-arc" });
    group.dataset.topic = key;
    group.dataset.arcs = String(drawn);
    group.appendChild(svgEl("path", { class: "arc-line", d }));
    group.appendChild(svgEl("path", { class: "arc-hit", d }));

    let tooltipText = null;
    group.addEventListener("mouseenter", (e) => {
      if (!tooltipText) {
        const list = (hits) => hits.slice(0, 6).map((hit) => hit.ref).join("; ")
          + (hits.length > 6 ? `; +${hits.length - 6} more` : "");
        tooltipText = `${key}\nProphecy: ${list(ot)}\nFulfilment: ${list(nt)}\nClick to select this prophecy.`;
      }
      showPlainTooltip(e, tooltipText);
    });
    group.addEventListener("mousemove", updateTooltipPosition);
    group.addEventListener("mouseleave", hideTooltip);
    group.addEventListener("click", () => {
      hideTooltip();
      applyTopicSelection(key, { commit: true });
    });

    if (key === selectedReal) {
      group.classList.add("is-active");
      activeGroup = group;
      activeEnds = { ot, nt };
    } else {
      arcLayer.appendChild(group);
    }
  });
  // Drawn last, so the selected prophecy sits on top of the rest.
  if (activeGroup) arcLayer.appendChild(activeGroup);
  svg.dataset.arcTotal = String(arcTotal);
  svg.appendChild(arcLayer);

  // The strip: one segment per book, at its true share of the Bible's verses.
  const strip = svgEl("g", { class: "arc-strip" });
  BOOK_ORDER.forEach((bookId, i) => {
    const bookIndex = index.books[bookId];
    if (!bookIndex || !bookIndex.total) return;
    const x = xOf(bookIndex.start);
    const width = (bookIndex.total / index.total) * span;
    const name = BOOK_NAMES[bookId] || bookId;
    const segment = svgEl("rect", {
      class: `arc-book ${NT_BOOK_IDS.has(bookId) ? "arc-book--nt" : "arc-book--ot"}${i % 2 ? " arc-book--alt" : ""}`,
      x: round(x), y: baseY, width: round(Math.max(width - 0.5, 0.5)), height: stripH
    });
    const title = svgEl("title");
    title.textContent = `${name}. Click to open Book view`;
    segment.appendChild(title);
    segment.addEventListener("click", () => goToBookView(bookId));
    strip.appendChild(segment);

    const label = name.length * 6.2 <= width ? name : (width >= 24 ? bookId : "");
    if (label) {
      const text = svgEl("text", { class: "arc-book-label", x: round(x + width / 2), y: baseY + stripH + 14 });
      text.textContent = label;
      strip.appendChild(text);
    }
  });
  svg.appendChild(strip);

  const otLabel = svgEl("text", { class: "arc-side-label arc-side-label--ot", x: padX, y: 18 });
  otLabel.textContent = W < 640 ? "Old Testament" : "Old Testament prophecy";
  const ntLabel = svgEl("text", { class: "arc-side-label arc-side-label--nt", x: W - padX, y: 18, "text-anchor": "end" });
  ntLabel.textContent = W < 640 ? "New Testament" : "New Testament fulfilment";
  svg.append(otLabel, ntLabel);

  // The selected prophecy spelled out: a dot on the strip at each of its
  // verses and a caption naming them, so it reads as "this one" and not
  // just as a brighter line among 1,500.
  if (activeEnds) {
    const dots = svgEl("g", { class: "arc-ends" });
    [...activeEnds.ot.map((hit) => [hit, "ot"]), ...activeEnds.nt.map((hit) => [hit, "nt"])].forEach(([hit, side]) => {
      const dot = svgEl("circle", {
        class: `arc-end arc-end--${side}`, cx: round(xOf(hit.ordinal)), cy: baseY, r: 4.5
      });
      const dotTitle = svgEl("title");
      dotTitle.textContent = hit.ref;
      dot.appendChild(dotTitle);
      dots.appendChild(dot);
    });
    svg.appendChild(dots);

    const list = (hits, max) => hits.slice(0, max).map((hit) => hit.ref).join("; ")
      + (hits.length > max ? `; +${hits.length - max} more` : "");
    const max = W < 640 ? 1 : 4;
    const caption = svgEl("text", { class: "arc-caption", x: round(W / 2), y: W < 640 ? 62 : 58, "text-anchor": "middle" });
    const from = svgEl("tspan", { class: "arc-caption--ot" });
    from.textContent = list(activeEnds.ot, max);
    const arrow = svgEl("tspan", { class: "arc-caption-arrow" });
    arrow.textContent = "  →  ";
    const to = svgEl("tspan", { class: "arc-caption--nt" });
    to.textContent = list(activeEnds.nt, max);
    caption.append(from, arrow, to);
    svg.appendChild(caption);
  }

  treemapEl.appendChild(svg);

  // An obvious way back, inside the drawing itself: the header's Books | Arcs
  // switch alone was easy to miss, and nothing here looks like a book card
  // to click. Escape does the same (see the keydown listener).
  const back = document.createElement("button");
  back.type = "button";
  back.className = "jump-button arcs-back";
  back.textContent = W < 640 ? "‹ Books" : "‹ Back to book cards";
  back.title = "Back to the book cards (Esc)";
  back.addEventListener("click", () => setOverviewView("books"));
  treemapEl.appendChild(back);
};

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !isArcsView() || getCurrentState() !== 1) return;
  if (document.querySelector(".verse-modal-overlay")) return;
  setOverviewView("books");
});

const SEPARATOR_CARD_TEXT = "Jesus Christ born in Bethlehem";
// Shown instead where the full sentence would be cut off (most HD and
// laptop windows); the full sentence is still the card's tooltip.
const SEPARATOR_CARD_SHORT_TEXT = "Jesus is born";

const renderTreemap = (books, topic = null) => {
  if (!treemapEl) return;
  setSourceLabel("Berean Standard Bible");
  setPinnedLegendGenre(null);
  const rect = treemapEl.getBoundingClientRect();
  const width = Math.max(rect.width, 320);

  treemapEl.dataset.order = bookOrderMode;
  document.querySelectorAll("#book-order [data-book-order]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.bookOrder === bookOrderMode));
  });

  // Books | Arcs switch: offered only where arcs exist (Prophecy). The book
  // order control has nothing to order in the arcs layout.
  const arcsView = isArcsView();
  const viewControl = document.getElementById("overview-view");
  if (viewControl) {
    viewControl.hidden = !isArcsCapableDataset();
    viewControl.querySelectorAll("[data-overview-view]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String((btn.dataset.overviewView === "arcs") === arcsView));
    });
  }
  const bookOrderControl = document.getElementById("book-order");
  if (bookOrderControl) bookOrderControl.hidden = arcsView;
  if (arcsView) {
    renderProphecyArcs(topic);
    return;
  }
  treemapEl.classList.remove("treemap--arcs");

  const items = buildItems(books);
  const compact = isCompactOverview();
  treemapEl.classList.toggle("treemap--scroll", compact);
  if (isMobileLayout()) {
    const totalHeight = packTreemapMobile(items, width);
    treemapEl.style.height = `${totalHeight}px`; // container grows; page scrolls
  } else if (compact) {
    // The panel keeps its height and scrolls: the cards are absolutely
    // positioned, so they extend its scrollable area on their own. Width is
    // re-read after the class is on, to leave room for the scrollbar.
    treemapEl.style.height = "";
    packTreemapMobile(items, Math.max(treemapEl.clientWidth, 320), 7);
  } else {
    treemapEl.style.height = ""; // clear stale mobile inline height
    const height = Math.max(rect.height, 320);
    normalizeAreas(items, width, height);
    squarify(items, width, height);
    enforceAspectRatios(items, width, height);
  }
  assignChapterCellSizes(items);

  // Get topic data if selected
  const topicData = topic && topicsData[topic] ? topicsData[topic] : null;
  const topicModel = topicData
    ? buildTopicModel(topicData, (entry) => verseMatchesSubtopic(entry.subtopics))
    : null;
  const compareModel = getActiveCompareModel();
  treemapEl.classList.toggle("is-comparing", Boolean(compareModel));

  treemapEl.innerHTML = "";
  const fragment = document.createDocumentFragment();

  items.forEach((item) => {
    const tile = document.createElement("div");
    tile.className = "treemap-item";
    tile.style.left = item.x + "px";
    tile.style.top = item.y + "px";
    tile.style.width = Math.max(0, item.w) + "px";
    tile.style.height = Math.max(0, item.h) + "px";
    tile.dataset.row = item.rowIndex || 0;

    const card = document.createElement("article");
    card.className = item.isSeparator ? "card card--separator" : "card card--abstract";
    if (!item.isSeparator) {
      card.classList.add("is-clickable");
      card.addEventListener("click", () => {
        goToBookView(item.id);
      });
    }
    if (!item.isSeparator && item.genre) {
      card.setAttribute("data-genre", item.genre);
      
      // Add hover effects to highlight corresponding legend item
      tile.addEventListener("mouseenter", () => {
        if (pinnedLegendGenre) return;
        const legendItem = document.querySelector(`.legend-genre[data-genre="${item.genre}"]`);
        if (legendItem) {
          legendItem.classList.add("active");
        }
      });
      
      tile.addEventListener("mouseleave", () => {
        if (pinnedLegendGenre) return;
        const legendItem = document.querySelector(`.legend-genre[data-genre="${item.genre}"]`);
        if (legendItem) {
          legendItem.classList.remove("active");
        }
      });
    }

    const titleBar = document.createElement("div");
    titleBar.className = "card-title-bar";
    titleBar.textContent = item.displayName;
    if (item.isSeparator) {
      // Not a book: nothing to open. Its one line of text is also the
      // tooltip, for cards too small to show it (see below).
      titleBar.title = SEPARATOR_CARD_TEXT;
      card.title = SEPARATOR_CARD_TEXT;
    } else {
      titleBar.classList.add("is-clickable");
      titleBar.title = "Click to open Book view";
      titleBar.addEventListener("click", (e) => {
        e.stopPropagation();
        goToBookView(item.id);
      });
    }

    card.appendChild(titleBar);

    if (item.isSeparator) {
      const separatorText = document.createElement("div");
      separatorText.className = "separator-text";
      separatorText.textContent = SEPARATOR_CARD_TEXT;
      card.appendChild(separatorText);
    } else {
      // Chapter cells: one square per chapter, in order, shaded by how many
      // distinct verses of the topic fall in that chapter. Shares .pin-lines'
      // positioning inside the card. Empty chapters still draw (faint), so
      // the card always shows the book's shape and where the gaps are.
      // While comparing (compareTopic pinned), a cell is coloured by which
      // of the two topics touch the chapter instead of by Testament.
      const lines = document.createElement("div");
      lines.className = "pin-lines chapter-cells";
      if (item.cellSize) lines.style.setProperty("--cell", `${item.cellSize}px`);
      if (item.cellAreaBottom) lines.style.bottom = `${item.cellAreaBottom}px`;

      const bookHits = topicModel ? topicModel.books[item.id] : null;
      const bookHitsB = compareModel ? compareModel.books[item.id] : null;
      // One entry per distinct verse, for the verse modal and the count badge.
      const totalVerses = getBookVerseTotal(item.id) || verseCounts[item.id] || 1;
      const toVersePositions = (hitList) => hitList.map((hit) => {
        const absoluteVerse = getAbsoluteVerseIndex(item.id, hit.chapter, hit.verse) || 1;
        return {
          chapter: hit.chapter,
          verse: hit.verse,
          absoluteVerse,
          percentage: (absoluteVerse / totalVerses) * 100,
          subtopics: hit.subtopics,
          refs: [hit.ref]
        };
      });
      const versePositions = bookHits ? toVersePositions(bookHits.verses) : [];
      const plural = (count) => `${count} verse${count === 1 ? "" : "s"}`;

      for (let chapter = 1; chapter <= (item.chapterCount || 0); chapter += 1) {
        const cell = document.createElement("div");
        cell.className = "chapter-cell";
        const hits = (bookHits && bookHits.chapters.get(chapter)) || [];
        const hitsB = (bookHitsB && bookHitsB.chapters.get(chapter)) || [];
        if (hits.length || hitsB.length) {
          const count = hits.length;
          const refs = hits.map((hit) => hit.ref);
          const refsB = hitsB.map((hit) => hit.ref);
          const subtopics = [...new Set(hits.flatMap((hit) => hit.subtopics))];
          cell.classList.add(
            "chapter-cell--hit",
            `chapter-cell--l${getChapterCellLevel(Math.max(count, hitsB.length))}`
          );
          let label;
          if (compareModel) {
            cell.classList.add(
              hits.length && hitsB.length ? "chapter-cell--ab" : (hits.length ? "chapter-cell--a" : "chapter-cell--b")
            );
            label = `${item.displayName} ${chapter} · ${topicData ? topicData.name : "No topic"}: ${plural(count)} · ${compareTopic.name}: ${plural(hitsB.length)}`;
          } else {
            applyReferenceKindClass(
              cell,
              "chapter-cell",
              getReferenceKindFromData({ subtopics, refs, bookId: item.id })
            );
            // Cited as a whole chapter (not verse by verse): drawn as a ring.
            const wholeChapter = hits.every((hit) => hit.wholeChapter);
            if (wholeChapter) cell.classList.add("chapter-cell--whole");
            label = wholeChapter
              ? `${item.displayName} ${chapter} · whole chapter cited (${plural(count)})`
              : `${item.displayName} ${chapter} · ${plural(count)}`;
          }
          cell.dataset.chapter = String(chapter);
          cell.dataset.count = String(count);
          if (compareModel) cell.dataset.countB = String(hitsB.length);
          cell.setAttribute("aria-label", label);

          // Built on first hover: it looks up verse text for each ref.
          let tooltipText = null;
          cell.addEventListener("mouseenter", (e) => {
            if (!tooltipText) {
              const shownHits = compareModel ? [...hits.slice(0, 3), ...hitsB.slice(0, 3)] : hits.slice(0, 6);
              const allCount = refs.length + (compareModel ? refsB.length : 0);
              // Verse text by this card's own book id: some datasets'
              // abbreviations ("De 7:9") aren't in the ref-to-book lookup.
              const textLines = shownHits.map((hit) => {
                const verseText = getVerseText(item.id, hit.chapter, hit.verse);
                return verseText ? `${hit.ref} — ${verseText}` : hit.ref;
              });
              // Blank lines = section breaks (see showPlainTooltip): heading,
              // then the verses, then the click hint.
              tooltipText = `${label}\n\n${textLines.join("\n")}`;
              if (allCount > shownHits.length) {
                tooltipText += `\n+${allCount - shownHits.length} more`;
              }
              tooltipText += "\n";
              // Says what the click will do: read the chapter, or (pinned
              // topic involved) list the verses.
              tooltipText += `\n${OVERVIEW_CELL_CLICK_HINT}`;
            }
            showPlainTooltip(e, tooltipText);
            markCardPinLineHover(card);
          });
          cell.addEventListener("mousemove", updateTooltipPosition);
          cell.addEventListener("mouseleave", () => {
            hideTooltip();
            clearCardPinLineHoverSoon(card);
          });
          cell.addEventListener("click", (e) => {
            e.stopPropagation();
            // Straight to the chapter, at the first verse of the current
            // topic (or of the pinned one, if only that is here). The
            // Chapter state highlights both topics while comparing, so no
            // popup list is needed. (Count badges still open one.)
            hideTooltip();
            openChapterInState3(item.id, chapter, (hits.length ? hits : hitsB)[0].verse);
          });
        }
        lines.appendChild(cell);
      }

      if (versePositions.length > 0) {
        const verseCount = versePositions.length;
        const expandBtn = document.createElement("button");
        expandBtn.className = "expand-verses-btn";
        expandBtn.textContent = String(verseCount);
        expandBtn.title = verseCount === 1 ? "View 1 verse" : `View ${verseCount} verses`;
        expandBtn.setAttribute("aria-label", expandBtn.title);
        expandBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          showVerseModal(item.id, item.displayName, versePositions, topicData.name);
        });
        tile.appendChild(expandBtn);
      }

      card.appendChild(lines);

      const subLabelText = (item.subLabel || "").replace("\n", ", ");
      if (item.subLabel) titleBar.title = `${item.displayName} · ${subLabelText}. Click to open Book view`;
      if (item.subLabel && !item.subLabelHidden) {
        const subLabel = document.createElement("div");
        subLabel.className = "card-sub-label";
        subLabel.textContent = item.subLabelShown || item.subLabel;
        subLabel.title = subLabelText;
        card.appendChild(subLabel);
      }
    }

    tile.appendChild(card);
    
    // Add info button for book summaries (always visible for non-separator books)
    if (!item.isSeparator) {
      const infoBtn = document.createElement("button");
      infoBtn.className = "info-btn";
      infoBtn.innerHTML = "ⓘ";
      const hasSummary = bookSummaries && bookSummaries[item.id];
      infoBtn.title = hasSummary ? "Book summary" : "Summary not available";
      infoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (hasSummary) {
          showBookSummaryModal(item.id, item.displayName);
        }
      });
      tile.appendChild(infoBtn);
    }
    
    fragment.appendChild(tile);
  });

  treemapEl.appendChild(fragment);

  // The "~0 AD" card shows the longest wording that fits whole - the full
  // sentence, else the short one, else just its heading - rather than text
  // cut off mid-word. The full sentence is always its tooltip.
  treemapEl.querySelectorAll(".card--separator").forEach((separatorCard) => {
    const text = separatorCard.querySelector(".separator-text");
    if (!text) return;
    const fits = () => {
      const cardRect = separatorCard.getBoundingClientRect();
      return text.getBoundingClientRect().bottom <= cardRect.bottom - 2
        && text.scrollWidth <= text.clientWidth + 1;
    };
    text.hidden = false;
    text.classList.remove("separator-text--short");
    text.textContent = SEPARATOR_CARD_TEXT;
    if (fits()) return;
    // The short wording also gets tighter spacing (see the CSS class).
    text.classList.add("separator-text--short");
    text.textContent = SEPARATOR_CARD_SHORT_TEXT;
    if (!fits()) text.hidden = true;
  });
};

const renderBookView = (bookId, topic = null) => {
  const grid = document.getElementById("book-grid");
  const titleEl = document.getElementById("book-title");
  const metaEl = document.getElementById("book-meta");
  const topicEl = document.getElementById("book-current-topic");
  const bookVerseCount = document.getElementById("book-verse-count");
  if (!grid || !titleEl || !metaEl || !topicEl) return;

  grid.innerHTML = "";
  topicEl.textContent = getCurrentTopicDisplayText();
  // Affordance first: its info badge adds width that the fit must account for.
  applyTopicBioAffordance(topicEl);
  fitTextToWidth(topicEl);

  const book = bookId ? bibleData[bookId] : null;
  if (!book || !Array.isArray(book.chapters)) {
    delete grid.dataset.density;
    titleEl.textContent = "Book";
    metaEl.textContent = "Select a book to view chapters";
    if (bookVerseCount) bookVerseCount.textContent = "";
    setSourceLabel("Berean Standard Bible");
    setPinnedLegendGenre(null);
    return;
  }

  const bookName = BOOK_NAMES[bookId] || book.name || bookId;
  const totalVerses = getBookVerseTotal(bookId) || 0;
  const bookGenre = BOOK_GENRES[bookId] || "history";
  const chapterCount = book.chapters.length;
  const chapterDensity = chapterCount >= 150 ? "ultra" : (chapterCount >= 100 ? "high" : "normal");
  grid.dataset.density = chapterDensity;
  titleEl.textContent = bookName;
  setPinnedLegendGenre(bookGenre);
  updateBookGenreFooter(bookGenre, bookName);

  metaEl.innerHTML = "";
  const bookNameSpan = document.createElement("span");
  bookNameSpan.className = "book-meta-name";
  bookNameSpan.textContent = bookName;
  const metaText = document.createElement("span");
  metaText.textContent = `${chapterCount} chapters • ${totalVerses} verses`;
  const navWrap = document.createElement("span");
  navWrap.className = "book-nav-controls";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "book-nav-btn";
  prevBtn.textContent = "Prev Book";
  prevBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openBookInState2(getAdjacentBookId(bookId, -1));
  });
  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "book-nav-btn";
  nextBtn.textContent = "Next Book";
  nextBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openBookInState2(getAdjacentBookId(bookId, 1));
  });
  navWrap.appendChild(prevBtn);
  navWrap.appendChild(nextBtn);
  metaEl.appendChild(bookNameSpan);
  metaEl.appendChild(metaText);
  metaEl.appendChild(navWrap);

  const topicData = topic ? topicsData[topic] : null;
  const bookEntries = getVisibleReferencesForBook(topic, bookId);

  // Calculate total verses for this topic in this book
  let topicVerseCount = 0;
  if (bookEntries && Array.isArray(bookEntries)) {
    const verseSet = new Set();
    bookEntries.forEach((entry) => {
      const refs = Array.isArray(entry.refs) ? entry.refs : [];
      refs.forEach(ref => {
        verseSet.add(ref);
      });
    });
    topicVerseCount = verseSet.size;
  }
  
  // Update verse count display
  if (bookVerseCount) {
    if (topicData && topicVerseCount > 0) {
      bookVerseCount.textContent = `${topicVerseCount} verse${topicVerseCount !== 1 ? 's' : ''}`;
    } else {
      bookVerseCount.textContent = "";
    }
  }
  
  const entriesByChapter = new Map();

  if (bookEntries) {
    bookEntries.forEach((entry) => {
      const refs = Array.isArray(entry.refs) ? entry.refs : [];
      const primaryRef = refs[0] || "";
      const parsed = parseChapterVerse(primaryRef);
      const chapterNumber = parsed?.chapter || entry.chapter || null;
      const verseNumber = parsed?.verse || entry.verse || null;
      if (!chapterNumber || !verseNumber) return;
      if (!entriesByChapter.has(chapterNumber)) {
        entriesByChapter.set(chapterNumber, []);
      }
      entriesByChapter.get(chapterNumber).push({
        chapter: chapterNumber,
        verse: verseNumber,
        refs,
        subtopics: Array.isArray(entry.subtopics) ? entry.subtopics : [],
        wholeChapter: Boolean(entry.wholeChapter)
      });
    });
  }

  const chapterItems = book.chapters.map((chapter, index) => {
    const chapterNumber = Number(chapter.number) || index + 1;
    const chapterVerseTotal = Number(chapter.verseCount) || (Array.isArray(chapter.verses) ? chapter.verses.length : 1);
    return {
      chapter,
      chapterNumber,
      chapterVerseTotal,
      // Card height weight: verses^0.7, not the raw verse count. Raw counts
      // gave Psalm 119 (176 verses) a whole column to itself and left the
      // long psalms mostly empty while short ones were squeezed; the
      // exponent keeps longer chapters visibly bigger but hands some of
      // their space back (same idea as the Bible state's value^0.3).
      value: Math.max(1, Math.pow(chapterVerseTotal, BOOK_VIEW_CHAPTER_WEIGHT_EXPONENT))
    };
  });

  const rect = grid.getBoundingClientRect();
  const width = Math.max(rect.width, 320);
  let height = Math.max(rect.height, 320);
  const is4k = window.innerWidth >= 2560;
  const mobile = isMobileLayout();

  let columnCount = 4;
  if (chapterCount >= 150) {
    columnCount = 16;
  } else if (chapterCount >= 51) {
    columnCount = 12;
  } else if (chapterCount >= 29) {
    columnCount = 8;
  } else if (chapterCount >= 20) {
    // Books like Matthew/Acts (28) and Luke/Joshua/John (21-24) fall just
    // short of the 8-column tier above and would otherwise be stuck at 4
    // columns - the same as a 16-chapter book like Mark - stacking many
    // more rows per column and squeezing every card's height. A narrower
    // in-between tier keeps their cards a usable height.
    columnCount = 6;
  }
  if (mobile) {
    // Fewer, wider columns; tiles must stay tappable (>=72px wide).
    columnCount = chapterCount >= 51
      ? Math.min(6, Math.max(4, Math.floor(width / 72)))
      : Math.min(4, Math.max(3, Math.floor(width / 110)));
  }
  columnCount = clamp(columnCount, 2, Math.max(2, chapterCount));

  if (mobile) {
    // Height is an output on mobile: the grid grows and the page scrolls.
    // Row-major, uniform tile height: chapters 1,2,3 read across the top row.
    const avgTile = chapterDensity === "ultra" ? 56 : chapterDensity === "high" ? 72 : 96;
    height = Math.ceil(chapterCount / columnCount) * avgTile;
    grid.style.height = `${height}px`;

    const columnWidth = width / columnCount;
    chapterItems.forEach((item, idx) => {
      item.x = (idx % columnCount) * columnWidth;
      item.y = Math.floor(idx / columnCount) * avgTile;
      item.w = columnWidth;
      item.h = avgTile;
    });
  } else {
    grid.style.height = "";

    const booksPerCol = Math.ceil(chapterItems.length / columnCount);
    const minHeightFloor = chapterDensity === "ultra"
      ? (is4k ? 24 : 18)
      : chapterDensity === "high"
        ? (is4k ? 28 : 22)
        : (is4k ? 34 : 26);
    const minHeightCeiling = chapterDensity === "ultra"
      ? (is4k ? 86 : 70)
      : chapterDensity === "high"
        ? (is4k ? 100 : 84)
        : (is4k ? 120 : 96);
    const dynamicMinHeight = clamp(
      Math.floor(height / Math.max(booksPerCol + 1, 2)),
      minHeightFloor,
      minHeightCeiling
    );
    const columnWidth = width / columnCount;
    const columns = Array.from({ length: columnCount }, () => []);
    const effectiveColumns = Math.min(columnCount, chapterItems.length);
    const chapterWeights = chapterItems.map((item) => item.value);
    const chapterCountTotal = chapterItems.length;

    const prefixSums = new Array(chapterCountTotal + 1).fill(0);
    for (let i = 1; i <= chapterCountTotal; i += 1) {
      prefixSums[i] = prefixSums[i - 1] + chapterWeights[i - 1];
    }

    const rangeSum = (startIndex, endIndex) => prefixSums[endIndex] - prefixSums[startIndex];

    const dp = Array.from({ length: effectiveColumns + 1 }, () => new Array(chapterCountTotal + 1).fill(Number.POSITIVE_INFINITY));
    const split = Array.from({ length: effectiveColumns + 1 }, () => new Array(chapterCountTotal + 1).fill(0));

    dp[0][0] = 0;
    for (let i = 1; i <= chapterCountTotal; i += 1) {
      dp[1][i] = rangeSum(0, i);
    }

    for (let col = 2; col <= effectiveColumns; col += 1) {
      for (let i = col; i <= chapterCountTotal; i += 1) {
        for (let j = col - 1; j < i; j += 1) {
          const candidate = Math.max(dp[col - 1][j], rangeSum(j, i));
          if (candidate < dp[col][i]) {
            dp[col][i] = candidate;
            split[col][i] = j;
          }
        }
      }
    }

    const boundaries = [];
    let currentI = chapterCountTotal;
    for (let col = effectiveColumns; col > 1; col -= 1) {
      const boundary = split[col][currentI];
      boundaries.push(boundary);
      currentI = boundary;
    }
    boundaries.reverse();

    let start = 0;
    for (let col = 0; col < effectiveColumns; col += 1) {
      const end = col < boundaries.length ? boundaries[col] : chapterCountTotal;
      columns[col] = chapterItems.slice(start, end);
      start = end;
    }

    columns.forEach((column, colIndex) => {
      if (column.length === 0) return;
      const x = colIndex * columnWidth;
      const columnValue = column.reduce((sum, item) => sum + item.value, 0);
      const baseHeightTotal = dynamicMinHeight * column.length;
      const extraHeight = Math.max(0, height - baseHeightTotal);
      let y = 0;

      column.forEach((item) => {
        const valueRatio = columnValue > 0 ? (item.value / columnValue) : (1 / column.length);
        const proportionalHeight = baseHeightTotal > height
          ? height * valueRatio
          : dynamicMinHeight + (extraHeight * valueRatio);
        item.x = x;
        item.y = y;
        item.w = columnWidth;
        item.h = Math.max(1, proportionalHeight);
        y += item.h;
      });

      if (column.length > 0) {
        const usedHeight = y;
        const delta = height - usedHeight;
        if (Math.abs(delta) > 0.1) {
          const last = column[column.length - 1];
          last.h = Math.max(1, last.h + delta);
        }
      }
    });

    // When a column has too many chapters to fit at the density floor, the
    // sizing above falls back to pure proportional-by-verse-count with no
    // floor at all, which can squeeze a low-verse chapter's card under
    // .pin-lines' fixed top(34)+bottom(10) offset (PIN_LINES_VERTICAL_OVERHEAD)
    // - its pin-lines container ends up with ~0 usable height, hiding its
    // references entirely even though it has topic entries. Borrow height
    // from taller siblings in the same column so any chapter with entries
    // gets enough room for at least one visible pin-line.
    // Since the verse squares (Nov 2026) EVERY card needs that room, not
    // only chapters with topic entries: a short psalm in a crowded column
    // otherwise gets a card with no squares at all. The floor is the card's
    // fixed overhead (title bar + insets, by density) plus the rows its
    // verses need at the smallest square size.
    const cellOverhead = chapterDensity === "ultra" ? 42 : (chapterDensity === "high" ? 52 : 62);
    const minCardHeightFor = (item) => {
      const pitch = VERSE_CELL_MIN + VERSE_CELL_GAP;
      const cols = Math.max(1, Math.floor((item.w - 24) / pitch));
      return cellOverhead + Math.ceil((item.chapterVerseTotal || 1) / cols) * pitch;
    };
    columns.forEach((column) => {
      if (column.length === 0) return;
      const needsBoost = column.filter((item) =>
        item.h < minCardHeightFor(item)
      );
      if (needsBoost.length === 0) return;

      needsBoost.forEach((item) => {
        let deficit = minCardHeightFor(item) - item.h;
        if (deficit <= 0) return;
        const donors = column
          .filter((other) => other !== item && !needsBoost.includes(other))
          .sort((a, b) => b.h - a.h);
        donors.forEach((donor) => {
          if (deficit <= 0) return;
          const available = Math.max(0, donor.h - minCardHeightFor(donor));
          const take = Math.min(available, deficit);
          donor.h -= take;
          item.h += take;
          deficit -= take;
        });
      });

      let y = 0;
      column.forEach((item) => {
        item.y = y;
        y += item.h;
      });
    });
  }

  const fragment = document.createDocumentFragment();
  chapterItems.forEach((item) => {
    const { chapter, chapterNumber, chapterVerseTotal } = item;

    const tile = document.createElement("div");
    tile.className = "chapter-tile";
    tile.style.left = `${item.x}px`;
    tile.style.top = `${item.y}px`;
    tile.style.width = `${Math.max(0, item.w)}px`;
    tile.style.height = `${Math.max(0, item.h)}px`;

    const card = document.createElement("article");
    card.className = "card card--abstract";
    card.setAttribute("data-genre", bookGenre);
    card.classList.add("is-clickable");

    const titleBar = document.createElement("div");
    titleBar.className = "card-title-bar";
    titleBar.textContent = String(chapterNumber);
    card.appendChild(titleBar);

    const lines = document.createElement("div");
    lines.className = "pin-lines";

    const chapterEntries = entriesByChapter.get(chapterNumber) || [];
    const firstChapterEntryVerse = chapterEntries.length > 0
      ? chapterEntries.map((entry) => Number(entry.verse) || 1).sort((a, b) => a - b)[0]
      : 1;

    const openChapterInReadView = () => {
      openChapterInState3(bookId, chapterNumber, firstChapterEntryVerse);
    };

    titleBar.addEventListener("click", (e) => {
      e.stopPropagation();
      openChapterInReadView();
    });

    card.addEventListener("click", () => {
      openChapterInReadView();
    });

    // Verse cells: one square per verse of the chapter, in order - the Bible
    // state's chapter cells, one level down. A verse the topic cites is
    // filled (hued by Testament); the rest are faint. Replaced the pin-line
    // bands here in Nov 2026: a band said roughly where in the chapter a
    // reference fell, a cell says exactly which verse. Cell size is set
    // after the cards are in the page (sizeVerseCells), from each card's
    // real inner box.
    lines.classList.add("chapter-cells", "verse-cells");
    const verseIndexBook = (getVerseIndex() || { books: {} }).books[bookId];
    const verseTotal = (verseIndexBook && verseIndexBook.chapterMax[chapterNumber - 1]) || chapterVerseTotal || 0;
    lines.dataset.count = String(verseTotal);

    const entryByVerse = new Map();
    chapterEntries.forEach((entry) => {
      const verse = Number(entry.verse);
      const existing = entryByVerse.get(verse);
      if (existing) {
        existing.subtopics = [...new Set([...existing.subtopics, ...(entry.subtopics || [])])];
        if (!entry.wholeChapter) existing.wholeChapter = false;
      } else {
        entryByVerse.set(verse, {
          subtopics: [...(entry.subtopics || [])],
          refs: entry.refs || [],
          wholeChapter: Boolean(entry.wholeChapter)
        });
      }
    });

    // While comparing: which verses of this chapter the pinned topic cites.
    const compareBookModel = getActiveCompareModel();
    const compareVerses = new Set(
      ((compareBookModel && compareBookModel.books[bookId] && compareBookModel.books[bookId].chapters.get(chapterNumber)) || [])
        .map((hit) => hit.verse)
    );

    for (let verse = 1; verse <= verseTotal; verse += 1) {
      const cell = document.createElement("div");
      cell.className = "chapter-cell";
      cell.dataset.verse = String(verse);
      const entry = entryByVerse.get(verse);
      if (compareBookModel) {
        // Blue = current topic, pink = pinned, split = both (as in the
        // Bible state); the Testament hues and whole-chapter look step aside.
        const inPinned = compareVerses.has(verse);
        if (entry || inPinned) {
          cell.classList.add(
            "chapter-cell--hit",
            "chapter-cell--l4",
            entry && inPinned ? "chapter-cell--ab" : (entry ? "chapter-cell--a" : "chapter-cell--b")
          );
        }
      } else if (entry) {
        cell.classList.add("chapter-cell--hit", "chapter-cell--l4");
        if (entry.wholeChapter) cell.classList.add("chapter-cell--whole");
        applyReferenceKindClass(
          cell,
          "chapter-cell",
          getReferenceKindFromData({ subtopics: entry.subtopics, refs: entry.refs, bookId })
        );
      }
      lines.appendChild(cell);
    }

    // One set of listeners per card, not per verse (Psalms has 2,461).
    // Any square opens the chapter at that verse; a filled one also previews
    // the verse on hover.
    lines.addEventListener("click", (e) => {
      const cell = e.target.closest(".chapter-cell");
      if (!cell) return;
      e.stopPropagation();
      hideTooltip();
      openChapterInState3(bookId, chapterNumber, Number(cell.dataset.verse) || 1);
    });
    lines.addEventListener("mouseover", (e) => {
      const cell = e.target.closest(".chapter-cell--hit");
      if (!cell) return;
      const verse = Number(cell.dataset.verse);
      const entry = entryByVerse.get(verse) || { subtopics: [], wholeChapter: false };
      const verseText = getVerseText(bookId, chapterNumber, verse) || "";
      const subtopicText = entry.subtopics.join("; ");
      const sections = [`${bookName} ${chapterNumber}:${verse}`];
      if (verseText) sections.push(verseText);
      if (compareBookModel) {
        const inTopics = [];
        if (entryByVerse.has(verse)) inTopics.push(topicData?.name || "current topic");
        if (compareVerses.has(verse)) inTopics.push(compareTopic.name);
        sections.push(`In: ${inTopics.join(" + ")}`);
      }
      if (subtopicText) sections.push(subtopicText.length > 260 ? `${subtopicText.slice(0, 260)}...` : subtopicText);
      if (entry.wholeChapter) sections.push("Cited as part of the whole chapter, not verse by verse.");
      sections.push(BOOK_VIEW_CELL_CLICK_HINT);
      showPlainTooltip(e, sections.join("\n\n"));
      markCardPinLineHover(card);
    });
    lines.addEventListener("mousemove", (e) => {
      if (e.target.closest(".chapter-cell--hit")) updateTooltipPosition(e);
    });
    lines.addEventListener("mouseout", (e) => {
      if (!e.target.closest(".chapter-cell--hit")) return;
      hideTooltip();
      clearCardPinLineHoverSoon(card);
    });

    if (chapterEntries.length > 0) {
      const sortedEntries = [...chapterEntries].sort((a, b) => a.verse - b.verse);
      const versePositions = sortedEntries.map((entry) => ({
        chapter: entry.chapter,
        verse: entry.verse,
        percentage: (entry.verse / (chapterVerseTotal || 1)) * 100,
        subtopics: entry.subtopics,
        refs: entry.refs
      }));

      const expandBtn = document.createElement("button");
      const verseCount = chapterEntries.length;
      expandBtn.className = "expand-verses-btn";
      expandBtn.textContent = String(verseCount);
      expandBtn.title = verseCount === 1 ? "View 1 verse" : `View ${verseCount} verses`;
      expandBtn.setAttribute("aria-label", expandBtn.title);
      expandBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showVerseModal(
          bookId,
          bookName,
          versePositions,
          topicData?.name || "Chapter references",
          {
            chapterNumber,
            initialVerse: firstChapterEntryVerse
          }
        );
      });
      tile.appendChild(expandBtn);
    }

    card.appendChild(lines);
    tile.appendChild(card);
    fragment.appendChild(tile);
  });

  grid.appendChild(fragment);
  sizeVerseCells(grid);
};

const renderReadView = (bookId, topic = null) => {
  const readTitle = document.getElementById("read-title");
  const readMeta = document.getElementById("read-meta");
  const readTopic = document.getElementById("read-current-topic");
  const verseCount = document.getElementById("verse-count");
  const readingBlock = document.querySelector(".reading-block");
  if (!readTitle || !readMeta || !readTopic || !readingBlock) return;
  const book = bookId ? bibleData[bookId] : null;
  const bookName = BOOK_NAMES[bookId] || book?.name || "Verse";
  setSourceLabel("Berean Standard Bible");
  const bookGenre = BOOK_GENRES[bookId] || "history";
  setPinnedLegendGenre(book && Array.isArray(book.chapters) ? bookGenre : null);
  updateBookGenreFooter(book && Array.isArray(book.chapters) ? bookGenre : null, bookName);
  readTitle.textContent = bookName;
  readTopic.textContent = getCurrentTopicDisplayText();
  // Affordance first: its info badge adds width that the fit must account for.
  applyTopicBioAffordance(readTopic);
  fitTextToWidth(readTopic);

  readingBlock.innerHTML = "";

  if (!book || !Array.isArray(book.chapters)) {
    readMeta.textContent = "Select a book first";
    if (verseCount) verseCount.textContent = "";
    const title = document.createElement("h3");
    title.textContent = "Chapter Reader";
    const hint = document.createElement("p");
    hint.textContent = "Choose a verse from Book view to read full text here.";
    readingBlock.appendChild(title);
    readingBlock.appendChild(hint);
    return;
  }

  const topicData = topic && topicsData[topic] ? topicsData[topic] : null;
  const bookEntries = getVisibleReferencesForBook(topic, bookId);
  const chapterVerseMap = new Map();
  const chapterVerseKinds = new Map();
  // Prophecy dataset only: raw subtopic text per verse, needed to resolve
  // OT/NT counterparts when `topic` is an aggregate "[All] ..." topic (see
  // resolveRealProphecyTopicName).
  const chapterVerseSubtopics = new Map();

  if (Array.isArray(bookEntries)) {
    bookEntries.forEach((entry) => {
      const refs = Array.isArray(entry.refs) ? entry.refs : [];
      const primaryRef = refs[0] || "";
      const parsed = parseChapterVerse(primaryRef);
      const chapterNumber = parsed?.chapter || entry.chapter || null;
      const verseNumber = parsed?.verse || entry.verse || null;
      if (!chapterNumber || !verseNumber) return;
      if (!chapterVerseMap.has(chapterNumber)) {
        chapterVerseMap.set(chapterNumber, new Set());
      }
      chapterVerseMap.get(chapterNumber).add(verseNumber);

      if (!chapterVerseKinds.has(chapterNumber)) {
        chapterVerseKinds.set(chapterNumber, new Map());
      }
      const verseKindMap = chapterVerseKinds.get(chapterNumber);
      const existingKind = verseKindMap.get(verseNumber) || null;
      const nextKind = getReferenceKindFromData({ subtopics: entry.subtopics || [], refs, bookId });
      verseKindMap.set(verseNumber, mergeReferenceKinds(existingKind, nextKind));

      if (!chapterVerseSubtopics.has(chapterNumber)) {
        chapterVerseSubtopics.set(chapterNumber, new Map());
      }
      chapterVerseSubtopics.get(chapterNumber).set(verseNumber, (entry.subtopics || []).join("; "));
    });
  }

  // Calculate total verse count for this topic in this book
  let totalVerseCount = 0;
  chapterVerseMap.forEach((verses) => {
    totalVerseCount += verses.size;
  });

  const referencedChapters = Array.from(chapterVerseMap.keys()).sort((a, b) => a - b);
  const fallbackChapter = referencedChapters[0] || 1;
  const preferredChapter = selectedReadReference?.chapter || fallbackChapter;
  const chapterNumber = clamp(preferredChapter, 1, book.chapters.length);
  const chapter = book.chapters[chapterNumber - 1];
  const verses = Array.isArray(chapter?.verses) ? chapter.verses : [];
  const highlightedVerses = chapterVerseMap.get(chapterNumber) || new Set();
  const highlightedVerseKinds = chapterVerseKinds.get(chapterNumber) || new Map();
  const highlightedVerseSubtopics = chapterVerseSubtopics.get(chapterNumber) || new Map();
  const highlightedVersesArray = Array.from(highlightedVerses).sort((a, b) => a - b);
  
  // Update verse count display for current chapter
  if (verseCount) {
    if (topicData && highlightedVersesArray.length > 0) {
      const chapterVerseCount = highlightedVersesArray.length;
      verseCount.textContent = `${chapterVerseCount} verse${chapterVerseCount !== 1 ? 's' : ''}`;
    } else {
      verseCount.textContent = "";
    }
  }
  
  // Track current verse index within highlighted verses
  let currentVerseIndex = 0;
  const currentVerse = selectedReadReference?.verse;
  if (highlightedVersesArray.length > 0 && currentVerse) {
    const idx = highlightedVersesArray.indexOf(currentVerse);
    if (idx !== -1) {
      currentVerseIndex = idx;
    }
  }

  const getPreferredVerseForChapter = (chapterNum) => {
    const verseSet = chapterVerseMap.get(chapterNum);
    if (verseSet && verseSet.size > 0) {
      return Math.min(...Array.from(verseSet));
    }
    return 1;
  };

  const setReadReference = (chapterNum, verseNum) => {
    selectedReadReference = {
      refText: `${bookName} ${chapterNum}:${verseNum}`,
      chapter: chapterNum,
      verse: verseNum
    };
    renderReadView(bookId, selectedTopic);
    // Chapter changes are history entries; back retraces them.
    syncHistory({ push: true });
  };
  
  const updateVerseHighlight = (verseList, targetVerseNum) => {
    // Remove is-current from all verses
    verseList.querySelectorAll('.chapter-verse.is-current').forEach(el => {
      el.classList.remove('is-current');
    });
    
    // Add is-current to target verse
    const verses = verseList.querySelectorAll('.chapter-verse');
    verses.forEach((verseEl, index) => {
      const verseNumber = Number(chapter.verses[index]?.n ?? chapter.verses[index]?.number) || index + 1;
      if (verseNumber === targetVerseNum) {
        verseEl.classList.add('is-current');
        // Update reference without re-rendering
        selectedReadReference = {
          refText: `${bookName} ${chapterNumber}:${targetVerseNum}`,
          chapter: chapterNumber,
          verse: targetVerseNum
        };
        // Update meta text
        readMeta.textContent = `Starting at ${selectedReadReference.refText}`;
        // Smooth scroll to verse
        scrollToVerse(verseList.parentElement, verseEl);
      }
    });
    
    // Update button states
    const newIndex = highlightedVersesArray.indexOf(targetVerseNum);
    prevVerseBtn.disabled = newIndex === 0;
    nextVerseBtn.disabled = newIndex === highlightedVersesArray.length - 1;

    // Verse hops within a chapter only replace the URL - a single browser
    // Back skips past them to the previous chapter/state.
    syncHistory();
  };

  const scrollToVerse = (container, target) => {
    if (!container || !target) return;
    requestAnimationFrame(() => {
      target.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  };

  if (selectedReadReference && selectedReadReference.refText) {
    readMeta.textContent = `Starting at ${selectedReadReference.refText}`;
  } else {
    readMeta.textContent = "Choose a verse to read";
  }

  const chapterNav = document.createElement("div");
  chapterNav.className = "chapter-nav";

  const prevBtn = document.createElement("button");
  prevBtn.className = "chapter-nav-btn";
  prevBtn.type = "button";
  prevBtn.textContent = "Prev Ch.";
  prevBtn.disabled = chapterNumber <= 1;
  prevBtn.addEventListener("click", () => {
    if (chapterNumber <= 1) return;
    const prevChapter = chapterNumber - 1;
    const nextVerse = getPreferredVerseForChapter(prevChapter);
    setReadReference(prevChapter, nextVerse);
  });

  const chapterLabel = document.createElement("span");
  chapterLabel.className = "chapter-nav-label";
  chapterLabel.textContent = `Chapter ${chapterNumber}`;

  const prevVerseBtn = document.createElement("button");
  prevVerseBtn.className = "chapter-nav-btn chapter-nav-btn--ghost";
  prevVerseBtn.type = "button";
  prevVerseBtn.textContent = "◄ Prev verse";
  prevVerseBtn.disabled = highlightedVersesArray.length === 0 || currentVerseIndex === 0;

  const nextVerseBtn = document.createElement("button");
  nextVerseBtn.className = "chapter-nav-btn chapter-nav-btn--ghost";
  nextVerseBtn.type = "button";
  nextVerseBtn.textContent = "Next verse ►";
  nextVerseBtn.disabled = highlightedVersesArray.length === 0 || currentVerseIndex === highlightedVersesArray.length - 1;

  const nextBtn = document.createElement("button");
  nextBtn.className = "chapter-nav-btn";
  nextBtn.type = "button";
  nextBtn.textContent = "Next Ch.";
  nextBtn.disabled = chapterNumber >= book.chapters.length;
  nextBtn.addEventListener("click", () => {
    if (chapterNumber >= book.chapters.length) return;
    const nextChapter = chapterNumber + 1;
    const nextVerse = getPreferredVerseForChapter(nextChapter);
    setReadReference(nextChapter, nextVerse);
  });

  const chapterCenter = document.createElement("div");
  chapterCenter.className = "chapter-nav-center";
  chapterCenter.appendChild(chapterLabel);
  if (highlightedVersesArray.length > 0) {
    chapterCenter.appendChild(prevVerseBtn);
    chapterCenter.appendChild(nextVerseBtn);
  }

  chapterNav.appendChild(prevBtn);
  chapterNav.appendChild(chapterCenter);
  chapterNav.appendChild(nextBtn);
  readingBlock.appendChild(chapterNav);

  if (!verses.length) {
    const empty = document.createElement("p");
    empty.textContent = "Verse text unavailable.";
    readingBlock.appendChild(empty);
    return;
  }

  // Create wrapper for verses and sidebar
  const verseContentWrapper = document.createElement("div");
  verseContentWrapper.className = "verse-content-wrapper";

  const verseList = document.createElement("div");
  verseList.className = "chapter-verses";
  const readCompareModel = getActiveCompareModel();
  const readCompareVerses = readCompareModel
    ? new Set(((readCompareModel.books[bookId] && readCompareModel.books[bookId].chapters.get(chapterNumber)) || []).map((hit) => hit.verse))
    : null;
  let selectedRow = null;
  let firstTopicRow = null;

  verses.forEach((verse, index) => {
    const verseNumber = Number(verse.n ?? verse.number) || index + 1;
    const verseText = verse.text || "";
    const verseRow = document.createElement("div");
    verseRow.className = "chapter-verse";

    const isHighlighted = highlightedVerses.has(verseNumber);
    // While comparing, a coloured bar down the left edge says which topic
    // each verse belongs to: blue = current, pink = pinned, both = both.
    if (readCompareVerses) {
      if (isHighlighted) verseRow.classList.add("is-compare-current");
      if (readCompareVerses.has(verseNumber)) verseRow.classList.add("is-compare-pinned");
    }
    const isCurrentVerse = selectedReadReference
      && selectedReadReference.chapter === chapterNumber
      && selectedReadReference.verse === verseNumber;

    let counterpartIcon = null;

    if (isHighlighted) {
      verseRow.classList.add("is-topic");
      const verseKind = highlightedVerseKinds.get(verseNumber) || null;
      applyReferenceKindClass(verseRow, "chapter-verse", verseKind);
      if (!firstTopicRow) {
        firstTopicRow = verseRow;
      }
      // Add pulsing glow to current highlighted verse
      if (isCurrentVerse) {
        verseRow.classList.add("is-current");
        selectedRow = verseRow;
      }

      if (activeDatasetMode === "prophecy" && (verseKind === "ot" || verseKind === "nt")) {
        const subtopicText = highlightedVerseSubtopics.get(verseNumber) || "";
        const realTopic = resolveRealProphecyTopicName(topic, subtopicText);
        const counterpartRefs = realTopic ? getProphecyCounterpartRefs(realTopic, verseKind) : [];
        if (counterpartRefs.length) {
          const counterpartLabel = verseKind === "ot" ? "NT Fulfillment" : "OT Prophecy";
          const tooltipText = buildCounterpartTooltipText(counterpartLabel, counterpartRefs);
          counterpartIcon = document.createElement("span");
          counterpartIcon.className = "prophecy-counterpart-icon";
          counterpartIcon.textContent = "⇄";
          counterpartIcon.setAttribute("aria-label", `Show ${counterpartLabel.toLowerCase()} reference`);
          counterpartIcon.addEventListener("mouseenter", (e) => showPlainTooltip(e, tooltipText));
          counterpartIcon.addEventListener("mousemove", updateTooltipPosition);
          counterpartIcon.addEventListener("mouseleave", hideTooltip);
        }
      }
    }

    const numberEl = document.createElement("span");
    numberEl.className = "chapter-verse-number";
    numberEl.textContent = `${verseNumber}`;
    if (counterpartIcon) {
      numberEl.appendChild(counterpartIcon);
    }

    const textEl = document.createElement("span");
    textEl.className = "chapter-verse-text";
    textEl.textContent = verseText;

    verseRow.appendChild(numberEl);
    verseRow.appendChild(textEl);
    verseList.appendChild(verseRow);
  });

  // Create and append chapter navigation sidebar
  const chapterNavSidebar = document.createElement("aside");
  chapterNavSidebar.className = "chapter-nav-sidebar";
  chapterNavSidebar.id = "chapter-nav-sidebar";

  verseContentWrapper.appendChild(verseList);
  verseContentWrapper.appendChild(chapterNavSidebar);
  readingBlock.appendChild(verseContentWrapper);

  // Populate chapter navigation sidebar
  renderChapterNavSidebar(verses, highlightedVerses, highlightedVerseKinds, chapterNumber, verseList, updateVerseHighlight);

  // Add event listeners for verse navigation (now that verseList exists)
  prevVerseBtn.addEventListener("click", () => {
    const currentIdx = highlightedVersesArray.indexOf(selectedReadReference?.verse);
    if (currentIdx > 0) {
      const prevVerse = highlightedVersesArray[currentIdx - 1];
      updateVerseHighlight(verseList, prevVerse);
    }
  });

  nextVerseBtn.addEventListener("click", () => {
    const currentIdx = highlightedVersesArray.indexOf(selectedReadReference?.verse);
    if (currentIdx < highlightedVersesArray.length - 1) {
      const nextVerse = highlightedVersesArray[currentIdx + 1];
      updateVerseHighlight(verseList, nextVerse);
    }
  });

  scrollToVerse(verseList, selectedRow || firstTopicRow);
};

// Verses state: a flat, book-grouped reading list of every verse for the
// current topic across the whole Bible (canonical Genesis -> Revelation
// order), with no pin-lines - just the verses themselves. Each row jumps to
// the Chapter state at that exact verse when clicked.
// ---- Verses mini-map --------------------------------------------------------
// A strip across the top of the Verses state: the whole Bible left to right
// (book segments at their true verse lengths, see getVerseIndex), a tick for
// every verse in the list, and the verses currently on screen lit up - so a
// long list always shows where in the Bible you are. In Bible order the
// on-screen verses form one window, drawn as a band; grouped by subtopic
// they are scattered, so only their ticks light up. Clicking the strip
// scrolls the list to the nearest verse. One canvas: a big topic has
// thousands of ticks and the lit set changes on every scroll frame.
const versesMiniMap = { rows: [], contiguous: true, listEl: null, frame: 0, listening: false };
const VERSES_MINIMAP_HEIGHT = 26;

// Indexes of the first and last rows on screen (rows are in DOM order, so
// their vertical positions only increase - binary search, no full scan).
const getMiniMapVisibleRows = () => {
  const { rows, listEl } = versesMiniMap;
  if (!rows.length || !listEl) return null;
  const listRect = listEl.getBoundingClientRect();
  const top = Math.max(listRect.top, 0);
  const bottom = Math.min(listRect.bottom, window.innerHeight);
  if (bottom <= top) return null;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].el.getBoundingClientRect().bottom > top) hi = mid; else lo = mid + 1;
  }
  const first = lo;
  hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid].el.getBoundingClientRect().top < bottom) lo = mid; else hi = mid - 1;
  }
  return rows[first].el.getBoundingClientRect().top < bottom ? [first, lo] : null;
};

const drawVersesMiniMap = () => {
  versesMiniMap.frame = 0;
  const wrap = document.getElementById("verses-minimap");
  const canvas = wrap ? wrap.querySelector("canvas") : null;
  const index = getVerseIndex();
  if (!canvas || !index || wrap.hidden) return;
  const W = canvas.clientWidth;
  const H = VERSES_MINIMAP_HEIGHT;
  if (!W) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const xOf = (ordinal) => (ordinal / index.total) * W;

  BOOK_ORDER.forEach((bookId, i) => {
    const book = index.books[bookId];
    if (!book || !book.total) return;
    const rgb = NT_BOOK_IDS.has(bookId) ? "80, 235, 255" : "255, 188, 90";
    ctx.fillStyle = `rgba(${rgb}, ${i % 2 ? 0.16 : 0.27})`;
    ctx.fillRect(xOf(book.start), 0, Math.max((book.total / index.total) * W - 0.5, 0.5), H);
  });

  ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
  versesMiniMap.rows.forEach((row) => ctx.fillRect(Math.round(xOf(row.ordinal)), 7, 1, H - 14));

  const captionEl = document.getElementById("verses-minimap-caption");
  const range = getMiniMapVisibleRows();
  if (!range) {
    if (captionEl) captionEl.textContent = "";
    return;
  }
  const [first, last] = range;
  if (versesMiniMap.contiguous) {
    const x1 = xOf(versesMiniMap.rows[first].ordinal);
    const x2 = xOf(versesMiniMap.rows[last].ordinal);
    // A soft wash plus a line underneath: the stretch of the Bible that the
    // verses on screen span. (It was a white outline, which read as a
    // selection box around a group of books.)
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    ctx.fillRect(x1 - 2, 0, Math.max(x2 - x1, 0) + 4, H);
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fillRect(x1 - 2, H - 2, Math.max(x2 - x1, 0) + 4, 2);
  }
  ctx.fillStyle = "#ffffff";
  for (let i = first; i <= last; i += 1) {
    ctx.fillRect(Math.round(xOf(versesMiniMap.rows[i].ordinal)) - 0.5, 0, 2, H);
  }
  if (captionEl) {
    const from = versesMiniMap.rows[first].ref;
    const to = versesMiniMap.rows[last].ref;
    captionEl.textContent = versesMiniMap.contiguous
      ? (first === last ? `On screen: ${from}` : `On screen (underlined): ${from} to ${to}`)
      : `On screen: ${last - first + 1} verses, lit on the strip`;
  }
};

const scheduleVersesMiniMapDraw = () => {
  if (versesMiniMap.frame || getCurrentState() !== 4) return;
  versesMiniMap.frame = requestAnimationFrame(drawVersesMiniMap);
};

// Called at the end of renderVersesView with the rows it just built.
const setupVersesMiniMap = (listEl, rows, contiguous) => {
  const wrap = document.getElementById("verses-minimap");
  if (!wrap) return;
  versesMiniMap.rows = rows;
  versesMiniMap.contiguous = contiguous;
  versesMiniMap.listEl = listEl;
  wrap.hidden = rows.length === 0;
  if (!versesMiniMap.listening) {
    versesMiniMap.listening = true;
    listEl.addEventListener("scroll", scheduleVersesMiniMapDraw, { passive: true });
    window.addEventListener("scroll", scheduleVersesMiniMapDraw, { passive: true });
    window.addEventListener("resize", scheduleVersesMiniMapDraw);
    const canvas = wrap.querySelector("canvas");
    const ordinalAt = (e) => {
      const rect = canvas.getBoundingClientRect();
      const index = getVerseIndex();
      return index ? ((e.clientX - rect.left) / rect.width) * index.total : 0;
    };
    canvas.addEventListener("click", (e) => {
      const target = ordinalAt(e);
      let best = null;
      versesMiniMap.rows.forEach((row) => {
        if (!best || Math.abs(row.ordinal - target) < Math.abs(best.ordinal - target)) best = row;
      });
      if (best) best.el.scrollIntoView({ block: "center" });
    });
    canvas.addEventListener("mousemove", (e) => {
      const index = getVerseIndex();
      if (!index) return;
      const target = ordinalAt(e);
      const bookId = BOOK_ORDER.find((id) => {
        const book = index.books[id];
        return book && target >= book.start && target < book.start + book.total;
      });
      canvas.title = bookId ? `${BOOK_NAMES[bookId] || bookId}. Click to scroll to the nearest verse` : "";
    });
  }
  scheduleVersesMiniMapDraw();
};

// What the Verses state lists while a comparison is running: the current
// topic's verses (the default, and all it shows otherwise), the pinned
// topic's, or both merged. Session only, like the pin itself.
let versesCompareShow = "current"; // "current" | "pinned" | "both"

// Builds the Verses-state list for the "pinned" and "both" choices. Every
// record is tagged a (current topic), b (pinned) or ab (in both) so its row
// can carry the compare colours; the result is in Bible order.
const mergeCompareVerseLists = (currentList, pinnedModel, mode) => {
  const pinned = [];
  BOOK_ORDER.forEach((bookId) => {
    const bookHits = pinnedModel.books[bookId];
    if (!bookHits) return;
    bookHits.verses.forEach((hit) => {
      pinned.push({
        bookId,
        refText: hit.ref,
        chapter: hit.chapter,
        verse: hit.verse,
        absoluteVerse: hit.ordinal,
        subtopics: hit.subtopics,
        rawRefs: [hit.ref],
        wholeChapter: hit.wholeChapter,
        compareTag: "b"
      });
    });
  });
  if (mode === "pinned") return pinned;

  const keyOf = (v) => `${v.bookId}|${v.chapter}|${v.verse}`;
  const byKey = new Map();
  currentList.forEach((v) => byKey.set(keyOf(v), { ...v, compareTag: "a" }));
  pinned.forEach((v) => {
    const existing = byKey.get(keyOf(v));
    if (existing) {
      existing.compareTag = "ab";
      existing.subtopics = [...new Set([...existing.subtopics, ...v.subtopics])];
    } else {
      byKey.set(keyOf(v), v);
    }
  });
  const bookRank = new Map(BOOK_ORDER.map((id, index) => [id, index]));
  return Array.from(byKey.values()).sort((a, b) =>
    (bookRank.get(a.bookId) - bookRank.get(b.bookId)) || (a.chapter - b.chapter) || (a.verse - b.verse));
};

const renderVersesView = (topic = null) => {
  const listEl = document.getElementById("verses-list");
  // Hidden until this render has rows for it (setupVersesMiniMap below);
  // the early returns for "no topic" leave it hidden.
  const miniMapWrap = document.getElementById("verses-minimap");
  if (miniMapWrap) miniMapWrap.hidden = true;
  const topicEl = document.getElementById("verses-current-topic");
  const countEl = document.getElementById("verses-total-count");
  const metaEl = document.getElementById("verses-meta");
  if (!listEl || !topicEl || !countEl || !metaEl) return;

  topicEl.textContent = getCurrentTopicDisplayText();
  // Affordance first: its info badge adds width that the fit must account for.
  applyTopicBioAffordance(topicEl);
  fitTextToWidth(topicEl);
  setSourceLabel("Berean Standard Bible");
  setPinnedLegendGenre(null);

  listEl.innerHTML = "";

  const sortEl = document.getElementById("verses-sort");
  const topicData = topic ? topicsData[topic] : null;
  if (!topicData || !topicData.references) {
    if (sortEl) sortEl.hidden = true;
    countEl.textContent = "";
    metaEl.textContent = topic
      ? "No verses found for this topic."
      : "Select a topic to see every verse in Bible order";
    return;
  }

  if (document.body.classList.contains("verses-unvisited")) {
    document.body.classList.remove("verses-unvisited");
    writeStoredFlag(STORED_VERSES_VISITED_KEY, "1");
  }

  // The sort choice only exists while there is something to group by: the
  // topic has subtopics and none is selected (a selected subtopic is already
  // a single group, shown flat in Bible order).
  // While comparing, the list can show the pinned topic's verses or both
  // (the switch is in the header's compare line). Those two are always in
  // Bible order: the subtopic groups belong to the current topic only.
  const listCompareModel = getActiveCompareModel();
  const showMode = listCompareModel ? versesCompareShow : "current";
  const canGroup = subtopicFilterInfo.enabled && !selectedSubtopic && showMode === "current";
  const useGroups = canGroup && versesSortMode === "subtopic";
  if (sortEl) {
    sortEl.hidden = !canGroup;
    sortEl.querySelectorAll("[data-verses-sort]").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.versesSort === versesSortMode ? "true" : "false");
    });
  }

  let orderedBookIds = getOrderedReferencedBookIds(topic);
  let flatVerses = getVisibleTopicVerseRefs(topic);
  if (showMode !== "current") {
    flatVerses = mergeCompareVerseLists(flatVerses, listCompareModel, showMode);
    orderedBookIds = [...new Set(flatVerses.map((v) => v.bookId))];
  }
  const fragment = document.createDocumentFragment();
  const totalCount = flatVerses.length;
  let groupCount = 0;

  const appendHeading = (text, count = null) => {
    const heading = document.createElement("h3");
    heading.className = "verses-book-heading";
    heading.textContent = text;
    if (count !== null) {
      heading.classList.add("verses-group-heading");
      const countSpan = document.createElement("span");
      countSpan.className = "verses-group-count";
      countSpan.textContent = String(count);
      heading.appendChild(countSpan);
    }
    fragment.appendChild(heading);
  };

  // Every row with its whole-Bible position, for the mini-map strip.
  const miniMapRows = [];
  const miniMapIndex = getVerseIndex();

  // hiddenNotes: raw subtopic strings already stated by the group heading
  // above this row, so the row's own note doesn't repeat them.
  const appendVerse = (v, hiddenNotes = null) => {
    const verseText = getVerseText(v.bookId, v.chapter, v.verse);
    const subtopicText = (hiddenNotes ? v.subtopics.filter((raw) => !hiddenNotes.has(raw)) : v.subtopics).join("; ");

    const item = document.createElement("div");
    item.className = "verses-list-item";
    item.tabIndex = 0;
    const miniMapBook = miniMapIndex ? miniMapIndex.books[v.bookId] : null;
    if (miniMapBook && miniMapBook.chapterStart[v.chapter - 1] !== undefined) {
      miniMapRows.push({
        el: item,
        ordinal: miniMapBook.chapterStart[v.chapter - 1] + v.verse - 1,
        ref: `${BOOK_NAMES[v.bookId] || v.bookId} ${v.chapter}:${v.verse}`
      });
    }
    item.setAttribute("role", "button");
    const kind = getReferenceKindFromData({ subtopics: v.subtopics, refs: v.rawRefs, bookId: v.bookId });
    applyReferenceKindClass(item, "verses-list-item", kind);
    if (v.compareTag) item.classList.add(`verses-list-item--cmp-${v.compareTag}`);

    const refEl = document.createElement("div");
    refEl.className = "verses-list-ref";
    refEl.textContent = v.refText;
    item.appendChild(refEl);

    const textEl = document.createElement("div");
    textEl.className = "verses-list-text";
    textEl.textContent = verseText || "Verse text unavailable.";
    item.appendChild(textEl);

    if (subtopicText) {
      const noteEl = document.createElement("div");
      noteEl.className = "verses-list-note";
      noteEl.textContent = subtopicText;
      item.appendChild(noteEl);
    }

    const jumpToChapter = () => openChapterInState3(v.bookId, v.chapter, v.verse);
    item.addEventListener("click", jumpToChapter);
    item.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        jumpToChapter();
      }
    });

    fragment.appendChild(item);
  };

  // Every verse gets its own row, including the verses of a chapter the
  // source cites as a whole ("Psalm 50"): the Verses state is where a topic's
  // verses are read through, so nothing is folded away. (Whole-chapter runs
  // were briefly collapsed into one row each in Nov 2026; Danny preferred
  // the full list.)
  const appendVerses = (list, hiddenNotes = null) => {
    list.forEach((v) => appendVerse(v, hiddenNotes));
  };

  if (useGroups) {
    // Groups in the subtopic dropdown's own order (most verses first), so
    // the list and the dropdown read as one index. flatVerses is already in
    // Bible order, so each bucket is too. A verse tagged with several
    // subtopics appears under each; one tagged with none that qualifies
    // (e.g. a Custom Dataset verse with only a one-off note) lands in a
    // trailing "Other verses" group rather than vanishing.
    const optionByRaw = new Map();
    subtopicFilterInfo.options.forEach((option) => {
      option.rawKeys.forEach((raw) => optionByRaw.set(raw, option));
    });
    const buckets = new Map(subtopicFilterInfo.options.map((option) => [option, []]));
    const ungrouped = [];
    flatVerses.forEach((v) => {
      const matched = new Set();
      v.subtopics.forEach((raw) => {
        const option = optionByRaw.get(raw);
        if (option) matched.add(option);
      });
      if (matched.size === 0) ungrouped.push(v);
      matched.forEach((option) => buckets.get(option).push(v));
    });

    const redundantPrefix = `${topic}: `.toLowerCase();
    buckets.forEach((verses, option) => {
      if (verses.length === 0) return;
      groupCount += 1;
      const label = option.label.toLowerCase().startsWith(redundantPrefix)
        ? option.label.slice(redundantPrefix.length)
        : option.label;
      appendHeading(label, verses.length);
      appendVerses(verses, option.rawKeys);
    });
    if (ungrouped.length > 0) {
      appendHeading("Other verses", ungrouped.length);
      appendVerses(ungrouped);
    }
  } else {
    // One book at a time, so a whole-chapter run can't span two books.
    let start = 0;
    while (start < flatVerses.length) {
      const currentBookId = flatVerses[start].bookId;
      let end = start + 1;
      while (end < flatVerses.length && flatVerses[end].bookId === currentBookId) end += 1;
      appendHeading(BOOK_NAMES[currentBookId] || currentBookId);
      appendVerses(flatVerses.slice(start, end));
      start = end;
    }
  }

  listEl.appendChild(fragment);
  setupVersesMiniMap(listEl, miniMapRows, !useGroups);

  const bookCount = orderedBookIds.length;
  if (totalCount > 0) {
    countEl.textContent = `${totalCount} verse${totalCount !== 1 ? "s" : ""}`;
    metaEl.textContent = useGroups
      ? `${totalCount} verse${totalCount !== 1 ? "s" : ""} in ${groupCount} subtopic${groupCount !== 1 ? "s" : ""}`
      : `${totalCount} verse${totalCount !== 1 ? "s" : ""} across ${bookCount} book${bookCount !== 1 ? "s" : ""}`;
  } else {
    countEl.textContent = "";
    metaEl.textContent = "No verses found for this topic.";
  }
};

const renderChapterNavSidebar = (verses, highlightedVerses, highlightedVerseKinds, chapterNumber, verseList, updateVerseHighlight) => {
  const sidebar = document.getElementById("chapter-nav-sidebar");
  if (!sidebar) return;

  sidebar.innerHTML = "";

  if (!verses || verses.length === 0) return;

  const track = document.createElement("div");
  track.className = "chapter-nav-track";

  // Group adjacent highlighted verses into ranges
  const highlightedArray = Array.from(highlightedVerses).sort((a, b) => a - b);
  const ranges = [];
  let currentRange = null;

  highlightedArray.forEach((verseNum) => {
    if (!currentRange || verseNum !== currentRange.end + 1) {
      if (currentRange) ranges.push(currentRange);
      currentRange = { start: verseNum, end: verseNum };
    } else {
      currentRange.end = verseNum;
    }
  });
  if (currentRange) ranges.push(currentRange);

  // Create indicators for each verse (or range)
  const totalVerses = verses.length;
  
  // If we have highlighted verses, create indicators for ranges
  if (ranges.length > 0) {
    ranges.forEach((range) => {
      const startPercent = ((range.start - 1) / totalVerses) * 100;
      const endPercent = (range.end / totalVerses) * 100;
      const heightPercent = endPercent - startPercent;
      
      const indicator = document.createElement("div");
      indicator.className = "chapter-nav-indicator is-topic";
      if (range.end > range.start) {
        indicator.classList.add("is-range");
      }

      let rangeKind = null;
      for (let verseNum = range.start; verseNum <= range.end; verseNum += 1) {
        const kind = highlightedVerseKinds && typeof highlightedVerseKinds.get === "function"
          ? highlightedVerseKinds.get(verseNum)
          : null;
        rangeKind = mergeReferenceKinds(rangeKind, kind);
      }
      applyReferenceKindClass(indicator, "chapter-nav-indicator", rangeKind);

      indicator.style.top = `${startPercent}%`;
      indicator.style.height = `${heightPercent}%`;
      indicator.dataset.verseStart = range.start;
      indicator.dataset.verseEnd = range.end;
      
      indicator.addEventListener("click", () => {
        updateVerseHighlight(verseList, range.start);
      });
      
      track.appendChild(indicator);
    });
  }

  // Create current position marker
  const positionMarker = document.createElement("div");
  positionMarker.className = "chapter-nav-position";
  positionMarker.style.top = "0%";
  
  // Update position marker based on scroll
  const updatePositionMarker = () => {
    if (!verseList) return;
    
    const scrollPercent = (verseList.scrollTop / (verseList.scrollHeight - verseList.clientHeight)) * 100;
    positionMarker.style.top = `${Math.max(0, Math.min(100, scrollPercent))}%`;
  };

  // Scroll event listener
  if (verseList) {
    verseList.addEventListener("scroll", updatePositionMarker);
    updatePositionMarker();
  }

  // Drag functionality
  let isDragging = false;
  let trackRect = null;

  const onDragStart = (e) => {
    isDragging = true;
    trackRect = track.getBoundingClientRect();
    e.preventDefault();
  };

  const onDragMove = (e) => {
    if (!isDragging || !trackRect || !verseList) return;
    
    const clientY = e.type.includes('touch') ? e.touches[0].clientY : e.clientY;
    const relativeY = clientY - trackRect.top;
    const percent = Math.max(0, Math.min(1, relativeY / trackRect.height));
    
    const scrollTarget = percent * (verseList.scrollHeight - verseList.clientHeight);
    verseList.scrollTop = scrollTarget;
    
    e.preventDefault();
  };

  const onDragEnd = () => {
    isDragging = false;
    trackRect = null;
  };

  positionMarker.addEventListener("mousedown", onDragStart);
  positionMarker.addEventListener("touchstart", onDragStart, { passive: false });
  
  window.addEventListener("mousemove", onDragMove);
  window.addEventListener("touchmove", onDragMove, { passive: false });
  
  window.addEventListener("mouseup", onDragEnd);
  window.addEventListener("touchend", onDragEnd);

  track.appendChild(positionMarker);
  sidebar.appendChild(track);
};

const updateBookGenreFooter = (genre = null, bookName = null) => {
  console.log('[updateBookGenreFooter] Called with genre:', genre, 'bookName:', bookName);
  const legendEl = document.getElementById("genre-legend");
  if (!legendEl) {
    console.log('[updateBookGenreFooter] legendEl not found!');
    return;
  }
  const existingIndicator = legendEl.querySelector(".book-genre-indicator");
  if (existingIndicator) existingIndicator.remove();
  if (!genre) return;

  const genreLabel = GENRE_LABELS[genre] || genre;
  const indicator = document.createElement("span");
  indicator.className = "book-genre-indicator";
  indicator.setAttribute("data-genre", genre);
  const displayText = bookName ? `${bookName} • ${genreLabel}` : genreLabel;
  indicator.textContent = displayText;
  console.log('[updateBookGenreFooter] Inserting indicator with text:', displayText);
  legendEl.insertBefore(indicator, legendEl.firstChild);
};

const loadBooks = async () => {
  try {
    const response = await fetch("data/books-summary.json");
    if (!response.ok) throw new Error("Missing data");
    const data = await response.json();
    if (!data || !Array.isArray(data.books) || data.books.length === 0) {
      throw new Error("No books");
    }
    return data.books;
  } catch (error) {
    return fallbackBooks;
  }
};

const loadVerseCounts = async () => {
  try {
    const response = await fetch("data/book-verse-counts.json");
    if (!response.ok) throw new Error("Missing verse counts");
    const data = await response.json();
    if (!data || !data.books) throw new Error("Invalid verse counts data");
    return data.books;
  } catch (error) {
    console.warn("Failed to load verse counts");
    return {};
  }
};

const loadCharacterCounts = async () => {
  try {
    const response = await fetch("data/book-character-counts.json");
    if (!response.ok) throw new Error("Missing character counts");
    const data = await response.json();
    if (!data || !data.books) throw new Error("Invalid character counts data");
    return data.books;
  } catch (error) {
    console.warn("Failed to load character counts");
    return {};
  }
};

const loadBible = async () => {
  try {
    const response = await fetch("data/bible.json");
    if (!response.ok) throw new Error("Missing bible data");
    const data = await response.json();
    if (!data || !data.books) throw new Error("Invalid bible data");
    // Index by book ID for quick lookup
    const indexed = {};
    data.books.forEach((book) => {
      indexed[book.id] = book;
    });
    return indexed;
  } catch (error) {
    console.warn("Failed to load bible text data");
    return {};
  }
};

const loadBookSummaries = async () => {
  try {
    const response = await fetch("data/book-summaries.json");
    if (!response.ok) throw new Error("Missing book summaries");
    const data = await response.json();
    return data || {};
  } catch (error) {
    console.warn("Failed to load book summaries:", error);
    return {};
  }
};

const boot = async () => {
  if (!treemapEl) return;
  booksData = await loadBooks();
  verseCounts = await loadVerseCounts();
  characterCounts = await loadCharacterCounts();
  bibleData = await loadBible();
  bookSummaries = await loadBookSummaries();

  // Deep-link support: ?dataset=<mode>&topic=<name> overrides whatever was
  // last stored locally, so a shared link always lands on the right topic.
  const urlParams = new URLSearchParams(window.location.search);
  // A shared verse link (?refs=...) wins over dataset/topic params.
  const bootSharedLink = readSharedLink(urlParams);
  const urlDatasetMode = bootSharedLink ? SHARED_DATASET_MODE : urlParams.get("dataset");
  const urlTopic = bootSharedLink ? SHARED_TOPIC_NAME : urlParams.get("topic");

  if (topicInput) {
    const storedDatasetMode = getStoredDatasetMode();
    if (urlDatasetMode && DATASET_CONFIG[urlDatasetMode]) {
      activeDatasetMode = urlDatasetMode;
    } else if (storedDatasetMode && DATASET_CONFIG[storedDatasetMode] && storedDatasetMode !== SHARED_DATASET_MODE) {
      activeDatasetMode = storedDatasetMode;
    }
    if (datasetModeSelect) {
      datasetModeSelect.value = activeDatasetMode;
    }
    updateDatasetUI();

    await loadTopics();

    if (datasetModeSelect) {
      datasetModeSelect.addEventListener("change", (e) => {
        const nextMode = e.target.value;
        if (!DATASET_CONFIG[nextMode] || (nextMode === SHARED_DATASET_MODE && !sharedLink)) {
          e.target.value = activeDatasetMode;
          return;
        }
        switchDataset(nextMode);
      });
    }
    
    // Listen for topic selection changes
    topicInput.addEventListener("change", (e) => {
      // `change` fires when the field loses focus after typing - i.e. on the
      // mousedown of whatever the user clicks next. If the topic it names is
      // already the selected one (picked from the list, or Enter), there is
      // nothing to apply, and re-rendering here would replace the element
      // under the cursor between mousedown and mouseup, so that click never
      // happened: the first click on a chapter square after choosing a topic
      // did nothing.
      const resolvedOnChange = resolveTopicKey(e.target.value);
      if (resolvedOnChange && resolvedOnChange === selectedTopic) {
        closeMobileMenu();
        return;
      }
      applyTopicSelection(e.target.value, { commit: true });
      closeMobileMenu();
    });

    // Also listen for input changes (for the suggestion dropdown)
    topicInput.addEventListener("input", (e) => {
      // Typing a new search term means the user is done with the current
      // topic's subcategory list - close it so the topic suggestions it was
      // covering are visible again, instead of leaving both open at once.
      hideSubtopicSuggestions();
      renderTopicSuggestions(e.target.value);
      applyTopicSelection(e.target.value, { commit: false });
    });

    // Arrow keys move the highlighted suggestion; Enter selects the
    // highlighted one, or (nothing arrowed to yet, but there's a non-empty
    // search term with the list open) the top suggestion - matches the usual
    // search-box convention of Enter picking the best match. An empty field
    // falls through to the commit branch below instead, which clears the
    // topic - otherwise clearing the field and pressing Enter would
    // re-select whatever's first in the now-blank-query suggestion list
    // instead of actually clearing.
    topicInput.addEventListener("keydown", (e) => {
      const list = getTopicSuggestionsList();
      const isOpen = list && !list.hidden;
      if (e.key === "ArrowDown") {
        if (!isOpen) renderTopicSuggestions(topicInput.value);
        if (topicSuggestionNames.length > 0) {
          e.preventDefault();
          const next = topicSuggestionActiveIndex + 1 >= topicSuggestionNames.length ? 0 : topicSuggestionActiveIndex + 1;
          highlightTopicSuggestion(next);
        }
        return;
      }
      if (e.key === "ArrowUp") {
        if (isOpen && topicSuggestionNames.length > 0) {
          e.preventDefault();
          const next = topicSuggestionActiveIndex - 1 < 0 ? topicSuggestionNames.length - 1 : topicSuggestionActiveIndex - 1;
          highlightTopicSuggestion(next);
        }
        return;
      }
      if (e.key === "Escape") {
        if (isOpen) hideTopicSuggestions();
        return;
      }
      if (e.key === "Enter") {
        if (isOpen && topicInput.value.trim() !== "" && topicSuggestionNames.length > 0) {
          e.preventDefault();
          const index = topicSuggestionActiveIndex >= 0 ? topicSuggestionActiveIndex : 0;
          selectTopicSuggestion(topicSuggestionNames[index]);
          return;
        }
        applyTopicSelection(e.target.value, { commit: true });
        hideTopicSuggestions();
        closeMobileMenu();
      }
    });

    // Show suggestions on focus. Hide on blur, but delayed - a tap/click on a
    // suggestion fires its own click handler right after this blur, and the
    // list needs to still be in the DOM for that click to land.
    //
    // The delayed hide is cancelled on the next focus so it can't fire after
    // the input has already been refocused (e.g. clicking the clear button
    // blurs the input, then immediately refocuses it) - otherwise the
    // freshly-rendered list would flash open and then vanish 150ms later.
    //
    // Focus also selects the whole current value (standard search-box /
    // address-bar convention) so the next keystroke replaces the current
    // topic - the user never has to find the × first - and, since the field
    // is now effectively blank for their next keystroke, the dropdown shows
    // the blank-query list (top-N sample + its caption) rather than the one
    // or two entries matching the current topic's own name. A mouse click
    // fires mouseup after focus, and the browser's default mouseup would
    // collapse that selection to a caret - preventDefault on that one
    // mouseup keeps it (the flag is cleared so later clicks place the caret
    // normally).
    let topicSuggestionsHideTimer = null;
    let keepSelectAllOnMouseUp = false;
    topicInput.addEventListener("focus", () => {
      if (topicSuggestionsHideTimer) {
        window.clearTimeout(topicSuggestionsHideTimer);
        topicSuggestionsHideTimer = null;
      }
      hideSubtopicSuggestions();
      if (topicInput.value) {
        topicInput.select();
        keepSelectAllOnMouseUp = true;
      }
      renderTopicSuggestions("");
    });
    topicInput.addEventListener("mouseup", (e) => {
      if (!keepSelectAllOnMouseUp) return;
      keepSelectAllOnMouseUp = false;
      e.preventDefault();
    });
    // Clicking a field that is already focused fires no focus event, so
    // the list would stay closed after Escape or after picking an item
    // (which keeps focus). Reopen it, filtered by the current text - the
    // user is editing in place here, not starting over, so no select-all.
    topicInput.addEventListener("click", () => {
      const list = getTopicSuggestionsList();
      if (list && !list.hidden) return;
      hideSubtopicSuggestions();
      renderTopicSuggestions(topicInput.value);
    });
    topicInput.addEventListener("blur", () => {
      topicSuggestionsHideTimer = window.setTimeout(() => {
        hideTopicSuggestions();
        topicSuggestionsHideTimer = null;
      }, 150);
    });

    // The initial topic/subtopic resolution below is page load, not a new
    // user action - isRestoringHistory keeps it from pushing real history
    // entries (syncHistory no-ops while this is true, same as a popstate
    // restore). The one normalizing replace near the end of boot() stamps
    // the final, settled position onto the initial entry instead.
    isRestoringHistory = true;
    try {
      const linkedTopic = urlTopic ? resolveTopicKey(urlTopic) : null;
      const storedTopic = resolveTopicKey(getStoredTopic());
      if (linkedTopic) {
        applyTopicSelection(linkedTopic, { commit: true });
      } else if (storedTopic) {
        applyTopicSelection(storedTopic, { commit: true });
      } else {
        const initialTopic = getDatasetDefaultTopic(activeDatasetMode) || "";
        applyTopicSelection(initialTopic, { commit: true });
      }

      // Deep-link support for &subtopic= - only meaningful once the topic
      // above has resolved and subtopicFilterInfo reflects it, and only when
      // the linked value is actually one of that topic's options.
      const urlSubtopic = urlParams.get("subtopic");
      if (urlSubtopic && subtopicFilterInfo.enabled && subtopicFilterInfo.optionsByLabel.has(urlSubtopic)) {
        selectedSubtopic = urlSubtopic;
        updateCurrentTopicLabel();
        renderSubtopicFilterControl();
        renderCurrentState();
      }
    } finally {
      isRestoringHistory = false;
    }
  }

  if (topicClearBtn) {
    topicClearBtn.addEventListener("click", () => {
      applyTopicSelection(null, { commit: true });
      // Focus the now-empty field - the focus handler renders the
      // suggestion dropdown fresh with the full topic list.
      if (topicInput) topicInput.focus();
    });
  }

  if (topicSubtopicToggleBtn) {
    topicSubtopicToggleBtn.addEventListener("click", () => {
      const list = getSubtopicSuggestionsList();
      if (list && !list.hidden) {
        hideSubtopicSuggestions();
      } else {
        hideTopicSuggestions();
        renderSubtopicSuggestions();
      }
    });
  }

  if (topicSuggestionsToggleBtn) {
    topicSuggestionsToggleBtn.addEventListener("click", () => {
      const list = getTopicSuggestionsList();
      if (list && !list.hidden) {
        hideTopicSuggestions();
        topicInput.blur();
      } else {
        hideSubtopicSuggestions();
        topicInput.focus();
      }
    });
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest(".topic-input-wrap")) return;
    hideSubtopicSuggestions();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideSubtopicSuggestions();
  });

  // Verses state (state 4): ArrowUp/ArrowDown and PageUp/PageDown scroll
  // #verses-list directly. The list is its own scroll container (see
  // .verses-list in css/style.css), and the page itself does not scroll on
  // desktop, so native arrow-key scrolling has nothing to act on unless an
  // element inside the list happens to be focused - and after dragging the
  // state slider, focus is on the slider, where Up/Down change the state
  // instead. Left/Right are left alone so the slider still moves by keyboard.
  // Typing fields, selects, open modals and the mobile layout (where the
  // list is not a scroller and the page scrolls natively) all fall through.
  const VERSES_KEY_SCROLL_STEP = 64;
  document.addEventListener("keydown", (e) => {
    if (getCurrentState() !== 4) return;
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const isArrow = e.key === "ArrowDown" || e.key === "ArrowUp";
    const isPage = e.key === "PageDown" || e.key === "PageUp";
    if (!isArrow && !isPage) return;
    const target = e.target;
    if (target instanceof Element) {
      const tag = target.tagName;
      if (target.isContentEditable || tag === "TEXTAREA" || tag === "SELECT") return;
      if (tag === "INPUT" && target !== stateSlider) return;
    }
    if (document.querySelector(".verse-modal-overlay")) return;
    const listEl = document.getElementById("verses-list");
    if (!listEl || listEl.scrollHeight <= listEl.clientHeight + 1) return;
    const overflowY = getComputedStyle(listEl).overflowY;
    if (overflowY !== "auto" && overflowY !== "scroll") return;
    e.preventDefault();
    const direction = e.key === "ArrowDown" || e.key === "PageDown" ? 1 : -1;
    const step = isPage ? Math.max(listEl.clientHeight - 48, 48) : VERSES_KEY_SCROLL_STEP;
    listEl.scrollBy({ top: direction * step, behavior: e.repeat ? "auto" : "smooth" });
  });

  if (topicRandomBtn) {
    topicRandomBtn.addEventListener("click", () => {
      const randomTopic = pickRandomTopic();
      if (randomTopic) {
        applyTopicSelection(randomTopic, { commit: true });
      }
    });
  }

  // "About" lives in .header-links (inside the hamburger panel on mobile,
  // hence the closeMobileMenu). The title itself is a plain link home.
  if (aboutLinkBtn) {
    aboutLinkBtn.addEventListener("click", () => {
      closeMobileMenu();
      showAboutModal();
    });
  }

  // Topic Back/Forward are just the real browser history now - every topic/
  // subtopic/dataset change pushes a real entry (see syncHistory), so these
  // buttons are plain shortcuts for the same navigation the browser's own
  // Back/Forward buttons (and a mouse's side buttons) already do. The actual
  // restore work happens once, in the popstate handler below, via
  // applyUrlTopicState - not here.
  if (topicBackBtn) {
    topicBackBtn.addEventListener("click", () => history.back());
  }

  if (topicForwardBtn) {
    topicForwardBtn.addEventListener("click", () => history.forward());
  }

  if (topicPrevBtn) {
    topicPrevBtn.addEventListener("click", () => {
      const eligible = allTopicNames.filter((name) => !isProphecyAggregateTopic(name));
      const currentIndex = selectedTopic ? eligible.indexOf(selectedTopic) : -1;
      if (currentIndex <= 0) return;
      applyTopicSelection(eligible[currentIndex - 1], { commit: true });
      closeMobileMenu();
    });
  }

  if (topicNextBtn) {
    topicNextBtn.addEventListener("click", () => {
      const eligible = allTopicNames.filter((name) => !isProphecyAggregateTopic(name));
      const currentIndex = selectedTopic ? eligible.indexOf(selectedTopic) : -1;
      if (currentIndex === -1 || currentIndex >= eligible.length - 1) return;
      applyTopicSelection(eligible[currentIndex + 1], { commit: true });
      closeMobileMenu();
    });
  }

  if (topicCopyVersesBtn) {
    // innerHTML (not textContent) so the SVG icon markup survives the
    // temporary "copied" swap below and can be restored afterward.
    const copyVersesDefaultMarkup = topicCopyVersesBtn.innerHTML;
    let copyVersesResetTimer = null;
    topicCopyVersesBtn.addEventListener("click", async () => {
      if (!selectedTopic) return;
      const refs = getVisibleTopicVerseRefs(selectedTopic).map((v) => v.refText);
      if (refs.length === 0) return;
      const value = JSON.stringify(refs); // e.g. ["John 3:16","Romans 8:28"]
      try {
        await navigator.clipboard.writeText(value);
        topicCopyVersesBtn.textContent = "✅";
      } catch (error) {
        // Clipboard API unavailable/denied - icon-only button, nothing to
        // fall back to showing the value in.
      }
      if (copyVersesResetTimer) clearTimeout(copyVersesResetTimer);
      copyVersesResetTimer = setTimeout(() => {
        topicCopyVersesBtn.innerHTML = copyVersesDefaultMarkup;
      }, 1500);
    });
  }

  if (topicVerseListBtn) {
    const verseListDefaultMarkup = topicVerseListBtn.innerHTML;
    const verseListDefaultTitle = topicVerseListBtn.title;
    let verseListWarnTimer = null;
    topicVerseListBtn.addEventListener("click", () => {
      if (!selectedTopic) return;
      const allRefs = getVisibleTopicVerseRefs(selectedTopic).map((v) => v.refText);
      if (allRefs.length === 0) return;
      const truncated = allRefs.length > VERSELIST_MAX_REFS;
      const refs = truncated ? allRefs.slice(0, VERSELIST_MAX_REFS) : allRefs;

      const params = new URLSearchParams();
      params.set("refs", refs.join(";"));
      params.set("order", "bible");
      params.set("title", selectedTopic);
      window.open(`${VERSELIST_BASE_URL}#${params.toString()}`, "_blank", "noopener");

      if (truncated) {
        topicVerseListBtn.textContent = "⚠";
        topicVerseListBtn.title = `Showing first ${VERSELIST_MAX_REFS} of ${allRefs.length} verses — use Copy for the full list`;
        if (verseListWarnTimer) clearTimeout(verseListWarnTimer);
        verseListWarnTimer = setTimeout(() => {
          topicVerseListBtn.innerHTML = verseListDefaultMarkup;
          topicVerseListBtn.title = verseListDefaultTitle;
        }, 3500);
      }
    });
  }

  // Any button with data-copy-value gets the same click-to-copy behavior -
  // the Chapter and Verses reading sidebars each have their own Contact
  // button (distinct ids, same data-copy-value), so this wires all of them.
  document.querySelectorAll("[data-copy-value]").forEach((copyBtn) => {
    const defaultText = copyBtn.dataset.defaultText || copyBtn.textContent;
    const valueToCopy = copyBtn.dataset.copyValue || "";
    let copyResetTimer = null;
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(valueToCopy);
        copyBtn.textContent = "Copied!";
      } catch (error) {
        // Clipboard API unavailable/denied - show the value itself so the
        // user can still select and copy it manually.
        copyBtn.textContent = valueToCopy;
      }
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        copyBtn.textContent = defaultText;
      }, 1500);
    });
  });

  const shareLinkBtn = document.getElementById("share-link-btn");
  if (shareLinkBtn) {
    // innerHTML (not textContent) so the SVG icon markup survives the
    // temporary "copied" swap below and can be restored afterward.
    const shareDefaultMarkup = shareLinkBtn.innerHTML;
    let shareResetTimer = null;
    shareLinkBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(buildStateUrl().href);
        shareLinkBtn.textContent = "✅";
      } catch (error) {
        // Clipboard API unavailable/denied - leave the icon as-is; there's
        // no text field here to fall back to showing the link in.
      }
      if (shareResetTimer) clearTimeout(shareResetTimer);
      shareResetTimer = setTimeout(() => {
        shareLinkBtn.innerHTML = shareDefaultMarkup;
      }, 1500);
    });
  }

  // Initialize Jump to Book dropdowns
  const bookJumpSelect = document.getElementById("book-jump-select");
  const verseJumpBook = document.getElementById("verse-jump-book");
  const verseJumpChapter = document.getElementById("verse-jump-chapter");
  const verseJumpGo = document.getElementById("verse-jump-go");

  const populateBookDropdowns = () => {
    if (!booksData || booksData.length === 0) return;
    
    // Clear existing options (except the default one)
    const clearDropdown = (select) => {
      while (select.options.length > 1) {
        select.remove(1);
      }
    };

    clearDropdown(bookJumpSelect);
    clearDropdown(verseJumpBook);

    // Populate both dropdowns with books in canonical order
    BOOK_ORDER.forEach((bookId) => {
      const option1 = document.createElement("option");
      option1.value = bookId;
      option1.textContent = BOOK_NAMES[bookId] || bookId;
      bookJumpSelect.appendChild(option1);

      const option2 = document.createElement("option");
      option2.value = bookId;
      option2.textContent = BOOK_NAMES[bookId] || bookId;
      verseJumpBook.appendChild(option2);
    });
  };

  if (bookJumpSelect) {
    bookJumpSelect.addEventListener("change", (e) => {
      const bookId = e.target.value;
      if (bookId) {
        openBookInState2(bookId);
        e.target.value = ""; // Reset for next selection
      }
    });
  }

  if (verseJumpBook) {
    verseJumpBook.addEventListener("change", (e) => {
      const bookId = e.target.value;
      if (bookId) {
        // Populate chapter dropdown
        const book = bibleData[bookId];
        if (book && Array.isArray(book.chapters)) {
          while (verseJumpChapter.options.length > 1) {
            verseJumpChapter.remove(1);
          }
          for (let i = 1; i <= book.chapters.length; i++) {
            const option = document.createElement("option");
            option.value = i;
            option.textContent = `Chapter ${i}`;
            verseJumpChapter.appendChild(option);
          }
          verseJumpChapter.style.display = "block";
          verseJumpGo.style.display = "inline-block";
        }
      } else {
        verseJumpChapter.style.display = "none";
        verseJumpGo.style.display = "none";
      }
    });
  }

  if (verseJumpGo) {
    verseJumpGo.addEventListener("click", () => {
      const bookId = verseJumpBook.value;
      const chapterNum = parseInt(verseJumpChapter.value);
      if (bookId && chapterNum) {
        openChapterInState3(bookId, chapterNum);
        verseJumpBook.value = "";
        verseJumpChapter.value = "";
        verseJumpChapter.style.display = "none";
        verseJumpGo.style.display = "none";
      }
    });
  }

  populateBookDropdowns();

  // Deep-link restore: &state=&book=&ch=&v= re-open the exact Book/Verse
  // view (refresh in state 2/3 comes back where you were). Then normalize
  // the initial entry via replace so invalid nav params get cleaned up.
  // Uses urlParams captured at boot start, not a fresh read of
  // location.search - the topic-selection resolution above runs under
  // isRestoringHistory, so it never touches the URL either way, but using
  // the original capture is correct regardless.
  const navParams = urlParams;
  if (navParams.get("state") || navParams.get("book")) {
    isRestoringHistory = true;
    try {
      applyUrlNavState(navParams);
    } finally {
      isRestoringHistory = false;
    }
  } else {
    renderCurrentState();
  }
  syncHistory();
  updateTopicNavButtonState();

  // Real browser Back/Forward (and a mouse's side buttons, which trigger the
  // same event): restore the full app position - topic/subtopic/dataset AND
  // state/book/chapter/verse - from whatever URL the browser just navigated
  // to. Registered here (not top-level) so bibleData is guaranteed loaded
  // before a restore. currentHistorySeq is read back out of this entry's
  // own state (tagged by syncHistory when it was pushed) so the Topic
  // Back/Forward buttons' disabled state stays accurate.
  window.addEventListener("popstate", async (event) => {
    currentHistorySeq = (event.state && typeof event.state.seq === "number") ? event.state.seq : 0;
    isRestoringHistory = true;
    try {
      const params = new URLSearchParams(window.location.search);
      await applyUrlTopicState(params);
      applyUrlNavState(params);
    } finally {
      isRestoringHistory = false;
    }
    closeMobileMenu();
    updateTopicNavButtonState();
    // Normalizes the entry (e.g. invalid nav params dropped) without moving
    // currentHistorySeq, since isRestoringHistory is already false but this
    // call passes push:false (replace).
    syncHistory();
  });

  attachGenreLegend();

  // Mobile renders SET the container height, which re-fires this observer —
  // key on width only in mobile mode so those height writes don't loop.
  const lastObservedRenderKeys = new Map();
  const observer = new ResizeObserver((entries) => {
    let needsRender = false;
    entries.forEach((entry) => {
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      const key = isMobileLayout() ? `m${w}` : `d${w}x${h}`;
      if (lastObservedRenderKeys.get(entry.target) !== key) {
        lastObservedRenderKeys.set(entry.target, key);
        needsRender = true;
      }
    });
    if (needsRender) renderCurrentState();
  });
  observer.observe(treemapEl);
  const bookGridEl = document.getElementById("book-grid");
  if (bookGridEl) {
    observer.observe(bookGridEl);
  }

  MOBILE_LAYOUT_QUERY.addEventListener("change", () => {
    closeMobileMenu();
    renderCurrentState();
  });
};


// Launched by the "About" link in .header-links (#about-link-btn) - a one-time orientation/credits page, not tied to any
// dataset or topic state, so it's a plain static modal rather than something
// built from topicsData like showTopicBioModal.
const showAboutModal = () => {
  const modal = document.createElement("div");
  modal.className = "verse-modal-overlay";

  const modalContent = document.createElement("div");
  modalContent.className = "verse-modal";

  const header = document.createElement("div");
  header.className = "verse-modal-header";
  header.innerHTML = "<h3>About Bible Explorer</h3>";

  const closeBtn = document.createElement("button");
  closeBtn.className = "verse-modal-close";
  closeBtn.innerHTML = "✕";
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    modal.remove();
  });
  header.appendChild(closeBtn);

  const content = document.createElement("div");
  content.className = "verse-modal-content verse-modal-content--bio about-modal-content";

  // The "why" before the "what": the one claim the whole Overview map exists
  // to let someone check for themselves.
  const lead = document.createElement("div");
  lead.className = "about-lead";
  const leadHeadline = document.createElement("p");
  leadHeadline.className = "about-lead-headline";
  leadHeadline.textContent = "66 books. 40 authors. 1,400 years. One story.";
  const leadText = document.createElement("p");
  leadText.className = "about-lead-text";
  leadText.textContent =
    "The God who spoke the world into existence with words, who wrote the code of life into DNA, and who calls Himself the Word is the author of information itself. He moved some 40 writers - shepherds and kings, fishermen and physicians, prophets and prisoners, most of whom never met - across 1,400 years to tell a single story. Pick a topic and watch it surface from Genesis to Revelation.";
  lead.appendChild(leadHeadline);
  lead.appendChild(leadText);
  content.appendChild(lead);

  // The count follows DATASET_CONFIG; the names listed after it are still
  // written by hand, so a new dataset needs its own mention added below.
  const datasetCount = Object.keys(DATASET_CONFIG).length;
  const datasetCountWord =
    ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"][datasetCount] ||
    String(datasetCount);

  const paragraphs = [
    "Bible Explorer is a visual way to browse Scripture by topic, word, person, place, or prophecy - not just by chapter and verse. Pick a topic and every verse that mentions it lights up across an Overview map of all 66 books; from there, drill into a single Book, read a Chapter in full, or pull up a flat list of every matching Verse.",
    `Search across ${datasetCountWord} datasets: Nave's Topics and BSB Topics (classic topical indexes), People and Places (every named person and place in Scripture - click the topic's title, once selected, for a short bio and family details), Prophecy (Old Testament prophecies alongside their New Testament fulfillments), the BSB Concordance (every word, exhaustively), a hand-curated Custom Dataset, and Types of Christ (Old Testament figures who foreshadow Jesus, verse by verse).`,
    "Clicking a Place's info also opens a link to Bible Places, GospelGo's companion map app - a way to see that location plotted on an actual map alongside the rest of its biblical geography."
  ];
  paragraphs.forEach((text) => {
    const p = document.createElement("p");
    p.className = "book-summary-text";
    p.textContent = text;
    content.appendChild(p);
  });

  const closingP = document.createElement("p");
  closingP.className = "book-summary-text";
  closingP.append("Bible Explorer is one of several free apps and games from ");
  const gospelGoLink = document.createElement("a");
  gospelGoLink.className = "topic-bio-map-link";
  gospelGoLink.href = "https://gospelgo.org/";
  gospelGoLink.target = "_blank";
  gospelGoLink.rel = "noopener noreferrer";
  gospelGoLink.textContent = "GospelGo";
  closingP.appendChild(gospelGoLink);
  closingP.append(".");
  content.appendChild(closingP);

  // Navigation that is otherwise invisible: none of these have an on-screen
  // hint. Every line describes behavior that already exists (history via
  // syncHistory/popstate, the #topic-input keydown handler, the Verses
  // state's document keydown handler, the plain-link title) - keep it in
  // step with those if they change.
  const tipsSection = document.createElement("div");
  tipsSection.className = "about-sources";
  const tipsHeading = document.createElement("p");
  tipsHeading.className = "about-sources-heading";
  tipsHeading.textContent = "Getting around";
  tipsSection.appendChild(tipsHeading);
  [
    ["Back and Forward", "every change of topic, subtopic, dataset or view is a step you can retrace. Use your browser's Back and Forward buttons, Alt + Left / Right, the side buttons on your mouse, or the two arrows above the search box."],
    ["Search box", "click it and start typing. Up / Down move through the suggestions, Enter picks the highlighted one (or the top one), and Esc closes the list."],
    ["Verses view", "Up / Down and Page Up / Page Down scroll the list. Click any verse to read it in its chapter."],
    ["Second window", "middle-click or Ctrl + click the Bible Explorer title to open another copy in a new tab."],
    ["Share", "the link button above the search box copies a link to exactly what you are looking at."]
  ].forEach(([label, text]) => {
    const p = document.createElement("p");
    p.className = "about-source-line";
    const strong = document.createElement("strong");
    strong.textContent = `${label}: `;
    p.appendChild(strong);
    p.append(text);
    tipsSection.appendChild(p);
  });
  content.appendChild(tipsSection);

  // Each dataset's source text, verified against what the parsers actually
  // read/credit rather than assumed - see source/Naves.txt's own CCEL
  // header, the Prophecy docx's file metadata (creator "David Webb"), and
  // BSB_NAVES_SOURCE_TAG/BSB_TORREYS_SOURCE_TAG in parse-bsb-topics.js (the
  // BSB Topical Index is itself compiled from Nave's and Torrey's).
  const sourcesSection = document.createElement("div");
  sourcesSection.className = "about-sources";
  const sourcesHeading = document.createElement("p");
  sourcesHeading.className = "about-sources-heading";
  sourcesHeading.textContent = "Sources";
  sourcesSection.appendChild(sourcesHeading);

  const sourceLines = [
    ["Bible text", "the Berean Standard Bible (BSB), used for every verse in the app. The BSB is a public-domain translation produced in cooperation with Bible Hub, Discovery Bible, unfoldingWord, Bible Aquifer, OpenBible.com, and the Berean Bible Translation Committee (bereanbible.com)."],
    ["Nave's Topics", "Nave's Topical Bible by Orville J. Nave (1897, public domain), via the CCEL plain-text edition."],
    ["BSB Topics", "the Berean Standard Bible Topical Index, itself compiled from Nave's Topical Bible and Torrey's New Topical Textbook."],
    ["People & Places", "Theographic Bible Metadata (viz.bible), including Easton's Bible Dictionary (1897, public domain) entries for each bio."],
    ["Prophecy", "“351 Old Testament Prophecies Fulfilled in Jesus Christ,” compiled by David Webb."],
    ["BSB Concordance", "the Berean Standard Bible Concordance."],
    ["Custom Dataset", "the developer's own study and observations - no external source."],
    ["Types of Christ", "the typology quests of the Gospelgo GoMap game (world.gospelgo.org)."]
  ];
  sourceLines.forEach(([label, text]) => {
    const p = document.createElement("p");
    p.className = "about-source-line";
    const strong = document.createElement("strong");
    strong.textContent = `${label}: `;
    p.appendChild(strong);
    p.append(text);
    sourcesSection.appendChild(p);
  });
  content.appendChild(sourcesSection);

  const donateSection = document.createElement("div");
  donateSection.className = "about-donate-section";
  const donateLink = document.createElement("a");
  donateLink.className = "about-donate-btn";
  donateLink.href = "https://gospelgo.org/donate/";
  donateLink.target = "_blank";
  donateLink.rel = "noopener noreferrer";
  donateLink.textContent = "Donate";
  const donateNote = document.createElement("p");
  donateNote.className = "about-donate-note";
  donateNote.textContent = "Donations are welcome, but zero pressure.";
  // Only shown where the browser says installing is possible right now (see
  // window.beInstall at the top of this file) - never a dead button. The
  // modal has several close paths that just remove the overlay, so the sync
  // handler unregisters itself once the button is no longer in the document.
  const installBtn = document.createElement("button");
  installBtn.type = "button";
  installBtn.className = "about-donate-btn about-install-btn";
  installBtn.textContent = "Install as an app";
  installBtn.title =
    "Opens Bible Explorer in its own window, with an icon you can pin to your taskbar or home screen";
  installBtn.addEventListener("click", () => window.beInstall.prompt());
  const syncInstallBtn = () => {
    if (modal.isConnected === false && installBtn.dataset.synced) {
      document.removeEventListener("be-install-change", syncInstallBtn);
      return;
    }
    installBtn.dataset.synced = "1";
    installBtn.hidden = !window.beInstall.canPrompt();
  };
  syncInstallBtn();
  document.addEventListener("be-install-change", syncInstallBtn);
  donateSection.appendChild(installBtn);
  donateSection.appendChild(donateLink);
  donateSection.appendChild(donateNote);
  // Browsers that can't install (Firefox, Safari) get one line saying where
  // it is possible. Not shown in Chromium: there a missing button almost
  // always means it's already installed.
  const isChromium = !!navigator.userAgentData || /Chrome\//.test(navigator.userAgent);
  // iPhone/iPad are the exception: no page can trigger an install there and
  // every iOS browser is WebKit (so "use Chrome or Edge" would be wrong), but
  // the Share sheet can add the app to the home screen. iPadOS reports itself
  // as a Mac, hence the touch-points check.
  if (!isChromium && !window.beInstall.isStandalone()) {
    const isIPad =
      /iPad/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const isIOS = isIPad || /iPhone|iPod/.test(navigator.userAgent);
    const installNote = document.createElement("p");
    installNote.className = "about-donate-note";
    installNote.textContent = isIOS
      ? `To install on this ${isIPad ? "iPad" : "iPhone"}: tap Share, then Add to Home Screen.`
      : "Bible Explorer can be installed as an app from Chrome or Edge.";
    donateSection.appendChild(installNote);
  }
  content.appendChild(donateSection);

  modalContent.appendChild(header);
  modalContent.appendChild(content);
  modal.appendChild(modalContent);

  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.remove();
  });

  document.body.appendChild(modal);
};

// Use global BOOK_METADATA if available (loaded via <script>), fallback to empty object
const BOOK_METADATA = window.BOOK_METADATA || {};

const showBookSummaryModal = (bookId, bookName) => {
  const summary = bookSummaries[bookId];
  if (!summary) return;

  // Create modal overlay
  const modal = document.createElement("div");
  modal.className = "verse-modal-overlay";

  const modalContent = document.createElement("div");
  modalContent.className = "verse-modal";

  const header = document.createElement("div");
  header.className = "verse-modal-header";

  // Add author/date/notes if available
  const meta = BOOK_METADATA[bookId] || {};
  let metaHtml = "";
  if (meta.author || meta.date || meta.notes) {
    metaHtml += '<div class="book-meta">';
    if (meta.author) metaHtml += `<div><strong>Author:</strong> ${meta.author}</div>`;
    if (meta.date) metaHtml += `<div><strong>Date:</strong> ${meta.date}</div>`;
    if (meta.notes) metaHtml += `<div class="book-meta-notes"><strong>Notes:</strong> ${meta.notes}</div>`;
    metaHtml += '</div>';
  }
  // Add citation icon with tooltip, placed bottom-right
  header.innerHTML = `<h3>${bookName}</h3>${metaHtml}<p>Book Summary</p>`;
  const citationIcon = document.createElement("a");
  citationIcon.href = "https://www.wolfhawke.com/musings/bible-study/table-of-bible-book-dates";
  citationIcon.target = "_blank";
  citationIcon.rel = "noopener noreferrer";
  citationIcon.className = "book-citation-icon book-citation-header";
  citationIcon.innerHTML = '<span title="Citation: Diener, J.M. “When the Books of the Bible Were Written”. J.M. Diener’s Writings. 2021. https://www.wolfhawke.com/musings/bible-study/table-of-bible-book-dates. Accessed: 27 Feb. 2026." style="font-size:1.1em;vertical-align:middle;cursor:pointer;">ℹ️</span>';
  header.appendChild(citationIcon);

  const closeBtn = document.createElement("button");
  closeBtn.className = "verse-modal-close";
  closeBtn.innerHTML = "✕";
  header.appendChild(closeBtn);
  // Add close button handler
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    modal.remove();
  });

  const content = document.createElement("div");
  content.className = "verse-modal-content";

  const summaryText = document.createElement("p");
  summaryText.className = "book-summary-text";
  summaryText.textContent = summary.summary;
  content.appendChild(summaryText);

  // Add citation icon for summary source
  content.style.position = "relative";
  const summaryCitation = document.createElement("a");
  summaryCitation.href = "https://www.gotquestions.org/66-books-of-the-Bible.html";
  summaryCitation.target = "_blank";
  summaryCitation.rel = "noopener noreferrer";
  summaryCitation.className = "book-citation-icon book-citation-bottom";
  summaryCitation.innerHTML = '<span title="Citation: GotQuestions.org. &#34;66 Books of the Bible.&#34; https://www.gotquestions.org/66-books-of-the-Bible.html. Accessed: 27 Feb. 2026." style="font-size:1.1em;vertical-align:middle;cursor:pointer;">ℹ️</span>';
  content.appendChild(summaryCitation);

  modalContent.appendChild(header);
  modalContent.appendChild(content);
  modal.appendChild(modalContent);

  // Close on overlay click
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.remove();
  });

  document.body.appendChild(modal);
};

// Appends one person/place's own paragraphs (Easton's text, family line,
// alsoCalled line - whichever are present) into a container. bio.text is
// pre-split into paragraphs at parse time (Easton's entries are one long
// string with no real line breaks - see splitDictionaryParagraphs in
// scripts/lib/theographic-shared.js); family/alsoCalled are single lines.
const appendBioParagraphs = (container, personBio) => {
  const parts = [...(personBio.text || []), personBio.family, personBio.alsoCalled].filter(Boolean);
  parts.forEach((part) => {
    const p = document.createElement("p");
    p.className = "book-summary-text";
    p.textContent = part;
    container.appendChild(p);
  });
};

// People/Places topics carry an optional `bio` object (built at parse time
// from Theographic data - see scripts/parse-theographic-people.js /
// -places.js): { subtitle, text, family, alsoCalled, mapUrl }, each piece
// omitted when there's nothing to say. When several undisambiguated same-
// named people/places were merged into one topic (Theographic itself never
// tells them apart - see the parser scripts), there's no single true bio to
// show, so `bio.people` holds one full bio per person/place instead, each
// rendered as its own labeled block rather than mixed together. Shown on
// demand (click the current-topic label) rather than inline, since bios can
// run long and every other dataset has no use for this modal at all.
const showTopicBioModal = (topicName, bio) => {
  const modal = document.createElement("div");
  modal.className = "verse-modal-overlay";

  const modalContent = document.createElement("div");
  modalContent.className = "verse-modal";

  const header = document.createElement("div");
  header.className = "verse-modal-header";
  header.innerHTML = `<h3>${topicName}</h3>${bio.subtitle ? `<p>${bio.subtitle}</p>` : ""}`;

  const closeBtn = document.createElement("button");
  closeBtn.className = "verse-modal-close";
  closeBtn.innerHTML = "✕";
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    modal.remove();
  });
  header.appendChild(closeBtn);

  const content = document.createElement("div");
  content.className = "verse-modal-content verse-modal-content--bio";

  if (Array.isArray(bio.people)) {
    bio.people.forEach((personBio, index) => {
      const block = document.createElement("div");
      block.className = "topic-bio-person";
      const heading = document.createElement("p");
      heading.className = "topic-bio-person-heading";
      heading.textContent = personBio.subtitle ? `${index + 1}. ${personBio.subtitle}` : `${index + 1}.`;
      block.appendChild(heading);
      appendBioParagraphs(block, personBio);
      content.appendChild(block);
    });
  } else {
    appendBioParagraphs(content, bio);
  }

  if (bio.mapUrl) {
    const link = document.createElement("a");
    link.className = "topic-bio-map-link";
    link.href = bio.mapUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open in Bible Places";
    content.appendChild(link);
  }

  // Same credit as the About modal's Sources, shown where the text is read.
  // `text` is the Easton's entry (see getEastonParagraphs, theographic-
  // shared.js); dates, family and alternate names are Theographic's own, so
  // Easton's is only credited when this bio actually carries some.
  const hasEastonText = (Array.isArray(bio.people) ? bio.people : [bio]).some(
    (entry) => Array.isArray(entry.text) && entry.text.length > 0
  );
  const sourceLine = document.createElement("p");
  sourceLine.className = "about-source-line topic-bio-source";
  const sourceLabel = document.createElement("strong");
  sourceLabel.textContent = "Source: ";
  sourceLine.appendChild(sourceLabel);
  sourceLine.append(
    hasEastonText
      ? "Easton's Bible Dictionary (1897, public domain) for the description; Theographic Bible Metadata (viz.bible) for the other details."
      : "Theographic Bible Metadata (viz.bible)."
  );
  content.appendChild(sourceLine);

  modalContent.appendChild(header);
  modalContent.appendChild(content);
  modal.appendChild(modalContent);

  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.remove();
  });

  document.body.appendChild(modal);
};

// Toggles the click-for-bio affordance on a .state-current-topic element,
// based on whether the active topic carries a `bio` (People/Places only).
// Called alongside every place that sets that element's text, so it always
// reflects the currently selected topic/dataset.
const applyTopicBioAffordance = (el) => {
  if (!el) return;
  const bio = selectedTopic && topicsData[selectedTopic] ? topicsData[selectedTopic].bio : null;
  el.classList.toggle("state-current-topic--has-bio", Boolean(bio));
  el.onclick = bio ? () => showTopicBioModal(selectedTopic, bio) : null;
  // Make it read (and behave) as a control: the CSS adds a dotted underline
  // and an info badge, this adds the tooltip, keyboard focus and Enter/Space.
  if (bio) {
    el.title = `About ${selectedTopic} - click for details`;
    el.dataset.bioHint = "1";
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.onkeydown = (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        showTopicBioModal(selectedTopic, bio);
      }
    };
  } else if (el.dataset.bioHint) {
    delete el.dataset.bioHint;
    el.removeAttribute("title");
    el.removeAttribute("tabindex");
    el.removeAttribute("role");
    el.onkeydown = null;
  }
};

const showVerseModal = (bookId, bookName, versePositions, topicName, options = {}) => {
  const { chapterNumber = null, initialVerse = null } = options;
  const isProphecyMode = activeDatasetMode === "prophecy";
  const isBsbTopicsMode = activeDatasetMode === "bsb-topics";
  
  // Get book statistics
  const book = bibleData[bookId];
  const totalVerses = getBookVerseTotal(bookId) || 0;
  const totalChapters = book && book.chapters ? book.chapters.length : 0;
  const topicVerseCount = versePositions.length;
  const chapterData = chapterNumber && book && Array.isArray(book.chapters)
    ? book.chapters[chapterNumber - 1]
    : null;
  const chapterVerseTotal = chapterData
    ? (Number(chapterData.verseCount) || (Array.isArray(chapterData.verses) ? chapterData.verses.length : 0))
    : 0;
  
  // Create modal overlay
  const modal = document.createElement("div");
  modal.className = "verse-modal-overlay";
  
  const modalContent = document.createElement("div");
  modalContent.className = "verse-modal";
  
  const header = document.createElement("div");
  header.className = "verse-modal-header";
  
  // Build header with stats
  const bookStats = chapterNumber
    ? `Chapter ${chapterNumber} • ${chapterVerseTotal.toLocaleString()} verse${chapterVerseTotal !== 1 ? 's' : ''}`
    : (totalChapters > 0
      ? `${totalChapters} chapter${totalChapters !== 1 ? 's' : ''} • ${totalVerses.toLocaleString()} verses`
      : "");
  const topicStatsLabel = isProphecyMode ? "prophecy verse" : "topic verse";
  const topicStats = `${topicVerseCount} ${topicStatsLabel}${topicVerseCount !== 1 ? 's' : ''}`;
  const headerSubtitle = `${topicName} • ${topicStats}`;
  
  const headerHTML = bookStats 
    ? `<h3>${bookName}</h3><p class="book-stats">${bookStats}</p><p>${headerSubtitle}</p>`
    : `<h3>${bookName}</h3><p>${headerSubtitle}</p>`;
  
  header.innerHTML = headerHTML;
  
  const closeBtn = document.createElement("button");
  closeBtn.className = "verse-modal-close";
  closeBtn.innerHTML = "✕";
  closeBtn.addEventListener("click", () => modal.remove());
  header.appendChild(closeBtn);
  
  const content = document.createElement("div");
  content.className = "verse-modal-content verse-modal-content--split";

  const parseRefChapterVerse = (ref) => {
    if (!ref) return null;
    const match = ref.match(/(\d+):(\d+)/);
    if (!match) return null;
    return { chapter: Number(match[1]), verse: Number(match[2]) };
  };

  const buildRangeLabel = (startRef, endRef, startChapter, endChapter, startVerse, endVerse) => {
    if (startVerse === endVerse) {
      if (startRef) return startRef;
      if (startChapter) return `${bookName} ${startChapter}:${startVerse}`;
      return `${bookName} ${startVerse}`;
    }

    const startPrefix = startRef && startRef.includes(":") ? startRef.split(":")[0] : bookName;
    const endPrefix = endRef && endRef.includes(":") ? endRef.split(":")[0] : bookName;

    if (startChapter && endChapter && startChapter === endChapter) {
      if (startPrefix && endPrefix && startPrefix === endPrefix) {
        return `${startPrefix}:${startVerse}-${endVerse}`;
      }
      return `${bookName} ${startChapter}:${startVerse}-${endVerse}`;
    }

    if (startRef && endRef) {
      return `${startRef} - ${endRef}`;
    }

    if (startChapter && endChapter) {
      return `${bookName} ${startChapter}:${startVerse} - ${bookName} ${endChapter}:${endVerse}`;
    }

    return `${bookName} ${startVerse}-${endVerse}`;
  };

  const mergeAdjacentVerses = (positions) => {
    const sorted = [...positions].sort((a, b) => {
      const chapterA = a.chapter ?? parseRefChapterVerse((a.refs || [])[0])?.chapter ?? 0;
      const chapterB = b.chapter ?? parseRefChapterVerse((b.refs || [])[0])?.chapter ?? 0;
      if (chapterA !== chapterB) {
        return chapterA - chapterB;
      }
      return (a.verse ?? 0) - (b.verse ?? 0);
    });
    const groups = [];

    sorted.forEach((vp) => {
      const primaryRef = (vp.refs || [])[0] || "";
      const parsedRef = parseRefChapterVerse(primaryRef);
      const chapterNumber = vp.chapter ?? parsedRef?.chapter ?? null;
      const verseNumber = vp.verse ?? parsedRef?.verse ?? null;
      const subtopicText = (vp.subtopics || []).join("; ");
      const refText = primaryRef || `Verse ${verseNumber ?? vp.verse}`;
      const last = groups[groups.length - 1];
      
      // Filter refs to only include those from the current chapter
      const filteredRefs = (vp.refs || []).filter((ref) => {
        const parsed = parseRefChapterVerse(ref);
        return parsed && parsed.chapter === chapterNumber;
      });

      if (
        last &&
        chapterNumber !== null &&
        last.chapter === chapterNumber &&
        verseNumber !== null &&
        verseNumber === last.endVerse + 1 &&
        subtopicText === last.subtopicText
      ) {
        last.endVerse = verseNumber;
        last.endPercentage = vp.percentage;
        last.refs.push(...filteredRefs);
      } else {
        groups.push({
          chapter: chapterNumber,
          startVerse: verseNumber ?? vp.verse,
          endVerse: verseNumber ?? vp.verse,
          startPercentage: vp.percentage,
          endPercentage: vp.percentage,
          subtopicText,
          refs: [...filteredRefs],
          refText
        });
      }
    });

    return groups.map((group) => {
      const startRef = group.refs[0] || group.refText;
      const endRef = group.refs[group.refs.length - 1] || startRef;
      const rangeLabel = buildRangeLabel(
        startRef,
        endRef,
        group.chapter,
        group.chapter,
        group.startVerse,
        group.endVerse
      );
      const percentage = (group.startPercentage + group.endPercentage) / 2;

      return {
        startVerse: group.startVerse,
        endVerse: group.endVerse,
        percentage,
        renderTop: Math.max(0, Math.min(percentage, 100)),
        rangeLabel,
        subtopicText: group.subtopicText,
        refs: group.refs,
        referenceKind: getReferenceKindFromData({ subtopics: group.subtopicText, refs: group.refs, bookId })
      };
    });
  };

  const buildVerseDetailLines = (group) => {
    if (!group.refs || group.refs.length === 0) {
      return ["Verse text unavailable."];
    }

    // Parse all refs and deduplicate
    const parsedVerses = [];
    const seenVerses = new Set();
    
    group.refs.forEach((ref) => {
      const parsed = parseRefChapterVerse(ref);
      if (!parsed) return;
      
      const verseKey = `${parsed.chapter}:${parsed.verse}`;
      if (seenVerses.has(verseKey)) return;
      seenVerses.add(verseKey);
      
      parsedVerses.push({
        ref,
        chapter: parsed.chapter,
        verse: parsed.verse
      });
    });
    
    // Sort by chapter, then verse
    parsedVerses.sort((a, b) => {
      if (a.chapter !== b.chapter) return a.chapter - b.chapter;
      return a.verse - b.verse;
    });
    
    // Build lines in sorted order
    const lines = [];
    parsedVerses.forEach(({ ref, chapter, verse }) => {
      const verseText = getVerseText(bookId, chapter, verse);
      if (verseText) {
        lines.push(`${ref} — ${verseText}`);
      }
    });

    if (lines.length === 0) {
      lines.push("Verse text unavailable.");
    }

    return lines;
  };

  const getReferenceBadges = (subtopicText = "") => {
    if (!subtopicText) return [];
    const badges = [];
    if (isProphecyMode) {
      if (subtopicText.includes(PROPHECY_OT_PREFIX)) {
        badges.push({ label: "OT Prophecy", className: "ref-badge--ot" });
      }
      if (subtopicText.includes(PROPHECY_NT_PREFIX)) {
        badges.push({ label: "NT Fulfillment", className: "ref-badge--nt" });
      }
    } else if (isBsbTopicsMode) {
      if (subtopicText.includes(BSB_NAVES_SOURCE_TAG)) {
        badges.push({ label: "Nave's", className: "ref-badge--naves" });
      }
      if (subtopicText.includes(BSB_TORREYS_SOURCE_TAG)) {
        badges.push({ label: "Torrey's", className: "ref-badge--torreys" });
      }
    }
    return badges;
  };

  const appendReferenceBadges = (container, subtopicText = "", kind = null) => {
    const badges = getReferenceBadges(subtopicText);
    if (badges.length) {
      const badgeRow = document.createElement("div");
      badgeRow.className = "ref-badge-row";
      badges.forEach((badge) => {
        const el = document.createElement("span");
        el.className = `ref-badge ${badge.className}`;
        el.textContent = badge.label;
        badgeRow.appendChild(el);
      });
      container.appendChild(badgeRow);
    }

    if (isProphecyMode && (kind === "ot" || kind === "nt")) {
      const realTopic = resolveRealProphecyTopicName(topicName, subtopicText);
      const counterpartRefs = realTopic ? getProphecyCounterpartRefs(realTopic, kind) : [];
      if (counterpartRefs.length) {
        const counterpartLabel = kind === "ot" ? "NT Fulfillment" : "OT Prophecy";
        const tooltipText = buildCounterpartTooltipText(counterpartLabel, counterpartRefs);
        const icon = document.createElement("span");
        icon.className = "prophecy-counterpart-icon";
        icon.textContent = "⇄";
        icon.setAttribute("aria-label", `Show ${counterpartLabel.toLowerCase()} reference`);
        icon.addEventListener("mouseenter", (e) => showPlainTooltip(e, tooltipText));
        icon.addEventListener("mousemove", updateTooltipPosition);
        icon.addEventListener("mouseleave", hideTooltip);
        container.appendChild(icon);
      }
    }
  };
  
  // Create visual representation with separated lines
  const visualization = document.createElement("div");
  visualization.className = "verse-visualization";
  
  const groupedPositions = mergeAdjacentVerses(versePositions);
  let detailPopup = null;
  let selectedGroup = null;
  const initialGroup = groupedPositions.find((group) => (
    typeof initialVerse === "number" && initialVerse >= group.startVerse && initialVerse <= group.endVerse
  )) || groupedPositions[0] || null;
  selectedGroup = initialGroup;
  const lineByKey = new Map();
  let listTooltipHideTimer = null;

  const setActiveLine = (key) => {
    const line = lineByKey.get(key);
    if (line) line.classList.add("is-active");
  };

  const clearActiveLine = (key) => {
    const line = lineByKey.get(key);
    if (line) line.classList.remove("is-active");
  };

  const showVerseDetail = (group, anchorEvent = null) => {
    if (detailPopup) detailPopup.remove();
    hideTooltip();
    selectedGroup = group;

    const detail = document.createElement("div");
    detail.className = "verse-detail-pop";

    const header = document.createElement("div");
    header.className = "verse-detail-header";
    const title = document.createElement("strong");
    title.textContent = group.rangeLabel;
    header.appendChild(title);

    if (group.subtopicText) {
      const subtitle = document.createElement("span");
      subtitle.className = "verse-detail-subtopic";
      subtitle.textContent = group.subtopicText;
      header.appendChild(subtitle);
      appendReferenceBadges(header, group.subtopicText, group.referenceKind);
    }

    const closeBtn = document.createElement("button");
    closeBtn.className = "verse-detail-close";
    closeBtn.type = "button";
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => detail.remove());
    header.appendChild(closeBtn);

    const body = document.createElement("div");
    body.className = "verse-detail-body";
    body.textContent = buildVerseDetailLines(group).join("\n\n");

    detail.appendChild(header);
    detail.appendChild(body);

    detailPopup = detail;
    modalContent.appendChild(detail);

    const positionDetailPopup = (event = null) => {
      const containerRect = modalContent.getBoundingClientRect();
      const detailRect = detail.getBoundingClientRect();
      const padding = 12;

      let left = containerRect.width - detailRect.width - padding;
      let top = containerRect.height - detailRect.height - padding;

      if (event) {
        const clickX = event.clientX - containerRect.left;
        const clickY = event.clientY - containerRect.top;
        left = clickX + 16;
        top = clickY + 16;
      }

      left = Math.min(containerRect.width - detailRect.width - padding, Math.max(padding, left));
      top = Math.min(containerRect.height - detailRect.height - padding, Math.max(padding, top));

      detail.style.left = `${left}px`;
      detail.style.top = `${top}px`;
    };

    requestAnimationFrame(() => positionDetailPopup(anchorEvent));

    // Make popup draggable within modal
    header.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const containerRect = modalContent.getBoundingClientRect();
      const detailRect = detail.getBoundingClientRect();
      const offsetX = event.clientX - detailRect.left;
      const offsetY = event.clientY - detailRect.top;
      const padding = 12;

      const onMouseMove = (moveEvent) => {
        const left = moveEvent.clientX - containerRect.left - offsetX;
        const top = moveEvent.clientY - containerRect.top - offsetY;
        const clampedLeft = Math.min(containerRect.width - detailRect.width - padding, Math.max(padding, left));
        const clampedTop = Math.min(containerRect.height - detailRect.height - padding, Math.max(padding, top));
        detail.style.left = `${clampedLeft}px`;
        detail.style.top = `${clampedTop}px`;
      };

      const onMouseUp = () => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    });
  };

  groupedPositions.forEach((group, index) => {
    const groupKey = `group-${index}`;
    const verseItem = document.createElement("div");
    verseItem.className = "verse-item";
    
    const line = document.createElement("div");
    line.className = "verse-line";
    applyReferenceKindClass(line, "verse-line", group.referenceKind);
    line.style.top = `${group.renderTop}%`;
    const verseCount = Math.max(1, (group.endVerse - group.startVerse + 1));
    // Log-scaled: matches the old linear formula at 1-2 verses (the common
    // case, e.g. most Nave's/BSB entries), but no longer lets a long run
    // (e.g. Deut 27:12-26, 15 verses) balloon out to the pane's full width
    // and overflow it - see the 20px inset accounted for in the width below.
    const widthPercent = Math.min(72, 26 + Math.log2(verseCount) * 6);
    line.style.width = `calc(${widthPercent}% - 20px)`;
    line.style.left = "10px";
    line.style.right = "auto";
    const subtopicText = group.subtopicText;
    const refText = group.rangeLabel;

    lineByKey.set(groupKey, line);
    
    line.addEventListener('mouseenter', (e) => {
      setActiveLine(groupKey);
      showTooltip(e, refText, subtopicText, bookId, group.startVerse);
    });
    line.addEventListener('mouseleave', () => {
      clearActiveLine(groupKey);
      hideTooltip();
    });
    line.style.cursor = "pointer";
    line.addEventListener("click", (event) => {
      showVerseDetail(group, event);
    });

    verseItem.appendChild(line);
    visualization.appendChild(verseItem);
  });
  
  content.appendChild(visualization);
  
  // Verse list
  const list = document.createElement("div");
  list.className = "verse-list";
  
  groupedPositions.forEach((group, index) => {
    const groupKey = `group-${index}`;
    const item = document.createElement("div");
    item.className = "verse-list-item";
    const subtopicText = group.subtopicText;
    const refText = group.rangeLabel;
    item.innerHTML = `<strong>${refText}</strong>`;
    appendReferenceBadges(item, subtopicText, group.referenceKind);
    if (subtopicText) {
      const detail = document.createElement("span");
      detail.className = "verse-subtopic";
      detail.textContent = subtopicText;
      item.appendChild(detail);
    }
    item.addEventListener("mouseenter", (e) => {
      if (listTooltipHideTimer) {
        clearTimeout(listTooltipHideTimer);
        listTooltipHideTimer = null;
      }
      setActiveLine(groupKey);
      showTooltip(e, refText, subtopicText, bookId, group.startVerse);
    });
    item.addEventListener("mousemove", updateTooltipPosition);
    item.addEventListener("mouseleave", () => {
      clearActiveLine(groupKey);
      listTooltipHideTimer = setTimeout(() => {
        hideTooltip();
      }, 80);
    });
    item.style.cursor = "pointer";
    item.addEventListener("click", (event) => {
      showVerseDetail(group, event);
    });
    list.appendChild(item);
  });
  
  content.appendChild(list);

  const syncVisualizationHeight = () => {
    const targetHeight = list.clientHeight;
    if (targetHeight > 0) {
      visualization.style.height = `${targetHeight}px`;
    }
  };

  requestAnimationFrame(syncVisualizationHeight);
  const paneResizeObserver = new ResizeObserver(syncVisualizationHeight);
  paneResizeObserver.observe(list);
  
  const footer = document.createElement("div");
  footer.className = "verse-modal-footer";
  const state3Btn = document.createElement("button");
  state3Btn.className = "state3-nav-btn";
  state3Btn.textContent = chapterNumber ? "Open in Chapter View" : "View Full Verse Text";
  state3Btn.disabled = groupedPositions.length === 0;
  state3Btn.addEventListener("click", () => {
    const targetGroup = selectedGroup || initialGroup;
    if (!targetGroup) return;
    const parsedTarget = parseRefChapterVerse((targetGroup.refs || [])[0] || "");
    const targetChapter = chapterNumber || parsedTarget?.chapter || 1;
    const targetVerse = targetGroup.startVerse || initialVerse || 1;
    const navBookName = BOOK_NAMES[bookId] || bibleData[bookId]?.name || bookName;

    selectedBookId = bookId;
    selectedReadReference = {
      refText: `${navBookName} ${targetChapter}:${targetVerse}`,
      chapter: targetChapter,
      verse: targetVerse
    };
    preserveSelectedBookForNextRender = true;
    isRenderingStateTransition = true;
    paneResizeObserver.disconnect();
    modal.remove();
    setState(3);
  });
  footer.appendChild(state3Btn);
  
  modalContent.appendChild(header);
  modalContent.appendChild(content);
  modalContent.appendChild(footer);
  modal.appendChild(modalContent);

  const cleanupModal = () => {
    paneResizeObserver.disconnect();
    modal.remove();
  };

  closeBtn.onclick = cleanupModal;
  
  modal.addEventListener("click", (e) => {
    if (e.target === modal) cleanupModal();
  });
  
  document.body.appendChild(modal);
};

boot();
// Mouse thumb buttons (back/forward) are handled natively by the browser now
// that app states are real history entries - popstate above restores them.

const loadTopics = async () => {
  try {
    const config = DATASET_CONFIG[activeDatasetMode] || DATASET_CONFIG.topics;
    let rawTopicsData;
    if (activeDatasetMode === SHARED_DATASET_MODE) {
      // Built from the link itself - nothing to fetch.
      rawTopicsData = sharedLink ? { [SHARED_TOPIC_NAME]: sharedLink.topicObj } : {};
    } else {
      const response = await fetch(config.file);
      if (!response.ok) throw new Error("Missing topics data");
      rawTopicsData = await response.json();
    }
    topicsData = activeDatasetMode === "prophecy"
      ? withProphecyAggregateTopics(rawTopicsData)
      : rawTopicsData;
    if (!topicsData || Object.keys(topicsData).length === 0) throw new Error("No topics");

    const topicNames = Object.keys(topicsData);
    topicsIndex.clear();
    topicNames.forEach((name) => {
      topicsIndex.set(normalizeTopicKey(name), name);
    });
    allTopicNames = topicNames;
    popularTopicNames = config.defaultSuggestionsBy === "popularity"
      ? [...topicNames].sort((a, b) => getTopicReferenceCount(topicsData[b]) - getTopicReferenceCount(topicsData[a]))
      : [];
    hideTopicSuggestions();
    updateDatasetUI();
  } catch (error) {
    console.warn(`Failed to load ${activeDatasetMode} data, using fallback`);
    const fallbackTopics = ["angels", "birth of Jesus Christ", "crucifixion of Jesus Christ", "demons", "appearance of Jesus", "paradise", "resurrection", "Son of man", "transfiguration"];
    topicsData = {};
    fallbackTopics.forEach((name) => {
      topicsData[name] = { name, references: {} };
    });
    topicsIndex.clear();
    fallbackTopics.forEach((name) => {
      topicsIndex.set(normalizeTopicKey(name), name);
    });
    allTopicNames = fallbackTopics;
    popularTopicNames = [];
    hideTopicSuggestions();
    updateDatasetUI();
  }
};

const attachGenreLegend = () => {
  const legendEl = document.getElementById("genre-legend");
  if (!legendEl) return;
  
  legendEl.innerHTML = "";
  const genres = ["law", "history", "poetry", "prophecy", "gospel", "epistle", "apocalyptic"];
  
  genres.forEach((genre) => {
    const item = document.createElement("span");
    item.className = "legend-item legend-genre";
    item.setAttribute("data-genre", genre);
    
    const colorBar = document.createElement("span");
    colorBar.className = "legend-color-bar";
    colorBar.style.borderColor = `var(--genre-${genre})`;
    
    const label = document.createElement("span");
    label.textContent = GENRE_LABELS[genre];
    
    item.appendChild(colorBar);
    item.appendChild(label);
    
    // Highlight books of this genre when hovering over legend
    item.addEventListener("mouseenter", () => {
      if (pinnedLegendGenre) return;
      const cards = document.querySelectorAll(`.treemap-item .card[data-genre="${genre}"]`);
      cards.forEach(card => card.classList.add("genre-highlighted"));
    });
    
    item.addEventListener("mouseleave", () => {
      if (pinnedLegendGenre) return;
      const cards = document.querySelectorAll(".treemap-item .card.genre-highlighted");
      cards.forEach(card => card.classList.remove("genre-highlighted"));
    });
    
    legendEl.appendChild(item);
  });
};
