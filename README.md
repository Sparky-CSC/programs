# Digital Program System

QR codes and NFC tags that open a digital program, playbill or schedule on a patron's phone. Several events can be live at the same time, and each one has its own permanent link.

- **Patrons:** `index.html`. No app or login needed. It opens in a dark style made for reading in the house.
- **You:** `admin.html` (the Program Manager). Create events, upload files, print QR codes and write NFC tags.

## What you can upload
| File | How patrons see it |
|---|---|
| **PDF** (best for a designed program or playbill) | Shown page by page inside the page, with zoom. Works on Android too, where Chrome won't display PDFs on its own. |
| **Word .docx** | Converted to a readable web page when you upload it. The original .docx stays available to download. |
| **JPG / PNG / WebP** | Shown as pages. Pick several images at once to make one multi-page document. |
| **.txt / .md**, or typed text | Formatted text. A line starting with `# ` becomes a heading. |
| **Link** | A button to an outside page, such as tickets or a donation form. |
| **Flip book** (PDF, Word .docx, JPG/PNG/WebP/GIF) | A book patrons page through: swipe, tap the edges or use the arrow keys. Two-page spreads on tablets and computers, one page at a time on phones, with zoom, full screen and a page list. |

### Flip books
In the event editor click **Make a flip book**, drop in one or more files (they're joined in order), check the preview, then **Add to event**. Pages are made in your browser and stored as images, so they open fast on phones. Word files keep their own look by default: page size, margins, fonts, colors, alignment, tables, pictures, headers and footers, and Word's page breaks. (Choose **Reflow the text onto new pages** instead to pour plain text onto **Program booklet (5.5 × 8.5 in)**, Letter or A4 pages.) Fonts come from the computer making the flip book, so make it on a computer that has the document's fonts, usually the one it was written on. An uploaded PDF, Word file or set of images can also be turned into a flip book with **Make it a flip book** on its row. The tab keeps its link, and a single PDF or Word source stays downloadable.

To change the page order, use **Rearrange or add pages** on a flip book's row (or work in the maker before adding it). Drag a page thumbnail to a new spot, or use ‹ › under it. × removes a page, dropping more files adds their pages at the end, and **Add a blank page** adds an empty page, handy for making two pages face each other. The cover shows alone; after it, pages 2–3, 4–5 and so on face each other. Saving only uploads new pages, so reordering is instant.

Old `.doc`, PowerPoint, Publisher, InDesign and Pages files can't be shown on phones. Export them to PDF first (File → Save As / Export → PDF).

## Reusable QR codes and NFC tags
Print one code per kind of event and keep using it every season:
- **Theatre Performances:** `…/programs/?t=theatre`
- **Music Concerts:** `…/programs/?t=music`
- Add more any time (Dance, Lobby, Box Office…) under **Reusable QR codes** or straight from the event editor.

Each program has a **Program opens** and a **Program expires** date and time, and is ticked onto one or more codes. Scanning a code:
- opens the program that's live right now
- shows a short menu if two programs on that code overlap
- otherwise says when the next one opens (and lists anything else that's playing)

Every event also has its own direct link (`…/programs/?e=seven-brides`) for posters or emails. Renaming an event doesn't break its old link. Draft events are hidden, but **Preview** in the manager shows them to you.

## Who can make changes
Open `https://sparky-csc.github.io/programs/admin.html` and **Sign in with Google** using a @culver.edu account. No tokens needed.
- **Admins** can do everything, plus manage the **Users** tab (add people, change roles, approve requests).
- **Editors** can create and change events, upload programs, and print signs.
- Someone who signs in without access can press **Request access**. They show up at the top of the Users tab for an admin to approve.

Data and uploaded files live in the Supabase project *theatre-inventory* (bucket `programs`). The `programs-api` edge function checks each person's Google sign-in and role before saving anything.

## Signs
Every event and reusable code has a **Sign / QR / NFC** button with a live preview. You can:
- change the department line (each code and event can have its own department)
- show or hide any line (department, title, subtitle, QR, instruction, tap target, web address) and move lines up or down
- set the alignment, position on the page, QR size and font
- print 1, 2, 4 or 12 per page, or table tents, and set the number of copies
- **Save this layout** so reprints match

## Everyday use
1. **New event**: fill in the title and dates, set Status to **Live**, upload the program, then click **Done**.
2. **Publish changes**. Phones see the update within about 1–10 minutes (GitHub Pages caching).
3. **QR / NFC**: print table tents, signs, cards or stickers, or download a PNG/SVG for a poster or printed playbill.
4. **NFC tags** (NTAG213/215): open the manager in Chrome on an Android phone, then QR / NFC → *Write this link to a tag*. You can also use the free NFC Tools app on any phone. iPhone XS and newer read the tags with no app.

To swap in a revised program: Edit → ✕ the old file → Upload the new one → Done → Publish. The QR code stays the same.

## Files
```
index.html            patron viewer
admin.html            Program Manager
assets/               styles, scripts, bundled libraries (pdf.js, mammoth, docx-preview + JSZip, DOMPurify, html2canvas, qrcode-generator; no CDN needed)
assets/flipbook.*     flip book maker (manager) and page-turn viewer (patrons)
data/events.json      all events, stations and settings (Settings → Download to back up)
files/<event-id>/     uploaded documents
```
Keep each file under about 45 MB. Export large PDFs with "reduce file size" or "minimum size".
