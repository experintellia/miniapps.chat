# Handling problem reports

The store promises a few things in its [terms of use](../site/index.html) and on its *Report a problem*
page. This is how to keep them. It follows the notice, reasons and contact rules of the EU's Digital
Services Act (DSA, [Regulation 2022/2065](https://eur-lex.europa.eu/eli/reg/2022/2065/oj), articles 11,
12, 14, 16, 17 and 18). It is not legal advice, and following it doesn't prove that a store complies:
whether a free, non-commercial store falls under all of these rules isn't settled.

## When a report arrives

1. **Confirm it** soon, if there is an address to reply to.
2. **Hide first if it looks serious**: in the data repository, remove the app from `catalog.json` and `pins.json`, delete its `catalog/<id>.json` if there is one (and
   `pinned/<app id>.xdc`, `catalog/<id>.xdc`, `licenses/<app id>.txt`, `polished/<app id>.json` and the folder `screenshots/<app id>/`, which is published too) and its entry from `reviews.json` (then run
   `python3 scripts/app_reviews.py docs`), then deploy. Keep a private copy of what was there. Don't put
   names or accusations into the commit or pull request; "Remove <app>" is enough.
   The old files stay in the public git history. If they contain personal data or malware, that needs cleaning up too.
3. **Look into it yourself.** Tools can help find things, but a person decides. Remove only what the
   problem needs: a picture or a name can often be changed without removing the app.
4. **Tell the person who reported it** what you decided and why, and what they can do if they disagree.
5. **Tell the developer** if you removed, hid or restricted their app, at the latest when it happens, if you
   have an electronic address for them. Use the statement of reasons below. Leave out who reported it unless
   that is strictly necessary.
6. **Threat to someone's life or safety?** Tell the police without waiting for the rest (DSA article 18).
7. **Delete the emails** once the case is closed and there has been fair time to object (six months, for example),
   unless you have to keep them longer.

A report doesn't need a name, a signature or the US (DMCA) wording. It needs enough detail to find the
problem and understand it; ask if something is missing.

## When you change the terms

Update the date in the terms. If the change matters to people who use the store or whose apps are listed, also put a
short note on the Discover page for a while, because the terms promise it. There is no ready-made banner for this yet.

## Reply templates

**Received**

> Thank you for your report about [app]. We received it on [date] and are looking into it. We'll write to you
> when we have decided.

**Decision, to the person who reported it**

> We looked into your report about [app]. We decided to [remove it / change … / leave it as it is], because
> [reason]. [Automated tools were used to … / No automated tools were used.] If you disagree, reply to this
> email and say what we got wrong, and a person will look at it again. Your legal
> rights, including going to court, are not affected.

**Statement of reasons, to the developer**

> We [removed / hid / changed] [app] in our store on [date], [permanently / until …], everywhere the store is
> available.
>
> - What happened: [the facts]. This started with [a report we received / our own check].
> - Reason: [the law it breaks, and why] or [the part of our terms of use it breaks, and why].
> - Automated tools: [not used / used to …].
>
> If you disagree, reply to this email and say what we got wrong, and a person will look at it again. Your
> legal rights, including going to court, are not affected. If you fix the problem, tell us and we'll check the new version.

Keep the mention of court in these two emails: the DSA (articles 16(5) and 17(3)(f)) wants people to be told their options for
redress, and article 17 names courts as one. The terms page doesn't need it.

## Reviews and submissions

With sign-in, reviews or submissions open, the store holds content for other people, and more of these rules clearly matter.

- **Done by the service:** the author of a review sees the reason and the moderator's note when it isn't published or is taken down, and
  signed-in readers can report a published review.
- **By hand for now:** someone who reported a review isn't told what you decided, and the page doesn't show who it was. When you turn down a
  submission, write the reasons above with **Request changes** before you close the pull request, because afterwards the developer only sees that
  it was turned down. That note is public. Problems with an app are reported by email.
- **Check your terms:** they should cover accounts, reviews and submissions once these are open, and say how to object.
