# Shared verse links

How another app or site opens Bible Explorer on a list of verses. Written for
Bible Peruser, the other GospelGo apps, and anyone else who wants to link in.

## The link

```
https://bible-explorer.gospelgo.org/?refs=GEN.3.15,GAL.4.4-5,MAT.1.18,PSA.23&from=peruser
```

Bible Explorer opens with those verses lit on the whole-Bible view, as a
list called "Shared verses". The person can then use everything the app
offers on them: the book and chapter views, the full verse list, the
mini-map, and comparing them with any topic.

## `refs` (required)

A comma-separated list of references. A semicolon also works as a separator.

| Form | Meaning | Example |
|---|---|---|
| `BOOK.CHAPTER.VERSE` | one verse | `JHN.3.16` |
| `BOOK.CHAPTER.VERSE-VERSE` | a range inside one chapter | `ROM.8.28-30` |
| `BOOK.CHAPTER` | the whole chapter | `PSA.23` |

Rules:

- **Book** is the three-character code below. Upper or lower case.
- **A range cannot cross chapters.** Send one item per chapter:
  `ISA.52.13-15,ISA.53` for Isaiah 52:13 to 53:12.
- **Order does not matter** and repeats are ignored. The app shows the
  verses in Bible order.
- **Anything that is not a real reference is dropped silently**: an unknown
  book, a chapter or verse that does not exist, or text in any other shape.
  A range that runs past the end of its chapter is cut to the last verse.
  If nothing in `refs` is valid, the app opens normally, as if the link had
  no `refs` at all.
- **Limits:** the first 1,000 verses are used (a whole chapter counts as all
  its verses) and the first 12,000 characters of `refs` are read. In
  practice keep the whole URL under about 2,000 characters if the link will
  be pasted into chat or email, since some of those cut long links. That is
  roughly 200 single-verse items.
- **Versification** is the Berean Standard Bible's, which follows the usual
  English Protestant numbering.

Commas do not need encoding. If your URL builder encodes them as `%2C`, that
works too.

### Book codes

Old Testament: `GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR
NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM
HAB ZEP HAG ZEC MAL`

New Testament: `MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI
2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV`

These are the standard USFM book codes. Note `JDG` is Judges and `JUD` is
Jude; `SNG` is Song of Songs; `EZK` is Ezekiel; `JOL` is Joel; `NAM` is
Nahum; `PHP` is Philippians and `PHM` is Philemon.

## `from` (optional)

Names the sender, so the app can say where the verses came from. It is
matched against a fixed list; the wording shown is Bible Explorer's own.

| `from=` | Shown as |
|---|---|
| `peruser` | From Bible Peruser |
| `places` | From Bible Places |
| `verselist` | From Verse List |
| `gomap` | From GoMap |
| `gospelgo` | From Gospel Go |

Any other value, or none, shows "Shared link". To add a sender, add it to
`SHARED_LINK_SOURCES` in `js/app.js`.

## Optional: open in a particular view

The app's usual position parameters can be added:

| Add | Opens |
|---|---|
| nothing | the whole-Bible view |
| `&state=4` | the full list of the verses |
| `&state=2&book=JHN` | the book view of John |
| `&state=3&book=JHN&ch=3&v=16` | John 3, at verse 16 |

## What a link cannot carry, and why

There is **no title, label or note**. A link carries references and nothing
else, and that is deliberate.

Bible Explorer is a static site, so it cannot keep a secret key to tell a
genuine link from a hand-made one: anything the page uses to check a link
can be copied. Links are therefore open to anyone, and safe because of what
they are able to say:

- Each item is read as a book code and numbers, then checked against the
  Bible text. Nothing from the link is ever displayed as text. The list's
  name, the "From ..." label and the verse text all come from Bible
  Explorer.
- So the most a hand-made link can do is choose which real verses are lit.
  It cannot put words on the site, change a real topic, or run code.
- The one thing a person could do with that is pick a misleading selection
  of verses, the same as quoting selectively anywhere else. The list is
  always labelled as shared verses, never as one of Bible Explorer's topics.

If a sender wants the reader to know what a list is about, say so wherever
the link is shown (the button label, the message it is sent in). Do not ask
for a title parameter: free text in the link is exactly what would let
someone make an official-looking page say anything.

**Outside sites** may use this format freely. Nothing here needs permission
or a key, and there is nothing to gain by abusing it beyond what is
described above.

## Notes for senders

- **Build the list from verse IDs you already hold**, not from display text
  such as "John 3:16": book names and abbreviations vary, the codes do not.
- **Merge runs into ranges** (`ROM.8.28-30`, not three items) and use the
  chapter form when you mean a whole chapter. It keeps links short.
- **The shared list is not saved** by Bible Explorer. It exists while the
  link is open, and the page URL carries it, so the browser's Back button,
  a bookmark or the app's own "copy link" button all keep it. The next plain
  visit to the site opens normally.
- **The app rewrites the URL in a tidy form** once open: upper-case codes,
  invalid items removed, ranges cut to real verses. So a link copied back
  out of the app may differ from the one sent, but means the same.

## For maintainers

`parseSharedRefs()` and `readSharedLink()` in `js/app.js`. The verses become
the single topic of a synthetic dataset (`shared` in `DATASET_CONFIG`, no
file), which is why every view works on them with no special case. The
dataset is never written to `localStorage`, and its entry in the Dataset
dropdown appears only after a link has supplied one.
