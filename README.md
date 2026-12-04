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

## One-time setup
1. Repository `Sparky-CSC/programs` → Settings → Pages → Source: *Deploy from a branch*, `main`, `/ (root)`.
2. Create a token at GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate:
   - Repository access: *Only select repositories* → `programs`
   - Permissions: **Contents: Read and write**
   - Expiration: up to a year (put a reminder on your calendar)
3. Open `https://sparky-csc.github.io/programs/admin.html`, paste the token, and click **Connect**. The token is saved only in that browser. Use **Forget token** on shared computers.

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
assets/               styles, scripts, bundled libraries (pdf.js, mammoth, DOMPurify, qrcode-generator; no CDN needed)
data/events.json      all events, stations and settings (Settings → Download to back up)
files/<event-id>/     uploaded documents
```
Keep each file under about 45 MB. Export large PDFs with "reduce file size" or "minimum size".
