# Getting a `.xdc` from a web store into Delta Chat

What happens when someone taps **Get**, per platform. Mostly read in the sources of deltachat-android (`672631d`), deltachat-ios (`fcb0bf6`),
both `main` on 2026-12-10, and deltachat-desktop (`83310b2`). **Tested** marks what was tried on a real device; everything else is from the source
or a guess where it says so.

| Way | Android | iOS | Desktop |
|---|---|---|---|
| **Store as Delta Chat's App Picker URL** | should work | works (tested) | works, as its own list |
| Download in the browser, then open the file | no: Delta Chat doesn't open files | no (tested) | works |
| Share the `.xdc` from the store (Web Share) | probably not: Chrome only shares some file types | the share sheet opens, Delta Chat is only sometimes in it (tested) | – |
| Download, then share from the files app | should work, in two steps | unclear | – |

So the store is made for **Delta Chat's app picker** first, and as a web app second.

## The app picker

*Settings → Advanced → App Picker URL*, by default `https://webxdc.org/apps/` on phones and `https://apps.testrun.org/` on Desktop. People have to set it once.

**Android** (`WebxdcStoreActivity.java`) shows the page in a web view.
- Delta Chat's core fetches every request (`rpc.getHttpResponse`), always as a GET. Static hosting works, and CORS doesn't matter.
- Going to an address whose path ends in `.xdc` downloads the file and attaches it to the chat.
- **Any other address opens the browser.** So the store is a single page.
- The web view sits below the title bar, but the page is still told that the status bar and title bar cover its top (`env(safe-area-inset-top)`, seen in
  ArcaneChat on 2027-01-02). The app pads for them and passes the same insets on to the web view. The store ignores the insets there.
- With the keyboard open the same happens at the bottom: the web view gets shorter by the keyboard's height, and `visualViewport` loses that height
  once more (worked out from a photo of ArcaneChat on 2027-01-02). `fitDockToKeyboard` in `site/app.js` allows for it.

**iOS** (`WebxdcStoreViewController.swift`) shows the page in a `WKWebView`.
- An address whose path ends in `.xdc`, on any host, is downloaded and handed to the chat.
- Addresses on the store's own host stay in the picker, others open outside.

**What the store does for this:**
- Get is a plain link, `<a href="…/name.xdc">`, without a `download` attribute, script or blob address, because the app only sees real navigations.
- Nothing follows after `.xdc` in the address, and there are no links to other pages of the store.
- It doesn't use its service worker in the picker.

### Signing in there

Read in the sources on 2027-01-02 (deltachat-ios `ddbfda6`, deltachat-android `548019c`, deltachat-desktop `454d023`), not tested on a device yet.

- **iOS:** the service and the sign-in pages are on other hosts, so they open in the browser. A sign-in that ends there stays there. The store's own
  requests to the service work, so it signs in with [a typed code](SERVER.md) instead. Delta Chat closes the store while the person is in the
  chat, so the store remembers that it waits for a code.
- **Android:** requests lose their headers and become GETs, Delta Chat writes their addresses into its log and keeps answers for up to 35 days, and an
  error arrives as plain text with status 200. So the store signs in with a typed code too, and [signs its requests](SERVER.md) instead of sending a
  token. It can read the favourites and lists of the account, and not change them, rate or review. Leaving the page, also by reloading it, may open the browser.
  A [personal store address](SERVER.md#personal-store-address) shows the favourites of an account there.
- **Desktop:** doesn't show the page at all. With a personal store address its list has the favourites on top.

What the store saves there (favourites, the sign-in) stays in the web view, apart from the browser and the installed web app. Delta Chat itself doesn't
clear it, but iOS may delete what a site saved after days of use without a tap on it.

## Desktop

Delta Chat Desktop opens `.xdc` files. Dragging one into a chat works too, except in the Flatpak, which has a bug there.

Its app picker (`AppPicker/index.tsx`) doesn't show the page. It loads **`<url>/xdcget-lock.json`** and shows a list of its own, so the same store
address works everywhere. The build writes that file.

- **Order:** always newest `date` first, whatever the order in the file, except in a search.
- **Categories:** only *home* (everything), *tool* and *game*. The build turns everything but games into `tool`.
- **Icons:** always from the default store (`apps.testrun.org`), never from ours, so our own apps show a placeholder (tested). Upstream chose
  this on purpose.
- **Subtitle:** the first line of `description`; `short_description` is ignored. So the build puts the tagline there.
- **Fields it reads:** `app_id, tag_name, url, date, description, short_description?, source_code_url` (must be a valid address; the author is
  taken from its path), `name, category, cache_relname, size, icon_relname`.
- **Download:** the core loads `url` and attaches the file as `cache_relname`. When the store
  [counts downloads](SERVER.md#download-counts), `url` is an address of the service that redirects to the file. The core follows up to 10
  redirects, and the target must be a full address. It downloads a redirected app again each time; without a redirect it keeps a
  `.xdc` for 35 days after its last use and doesn't look for a newer one (`src/net/http.rs`, `main` on 2027-01-02).

## The store as a web app on a phone

**Android**
- Delta Chat has no `ACTION_VIEW` filter for files, so it isn't offered when someone opens a downloaded `.xdc`.
- Its `ShareActivity` takes any file, so sharing one from the files app should work. The name has to end in `.xdc`.
- Chrome's Web Share only allows listed file types, and `.xdc` is probably not one of them.

**iOS**
- Delta Chat registers no document types and handles no file addresses, so a downloaded `.xdc` doesn't open in it (tested on iOS 18.7).
- Safari is willing to share a `.xdc` (tested). But Delta Chat's share extension only appears if *every* attachment is an image, audio, a film,
  plain text or a link, which a `.xdc` isn't. Sharing from the Files app may add a file link, and then it would fit.
- In the installed web app, Get opens the share sheet with the file. Saving it to Files works; Delta Chat isn't in the sheet (tested).

## What would help in Delta Chat

- **Android:** an `ACTION_VIEW` filter for `application/webxdc+zip` and `*.xdc` that asks for the chat.
- **iOS:** a declared file type for `.xdc`, with `CFBundleDocumentTypes`, file addresses in `SceneDelegate`, and the type in the share extension's rule.
- **Both:** a link that takes the address of an `.xdc`, for one-tap install from any page. It has to show what is installed and from where.
- **Desktop:** icons from the configured store, and the order of the list or a `featured` field.

## Still to test

The page `#test` of the store shows what the browser can share and has a share lab.

1. Android: the app picker, Get in the browser, and sharing the downloaded file. Does the app arrive as a mini app?
2. iOS: which variant in the share lab makes Delta Chat appear, and does sharing from the Files app work?
3. Both: does an app from the picker share its state between two devices? MD-Docs also tests realtime.
