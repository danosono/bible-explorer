// One-off verification script (not part of the runtime app) for the
// enforceAspectRatios rewrite. Runs the same algorithm as js/app.js against
// real character-count data and prints column packing + floor stats.
const fs = require('fs');
const path = require('path');

const BOOK_ORDER = [
  "GEN","EXO","LEV","NUM","DEU","JOS","JDG","RUT","1SA","2SA","1KI","2KI","1CH","2CH",
  "EZR","NEH","EST","JOB","PSA","PRO","ECC","SNG","ISA","JER","LAM","EZK","DAN","HOS",
  "JOL","AMO","OBA","JON","MIC","NAM","HAB","ZEP","HAG","ZEC","MAL","MAT","MRK","LUK",
  "JHN","ACT","ROM","1CO","2CO","GAL","EPH","PHP","COL","1TH","2TH","1TI","2TI","TIT",
  "PHM","HEB","JAS","1PE","2PE","1JN","2JN","3JN","JUD","REV"
];

const counts = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'book-character-counts.json'), 'utf-8')
).books;

const items = BOOK_ORDER.map((id) => ({ id, value: Math.max(1, Number(counts[id]) || 1) }));
const malIndex = items.findIndex((i) => i.id === 'MAL');
items.splice(malIndex + 1, 0, { id: 'SEPARATOR', value: 100 });

const enforceAspectRatios = (items, width, height) => {
  const cols = 14;
  const colWidth = width / cols;
  const minHeight = 110;
  const MAX_COLUMN_FILL_FACTOR = 1.3;

  items.forEach((item) => {
    item.sizeWeight = Math.pow(item.value, 0.3);
  });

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

  return { columnItems, unitHeight: hi, scaleFactor };
};

const run = (label, width, height) => {
  // Deep copy items (algorithm mutates)
  const copy = items.map((i) => ({ ...i }));
  const { columnItems, unitHeight, scaleFactor } = enforceAspectRatios(copy, width, height);

  console.log(`\n=== ${label} (width=${width}, height=${height}) ===`);
  console.log(`unitHeight=${unitHeight.toFixed(6)} scaleFactor=${scaleFactor.toFixed(4)}`);

  let floorCount = 0;
  let total = 0;
  columnItems.forEach((col, i) => {
    const ids = col.map((it) => `${it.id}(${it.h.toFixed(0)})`).join(', ');
    col.forEach((it) => {
      total += 1;
      if (Math.abs(it.h - 110) < 0.01) floorCount += 1;
    });
    const sum = col.reduce((s, it) => s + it.h, 0);
    console.log(`Col ${i} (${col.length} items, sum=${sum.toFixed(1)}, fill=${(sum / height * 100).toFixed(1)}%): ${ids}`);
  });
  console.log(`Floor (110px) items: ${floorCount}/${total}`);

  const ksaIdx = copy.findIndex((it) => it.id === '1KI');
  const samIdx = copy.findIndex((it) => it.id === '2SA');
  console.log(`2SA -> col ${copy[samIdx].colIndex}, h=${copy[samIdx].h.toFixed(1)}`);
  console.log(`1KI -> col ${copy[ksaIdx].colIndex}, h=${copy[ksaIdx].h.toFixed(1)}`);

  const revIdx = copy.findIndex((it) => it.id === 'REV');
  const matIdx = copy.findIndex((it) => it.id === 'MAT');
  console.log(`REV -> col ${copy[revIdx].colIndex}, h=${copy[revIdx].h.toFixed(1)} (${copy[revIdx].value} chars)`);
  console.log(`MAT -> col ${copy[matIdx].colIndex}, h=${copy[matIdx].h.toFixed(1)} (${copy[matIdx].value} chars)`);

  // Chapter cells (mirrors assignChapterCellSizes / getBestChapterCellSize in
  // js/app.js): the one cell size shared by every card, and any card that
  // had to fall back to its own smaller size.
  const top = width >= 2560 ? 44 : 34;
  const sized = copy.filter((it) => chapterCounts[it.id]).map((it) => ({
    id: it.id,
    chapters: chapterCounts[it.id],
    best: bestCellSize(chapterCounts[it.id], it.w - 40, it.h - 28 - top)
  }));
  const bests = sized.map((s) => s.best).sort((a, b) => a - b);
  const shared = Math.max(bests[Math.min(CELL_OUTLIERS, bests.length - 1)], CELL_PREFERRED_MIN);
  const fallbacks = sized.filter((s) => s.best < shared).map((s) => `${s.id}(${s.chapters} ch -> ${s.best}px)`);
  const tightest = sized.slice().sort((a, b) => a.best - b.best).slice(0, 3).map((s) => `${s.id}=${s.best}px`);
  console.log(`Chapter cells: shared size ${shared}px; tightest cards ${tightest.join(', ')}; own smaller size: ${fallbacks.join(', ') || 'none'}`);
};

const chapterCounts = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'books-summary.json'), 'utf-8'))
    .books.map((b) => [b.id, b.chapterCount])
);
const CELL_GAP = 2;
const CELL_MIN = 3;
const CELL_MAX = 14;
const CELL_PREFERRED_MIN = 6;
const CELL_OUTLIERS = 2;
const bestCellSize = (count, w, h) => {
  for (let size = CELL_MAX; size >= CELL_MIN; size -= 1) {
    const cols = Math.floor((w + CELL_GAP) / (size + CELL_GAP));
    if (cols < 1) continue;
    if (Math.ceil(count / cols) * (size + CELL_GAP) - CELL_GAP <= h) return size;
  }
  return CELL_MIN;
};

// Representative HD/4K treemap dimensions (from prior session's hand analysis)
run('HD', 1800, 831.8);
run('4K', 2400, 1330);
