# Privacy policy: what has to be true before a feature opens

The policy is in `site/index.html` (`#privacy`). The parts about accounts and submissions are already written, but
hidden until the feature is switched on, so the page never describes something the store doesn't do:

| Part | Shown when |
| --- | --- |
| Our own server, accounts, ratings, reviews, synced favourites, app lists and managing your own apps | `<meta name="xdcstore-service">` in `site/index.html` is set, for everyone |
| Submissions | `<meta name="xdcstore-submissions" content="open">` in `site/index.html`; the Pages workflow sets it when the repository variable `SUBMISSIONS_OPEN` is `true`. It shows for everyone, also while `<meta name="xdcstore-beta" content="on">` keeps the way to submit for browsers that opened the store with `?beta=1`, because the submit page can be reached without it |

`showPolicyParts()` in `site/app.js` does this. This is a draft written from the code, not legal advice.

## Periods

These are the periods of miniapps.chat. Whoever runs a store decides them; change the policy if you pick others. A period only goes
into the policy of an open store if something really enforces it.

| What | Period | Enforced by |
| --- | --- | --- |
| Accounts nobody signs in to | deleted after 24 months | the service, once a day: accounts with no sign-in for `XDCSTORE_DELETE_UNUSED_DAYS` (default 730) are deleted like with "Delete my account". Accounts with a role (reviewer, moderator) are kept |
| Passkeys (public key, name, when added and last used), and for reviewers and moderators the hash of their backup code | until they remove them or delete the account | the service (`passkeys.rs`) |
| Logs of the service and the web server in front of it | 14 days | **you**: nothing in this repository limits them. Container logs are often limited by size, not by time, and the system log (`/var/log/syslog`) can keep a copy for weeks, so check both. Backups can hold logs for 7 more days. The service's log names accounts by number only (sign-ins, moderation decisions, role changes), never by name, handle or key |
| What the Delta Chat sign-in bot knows (name, chat address, key, messages) | 30 days after the last contact | the bot of `loginbot/` (`LOGINBOT_FORGET_AFTER_DAYS`). Deleting a store account doesn't tell the bot, so it forgets that person after the same 30 days |
| Backups of the server | 7 days | the backup settings of the server. Longer backups need a longer period in the policy |
| Synced favourites | until the person removes them, turns off “Sync favourites” or deletes the account (also after 24 months unused) | the service (`favourites.rs`) |
| App lists (name, note, apps, the key of a link that shares one) | until the person deletes them or the account (also after 24 months unused). A link until it is turned off or replaced | the service (`lists.rs`, `shared.rs`) |
| Reports of shared lists (only how many, and why) | until a moderator decides | the service (`shared.rs`) |
| What developers send, until a reviewer lets it through | until the decision, or until the sender takes it back or deletes the account. If it is turned down: texts, file and screenshots at once, the app's id, name and the reason after 30 days | the service (`waiting.rs`) |
| Sign-ins | 180 days (store), 30 days (staff pages) | the service (`auth.rs`) |
| The `xs_browser` cookie of the service (a random value that links the store's and the staff pages' sign-ins of one browser, so signing out on either side ends both) | 180 days after the last sign-in in that browser; signing out on the staff pages removes it, signing out in the store can't | the cookie's expiry (`auth.rs`) |
| IP addresses for rate limits | up to a day, for live connections as long as they are open, in memory only | the service (`limits.rs`, `live.rs`) |

After restoring a backup, delete the accounts again that were deleted since it was made.

## Before you open submissions

1. Link the submit page from Profile and set the repository variable `SUBMISSIONS_OPEN` to `true`, which publishes the page
   and the policy's part about it.
2. If the AI checks are on, set the repository variable `STORE_AI_PROVIDER` (company and country).
3. Sending an app through the service needs sign-in: do the next list too.
4. Put the date of that day under "Last updated" in the policy.

## Before you open sign-in

1. Make the periods above true, or change them in the policy.
2. Set the repository variable `STORE_SERVICE_HOST` (company and country).
3. Delta Chat: the policy says that you run the sign-in bot yourself, on your own server. Change that if somebody else
   runs yours.
4. Link the policy from both sign-in pages: the store's sign-in sheet and the service's `/login` (both do;
   `/login` links to the first of `XDCSTORE_STORE_ORIGINS`).
5. Set the repository variable `STORE_SERVICE_URL` (the deploy fills `xdcstore-service` from it), update the date
   under "Last updated", and run the Pages workflow.

## Requests from people

- **A copy of their data:** there is no download button. Answer by email, within a month. Make sure that the person
  owns the account first, for example with a message from that account.
- **Synced favourites and app lists:** part of a copy of someone's data. They are only in the database (tables `favourites` and `lists`). Moderators
  have no page that shows them, except a shared list that somebody reported, without its owner. The policy promises that.
- **Deleting an account:** the button in Profile does it. By email, check the same way who is asking.
- **Who manages an app:** reviewers see it at `/claims` on the service and can end it there. "Delete my account" removes an
  account's claims, requests and the record of what it sent; the apps stay listed and the pull requests stay public.
- **Something that waits for a first look:** it is only in the database (table `waiting`) and in `waiting/` in the data folder. Turning it down
  on the review page deletes both. Backups keep them for their own period.
- **Deleting a submission:** take the app or the name out of the current version. The git history, the pull request and
  other people's copies stay. Look at each request by itself: GitHub can remove sensitive data from pull requests
  on request, and the history can be rewritten in serious cases.
