# VerishiftBot

VerishiftBot is the crawler of [Verishift](https://github.com/spasovskibojan/verishift), a small independent project that tracks what AI companies change on their public pricing pages.

It identifies itself as:

```
VerishiftBot/0.1 (+https://github.com/spasovskibojan/verishift/blob/main/docs/bot.md)
```

## Want us to stop?

[Open an issue](https://github.com/spasovskibojan/verishift/issues/new?title=Stop%20checking%20my%20site) with the address of your site. You don't have to give a reason. We stop checking it within 7 days.

## What it reads

- Public pricing pages, from a list that a person reviews. It doesn't crawl the rest of your site.
- Each page about 4 times a day, plus one or two extra checks when something changed. After a 403 or a 429 for the page, or a second error in a row, we wait at least 24 hours, and after three errors in a row we stop.
- HTML only, up to 4 MB per page. It doesn't run scripts, log in or fill in forms.
- Old copies of the same pages, from before we started, come from the public archive of [Common Crawl](https://commoncrawl.org), not from your site.

## robots.txt

We read your robots.txt and terms before we add a page. If they ask bots to stay out, we stay out.

After that we read your robots.txt again every 7 days. If it no longer allows `VerishiftBot` (or `*`) to read the page, we stop before we download it, and only a person can start the checks again. If your page redirects, we ask the robots.txt of the new address too.

If we can't read your robots.txt, our last answer counts and we ask again at the next check. Without an earlier answer, for a new page or for the address of a redirect, we read the page.

## What we store

- **The text of every version we saw**, so we can compare them. Only the parts that changed will be shown publicly, with the time and a link to your page.
- **The full HTML of the latest two or three versions**, so we can check that a change was real. It stays private and is never republished.
- **The old copies from Common Crawl**, as full HTML. They stay private too.

The text of a page can contain names, for example in customer quotes. We don't look for them or use them.
