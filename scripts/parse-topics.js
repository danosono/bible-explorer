const fs = require('fs').promises;
const path = require('path');
const { BOOK_IDS } = require('./lib/naves-book-ids');
const { loadBibleData, getAbsoluteVerseIndex } = require('./lib/bsb-shared');

const unknownBookCounts = new Map();

// Citations to a chapter or verse the BSB text doesn't have (Nave's own
// errors or other versifications, e.g. "1Sa 21:27"). Left out of the dataset
// and listed in data/topics-parse-report.json.
const missingVerseRefs = [];
let wholeChapterCitations = 0;

// Nave's (at least this digitized source) cites these one-chapter books by
// chapter number alone - e.g. "Jude 1", "Phm 1" - instead of "Jude 1:1". The
// bare number is the verse, with chapter always implicitly 1.
const SINGLE_CHAPTER_BOOK_IDS = new Set(['OBA', 'PHM', '2JN', '3JN', 'JUD']);

function parseVerseReference(ref) {
  // Parses "Gen. 3:15" or "Matt. 1:18, 23" or "Luke 1:26–35, 38–56"
  // Returns { bookId, verses: [15] } or { bookId, verses: [18, 23] } or { bookId, verses: [26-35, 38-56] }

  const trimmed = ref.trim();
  let bookNameRaw;
  let chapter;
  let verseStr;

  const colonMatch = trimmed.match(/^([1-3]?\s?[A-Za-z\s\.]+?)\s+(\d+):(.+)$/);
  if (colonMatch) {
    bookNameRaw = colonMatch[1];
    chapter = parseInt(colonMatch[2]);
    verseStr = colonMatch[3];
  } else {
    // No "chapter:verse" colon - only safe to resolve for one-chapter books
    // (see SINGLE_CHAPTER_BOOK_IDS below); bail out for everything else.
    const bareMatch = trimmed.match(/^([1-3]?\s?[A-Za-z\s\.]+?)\s+(\d[\d\-,]*)$/);
    if (!bareMatch) return null;
    bookNameRaw = bareMatch[1];
    chapter = null;
    verseStr = bareMatch[2];
  }

  const bookName = bookNameRaw.trim();
  const bookLabel = bookName.replace(/\.$/, "");
  const bookKey = bookLabel;

  // Find book ID
  let bookId = BOOK_IDS[bookKey];
  if (!bookId) {
    // Try partial matching
    const keys = Object.keys(BOOK_IDS);
    const found = keys.find(k => bookKey.includes(k) || k.includes(bookKey));
    if (found) bookId = BOOK_IDS[found];
  }

  if (!bookId) {
    const key = bookKey || bookName || 'UNKNOWN';
    unknownBookCounts.set(key, (unknownBookCounts.get(key) || 0) + 1);
    return null;
  }

  if (chapter === null) {
    if (!SINGLE_CHAPTER_BOOK_IDS.has(bookId)) {
      // A whole-chapter citation ("Ps 50", "Ps 73-83", "Ru 1,2"): the bare
      // numbers are chapters. These used to be thrown away (return null) -
      // 2,001 citations, including everything some topics have (NAOMI is
      // only "Ru 1; 2; 3; 4"). The caller expands each chapter to its verses.
      const chapters = [];
      for (const part of verseStr.split(',').map(p => p.trim()).filter(Boolean)) {
        const [start, end] = part.split(/–|-/).map(v => parseInt(v.trim()));
        for (let c = start; c <= (Number.isFinite(end) ? end : start); c++) chapters.push(c);
      }
      return { bookId, bookLabel, chapters: Array.from(new Set(chapters)) };
    }
    chapter = 1;
  }

  // Parse verse numbers
  const verses = [];
  const parts = verseStr.split(',').map(p => p.trim());
  
  for (const part of parts) {
    if (part.includes('–') || part.includes('-')) {
      // Range like "26–35"
      const [start, end] = part.split(/–|-/).map(v => parseInt(v.trim()));
      for (let v = start; v <= end; v++) {
        verses.push(v);
      }
    } else {
      verses.push(parseInt(part));
    }
  }
  
  return {
    bookId,
    bookLabel,
    chapter,
    verses: Array.from(new Set(verses)).sort((a, b) => a - b)
  };
}

// Highest verse number in a chapter of the BSB text, or 0 if the chapter
// doesn't exist. (Not verseCount: the BSB omits a few variant verses, so a
// chapter's last verse number can be higher than its number of verses.)
function getChapterMaxVerse(bibleData, bookId, chapter) {
  const book = bibleData[bookId];
  const chapterData = book && Array.isArray(book.chapters) ? book.chapters[chapter - 1] : null;
  if (!chapterData || !Array.isArray(chapterData.verses)) return 0;
  return chapterData.verses.reduce((max, entry) => Math.max(max, Number(entry.n ?? entry.number) || 0), 0);
}

const splitTopicName = (name) => {
  const parts = String(name || "").split(" - ");
  const main = parts[0]?.trim() || "";
  const subtopic = parts.slice(1).join(" - ").trim();
  return { main, subtopic: subtopic || null };
};

