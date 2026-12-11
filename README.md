# VCM Ride Book

Installable web app for the Vespa Club of Melbourne ride program. Members open it from a link and add it to their home screen. Ride coordinators keep the rides up to date in the club's Google Sheet, and the app reads that sheet each time it opens.

- Ride sheet: https://docs.google.com/spreadsheets/d/13Ml7IG0Tag20WFhHA-njr6spBZY1xFM1aoWmilzu_dU/edit
- App address (once Pages is on): https://jippo26.github.io/vcm-ride-book/
- Works with no signal using the rides last saved on the phone. If the sheet can't be reached on first use, it shows the built-in ride list (`rides.json`).

## Setup (once)

1. **Share the ride sheet so the app can read it.** In the sheet, click **Share**, set **General access** to **Anyone with the link**, role **Viewer**. Add ride coordinators by email as **Editor**.
2. **Turn on GitHub Pages.** In this repository go to **Settings**, then **Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**, choose **main** and **/ (root)**, then click **Save**. After a minute or two the app is live at the address above.

## Members: add it to your phone

- **iPhone:** open the link in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the link in Chrome and tap **Install app** on the home page (or ⋮ menu, **Install app**).

## Editing rides

Edit the Google Sheet. The **How to edit** tab in the sheet explains each column. Changes show in the app the next time a member opens or refreshes it. Nothing in this repository needs to change.

## Changing the app itself

- `config.js` holds the sheet ID and season label.
- After changing any app file, change `VERSION` in `sw.js` (for example to `vcm-ridebook-v2`) so phones pick up the new files.
- Every change to the `main` branch republishes the app automatically.