async function parseTopics() {
  const inputPath = path.join(__dirname, '..', 'data', 'topics-input.json');
  
  let inputData;
  try {
    const content = await fs.readFile(inputPath, 'utf-8');
    inputData = JSON.parse(content);
  } catch (error) {
    console.error(`Error reading ${inputPath}:`, error.message);
    process.exit(1);
  }
  
  if (!inputData.topics || !Array.isArray(inputData.topics)) {
    console.error('Invalid format: topics-input.json must have a "topics" array');
    process.exit(1);
  }
  
  const bibleData = await loadBibleData();
  const result = {};
  
  for (const topic of inputData.topics) {
    const topicName = topic.name;
    const refString = topic.verses;
    
    if (!topicName || !refString) {
      console.warn('Skipping topic with missing name or verses');
      continue;
    }
    
    const refs = refString.split(';').map(r => r.trim()).filter(r => r);
    const { main, subtopic } = splitTopicName(topicName);
    const label = subtopic || main;

    if (!main) {
      console.warn('Skipping topic with empty name');
      continue;
    }

    if (!result[main]) {
      result[main] = {
        name: main,
        references: {},
        books: []
      };
    }

    const topicData = result[main];
    
    for (const ref of refs) {
      const parsed = parseVerseReference(ref);
      if (!parsed) continue;
      
      if (!topicData.references[parsed.bookId]) {
        topicData.references[parsed.bookId] = new Map();
      }

      const bookMap = topicData.references[parsed.bookId];

      if (parsed.chapters) {
        // Whole chapters: one entry per verse the BSB text has in each, the
        // same shape as any other citation, so every view shows them with no
        // special case. `direct` stays false unless the verse is also cited
        // on its own, and such entries are written with wholeChapter: true.
        for (const chapterNumber of parsed.chapters) {
          const chapterData = bibleData[parsed.bookId]?.chapters?.[chapterNumber - 1];
          if (!chapterData || !Array.isArray(chapterData.verses)) {
            missingVerseRefs.push({ topic: topicName, ref: `${parsed.bookLabel} ${chapterNumber}` });
            continue;
          }
          wholeChapterCitations += 1;
          for (const verseEntry of chapterData.verses) {
            const verse = Number(verseEntry.n ?? verseEntry.number);
            const key = `${chapterNumber}:${verse}`;
            const existing = bookMap.get(key) || {
              verse: getAbsoluteVerseIndex(bibleData, parsed.bookId, chapterNumber, verse),
              chapter: chapterNumber,
              verseNumber: verse,
              direct: false,
              subtopics: new Set(),
              refs: new Set()
            };
            if (!existing.refs.size) existing.refs.add(`${parsed.bookLabel} ${chapterNumber}:${verse}`);
            existing.subtopics.add(label);
            bookMap.set(key, existing);
          }
        }
        continue;
      }

      for (const verse of parsed.verses) {
        const refText = `${parsed.bookLabel} ${parsed.chapter}:${verse}`;
        if (!(verse >= 1) || verse > getChapterMaxVerse(bibleData, parsed.bookId, parsed.chapter)) {
          missingVerseRefs.push({ topic: topicName, ref: refText });
          continue;
        }
        // One entry per verse, keyed by chapter:verse. This used to key on an
        // ESTIMATED position ((chapter-1) * bookTotal/150 + verse), so different
        // verses whose estimates collided were merged into one entry with
        // several refs and a shared subtopic list - and everything that reads
        // only refs[0] lost the rest ("JESUS, THE CHRIST": 4,793 verses shown
        // as 1,927).
        const key = `${parsed.chapter}:${verse}`;
        const existing = bookMap.get(key) || {
          verse: getAbsoluteVerseIndex(bibleData, parsed.bookId, parsed.chapter, verse),
          chapter: parsed.chapter,
          verseNumber: verse,
          direct: true,
          subtopics: new Set(),
          refs: new Set()
        };
        // Also covered by a whole-chapter citation: the direct citation wins.
        if (!existing.direct) {
          existing.direct = true;
          existing.refs.clear();
        }
        existing.refs.add(refText);
        existing.subtopics.add(label);
        bookMap.set(key, existing);
      }
    }
  }

  for (const topicData of Object.values(result)) {
    const bookIds = [];
    for (const [bookId, verseMap] of Object.entries(topicData.references)) {
      const verseList = Array.from(verseMap.values())
        .sort((a, b) => a.chapter - b.chapter || a.verseNumber - b.verseNumber)
        .map((entry) => ({
          verse: entry.verse,
          subtopics: Array.from(entry.subtopics),
          refs: Array.from(entry.refs),
          ...(entry.direct ? {} : { wholeChapter: true })
        }));
      // A topic whose only citations in a book were all missing verses.
      if (!verseList.length) {
        delete topicData.references[bookId];
        continue;
      }
      topicData.references[bookId] = verseList;
      bookIds.push(bookId);
    }
    topicData.books = bookIds;
  }
  
  return result;
}

async function main() {
  try {
    console.log('Parsing topics...');
    const topics = await parseTopics();
    
    const outputPath = path.join(__dirname, '..', 'data', 'topics-with-references.json');
    await fs.writeFile(outputPath, JSON.stringify(topics, null, 2));
    
    console.log(`✓ Topics data written to ${outputPath}`);
    console.log(`\nParsed ${Object.keys(topics).length} topic(s)`);
    
    const totalEntries = Object.values(topics)
      .reduce((sum, data) => sum + Object.values(data.references).flat().length, 0);
    console.log(`${totalEntries.toLocaleString()} verse entries (${wholeChapterCitations.toLocaleString()} whole-chapter citations expanded)`);

    const reportPath = path.join(__dirname, '..', 'data', 'topics-parse-report.json');
    await fs.writeFile(reportPath, JSON.stringify({
      topics: Object.keys(topics).length,
      entries: totalEntries,
      wholeChapterCitations,
      missingVerseRefs
    }, null, 2));
    console.log(`${missingVerseRefs.length} citation(s) to verses not in the BSB text left out - see ${reportPath}`);

    if (unknownBookCounts.size) {
      console.log('\nUnknown book labels (count):');
      const sorted = Array.from(unknownBookCounts.entries())
        .sort((a, b) => b[1] - a[1]);
      for (const [label, count] of sorted) {
        console.log(`  ${label}: ${count}`);
      }
    } else {
      console.log('\nNo unknown book labels found.');
    }
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  }
}

main();
